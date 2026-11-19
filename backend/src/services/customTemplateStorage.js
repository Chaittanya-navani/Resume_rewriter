import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getStoredCustomTemplateFileType,
} from "../utils/customTemplateFileTypes.js";
import { isUsableCustomTemplate } from "../utils/customTemplateValidation.js";

const BACKEND_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REPOSITORY_ROOT = path.resolve(BACKEND_ROOT, "..");
const STORAGE_RELATIVE_DIRECTORY = path.join("storage", "custom-templates");
const METADATA_VERSION = 2;
const DEFAULT_INITIAL_TEMPLATE_FILE_NAME = "Resume_Template.docx";
const INITIAL_TEMPLATE_SEED_KEY = "initial-default-custom-template";
const LEGACY_INITIAL_TEMPLATE_SEED_KEYS = ["resume-1-navy-sidebar"];
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const getSafeFilePath = (storageDirectory, template) => {
  const fileType = getStoredCustomTemplateFileType(template);
  const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
  if (
    !fileTypeInfo ||
    template.storedFileName !== `${template.id}${fileTypeInfo.extension}`
  ) {
    throw new Error("Custom template metadata contains an invalid file name");
  }

  const filePath = path.resolve(storageDirectory, template.storedFileName);
  const relativePath = path.relative(storageDirectory, filePath);
  if (
    !relativePath ||
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error("Custom template file is outside the storage directory");
  }

  return { filePath, fileType };
};

export function createCustomTemplateStorage({
  storageDirectory =
    process.env.TEMPLATE_STORAGE_DIR ||
    path.join("storage", "custom-templates"),
  initialTemplatePath,
  environment = process.env,
} = {}) {
  const resolvedStorageDirectory = path.resolve(BACKEND_ROOT, storageDirectory);
  const metadataFile = path.join(resolvedStorageDirectory, "metadata.json");
  let metadataWriteQueue = Promise.resolve();

  const getInitialTemplateConfiguration = (requestedPath) => {
    const configuredPath = requestedPath || initialTemplatePath;
    if (configuredPath) {
      return {
        fileName: path.basename(configuredPath),
        filePath: path.resolve(configuredPath),
      };
    }

    const fileName =
      environment.INITIAL_DEFAULT_TEMPLATE_FILENAME?.trim() ||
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
        REPOSITORY_ROOT,
        "assets",
        "default-template",
        fileName
      ),
    };
  };

  const ensureStorage = async () => {
    await mkdir(resolvedStorageDirectory, { recursive: true });
    try {
      await writeFile(metadataFile, "[]\n", {
        encoding: "utf8",
        flag: "wx",
      });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  };

  const writeMetadata = async (metadata) => {
    const temporaryFile = `${metadataFile}.${randomUUID()}.tmp`;
    try {
      await writeFile(
        temporaryFile,
        `${JSON.stringify(metadata, null, 2)}\n`,
        {
          encoding: "utf8",
          flag: "wx",
        }
      );
      await rename(temporaryFile, metadataFile);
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

  const readMetadata = async () => {
    await ensureStorage();
    const storedMetadata = JSON.parse(await readFile(metadataFile, "utf8"));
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

  const readStoredTemplate = async (template) => {
    const { filePath, fileType } = getSafeFilePath(
      resolvedStorageDirectory,
      template
    );
    try {
      return {
        template: { ...template, fileType },
        fileBuffer: await readFile(filePath),
      };
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  };

  const hasStoredTemplateFile = async (template) =>
    Boolean(await readStoredTemplate(template));

  const getCustomTemplateCatalog = async () =>
    withMetadataLock(async () => {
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

  const getCustomTemplateFile = async (id) => {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) return null;
    return withMetadataLock(async () => {
      const metadata = await readMetadata();
      const storedTemplate = metadata.templates.find(
        (entry) => entry.id === id
      );
      if (!storedTemplate) return null;
      return readStoredTemplate(storedTemplate);
    });
  };

  const getDefaultCustomTemplate = async () =>
    withMetadataLock(async () => {
      const metadata = await readMetadata();
      const template = metadata.templates.find(
        ({ id }) => id === metadata.defaultTemplateId
      );
      return template ? readStoredTemplate(template) : null;
    });

  const getCustomTemplateTransformationSnapshot = async (
    selectedTemplateId
  ) =>
    withMetadataLock(async () => {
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
        default: defaultTemplate
          ? await readStoredTemplate(defaultTemplate)
          : null,
      };
    });

  const listCustomTemplates = async () =>
    (await getCustomTemplateCatalog()).templates;

  const setDefaultCustomTemplate = async (id) => {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      throw new Error("Invalid custom template ID");
    }

    return withMetadataLock(async () => {
      const metadata = await readMetadata();
      const template = metadata.templates.find((entry) => entry.id === id);
      if (!template) return null;

      const storedTemplate = await readStoredTemplate(template);
      if (!storedTemplate) return null;
      if (
        !isUsableCustomTemplate(
          storedTemplate.template.fileType,
          storedTemplate.fileBuffer
        )
      ) {
        const error = new Error("Custom template file is not usable");
        error.code = "CUSTOM_TEMPLATE_UNUSABLE";
        throw error;
      }

      metadata.defaultTemplateId = id;
      await writeMetadata(metadata);
      return { ...template, fileType: storedTemplate.template.fileType };
    });
  };

  const initializeDefaultCustomTemplate = async (initialPath) =>
    withMetadataLock(async () => {
      const metadata = await readMetadata();
      const configuredDefault = metadata.templates.find(
        ({ id }) => id === metadata.defaultTemplateId
      );
      const hasValidDefault =
        configuredDefault && (await hasStoredTemplateFile(configuredDefault));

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

      const initialTemplate = getInitialTemplateConfiguration(initialPath);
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

      if (!isUsableCustomTemplate("docx", fileBuffer)) {
        throw new Error("Initial default template is not a valid DOCX document");
      }

      const id = randomUUID();
      const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES.docx;
      const storedFileName = `${id}${fileTypeInfo.extension}`;
      const filePath = path.join(resolvedStorageDirectory, storedFileName);
      const templateName = path
        .basename(
          initialTemplate.fileName,
          path.extname(initialTemplate.fileName)
        )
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

  const saveCustomTemplate = async ({
    name,
    originalFileName,
    fileBuffer,
    fileType,
  }) => {
    const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
    if (!fileTypeInfo || !isUsableCustomTemplate(fileType, fileBuffer)) {
      throw new Error("Unsupported or invalid custom template file");
    }

    await ensureStorage();
    const id = randomUUID();
    const storedFileName = `${id}${fileTypeInfo.extension}`;
    const filePath = path.join(resolvedStorageDirectory, storedFileName);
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

  const deleteCustomTemplate = async (id) => {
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
      const { filePath } = getSafeFilePath(
        resolvedStorageDirectory,
        template
      );
      const stagedFilePath = path.join(
        resolvedStorageDirectory,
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

  return {
    deleteCustomTemplate,
    getCustomTemplateCatalog,
    getCustomTemplateFile,
    getCustomTemplateTransformationSnapshot,
    getDefaultCustomTemplate,
    initializeDefaultCustomTemplate,
    listCustomTemplates,
    saveCustomTemplate,
    setDefaultCustomTemplate,
  };
}

export const customTemplateStorage = createCustomTemplateStorage();
