import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import PizZip from "pizzip";
import { createCustomTemplateStorage } from "../src/services/customTemplateStorage.js";
import { createMockCustomTemplateModels } from "./helpers/mockCustomTemplateModels.js";

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true })
    )
  );
});

async function createContext({ storageOptions = {} } = {}) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "resume-template-storage-")
  );
  temporaryDirectories.push(root);
  const storageDirectory = path.join(root, "storage", "custom-templates");
  const seedDirectory = path.join(root, "assets", "default-template");
  const initialTemplatePath = path.join(seedDirectory, "Resume_Template.docx");
  await fs.mkdir(storageDirectory, { recursive: true });
  await fs.mkdir(seedDirectory, { recursive: true });
  await fs.writeFile(initialTemplatePath, createDocx());
  const models = createMockCustomTemplateModels();

  return {
    initialTemplatePath,
    models,
    root,
    storageDirectory,
    storage: createCustomTemplateStorage({
      storageDirectory,
      initialTemplatePath,
      TemplateModel: models.TemplateModel,
      StateModel: models.StateModel,
      ...storageOptions,
    }),
  };
}

function createDocx() {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("word/document.xml", "<w:document/>");
  return zip.generate({ type: "nodebuffer" });
}

const createPdf = () => Buffer.from("%PDF-1.7\nTemplate fixture\n");

async function saveTemplate(storage, name, fileType = "docx") {
  return storage.saveCustomTemplate({
    name,
    originalFileName: `${name}.${fileType}`,
    fileBuffer: fileType === "pdf" ? createPdf() : createDocx(),
    fileType,
  });
}

test("initializes the DOCX seed once with MongoDB metadata", async () => {
  const { storage, storageDirectory, initialTemplatePath, models } =
    await createContext();

  const first = await storage.initializeDefaultCustomTemplate();
  const second = await storage.initializeDefaultCustomTemplate();
  const catalog = await storage.getCustomTemplateCatalog();
  const defaultTemplate = await storage.getDefaultCustomTemplate();

  assert.equal(first.status, "seeded");
  assert.equal(second.status, "existing");
  assert.match(first.template.id, /^[0-9a-f-]{36}$/i);
  assert.equal(models.TemplateModel.records.size, 1);
  assert.equal(
    [...models.TemplateModel.records.values()][0].seedKey,
    "initial-default-custom-template"
  );
  await assert.rejects(
    fs.access(path.join(storageDirectory, "metadata.json")),
    { code: "ENOENT" }
  );
  assert.equal(catalog.defaultTemplateId, first.template.id);
  assert.equal(defaultTemplate.template.id, first.template.id);
  assert.deepEqual(defaultTemplate.fileBuffer, await fs.readFile(initialTemplatePath));
});

test("reports healthy storage when the directory and configured default are valid", async () => {
  const { storage } = await createContext();
  await storage.initializeDefaultCustomTemplate();

  assert.equal(await storage.checkStorageHealth(), true);
});

test("reports unhealthy storage when the configured directory is missing", async () => {
  const { storage, storageDirectory } = await createContext();
  await storage.initializeDefaultCustomTemplate();
  await fs.rm(storageDirectory, { recursive: true });

  assert.equal(await storage.checkStorageHealth(), false);
});

test("reports unhealthy storage when the directory is inaccessible", async () => {
  const { initialTemplatePath, models, storageDirectory } =
    await createContext();
  const storage = createCustomTemplateStorage({
    storageDirectory,
    initialTemplatePath,
    TemplateModel: models.TemplateModel,
    StateModel: models.StateModel,
    accessPath: async (target, mode) => {
      if (target === storageDirectory) {
        throw Object.assign(new Error("Access denied"), { code: "EACCES" });
      }
      return fs.access(target, mode);
    },
  });
  await storage.initializeDefaultCustomTemplate();

  assert.equal(await storage.checkStorageHealth(), false);
});

