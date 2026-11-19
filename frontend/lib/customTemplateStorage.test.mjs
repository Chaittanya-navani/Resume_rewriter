import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, mock, test } from "node:test";
import { syncBuiltinESMExports } from "node:module";
import PizZip from "pizzip";

const originalWorkingDirectory = process.cwd();
const testDirectory = await fs.mkdtemp(
  path.join(os.tmpdir(), "custom-template-storage-")
);
process.chdir(testDirectory);

const {
  deleteCustomTemplate,
  getCustomTemplateStorageDirectory,
  getCustomTemplateCatalog,
  getCustomTemplateTransformationSnapshot,
  initializeDefaultCustomTemplate,
  listCustomTemplates,
  saveCustomTemplate,
  setDefaultCustomTemplate,
} = await import("../lib/customTemplateStorage.js");
const { register: registerInstrumentation } = await import(
  "../instrumentation.js"
);
const storageDirectory = path.join(
  testDirectory,
  "storage",
  "custom-templates"
);
const metadataFile = path.join(storageDirectory, "metadata.json");
const initialTemplatePath = path.join(
  testDirectory,
  "assets",
  "default-template",
  "Resume_Template.docx"
);

after(async () => {
  mock.restoreAll();
  syncBuiltinESMExports();
  process.chdir(originalWorkingDirectory);
  await fs.rm(testDirectory, { recursive: true, force: true });
});

beforeEach(async () => {
  mock.restoreAll();
  syncBuiltinESMExports();
  await fs.rm(storageDirectory, { recursive: true, force: true });
  await fs.rm(path.dirname(path.dirname(initialTemplatePath)), {
    recursive: true,
    force: true,
  });
  await fs.mkdir(storageDirectory, { recursive: true });
  await fs.writeFile(metadataFile, "[]\n", "utf8");
});

test("keeps local storage at the repository root and uses ephemeral Vercel storage", () => {
  assert.equal(
    getCustomTemplateStorageDirectory(path.join(testDirectory, "frontend")),
    path.join(testDirectory, "storage", "custom-templates")
  );
  assert.equal(
    getCustomTemplateStorageDirectory(testDirectory, true),
    path.join(os.tmpdir(), "resume-rewriter", "custom-templates")
  );
});

const createTemplate = async (name, fileType = "docx") =>
  saveCustomTemplate({
    name,
    originalFileName: `${name}.${fileType}`,
    fileBuffer: Buffer.from(`${name} template`),
    fileType,
  });

const createInitialDocx = async (fileName = "Resume_Template.docx") => {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("word/document.xml", "<w:document/>");
  const fileBuffer = zip.generate({ type: "nodebuffer" });
  const filePath = path.join(path.dirname(initialTemplatePath), fileName);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, fileBuffer);
  return fileBuffer;
};

const withConfiguredSeedFilename = async (fileName, operation) => {
  const previousFileName = process.env.INITIAL_DEFAULT_TEMPLATE_FILENAME;
  if (fileName === undefined) {
    delete process.env.INITIAL_DEFAULT_TEMPLATE_FILENAME;
  } else {
    process.env.INITIAL_DEFAULT_TEMPLATE_FILENAME = fileName;
  }

  try {
    return await operation();
  } finally {
    if (previousFileName === undefined) {
      delete process.env.INITIAL_DEFAULT_TEMPLATE_FILENAME;
    } else {
      process.env.INITIAL_DEFAULT_TEMPLATE_FILENAME = previousFileName;
    }
  }
};

test("deletes only the selected template file and metadata entry", async () => {
  const deletedTemplate = await createTemplate("Delete me");
  const remainingTemplate = await createTemplate("Keep me", "pdf");

  const result = await deleteCustomTemplate(deletedTemplate.id);

  assert.equal(result.id, deletedTemplate.id);
  await assert.rejects(
    fs.access(path.join(storageDirectory, deletedTemplate.storedFileName)),
    { code: "ENOENT" }
  );
  assert.equal(
    await fs.readFile(
      path.join(storageDirectory, remainingTemplate.storedFileName),
      "utf8"
    ),
    "Keep me template"
  );
  assert.deepEqual(
    (await listCustomTemplates()).map(({ id }) => id),
    [remainingTemplate.id]
  );
  const savedMetadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));
  assert.deepEqual(
    savedMetadata.templates.map(({ id }) => id),
    [remainingTemplate.id]
  );
});

test("returns null when the template does not exist", async () => {
  const result = await deleteCustomTemplate(
    "4a2bbcc5-5a11-4f29-bf69-87f23c0780d4"
  );

  assert.equal(result, null);
});

