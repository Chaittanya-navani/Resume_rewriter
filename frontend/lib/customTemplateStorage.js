import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import PizZip from "pizzip";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getStoredCustomTemplateFileType,
} from "./customTemplateFileTypes.js";

export const getCustomTemplateStorageDirectory = (
  workingDirectory = process.cwd(),
  useEphemeralStorage = Boolean(process.env.VERCEL)
) => {
  if (useEphemeralStorage) {
    return path.join(os.tmpdir(), "resume-rewriter", "custom-templates");
  }

  const resolvedWorkingDirectory = path.resolve(workingDirectory);
  const storageRoot =
    path.basename(resolvedWorkingDirectory).toLowerCase() === "frontend"
      ? path.dirname(resolvedWorkingDirectory)
      : resolvedWorkingDirectory;

  return path.join(storageRoot, "storage", "custom-templates");
};

const STORAGE_DIRECTORY = getCustomTemplateStorageDirectory();
const STORAGE_RELATIVE_DIRECTORY = path.join("storage", "custom-templates");
const METADATA_FILE = path.join(STORAGE_DIRECTORY, "metadata.json");
const METADATA_VERSION = 2;
const DEFAULT_INITIAL_TEMPLATE_FILE_NAME = "Resume_Template.docx";
const INITIAL_TEMPLATE_SEED_KEY = "initial-default-custom-template";
const LEGACY_INITIAL_TEMPLATE_SEED_KEYS = ["resume-1-navy-sidebar"];
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let metadataWriteQueue = Promise.resolve();

const getInitialTemplateConfiguration = (initialTemplatePath) => {
  if (initialTemplatePath) {
    return {
      fileName: path.basename(initialTemplatePath),
      filePath: initialTemplatePath,
    };
  }

  const fileName =
    process.env.INITIAL_DEFAULT_TEMPLATE_FILENAME?.trim() ||
    DEFAULT_INITIAL_TEMPLATE_FILE_NAME;
  if (
    fileName.includes("/") ||
    fileName.includes("\\") ||
    path.extname(fileName).toLowerCase() !== ".docx"
  ) {
    throw new Error(
      "INITIAL_DEFAULT_TEMPLATE_FILENAME must be a DOCX filename without a directory path"
    );
  }

  return {
    fileName,
    filePath: path.join(
      process.cwd(),
      "assets",
      "default-template",
      fileName
    ),
  };
};

const ensureStorage = async () => {
  await mkdir(STORAGE_DIRECTORY, { recursive: true });
  try {
    await writeFile(METADATA_FILE, "[]\n", {
      encoding: "utf8",
      flag: "wx",
    });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
};

const readMetadata = async () => {
  await ensureStorage();
  const storedMetadata = JSON.parse(await readFile(METADATA_FILE, "utf8"));
  if (Array.isArray(storedMetadata)) {
    const defaultTemplateId =
      storedMetadata.find((template) => template.isDefault)?.id || null;
    const metadata = {
      version: METADATA_VERSION,
      templates: storedMetadata.map((template) => {
        const normalizedTemplate = { ...template };
        delete normalizedTemplate.isDefault;
        return normalizedTemplate;
      }),
      defaultTemplateId,
    };
    await writeMetadata(metadata);
    return metadata;
  }

  if (
    !storedMetadata ||
    storedMetadata.version !== METADATA_VERSION ||
    !Array.isArray(storedMetadata.templates) ||
    !(
      storedMetadata.defaultTemplateId === null ||
      typeof storedMetadata.defaultTemplateId === "string"
    )
  ) {
    throw new Error("Custom template metadata has an unsupported format");
  }
  return storedMetadata;
};

const writeMetadata = async (metadata) => {
  const temporaryFile = `${METADATA_FILE}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryFile, `${JSON.stringify(metadata, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
    });
    await rename(temporaryFile, METADATA_FILE);
  } catch (error) {
    try {
      await unlink(temporaryFile);
    } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT") {
        throw new AggregateError(
          [error, cleanupError],
          "Unable to write custom template metadata"
        );
      }
    }
    throw error;
  }
};

const withMetadataLock = (operation) => {
  const result = metadataWriteQueue.then(operation, operation);
  metadataWriteQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
};

const listTemplatesFromMetadata = (metadata) =>
  metadata.templates
    .map((template) => {
      const fileType = getStoredCustomTemplateFileType(template);
      if (!fileType) {
        throw new Error(
          "Custom template metadata contains an invalid file type"
        );
      }
      return { ...template, fileType };
    })
    .sort(
      (left, right) =>
        new Date(right.uploadedAt).getTime() -
        new Date(left.uploadedAt).getTime()
    );

