import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const STORAGE_DIRECTORY = path.join(
  process.cwd(),
  "storage",
  "custom-templates"
);
const STORAGE_RELATIVE_DIRECTORY = path.join("storage", "custom-templates");
const METADATA_FILE = path.join(STORAGE_DIRECTORY, "metadata.json");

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

const updateMetadata = (update) => {
  const result = metadataWriteQueue.then(update, update);
  metadataWriteQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
};

export const listCustomTemplates = async () => {
  const metadata = await readMetadata();
  return metadata.sort(
    (left, right) =>
      new Date(right.uploadedAt).getTime() -
      new Date(left.uploadedAt).getTime()
  );
};

export const saveCustomTemplate = async ({
  name,
  originalFileName,
  fileBuffer,
}) => {
  await ensureStorage();

  const id = randomUUID();
  const storedFileName = `${id}.docx`;
  const filePath = path.join(STORAGE_DIRECTORY, storedFileName);
  const template = {
    id,
    name,
    originalFileName,
    storedFileName,
    storedPath: path
      .join(STORAGE_RELATIVE_DIRECTORY, storedFileName)
      .replace(/\\/g, "/"),
    uploadedAt: new Date().toISOString(),
  };

  await writeFile(filePath, fileBuffer, { flag: "wx" });
  try {
    return await updateMetadata(async () => {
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

export const getCustomTemplateFile = async (id) => {
  const metadata = await readMetadata();
  const template = metadata.find((entry) => entry.id === id);
  if (!template) return null;
  if (template.storedFileName !== `${template.id}.docx`) {
    throw new Error("Custom template metadata contains an invalid file name");
  }

  const filePath = path.join(STORAGE_DIRECTORY, template.storedFileName);
  return {
    template,
    fileBuffer: await readFile(filePath),
  };
};