test("rejects built-in, malformed, and path-traversal IDs", async () => {
  for (const invalidId of [
    "1",
    "not-a-uuid",
    "../metadata.json",
    "00000000-0000-4000-8000-../../metadata.json",
  ]) {
    await assert.rejects(
      deleteCustomTemplate(invalidId),
      /Invalid custom template ID/
    );
  }
});

test("keeps metadata unchanged when the associated file is missing", async () => {
  const template = await createTemplate("Missing file");
  await fs.unlink(path.join(storageDirectory, template.storedFileName));

  await assert.rejects(deleteCustomTemplate(template.id), { code: "ENOENT" });
  assert.deepEqual(
    (await listCustomTemplates()).map(({ id }) => id),
    [template.id]
  );
});

test("restores the file and metadata when file deletion fails", async () => {
  const template = await createTemplate("Deletion failure");
  const originalUnlink = fs.unlink;
  mock.method(fs, "unlink", async (filePath, ...args) => {
    if (String(filePath).endsWith(".deleting")) {
      throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
    }
    return originalUnlink(filePath, ...args);
  });
  syncBuiltinESMExports();

  await assert.rejects(deleteCustomTemplate(template.id), { code: "EACCES" });
  assert.equal(
    await fs.readFile(
      path.join(storageDirectory, template.storedFileName),
      "utf8"
    ),
    "Deletion failure template"
  );
  assert.deepEqual(
    (await listCustomTemplates()).map(({ id }) => id),
    [template.id]
  );
});

test("restores the file when metadata persistence fails", async () => {
  const template = await createTemplate("Metadata failure");
  const originalRename = fs.rename;
  mock.method(fs, "rename", async (source, destination, ...args) => {
    if (path.resolve(destination) === metadataFile) {
      throw Object.assign(new Error("Metadata write failed"), { code: "EIO" });
    }
    return originalRename(source, destination, ...args);
  });
  syncBuiltinESMExports();

  await assert.rejects(deleteCustomTemplate(template.id), { code: "EIO" });
  assert.equal(
    await fs.readFile(
      path.join(storageDirectory, template.storedFileName),
      "utf8"
    ),
    "Metadata failure template"
  );
  assert.deepEqual(
    (await listCustomTemplates()).map(({ id }) => id),
    [template.id]
  );
});

test("seeds the initial DOCX as default only once", async () => {
  await fs.rm(storageDirectory, { recursive: true, force: true });
  const sourceBuffer = await createInitialDocx();

  const { firstResult, secondResult, catalog } =
    await withConfiguredSeedFilename(undefined, async () => {
      const firstResult = await initializeDefaultCustomTemplate();
      const secondResult = await initializeDefaultCustomTemplate();
      const catalog = await getCustomTemplateCatalog();
      return { firstResult, secondResult, catalog };
    });

  assert.equal(firstResult.status, "seeded");
  assert.equal(secondResult.status, "existing");
  assert.equal(catalog.defaultTemplateId, firstResult.template.id);
  assert.equal(catalog.templates.length, 1);
  assert.equal(
    JSON.parse(await fs.readFile(metadataFile, "utf8")).templates.filter(
      ({ seedKey }) => seedKey === "initial-default-custom-template"
    ).length,
    1
  );
  assert.equal(firstResult.template.originalFileName, "Resume_Template.docx");
  assert.equal(firstResult.template.name, "Resume Template");
  assert.deepEqual(
    await fs.readFile(
      path.join(storageDirectory, firstResult.template.storedFileName)
    ),
    sourceBuffer
  );
});

test("seeds the default when templates exist but no default is configured", async () => {
  const existingTemplate = await createTemplate("Existing template");
  await createInitialDocx();

  const result = await initializeDefaultCustomTemplate(initialTemplatePath);
  const catalog = await getCustomTemplateCatalog();

  assert.equal(result.status, "seeded");
  assert.equal(catalog.defaultTemplateId, result.template.id);
  assert.deepEqual(
    catalog.templates.map(({ id }) => id).sort(),
    [existingTemplate.id, result.template.id].sort()
  );
});

test("registers the seed without replacing an existing configured default", async () => {
  const configuredDefault = await createTemplate("Configured default");
  await setDefaultCustomTemplate(configuredDefault.id);
  await createInitialDocx();

  const result = await initializeDefaultCustomTemplate(initialTemplatePath);
  const catalog = await getCustomTemplateCatalog();

  assert.equal(result.status, "registered");
  assert.equal(result.template.seedKey, "initial-default-custom-template");
  assert.equal(catalog.defaultTemplateId, configuredDefault.id);
  assert.equal(catalog.templates.length, 2);
  assert.equal(
    JSON.parse(await fs.readFile(metadataFile, "utf8")).defaultTemplateId,
    configuredDefault.id
  );
  assert.equal(
    await fs.readFile(
      path.join(storageDirectory, configuredDefault.storedFileName),
      "utf8"
    ),
    "Configured default template"
  );
});

