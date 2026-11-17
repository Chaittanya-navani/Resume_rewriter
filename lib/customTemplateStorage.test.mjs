import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, mock, test } from "node:test";
import { syncBuiltinESMExports } from "node:module";

const originalWorkingDirectory = process.cwd();
const testDirectory = await fs.mkdtemp(
  path.join(os.tmpdir(), "custom-template-storage-")
);
process.chdir(testDirectory);

const {
  deleteCustomTemplate,
  listCustomTemplates,
  saveCustomTemplate,
} = await import("../lib/customTemplateStorage.js");
const storageDirectory = path.join(
  testDirectory,
  "storage",
  "custom-templates"
);
const metadataFile = path.join(storageDirectory, "metadata.json");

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
  await fs.mkdir(storageDirectory, { recursive: true });
  await fs.writeFile(metadataFile, "[]\n", "utf8");
});

const createTemplate = async (name, fileType = "docx") =>
  saveCustomTemplate({
    name,
    originalFileName: `${name}.${fileType}`,
    fileBuffer: Buffer.from(`${name} template`),
    fileType,
  });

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
    savedMetadata.map(({ id }) => id),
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
