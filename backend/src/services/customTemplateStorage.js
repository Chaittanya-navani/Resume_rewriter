import { randomUUID } from "node:crypto";
import { constants as fileSystemConstants } from "node:fs";
import {
  access,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CustomTemplate } from "../models/CustomTemplate.js";
import {
  CUSTOM_TEMPLATE_STATE_ID,
  CustomTemplateState,
} from "../models/CustomTemplateState.js";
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
const MIGRATION_ERROR_PREFIX =
  "Unable to migrate existing custom-template metadata";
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

const toTemplateRecord = (record) => {
  const template =
    typeof record?.toObject === "function"
      ? record.toObject()
      : { ...record };
  delete template._id;
  delete template.__v;
  if (template.uploadedAt instanceof Date) {
    template.uploadedAt = template.uploadedAt.toISOString();
  }
  return template;
};

const toDatabaseRecord = (template) => ({
  ...template,
  uploadedAt: new Date(template.uploadedAt),
});

const createMigrationError = (reason) =>
  new Error(`${MIGRATION_ERROR_PREFIX}: ${reason}`);

const normalizeLegacyTemplate = (template) => {
  if (!template || typeof template !== "object" || Array.isArray(template)) {
    throw new Error(
      "Legacy custom-template metadata contains an invalid record"
    );
  }

  const fileType = getStoredCustomTemplateFileType(template);
  const normalized = {
    id: template.id,
    name: template.name,
    originalFileName: template.originalFileName,
    fileType,
    storedFileName: template.storedFileName,
    storedPath:
      typeof template.storedPath === "string"
        ? template.storedPath
        : path
            .join(
              STORAGE_RELATIVE_DIRECTORY,
              String(template.storedFileName || "")
            )
            .replace(/\\/g, "/"),
    uploadedAt: template.uploadedAt,
  };

  if (template.description !== undefined) {
    normalized.description = template.description;
  }
  if (template.seedKey !== undefined) {
    normalized.seedKey = template.seedKey;
  }

  if (
    typeof normalized.id !== "string" ||
    !UUID_PATTERN.test(normalized.id) ||
    typeof normalized.name !== "string" ||
    !normalized.name.trim() ||
    normalized.name.length > 120 ||
    typeof normalized.originalFileName !== "string" ||
    !fileType ||
    typeof normalized.storedFileName !== "string" ||
    typeof normalized.storedPath !== "string" ||
    typeof normalized.uploadedAt !== "string" ||
    !Number.isFinite(Date.parse(normalized.uploadedAt)) ||
    (normalized.description !== undefined &&
      normalized.description !== null &&
      typeof normalized.description !== "string") ||
    (normalized.seedKey !== undefined &&
      normalized.seedKey !== null &&
      typeof normalized.seedKey !== "string")
  ) {
    throw new Error("Legacy custom-template metadata contains an invalid record");
  }

  getSafeFilePath(
    path.resolve(BACKEND_ROOT, STORAGE_RELATIVE_DIRECTORY),
    normalized
  );
  normalized.uploadedAt = new Date(normalized.uploadedAt);
  return normalized;
};

const parseLegacyMetadata = (metadataText) => {
  let storedMetadata;
  try {
    storedMetadata = JSON.parse(metadataText);
  } catch {
    throw new Error("Legacy custom-template metadata is not valid JSON");
  }

  let templates;
  let defaultTemplateId = null;
  if (Array.isArray(storedMetadata)) {
    templates = storedMetadata;
    defaultTemplateId =
      templates.find((template) => template?.isDefault === true)?.id || null;
  } else if (
    storedMetadata &&
    storedMetadata.version === METADATA_VERSION &&
    Array.isArray(storedMetadata.templates) &&
    (storedMetadata.defaultTemplateId === null ||
      typeof storedMetadata.defaultTemplateId === "string")
  ) {
    templates = storedMetadata.templates;
    defaultTemplateId = storedMetadata.defaultTemplateId;
  } else {
    throw new Error(
      "Legacy custom-template metadata has an unsupported format"
    );
  }

  if (
    defaultTemplateId !== null &&
    (typeof defaultTemplateId !== "string" ||
      !UUID_PATTERN.test(defaultTemplateId))
  ) {
    throw new Error("Legacy custom-template metadata has an invalid default ID");
  }

  const normalizedTemplates = templates.map(normalizeLegacyTemplate);
  const templateIds = new Set();
  for (const template of normalizedTemplates) {
    if (templateIds.has(template.id)) {
      throw new Error("Legacy custom-template metadata contains duplicate IDs");
    }
    templateIds.add(template.id);
  }

  return { defaultTemplateId, templates: normalizedTemplates };
};