test("reports unhealthy storage and invalid initialization when the default file is missing", async () => {
  const { storage, storageDirectory } = await createContext();
  const initialized = await storage.initializeDefaultCustomTemplate();
  await fs.unlink(
    path.join(storageDirectory, initialized.template.storedFileName)
  );

  assert.equal(await storage.checkStorageHealth(), false);
  assert.deepEqual(await storage.initializeDefaultCustomTemplate(), {
    status: "invalid-default",
    defaultTemplateId: initialized.template.id,
  });
});

test("allows no configured default when the initial seed asset is absent", async () => {
  const { models, root, storageDirectory } = await createContext();
  const storage = createCustomTemplateStorage({
    storageDirectory,
    initialTemplatePath: path.join(root, "missing-seed.docx"),
    TemplateModel: models.TemplateModel,
    StateModel: models.StateModel,
  });

  assert.equal(
    (await storage.initializeDefaultCustomTemplate()).status,
    "asset-missing"
  );
  assert.equal(await storage.checkStorageHealth(), true);
});

test("keeps checking for a legacy file until one is available", async () => {
  const { models, storage } = await createContext();

  assert.deepEqual(await storage.migrateLegacyMetadata(), {
    status: "no-legacy-file",
    importedCount: 0,
  });
  assert.equal(
    models.StateModel.states.get("custom-template-master")
      .legacyMetadataMigratedAt,
    null
  );
});

test("preserves an uploaded default after reinitialization and avoids duplicate seeds", async () => {
  const { models, storage, storageDirectory, initialTemplatePath } =
    await createContext();
  const seed = await storage.initializeDefaultCustomTemplate();
  const uploaded = await saveTemplate(storage, "Recruiter default");
  await storage.setDefaultCustomTemplate(uploaded.id);

  const restartedStorage = createCustomTemplateStorage({
    storageDirectory,
    initialTemplatePath,
    TemplateModel: models.TemplateModel,
    StateModel: models.StateModel,
  });
  const result = await restartedStorage.initializeDefaultCustomTemplate();
  const catalog = await restartedStorage.getCustomTemplateCatalog();

  assert.equal(result.status, "existing");
  assert.equal(catalog.defaultTemplateId, uploaded.id);
  assert.equal(catalog.templates.length, 2);
  assert.equal(
    catalog.templates.filter(({ seedKey }) => seedKey === "initial-default-custom-template")
      .length,
    1
  );
  assert.equal(seed.template.seedKey, "initial-default-custom-template");
});

test("registers the seed without replacing a preconfigured default", async () => {
  const { storage } = await createContext();
  const uploaded = await saveTemplate(storage, "Existing default");
  await storage.setDefaultCustomTemplate(uploaded.id);

  const result = await storage.initializeDefaultCustomTemplate();
  const catalog = await storage.getCustomTemplateCatalog();

  assert.equal(result.status, "registered");
  assert.equal(catalog.defaultTemplateId, uploaded.id);
  assert.equal(catalog.templates.length, 2);
});

test("setting a default validates the file and keeps exactly one default", async () => {
  const { storage, storageDirectory } = await createContext();
  const initial = await storage.initializeDefaultCustomTemplate();
  const first = await saveTemplate(storage, "First choice");
  const second = await saveTemplate(storage, "Second choice", "pdf");

  await storage.setDefaultCustomTemplate(first.id);
  await storage.setDefaultCustomTemplate(second.id);
  const catalog = await storage.getCustomTemplateCatalog();

  assert.equal(catalog.defaultTemplateId, second.id);
  assert.equal(
    catalog.templates.filter(({ id }) => id === catalog.defaultTemplateId)
      .length,
    1
  );
  await storage.setDefaultCustomTemplate(first.id);

  await fs.writeFile(
    path.join(storageDirectory, second.storedFileName),
    Buffer.from("corrupted PDF")
  );
  await assert.rejects(storage.setDefaultCustomTemplate(second.id), {
    code: "CUSTOM_TEMPLATE_UNUSABLE",
  });
  assert.equal(
    (await storage.getCustomTemplateCatalog()).defaultTemplateId,
    first.id
  );
  assert.notEqual(initial.template.id, second.id);
});

