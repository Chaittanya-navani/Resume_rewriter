import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, mock, test } from "node:test";
import PizZip from "pizzip";
import { createCustomTemplateStorage } from "../src/services/customTemplateStorage.js";

const temporaryDirectories = [];

afterEach(async () => {
  mock.restoreAll();
  syncBuiltinESMExports();
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true })
    )
  );
});

async function createContext() {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "resume-template-storage-")
  );
  temporaryDirectories.push(root);
  const storageDirectory = path.join(root, "storage", "custom-templates");
  const seedDirectory = path.join(root, "assets", "default-template");
  const initialTemplatePath = path.join(seedDirectory, "Resume_Template.docx");
  await fs.mkdir(seedDirectory, { recursive: true });
  await fs.writeFile(initialTemplatePath, createDocx());

  return {
    initialTemplatePath,
    root,
    storageDirectory,
    storage: createCustomTemplateStorage({
      storageDirectory,
      initialTemplatePath,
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

test("initializes the DOCX seed once with version-2 UUID metadata", async () => {
  const { storage, storageDirectory, initialTemplatePath } =
    await createContext();

  const first = await storage.initializeDefaultCustomTemplate();
  const second = await storage.initializeDefaultCustomTemplate();
  const catalog = await storage.getCustomTemplateCatalog();
  const defaultTemplate = await storage.getDefaultCustomTemplate();
  const metadata = JSON.parse(
    await fs.readFile(path.join(storageDirectory, "metadata.json"), "utf8")
  );

  assert.equal(first.status, "seeded");
  assert.equal(second.status, "existing");
  assert.match(first.template.id, /^[0-9a-f-]{36}$/i);
  assert.equal(metadata.version, 2);
  assert.equal(metadata.templates.length, 1);
  assert.equal(metadata.templates[0].seedKey, "initial-default-custom-template");
  assert.equal(catalog.defaultTemplateId, first.template.id);
  assert.equal(defaultTemplate.template.id, first.template.id);
  assert.deepEqual(defaultTemplate.fileBuffer, await fs.readFile(initialTemplatePath));
});

test("preserves an uploaded default after reinitialization and avoids duplicate seeds", async () => {
  const { storage, storageDirectory, initialTemplatePath } =
    await createContext();
  const seed = await storage.initializeDefaultCustomTemplate();
  const uploaded = await saveTemplate(storage, "Recruiter default");
  await storage.setDefaultCustomTemplate(uploaded.id);

  const restartedStorage = createCustomTemplateStorage({
    storageDirectory,
    initialTemplatePath,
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
  const { storage, storageDirectory } = await createContext();
  const first = await saveTemplate(storage, "Legacy default");
  const second = await saveTemplate(storage, "Legacy template", "pdf");
  const metadataFile = path.join(storageDirectory, "metadata.json");
  const metadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));
  const legacyTemplates = metadata.templates.map((template) => ({
    ...template,
    ...(template.id === first.id ? { isDefault: true } : {}),
  }));
  await fs.writeFile(metadataFile, JSON.stringify(legacyTemplates), "utf8");

  const catalog = await storage.getCustomTemplateCatalog();
  const migrated = JSON.parse(await fs.readFile(metadataFile, "utf8"));

  assert.equal(catalog.defaultTemplateId, first.id);
  assert.deepEqual(
    catalog.templates.map(({ id }) => id).sort(),
    [first.id, second.id].sort()
  );
  assert.equal(migrated.version, 2);
  assert.ok(migrated.templates.every(({ isDefault }) => isDefault === undefined));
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

test("metadata persistence failure removes the uploaded file and temporary metadata", async () => {
  const { storage, storageDirectory } = await createContext();
  await storage.getCustomTemplateCatalog();
  const metadataFile = path.join(storageDirectory, "metadata.json");
  const originalRename = fs.rename;
  mock.method(fs, "rename", async (source, destination, ...args) => {
    if (path.resolve(String(destination)) === metadataFile) {
      throw Object.assign(new Error("Metadata write failed"), { code: "EIO" });
    }
    return originalRename(source, destination, ...args);
  });
  syncBuiltinESMExports();

  await assert.rejects(saveTemplate(storage, "Do not orphan"), { code: "EIO" });
  const remainingFiles = await fs.readdir(storageDirectory);

  assert.deepEqual(remainingFiles, ["metadata.json"]);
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