export function createCustomTemplateStorage({
  storageDirectory =
    process.env.TEMPLATE_STORAGE_DIR ||
    path.join("storage", "custom-templates"),
  initialTemplatePath,
  environment = process.env,
  TemplateModel = CustomTemplate,
  StateModel = CustomTemplateState,
  generateId = randomUUID,
  accessPath = access,
  statPath = stat,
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

  const ensureStorageDirectory = () =>
    mkdir(resolvedStorageDirectory, { recursive: true });

  const withMetadataLock = (operation) => {
    const result = metadataWriteQueue.then(operation, operation);
    metadataWriteQueue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };

  const ensureState = async () => {
    const currentState = await StateModel.findOne({
      _id: CUSTOM_TEMPLATE_STATE_ID,
    });
    if (currentState) return currentState;

    try {
      return await StateModel.findOneAndUpdate(
        { _id: CUSTOM_TEMPLATE_STATE_ID },
        {
          $setOnInsert: {
            defaultTemplateId: null,
            legacyMetadataMigratedAt: null,
          },
        },
        { upsert: true, new: true }
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const stateAfterRace = await StateModel.findOne({
        _id: CUSTOM_TEMPLATE_STATE_ID,
      });
      if (stateAfterRace) return stateAfterRace;
      throw error;
    }
  };

  const migrateLegacyMetadataUnlocked = async () => {
    try {
      await ensureStorageDirectory();
    } catch {
      throw createMigrationError("unable to access template storage");
    }
    let state;
    try {
      state = await ensureState();
    } catch {
      throw createMigrationError("unable to initialize migration state");
    }

    if (state?.legacyMetadataMigratedAt) {
      return { status: "already-migrated" };
    }

    let legacyMetadata;
    let metadataText;
    try {
      metadataText = await readFile(metadataFile, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw createMigrationError("unable to read the legacy metadata file");
      }
    }
    if (metadataText !== undefined) {
      try {
        legacyMetadata = parseLegacyMetadata(metadataText);
      } catch (error) {
        throw createMigrationError(error.message);
      }
    }

    if (!legacyMetadata) {
      return { status: "no-legacy-file", importedCount: 0 };
    }

    for (const template of legacyMetadata.templates) {
      try {
        await TemplateModel.updateOne(
          { id: template.id },
          { $setOnInsert: template },
          { upsert: true }
        );
      } catch (error) {
        if (error?.code === 11000) {
          const existingTemplate = await TemplateModel.findOne({
            id: template.id,
          });
          if (existingTemplate) continue;
        }
        throw createMigrationError("unable to import template records");
      }
    }

    if (
      legacyMetadata.defaultTemplateId &&
      !state.defaultTemplateId &&
      (await TemplateModel.findOne({
        id: legacyMetadata.defaultTemplateId,
      }))
    ) {
      try {
        await StateModel.updateOne(
          {
            _id: CUSTOM_TEMPLATE_STATE_ID,
            defaultTemplateId: null,
          },
          { $set: { defaultTemplateId: legacyMetadata.defaultTemplateId } }
        );
      } catch {
        throw createMigrationError("unable to import the configured default");
      }
    }

    try {
      await StateModel.updateOne(
        { _id: CUSTOM_TEMPLATE_STATE_ID },
        { $set: { legacyMetadataMigratedAt: new Date() } }
      );
    } catch {
      throw createMigrationError("unable to record migration completion");
    }

    return {
      status: "migrated",
      importedCount: legacyMetadata.templates.length,
    };
  };

  const ensureMetadataMigrated = async () => {
    try {
      return await migrateLegacyMetadataUnlocked();
    } catch (error) {
      if (error?.message?.startsWith(MIGRATION_ERROR_PREFIX)) {
        throw error;
      }
      throw createMigrationError("unexpected migration failure");
    }
  };

  const readState = () =>
    StateModel.findOne({ _id: CUSTOM_TEMPLATE_STATE_ID });

  const listTemplatesFromRecords = (records) =>
    records
      .map(toTemplateRecord)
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

  const readStoredTemplate = async (storedRecord) => {
    const template = toTemplateRecord(storedRecord);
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

  const hasUsableTemplateFile = async (template) => {
    const storedTemplate = await readStoredTemplate(template);
    return Boolean(
      storedTemplate &&
        isUsableCustomTemplate(
          storedTemplate.template.fileType,
          storedTemplate.fileBuffer
        )
    );
  };

  const hasReadableTemplateFile = async (template) => {
    try {
      const { filePath } = getSafeFilePath(
        resolvedStorageDirectory,
        toTemplateRecord(template)
      );
      const fileStats = await statPath(filePath);
      if (!fileStats.isFile()) return false;
      await accessPath(filePath, fileSystemConstants.R_OK);
      return true;
    } catch {
      return false;
    }
  };

  const checkStorageHealth = async () => {
    try {
      const directoryStats = await statPath(resolvedStorageDirectory);
      if (!directoryStats.isDirectory()) return false;
      await accessPath(
        resolvedStorageDirectory,
        fileSystemConstants.R_OK | fileSystemConstants.W_OK
      );
    } catch {
      return false;
    }

    const state = await readState();
    if (
      state?.defaultTemplateId === null ||
      state?.defaultTemplateId === undefined
    ) {
      return true;
    }

    const defaultTemplate = await TemplateModel.findOne({
      id: state.defaultTemplateId,
    });
    if (!defaultTemplate) return false;

    return hasReadableTemplateFile(defaultTemplate);
  };

  const getCustomTemplateCatalog = async () =>
    withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const [records, state] = await Promise.all([
        TemplateModel.find({}),
        readState(),
      ]);
      const templates = listTemplatesFromRecords(records);
      const defaultTemplate = templates.find(
        ({ id }) => id === state?.defaultTemplateId
      );
      const hasDefaultTemplate =
        defaultTemplate && (await hasStoredTemplateFile(defaultTemplate));
      return {
        templates,
        defaultTemplateId: hasDefaultTemplate
          ? state.defaultTemplateId
          : null,
      };
    });

  const getCustomTemplateFile = async (id) => {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) return null;
    return withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const storedTemplate = await TemplateModel.findOne({ id });
      if (!storedTemplate) return null;
      return readStoredTemplate(storedTemplate);
    });
  };

  const getDefaultCustomTemplate = async () =>
    withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const state = await readState();
      if (!state?.defaultTemplateId) return null;
      const template = await TemplateModel.findOne({
        id: state.defaultTemplateId,
      });
      return template ? readStoredTemplate(template) : null;
    });

  const getCustomTemplateTransformationSnapshot = async (
    selectedTemplateId
  ) =>
    withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const state = await readState();
      const records = await TemplateModel.find({});
      const templates = records.map(toTemplateRecord);
      const selectedTemplate = selectedTemplateId
        ? templates.find(({ id }) => id === selectedTemplateId)
        : null;
      const defaultTemplate = templates.find(
        ({ id }) => id === state?.defaultTemplateId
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

  const setDefaultTemplateId = async (id) => {
    const result = await StateModel.updateOne(
      { _id: CUSTOM_TEMPLATE_STATE_ID },
      { $set: { defaultTemplateId: id } }
    );
    if (result.matchedCount === 0) {
      throw new Error("Custom-template state is not initialized");
    }
  };

  const setDefaultCustomTemplate = async (id) => {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      throw new Error("Invalid custom template ID");
    }

    return withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const storedRecord = await TemplateModel.findOne({ id });
      if (!storedRecord) return null;

      const storedTemplate = await readStoredTemplate(storedRecord);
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

      await setDefaultTemplateId(id);
      return storedTemplate.template;
    });
  };

  const initializeDefaultCustomTemplate = async (initialPath) =>
    withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const records = await TemplateModel.find({});
      const templates = records.map(toTemplateRecord);
      const state = await readState();
      const configuredDefault = templates.find(
        ({ id }) => id === state?.defaultTemplateId
      );
      const hasValidDefault =
        configuredDefault && (await hasUsableTemplateFile(configuredDefault));

      if (
        state?.defaultTemplateId !== null &&
        state?.defaultTemplateId !== undefined &&
        !hasValidDefault
      ) {
        return {
          status: "invalid-default",
          defaultTemplateId: state.defaultTemplateId,
        };
      }

      const previouslySeededTemplate = templates.find(
        ({ seedKey }) =>
          seedKey === INITIAL_TEMPLATE_SEED_KEY ||
          LEGACY_INITIAL_TEMPLATE_SEED_KEYS.includes(seedKey)
      );
      if (previouslySeededTemplate) {
        if (
          !hasValidDefault &&
          (await hasUsableTemplateFile(previouslySeededTemplate))
        ) {
          await setDefaultTemplateId(previouslySeededTemplate.id);
          return {
            status: "seeded-existing",
            template: previouslySeededTemplate,
          };
        }

        return hasValidDefault
          ? { status: "existing", template: configuredDefault }
          : {
              status: "invalid-default",
              defaultTemplateId: state?.defaultTemplateId ?? null,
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

      const id = generateId();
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
      let templateCreated = false;
      try {
        await TemplateModel.create(toDatabaseRecord(template));
        templateCreated = true;
        if (!hasValidDefault) await setDefaultTemplateId(id);
      } catch (error) {
        const cleanupErrors = [];
        if (templateCreated) {
          try {
            await TemplateModel.deleteOne({ id });
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
        }
        try {
          await unlink(filePath);
        } catch (cleanupError) {
          if (cleanupError.code !== "ENOENT") cleanupErrors.push(cleanupError);
        }
        if (cleanupErrors.length) {
          throw new AggregateError(
            [error, ...cleanupErrors],
            "Unable to initialize the default custom template"
          );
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

    return withMetadataLock(async () => {
      await ensureMetadataMigrated();
      await ensureStorageDirectory();
      const id = generateId();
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
        const createdTemplate = await TemplateModel.create(
          toDatabaseRecord(template)
        );
        return toTemplateRecord(createdTemplate);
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
    });
  };

  const deleteCustomTemplate = async (id) => {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
      throw new Error("Invalid custom template ID");
    }

    return withMetadataLock(async () => {
      await ensureMetadataMigrated();
      const templateRecord = await TemplateModel.findOne({ id });
      if (!templateRecord) return null;
      const template = toTemplateRecord(templateRecord);
      const state = await readState();
      if (state?.defaultTemplateId === id) {
        const error = new Error(
          "Set another custom template as the default before deleting this one"
        );
        error.code = "DEFAULT_TEMPLATE_CANNOT_DELETE";
        throw error;
      }

      const { filePath } = getSafeFilePath(
        resolvedStorageDirectory,
        template
      );
      const stagedFilePath = path.join(
        resolvedStorageDirectory,
        `.${id}.${generateId()}.deleting`
      );
      await rename(filePath, stagedFilePath);

      let deleteResult;
      try {
        deleteResult = await TemplateModel.deleteOne({ id });
      } catch (metadataError) {
        try {
          await rename(stagedFilePath, filePath);
        } catch (restoreError) {
          throw new AggregateError(
            [metadataError, restoreError],
            "Unable to delete template metadata or restore its file"
          );
        }
        throw metadataError;
      }

      if (deleteResult.deletedCount === 0) {
        await rename(stagedFilePath, filePath);
        return null;
      }

      try {
        await unlink(stagedFilePath);
      } catch (fileError) {
        const restoreErrors = [];
        try {
          await rename(stagedFilePath, filePath);
        } catch (restoreError) {
          restoreErrors.push(restoreError);
        }
        try {
          await TemplateModel.create(toDatabaseRecord(template));
        } catch (restoreError) {
          restoreErrors.push(restoreError);
        }
        if (restoreErrors.length) {
          throw new AggregateError(
            [fileError, ...restoreErrors],
            "Unable to delete the custom template file or restore its metadata"
          );
        }
        throw fileError;
      }

      return template;
    });
  };

  const migrateLegacyMetadata = () =>
    withMetadataLock(ensureMetadataMigrated);

  return {
    deleteCustomTemplate,
    checkStorageHealth,
    getCustomTemplateCatalog,
    getCustomTemplateFile,
    getCustomTemplateTransformationSnapshot,
    getDefaultCustomTemplate,
    initializeDefaultCustomTemplate,
    listCustomTemplates,
    migrateLegacyMetadata,
    saveCustomTemplate,
    setDefaultCustomTemplate,
  };
}

export const customTemplateStorage = createCustomTemplateStorage();