test("migrates legacy array metadata without changing template IDs", async () => {
  const {
    initialTemplatePath,
    models,
    storage,
    storageDirectory,
  } = await createContext();
  const firstId = "11111111-1111-4111-8111-111111111111";
  const secondId = "22222222-2222-4222-8222-222222222222";
  const first = {
    id: firstId,
    name: "Legacy default",
    originalFileName: "legacy.docx",
    fileType: "docx",
    storedFileName: `${firstId}.docx`,
    storedPath: `storage/custom-templates/${firstId}.docx`,
    uploadedAt: "2025-01-01T00:00:00.000Z",
    isDefault: true,
  };
  const second = {
    id: secondId,
    name: "Legacy template",
    originalFileName: "legacy.pdf",
    fileType: "pdf",
    storedFileName: `${secondId}.pdf`,
    storedPath: `storage/custom-templates/${secondId}.pdf`,
    uploadedAt: "2025-01-02T00:00:00.000Z",
    description: "Preserved legacy description",
  };
  const legacyDocxBuffer = createDocx();
  await fs.writeFile(
    path.join(storageDirectory, first.storedFileName),
    legacyDocxBuffer
  );
  await fs.writeFile(
    path.join(storageDirectory, second.storedFileName),
    createPdf()
  );
  const legacyTemplates = [first, second];
  const metadataFile = path.join(storageDirectory, "metadata.json");
  const originalMetadata = `${JSON.stringify(legacyTemplates, null, 2)}\n`;
  await fs.writeFile(metadataFile, originalMetadata, "utf8");

  const migration = await storage.migrateLegacyMetadata();
  const catalog = await storage.getCustomTemplateCatalog();
  const migratedSecond = models.TemplateModel.records.get(secondId);
  const firstFile = await storage.getCustomTemplateFile(firstId);
  const restartedStorage = createCustomTemplateStorage({
    storageDirectory,
    initialTemplatePath,
    TemplateModel: models.TemplateModel,
    StateModel: models.StateModel,
  });
  const repeatedMigration = await restartedStorage.migrateLegacyMetadata();

  assert.deepEqual(migration, { status: "migrated", importedCount: 2 });
  assert.deepEqual(repeatedMigration, { status: "already-migrated" });
  assert.equal(catalog.defaultTemplateId, firstId);
  assert.deepEqual(
    catalog.templates.map(({ id }) => id).sort(),
    [firstId, secondId].sort()
  );
  assert.equal(migratedSecond.description, "Preserved legacy description");
  assert.deepEqual(firstFile.fileBuffer, legacyDocxBuffer);
  assert.equal(await fs.readFile(metadataFile, "utf8"), originalMetadata);
  assert.equal(models.TemplateModel.records.size, 2);
});