const hasStoredTemplateFile = async (template) => {
  const fileType = getStoredCustomTemplateFileType(template);
  const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
  if (
    !fileTypeInfo ||
    template.storedFileName !== `${template.id}${fileTypeInfo.extension}`
  ) {
    throw new Error("Custom template metadata contains an invalid file name");
  }

  try {
    await readFile(path.join(STORAGE_DIRECTORY, template.storedFileName));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
};

const readStoredTemplate = async (template) => {
  const fileType = getStoredCustomTemplateFileType(template);
  const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
  if (
    !fileTypeInfo ||
    template.storedFileName !== `${template.id}${fileTypeInfo.extension}`
  ) {
    throw new Error("Custom template metadata contains an invalid file name");
  }

  try {
    return {
      template: { ...template, fileType },
      fileBuffer: await readFile(
        path.join(STORAGE_DIRECTORY, template.storedFileName)
      ),
    };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

export const getCustomTemplateCatalog = async () => {
  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    const defaultTemplate = metadata.templates.find(
      ({ id }) => id === metadata.defaultTemplateId
    );
    const hasDefaultTemplate =
      defaultTemplate && (await hasStoredTemplateFile(defaultTemplate));
    return {
      templates: listTemplatesFromMetadata(metadata),
      defaultTemplateId: hasDefaultTemplate
        ? metadata.defaultTemplateId
        : null,
    };
  });
};

export const getCustomTemplateTransformationSnapshot = async (
  selectedTemplateId
) => {
  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    const selectedTemplate = selectedTemplateId
      ? metadata.templates.find(({ id }) => id === selectedTemplateId)
      : null;
    const defaultTemplate = metadata.templates.find(
      ({ id }) => id === metadata.defaultTemplateId
    );

    return {
      selected: selectedTemplate
        ? await readStoredTemplate(selectedTemplate)
        : null,
      default: defaultTemplate ? await readStoredTemplate(defaultTemplate) : null,
    };
  });
};

export const listCustomTemplates = async () =>
  (await getCustomTemplateCatalog()).templates;

export const setDefaultCustomTemplate = async (id) => {
  if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
    throw new Error("Invalid custom template ID");
  }

  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    const template = metadata.templates.find((entry) => entry.id === id);
    if (!template) return null;
    if (!(await hasStoredTemplateFile(template))) return null;

    metadata.defaultTemplateId = id;
    await writeMetadata(metadata);
    return template;
  });
};

export const initializeDefaultCustomTemplate = async (
  initialTemplatePath
) => {
  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    const configuredDefault = metadata.templates.find(
      ({ id }) => id === metadata.defaultTemplateId
    );
    const hasValidDefault =
      configuredDefault &&
      (await hasStoredTemplateFile(configuredDefault));

    const previouslySeededTemplate = metadata.templates.find(
      ({ seedKey }) =>
        seedKey === INITIAL_TEMPLATE_SEED_KEY ||
        LEGACY_INITIAL_TEMPLATE_SEED_KEYS.includes(seedKey)
    );
    if (previouslySeededTemplate) {
      if (
        !hasValidDefault &&
        (await hasStoredTemplateFile(previouslySeededTemplate))
      ) {
        metadata.defaultTemplateId = previouslySeededTemplate.id;
        await writeMetadata(metadata);
        return {
          status: "seeded-existing",
          template: previouslySeededTemplate,
        };
      }

      return hasValidDefault
        ? { status: "existing", template: configuredDefault }
        : {
            status: "invalid-default",
            defaultTemplateId: metadata.defaultTemplateId,
          };
    }

    const initialTemplate = getInitialTemplateConfiguration(
          initialTemplatePath
    );
    let fileBuffer;
    try {
          fileBuffer = await readFile(initialTemplate.filePath);
    } catch (error) {
      if (error.code === "ENOENT") {
            return {
              status: "asset-missing",
              assetPath: initialTemplate.filePath,
              fileName: initialTemplate.fileName,
            };
      }
      throw error;
    }

    const zip = new PizZip(fileBuffer);
    if (!zip.file("word/document.xml")) {
      throw new Error("Initial default template is not a valid DOCX document");
    }

    const id = randomUUID();
    const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES.docx;
    const storedFileName = `${id}${fileTypeInfo.extension}`;
    const filePath = path.join(STORAGE_DIRECTORY, storedFileName);
    const templateName = path
      .basename(initialTemplate.fileName, path.extname(initialTemplate.fileName))
      .replace(/[_-]+/g, " ");
    const template = {
      id,
      name: templateName,
      originalFileName: initialTemplate.fileName,
      fileType: "docx",
      storedFileName,
      storedPath: path
        .join(STORAGE_RELATIVE_DIRECTORY, storedFileName)
        .replace(/\\/g, "/"),
      uploadedAt: new Date().toISOString(),
      seedKey: INITIAL_TEMPLATE_SEED_KEY,
    };

    await writeFile(filePath, fileBuffer, { flag: "wx" });
    const previousDefaultTemplateId = metadata.defaultTemplateId;
    try {
      metadata.templates.push(template);
      if (!hasValidDefault) metadata.defaultTemplateId = id;
      await writeMetadata(metadata);
    } catch (error) {
      metadata.templates = metadata.templates.filter(
        (entry) => entry.id !== id
      );
      metadata.defaultTemplateId = previousDefaultTemplateId;
      try {
        await unlink(filePath);
      } catch (cleanupError) {
        if (cleanupError.code !== "ENOENT") {
          throw new AggregateError(
            [error, cleanupError],
            "Unable to initialize the default custom template"
          );
        }
      }
      throw error;
    }

    return {
      status: hasValidDefault ? "registered" : "seeded",
      template,
    };
  });
};

