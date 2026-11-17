import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getStoredCustomTemplateFileType,
} from "./customTemplateFileTypes.js";

const STORAGE_DIRECTORY = path.join(
  process.cwd(),
  "storage",
  "custom-templates"
);
const STORAGE_RELATIVE_DIRECTORY = path.join("storage", "custom-templates");
const METADATA_FILE = path.join(STORAGE_DIRECTORY, "metadata.json");
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let metadataWriteQueue = Promise.resolve();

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
  const metadata = JSON.parse(await readFile(METADATA_FILE, "utf8"));
  if (!Array.isArray(metadata)) {
    throw new Error("Custom template metadata must contain a JSON array");
  }
  return metadata;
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

export const listCustomTemplates = async () => {
  return withMetadataLock(async () => {
    const metadata = await readMetadata();
    return metadata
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
      metadata.push(template);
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
    const templateIndex = metadata.findIndex((entry) => entry.id === id);
    if (templateIndex < 0) return null;

    const template = metadata[templateIndex];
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
      ...metadata.slice(0, templateIndex),
      ...metadata.slice(templateIndex + 1),
    ];
    try {
      await writeMetadata(updatedMetadata);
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
    const storedTemplate = metadata.find((entry) => entry.id === id);
    if (!storedTemplate) return null;
    const fileType = getStoredCustomTemplateFileType(storedTemplate);
    const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
    if (
      !fileTypeInfo ||
      storedTemplate.storedFileName !==
        `${storedTemplate.id}${fileTypeInfo.extension}`
    ) {
      throw new Error("Custom template metadata contains an invalid file name");
    }

    const template = { ...storedTemplate, fileType };
    const filePath = path.join(STORAGE_DIRECTORY, template.storedFileName);
    return {
      template,
      fileBuffer: await readFile(filePath),
    };
  });
};