test("imports missing records without overwriting existing Mongo metadata or default", async () => {
  const { models, storage, storageDirectory } = await createContext();
  const existingId = "33333333-3333-4333-8333-333333333333";
  const missingId = "44444444-4444-4444-8444-444444444444";
  const existingMongoRecord = {
    id: existingId,
    name: "Mongo name",
    originalFileName: "mongo.docx",
    fileType: "docx",
    storedFileName: `${existingId}.docx`,
    storedPath: `storage/custom-templates/${existingId}.docx`,
    uploadedAt: new Date("2025-02-01T00:00:00.000Z"),
  };
  await models.TemplateModel.create(existingMongoRecord);
  models.StateModel.states.set("custom-template-master", {
    _id: "custom-template-master",
    defaultTemplateId: existingId,
    legacyMetadataMigratedAt: null,
  });

  const legacyRecords = [
    {
      ...existingMongoRecord,
      name: "Legacy name must not replace Mongo",
      uploadedAt: "2025-01-01T00:00:00.000Z",
    },
    {
      id: missingId,
      name: "Imported missing record",
      originalFileName: "missing.pdf",
      fileType: "pdf",
      storedFileName: `${missingId}.pdf`,
      storedPath: `storage/custom-templates/${missingId}.pdf`,
      uploadedAt: "2025-01-02T00:00:00.000Z",
    },
  ];
  await fs.writeFile(
    path.join(storageDirectory, "metadata.json"),
    JSON.stringify({
      version: 2,
      templates: legacyRecords,
      defaultTemplateId: missingId,
    })
  );

  await storage.migrateLegacyMetadata();

  assert.equal(models.TemplateModel.records.size, 2);
  assert.equal(models.TemplateModel.records.get(existingId).name, "Mongo name");
  assert.equal(
    models.TemplateModel.records.get(missingId).name,
    "Imported missing record"
  );
  assert.equal(
    models.StateModel.states.get("custom-template-master").defaultTemplateId,
    existingId
  );
});

test("reports corrupt legacy metadata and leaves it and migration state untouched", async () => {
  const { models, storage, storageDirectory } = await createContext();
  const metadataFile = path.join(storageDirectory, "metadata.json");
  const corruptContents = "{not valid json";
  await fs.writeFile(metadataFile, corruptContents);

  await assert.rejects(
    storage.migrateLegacyMetadata(),
    /Unable to migrate existing custom-template metadata: Legacy custom-template metadata is not valid JSON/
  );

  assert.equal(await fs.readFile(metadataFile, "utf8"), corruptContents);
  assert.equal(
    models.StateModel.states.get("custom-template-master")
      .legacyMetadataMigratedAt,
    null
  );
});

test("does not mark a failed MongoDB import complete", async () => {
  const { models, storage, storageDirectory } = await createContext();
  const templateId = "66666666-6666-4666-8666-666666666666";
  const legacyMetadata = {
    version: 2,
    templates: [
      {
        id: templateId,
        name: "Migration failure",
        originalFileName: "migration.docx",
        fileType: "docx",
        storedFileName: `${templateId}.docx`,
        storedPath: `storage/custom-templates/${templateId}.docx`,
        uploadedAt: "2025-03-01T00:00:00.000Z",
      },
    ],
    defaultTemplateId: templateId,
  };
  const metadataContents = JSON.stringify(legacyMetadata);
  const metadataFile = path.join(storageDirectory, "metadata.json");
  await fs.writeFile(metadataFile, metadataContents);
  models.TemplateModel.updateOne = async () => {
    throw new Error("database failure");
  };

  await assert.rejects(
    storage.migrateLegacyMetadata(),
    /Unable to migrate existing custom-template metadata/
  );
  assert.equal(await fs.readFile(metadataFile, "utf8"), metadataContents);
  assert.equal(
    models.StateModel.states.get("custom-template-master")
      .legacyMetadataMigratedAt,
    null
  );
});

test("rejects duplicate template IDs and removes the failed upload file", async () => {
  const { models, storageDirectory } = await createContext();
  const duplicateId = "55555555-5555-4555-8555-555555555555";
  const storage = createCustomTemplateStorage({
    storageDirectory,
    TemplateModel: models.TemplateModel,
    StateModel: models.StateModel,
    generateId: () => duplicateId,
  });
  const first = await saveTemplate(storage, "First duplicate ID");

  await assert.rejects(
    storage.saveCustomTemplate({
      name: "Conflicting duplicate ID",
      originalFileName: "conflict.pdf",
      fileBuffer: createPdf(),
      fileType: "pdf",
    }),
    { code: 11000 }
  );

  assert.equal(models.TemplateModel.records.size, 1);
  assert.equal(models.TemplateModel.records.has(first.id), true);
  assert.deepEqual(await fs.readdir(storageDirectory), [
    `${duplicateId}.docx`,
  ]);
});