export const saveCustomTemplate = async ({
  name,
  originalFileName,
  fileBuffer,
  fileType,
}) => {
  await ensureStorage();

  const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
  if (!fileTypeInfo) {
    throw new Error("Unsupported custom template file type");
  }

  const id = randomUUID();
  const storedFileName = `${id}${fileTypeInfo.extension}`;
  const filePath = path.join(STORAGE_DIRECTORY, storedFileName);
  const template = {
    id,
    name,
    originalFileName,
    fileType,
    storedFileName,
    storedPath: path
      .join(STORAGE_RELATIVE_DIRECTORY, storedFileName)
      .replace(/\\/g, "/"),
    uploadedAt: new Date().toISOString(),
  };

  await writeFile(filePath, fileBuffer, { flag: "wx" });
  try {
    return await withMetadataLock(async () => {
      const metadata = await readMetadata();
      metadata.templates.push(template);
      await writeMetadata(metadata);
      return template;
    });
  } catch (error) {
    try {
      await unlink(filePath);
    } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT") {
        throw new AggregateError(
          [error, cleanupError],
          "Unable to save custom template"
        );
      }
    }
    throw error;
  }
};

export const deleteCustomTemplate = async (id) => {
  if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
    throw new Error("Invalid custom template ID");
  }

  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    const templateIndex = metadata.templates.findIndex(
      (entry) => entry.id === id
    );
    if (templateIndex < 0) return null;
    if (metadata.defaultTemplateId === id) {
      const error = new Error(
        "Set another custom template as the default before deleting this one"
      );
      error.code = "DEFAULT_TEMPLATE_CANNOT_DELETE";
      throw error;
    }

    const template = metadata.templates[templateIndex];
    const fileType = getStoredCustomTemplateFileType(template);
    const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
    const expectedFileName = `${id}${fileTypeInfo?.extension || ""}`;
    if (
      !fileTypeInfo ||
      template.storedFileName !== expectedFileName
    ) {
      throw new Error("Custom template metadata contains an invalid file name");
    }

    const filePath = path.resolve(STORAGE_DIRECTORY, template.storedFileName);
    const relativeFilePath = path.relative(STORAGE_DIRECTORY, filePath);
    if (
      !relativeFilePath ||
      relativeFilePath === ".." ||
      relativeFilePath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeFilePath)
    ) {
      throw new Error("Custom template file is outside the storage directory");
    }

    const stagedFilePath = path.join(
      STORAGE_DIRECTORY,
      `.${id}.${randomUUID()}.deleting`
    );
    await rename(filePath, stagedFilePath);

    const updatedMetadata = [
      ...metadata.templates.slice(0, templateIndex),
      ...metadata.templates.slice(templateIndex + 1),
    ];
    try {
      await writeMetadata({ ...metadata, templates: updatedMetadata });
    } catch (metadataError) {
      try {
        await rename(stagedFilePath, filePath);
      } catch (restoreError) {
        throw new AggregateError(
          [metadataError, restoreError],
          "Unable to update custom template metadata or restore its file"
        );
      }
      throw metadataError;
    }

    try {
      await unlink(stagedFilePath);
    } catch (fileError) {
      try {
        await rename(stagedFilePath, filePath);
      } catch (restoreError) {
        throw new AggregateError(
          [fileError, restoreError],
          "Unable to delete the custom template file or restore it"
        );
      }
      try {
        await writeMetadata(metadata);
      } catch (restoreError) {
        throw new AggregateError(
          [fileError, restoreError],
          "Unable to delete the custom template file or restore its metadata"
        );
      }
      throw fileError;
    }

    return template;
  });
};

export const getCustomTemplateFile = async (id) => {
  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    const storedTemplate = metadata.templates.find((entry) => entry.id === id);
    if (!storedTemplate) return null;
    return readStoredTemplate(storedTemplate);
  });
};