test("does not duplicate a registered seed when a default is changed and startup repeats", async () => {
  await createInitialDocx();
  const seeded = await initializeDefaultCustomTemplate(initialTemplatePath);
  const configuredDefault = await createTemplate("New configured default");
  await setDefaultCustomTemplate(configuredDefault.id);

  const result = await initializeDefaultCustomTemplate(initialTemplatePath);
  const catalog = await getCustomTemplateCatalog();
  const metadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));

  assert.equal(result.status, "existing");
  assert.equal(catalog.defaultTemplateId, configuredDefault.id);
  assert.equal(catalog.templates.length, 2);
  assert.equal(
    metadata.templates.filter(
      ({ seedKey }) => seedKey === "initial-default-custom-template"
    ).length,
    1
  );
  assert.ok(
    (
      await fs.readFile(
        path.join(storageDirectory, seeded.template.storedFileName)
      )
    ).length > 0
  );
});

test("uses a configured DOCX filename and reports it when missing", async () => {
  await withConfiguredSeedFilename("Missing_Configured_Seed.docx", async () => {
    const result = await initializeDefaultCustomTemplate();

    assert.deepEqual(result, {
      status: "asset-missing",
      assetPath: path.join(
        testDirectory,
        "assets",
        "default-template",
        "Missing_Configured_Seed.docx"
      ),
      fileName: "Missing_Configured_Seed.docx",
    });
  });
});

test("startup warning names the configured DOCX and its expected path", async () => {
  const previousRuntime = process.env.NEXT_RUNTIME;
  const originalWarn = console.warn;
  const warnings = [];
  process.env.NEXT_RUNTIME = "nodejs";
  console.warn = (...messages) => warnings.push(messages.join(" "));

  try {
    await withConfiguredSeedFilename(
      "Missing_Configured_Seed.docx",
      () => registerInstrumentation()
    );
  } finally {
    console.warn = originalWarn;
    if (previousRuntime === undefined) {
      delete process.env.NEXT_RUNTIME;
    } else {
      process.env.NEXT_RUNTIME = previousRuntime;
    }
  }

  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes("Missing_Configured_Seed.docx"));
  assert.ok(
    warnings[0].includes(
      path.join(
        testDirectory,
        "assets",
        "default-template",
        "Missing_Configured_Seed.docx"
      )
    )
  );
});

test("keeps API startup available when the deployment filesystem is read-only", async () => {
  const previousRuntime = process.env.NEXT_RUNTIME;
  const originalError = console.error;
  const errors = [];
  process.env.NEXT_RUNTIME = "nodejs";
  console.error = (...messages) => errors.push(messages);
  mock.method(fs, "mkdir", async () => {
    const error = new Error("Read-only file system");
    error.code = "EROFS";
    throw error;
  });
  syncBuiltinESMExports();

  try {
    await registerInstrumentation();
  } finally {
    console.error = originalError;
    if (previousRuntime === undefined) {
      delete process.env.NEXT_RUNTIME;
    } else {
      process.env.NEXT_RUNTIME = previousRuntime;
    }
  }

  assert.equal(errors.length, 1);
  assert.match(errors[0][0], /not writable/);
  assert.equal(errors[0][1].code, "EROFS");
});

test("registers the configured DOCX filename as the saved template name", async () => {
  await withConfiguredSeedFilename("Configured_Seed.docx", async () => {
    await createInitialDocx("Configured_Seed.docx");
    const result = await initializeDefaultCustomTemplate();

    assert.equal(result.status, "seeded");
    assert.equal(result.template.originalFileName, "Configured_Seed.docx");
    assert.equal(result.template.name, "Configured Seed");
  });
});

test("recognizes the legacy seed key and does not create a duplicate", async () => {
  await createInitialDocx();
  const seeded = await initializeDefaultCustomTemplate(initialTemplatePath);
  const metadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));
  metadata.templates[0].seedKey = "resume-1-navy-sidebar";
  await fs.writeFile(metadataFile, JSON.stringify(metadata), "utf8");

  const result = await initializeDefaultCustomTemplate(initialTemplatePath);
  const updatedMetadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));

  assert.equal(result.status, "existing");
  assert.equal(updatedMetadata.templates.length, 1);
  assert.equal(updatedMetadata.templates[0].id, seeded.template.id);
});