test("serializes concurrent default changes through one atomic state pointer", async () => {
  const { initialTemplatePath, models, storage, storageDirectory } =
    await createContext();
  await storage.initializeDefaultCustomTemplate();
  const first = await saveTemplate(storage, "First concurrent default");
  const second = await saveTemplate(storage, "Second concurrent default");
  const independentStorage = createCustomTemplateStorage({
    storageDirectory,
    initialTemplatePath,
    TemplateModel: models.TemplateModel,
    StateModel: models.StateModel,
  });

  await Promise.all([
    storage.setDefaultCustomTemplate(first.id),
    independentStorage.setDefaultCustomTemplate(second.id),
  ]);
  const catalog = await storage.getCustomTemplateCatalog();
  const state = models.StateModel.states.get("custom-template-master");

  assert.ok([first.id, second.id].includes(state.defaultTemplateId));
  assert.equal(catalog.defaultTemplateId, state.defaultTemplateId);
  assert.ok(
    [...models.TemplateModel.records.values()].every(
      (template) => template.isDefault === undefined
    )
  );
});

test("missing and invalid template IDs do not return records", async () => {
  const { storage } = await createContext();

  assert.equal(await storage.getCustomTemplateFile("invalid"), null);
  assert.equal(
    await storage.getCustomTemplateFile(
      "77777777-7777-4777-8777-777777777777"
    ),
    null
  );
  await assert.rejects(
    storage.setDefaultCustomTemplate("invalid"),
    /Invalid custom template ID/
  );
});

test("missing template files are absent from retrieval and invalidate the catalog default", async () => {
  const { storage, storageDirectory } = await createContext();
  const template = await storage.initializeDefaultCustomTemplate();
  await fs.unlink(
    path.join(storageDirectory, template.template.storedFileName)
  );

  assert.equal(
    await storage.getCustomTemplateFile(template.template.id),
    null
  );
  assert.equal(
    (await storage.getCustomTemplateCatalog()).defaultTemplateId,
    null
  );
});

test("MongoDB metadata failure removes the newly uploaded file", async () => {
  const { models, storage, storageDirectory } = await createContext();
  await storage.getCustomTemplateCatalog();
  models.TemplateModel.create = async () => {
    throw Object.assign(new Error("Metadata write failed"), { code: "EIO" });
  };

  await assert.rejects(saveTemplate(storage, "Do not orphan"), { code: "EIO" });
  const remainingFiles = await fs.readdir(storageDirectory);

  assert.deepEqual(remainingFiles, []);
  assert.deepEqual(
    (await storage.getCustomTemplateCatalog()).templates,
    []
  );
});

test("serializes concurrent metadata writes without dropping templates", async () => {
  const { storage } = await createContext();
  const templates = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      saveTemplate(storage, `Concurrent ${index}`)
    )
  );
  const catalog = await storage.getCustomTemplateCatalog();

  assert.equal(catalog.templates.length, templates.length);
  assert.deepEqual(
    catalog.templates.map(({ id }) => id).sort(),
    templates.map(({ id }) => id).sort()
  );
});

test("rejects deletion of the configured default and deletes a non-default", async () => {
  const { storage } = await createContext();
  const defaultTemplate = await storage.initializeDefaultCustomTemplate();
  const otherTemplate = await saveTemplate(storage, "Non-default");

  await assert.rejects(
    storage.deleteCustomTemplate(defaultTemplate.template.id),
    { code: "DEFAULT_TEMPLATE_CANNOT_DELETE" }
  );
  assert.equal((await storage.deleteCustomTemplate(otherTemplate.id)).id, otherTemplate.id);
  assert.equal(
    (await storage.getCustomTemplateCatalog()).defaultTemplateId,
    defaultTemplate.template.id
  );
});