test("preserves unrelated metadata while registering the seed", async () => {
  const configuredDefault = await createTemplate("Configured default");
  await setDefaultCustomTemplate(configuredDefault.id);
  const metadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));
  metadata.applicationSettings = { retention: "keep" };
  await fs.writeFile(metadataFile, JSON.stringify(metadata), "utf8");
  await createInitialDocx();

  await initializeDefaultCustomTemplate(initialTemplatePath);
  const updatedMetadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));

  assert.deepEqual(updatedMetadata.applicationSettings, {
    retention: "keep",
  });
  assert.equal(updatedMetadata.defaultTemplateId, configuredDefault.id);
  assert.ok(
    updatedMetadata.templates.some(({ id }) => id === configuredDefault.id)
  );
});

test("does not register an invalid template when the seed asset is missing", async () => {
  const configuredDefault = await createTemplate("Configured default");
  await setDefaultCustomTemplate(configuredDefault.id);

  const result = await withConfiguredSeedFilename(
    undefined,
    () => initializeDefaultCustomTemplate()
  );
  const catalog = await getCustomTemplateCatalog();

  assert.deepEqual(result, {
    status: "asset-missing",
    assetPath: initialTemplatePath,
    fileName: "Resume_Template.docx",
  });
  assert.equal(catalog.defaultTemplateId, configuredDefault.id);
  assert.deepEqual(
    catalog.templates.map(({ id }) => id),
    [configuredDefault.id]
  );
});

test("migrates legacy array metadata without losing templates", async () => {
  const firstTemplate = await createTemplate("Legacy default");
  const secondTemplate = await createTemplate("Legacy template", "pdf");
  const currentMetadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));
  const legacyTemplates = currentMetadata.templates.map((template) => ({
    ...template,
    ...(template.id === firstTemplate.id ? { isDefault: true } : {}),
  }));
  await fs.writeFile(metadataFile, JSON.stringify(legacyTemplates), "utf8");

  const catalog = await getCustomTemplateCatalog();
  const migratedMetadata = JSON.parse(await fs.readFile(metadataFile, "utf8"));

  assert.deepEqual(
    catalog.templates.map(({ id }) => id).sort(),
    [firstTemplate.id, secondTemplate.id].sort()
  );
  assert.equal(catalog.defaultTemplateId, firstTemplate.id);
  assert.equal(migratedMetadata.version, 2);
  assert.equal(migratedMetadata.defaultTemplateId, firstTemplate.id);
  assert.ok(migratedMetadata.templates.every(({ isDefault }) => isDefault === undefined));
});

test("setting a template as default replaces the previous default", async () => {
  const firstTemplate = await createTemplate("First default");
  const secondTemplate = await createTemplate("Second default");
  await setDefaultCustomTemplate(firstTemplate.id);

  const selectedTemplate = await setDefaultCustomTemplate(secondTemplate.id);
  const catalog = await getCustomTemplateCatalog();

  assert.equal(selectedTemplate.id, secondTemplate.id);
  assert.equal(catalog.defaultTemplateId, secondTemplate.id);
  assert.equal(
    JSON.parse(await fs.readFile(metadataFile, "utf8")).defaultTemplateId,
    secondTemplate.id
  );
});

test("transformation snapshot loads selected and default files together", async () => {
  const selected = await createTemplate("Selected");
  const configuredDefault = await createTemplate("Configured default");
  await setDefaultCustomTemplate(configuredDefault.id);

  const snapshot = await getCustomTemplateTransformationSnapshot(selected.id);

  assert.equal(snapshot.selected.template.id, selected.id);
  assert.equal(snapshot.selected.fileBuffer.toString(), "Selected template");
  assert.equal(snapshot.default.template.id, configuredDefault.id);
  assert.equal(
    snapshot.default.fileBuffer.toString(),
    "Configured default template"
  );
});

test("rejects malformed or unknown IDs when setting the default", async () => {
  await assert.rejects(setDefaultCustomTemplate("../metadata.json"), {
    message: "Invalid custom template ID",
  });
  assert.equal(
    await setDefaultCustomTemplate("4a2bbcc5-5a11-4f29-bf69-87f23c0780d4"),
    null
  );
  assert.equal((await getCustomTemplateCatalog()).defaultTemplateId, null);
});

test("prevents deleting the default and permits deleting a non-default", async () => {
  const defaultTemplate = await createTemplate("Protected default");
  const deletableTemplate = await createTemplate("Deletable template");
  await setDefaultCustomTemplate(defaultTemplate.id);

  await assert.rejects(deleteCustomTemplate(defaultTemplate.id), {
    code: "DEFAULT_TEMPLATE_CANNOT_DELETE",
  });
  assert.ok(
    await fs.readFile(
      path.join(storageDirectory, defaultTemplate.storedFileName)
    )
  );
  assert.equal((await deleteCustomTemplate(deletableTemplate.id)).id, deletableTemplate.id);
  assert.equal(
    (await getCustomTemplateCatalog()).defaultTemplateId,
    defaultTemplate.id
  );
});
