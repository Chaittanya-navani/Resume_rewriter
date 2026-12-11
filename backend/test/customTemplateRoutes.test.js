import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import PizZip from "pizzip";
import { createApp } from "../src/app.js";
import { createCustomTemplateStorage } from "../src/services/customTemplateStorage.js";
import { createAccessToken } from "../src/utils/auth.js";
import { createMockUserModel } from "./helpers/mockUserModel.js";
import { createMockCustomTemplateModels } from "./helpers/mockCustomTemplateModels.js";

const mockEmail = "templates-test@example.com";
const mockSecret = "mock-only-template-signing-secret";
const userModel = createMockUserModel([
  {
    _id: "template-test-user",
    email: mockEmail,
    passwordHash: "unused-test-hash",
    role: "admin",
    isActive: true,
  },
]);
const FILE_LIMIT = 5 * 1024 * 1024;
let rootDirectory;
let storageDirectory;
let seedPath;
let storage;
let templateModels;
let server;
let baseUrl;

const token = () => createAccessToken(mockEmail, mockSecret);
const authorizationHeaders = () => ({
  Authorization: `Bearer ${token()}`,
});

function createDocx() {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("word/document.xml", "<w:document/>");
  return zip.generate({ type: "nodebuffer" });
}

async function uploadTemplate({
  name = "Uploaded template",
  fileName = "template.docx",
  mimeType =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  fileBuffer = createDocx(),
  auth = true,
} = {}) {
  const form = new FormData();
  form.append("name", name);
  form.append("file", new Blob([fileBuffer], { type: mimeType }), fileName);
  const headers = auth ? authorizationHeaders() : {};

  return fetch(`${baseUrl}/api/custom-templates`, {
    method: "POST",
    headers,
    body: form,
  });
}

async function readJson(response) {
  return response.json();
}

describe("custom template API", () => {
  before(async () => {
    process.env.JWT_SECRET = mockSecret;

    rootDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "resume-template-api-")
    );
    storageDirectory = path.join(rootDirectory, "storage", "custom-templates");
    seedPath = path.join(
      rootDirectory,
      "assets",
      "default-template",
      "Resume_Template.docx"
    );
    templateModels = createMockCustomTemplateModels();
    storage = createCustomTemplateStorage({
      storageDirectory,
      initialTemplatePath: seedPath,
      TemplateModel: templateModels.TemplateModel,
      StateModel: templateModels.StateModel,
    });

    server = createApp({ templateStorage: storage, UserModel: userModel }).listen(
      0,
      "127.0.0.1"
    );
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(async () => {
    await fs.rm(storageDirectory, { recursive: true, force: true });
    await fs.mkdir(path.dirname(seedPath), { recursive: true });
    await fs.writeFile(seedPath, createDocx());
    templateModels.TemplateModel.records.clear();
    templateModels.StateModel.states.clear();
    await storage.initializeDefaultCustomTemplate();
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    if (rootDirectory) {
      await fs.rm(rootDirectory, { recursive: true, force: true });
    }
    delete process.env.JWT_SECRET;
  });

  test("uploads a valid DOCX with a generated storage filename", async () => {
    const fileBuffer = createDocx();
    const response = await uploadTemplate({
      name: "DOCX template",
      fileName: "candidate-provided.docx",
      fileBuffer,
    });
    const body = await readJson(response);

    assert.equal(response.status, 201);
    assert.equal(body.template.name, "DOCX template");
    assert.equal(body.template.originalFileName, "candidate-provided.docx");
    assert.match(body.template.id, /^[0-9a-f-]{36}$/i);
    assert.equal(body.template.storedFileName, `${body.template.id}.docx`);
    assert.deepEqual(
      await fs.readFile(path.join(storageDirectory, body.template.storedFileName)),
      fileBuffer
    );
  });

  test("uploads a valid PDF", async () => {
    const fileBuffer = Buffer.from("%PDF-1.7\nPDF fixture\n");
    const response = await uploadTemplate({
      name: "PDF template",
      fileName: "template.pdf",
      mimeType: "application/pdf",
      fileBuffer,
    });
    const body = await readJson(response);

    assert.equal(response.status, 201);
    assert.equal(body.template.fileType, "pdf");
    assert.equal(body.template.storedFileName, `${body.template.id}.pdf`);
    assert.deepEqual(
      await fs.readFile(path.join(storageDirectory, body.template.storedFileName)),
      fileBuffer
    );
  });

  test("rejects unsupported extensions and invalid DOCX content", async () => {
    const unsupported = await uploadTemplate({
      fileName: "template.txt",
      mimeType: "text/plain",
      fileBuffer: Buffer.from("not a supported template"),
    });
    const mismatchedMime = await uploadTemplate({
      fileName: "template.pdf",
      mimeType: "text/plain",
      fileBuffer: Buffer.from("%PDF-1.7\n"),
    });
    const invalidDocx = await uploadTemplate({
      fileName: "invalid.docx",
      fileBuffer: Buffer.from("not a zip archive"),
    });
    const invalidPdf = await uploadTemplate({
      fileName: "invalid.pdf",
      mimeType: "application/pdf",
      fileBuffer: Buffer.from("not a PDF"),
    });

    assert.equal(unsupported.status, 415);
    assert.equal(mismatchedMime.status, 415);
    assert.equal(invalidDocx.status, 400);
    assert.equal(invalidPdf.status, 400);
    assert.equal(
      (await readJson(unsupported)).error,
      "Template file must be a valid DOCX or PDF document"
    );
  });

  test("rejects files larger than 5 MiB", async () => {
    const response = await uploadTemplate({
      fileBuffer: Buffer.alloc(FILE_LIMIT + 1, 0x41),
    });

    assert.equal(response.status, 413);
    assert.equal(
      (await readJson(response)).error,
      "Template file exceeds the 5 MB limit"
    );
  });

  test("requires authentication for template management", async () => {
    const response = await fetch(`${baseUrl}/api/custom-templates`);

    assert.equal(response.status, 401);
    assert.deepEqual(await readJson(response), {
      error: "Authorization header with Bearer token is required",
    });
  });

  test("lists catalog entries with one default template", async () => {
    const response = await fetch(`${baseUrl}/api/custom-templates`, {
      headers: authorizationHeaders(),
    });
    const catalog = await readJson(response);

    assert.equal(response.status, 200);
    assert.equal(catalog.templates.length, 1);
    assert.equal(catalog.defaultTemplateId, catalog.templates[0].id);
    assert.equal(catalog.templates[0].isDefault, true);
  });

  test("retrieves original file bytes with download headers", async () => {
    const fileBuffer = createDocx();
    const upload = await uploadTemplate({ fileBuffer });
    const { template } = await readJson(upload);
    const response = await fetch(
      `${baseUrl}/api/custom-templates/${template.id}`,
      { headers: authorizationHeaders() }
    );

    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    assert.equal(
      response.headers.get("content-disposition"),
      `attachment; filename="${template.storedFileName}"`
    );
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fileBuffer);
  });

  test("rejects path-like template IDs and sanitizes uploaded filenames", async () => {
    const upload = await uploadTemplate({
      fileName: "..\\..\\outside.docx",
    });
    const { template } = await readJson(upload);
    const invalidId = await fetch(
      `${baseUrl}/api/custom-templates/%2e%2e%2fmetadata.json`,
      { headers: authorizationHeaders() }
    );

    assert.equal(upload.status, 201);
    assert.equal(template.originalFileName, "outside.docx");
    assert.equal(template.storedFileName, `${template.id}.docx`);
    assert.equal(invalidId.status, 400);
  });

  test("deletes a non-default template", async () => {
    const upload = await uploadTemplate();
    const { template } = await readJson(upload);
    const response = await fetch(
      `${baseUrl}/api/custom-templates/${template.id}`,
      { method: "DELETE", headers: authorizationHeaders() }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await readJson(response), {
      message: "Custom template deleted successfully",
      template: { id: template.id, name: template.name },
    });
    assert.equal(
      await storage.getCustomTemplateFile(template.id),
      null
    );
  });

  test("rejects deletion of the configured default", async () => {
    const catalog = await storage.getCustomTemplateCatalog();
    const response = await fetch(
      `${baseUrl}/api/custom-templates/${catalog.defaultTemplateId}`,
      { method: "DELETE", headers: authorizationHeaders() }
    );

    assert.equal(response.status, 409);
    assert.match((await readJson(response)).error, /Set another custom template/);
  });

  test("sets a usable template as the only default", async () => {
    const upload = await uploadTemplate({ name: "New default" });
    const { template } = await readJson(upload);
    const response = await fetch(
      `${baseUrl}/api/custom-templates/default`,
      {
        method: "PUT",
        headers: {
          ...authorizationHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ templateId: template.id }),
      }
    );
    const result = await readJson(response);
    const catalogResponse = await fetch(`${baseUrl}/api/custom-templates`, {
      headers: authorizationHeaders(),
    });
    const catalog = await readJson(catalogResponse);

    assert.equal(response.status, 200);
    assert.equal(result.defaultTemplateId, template.id);
    assert.equal(catalog.templates.filter(({ isDefault }) => isDefault).length, 1);
    assert.equal(catalog.defaultTemplateId, template.id);
  });

  test("rejects a corrupted template as the new default without changing the current one", async () => {
    const upload = await uploadTemplate({ name: "Corrupted template" });
    const { template } = await readJson(upload);
    await fs.writeFile(
      path.join(storageDirectory, template.storedFileName),
      Buffer.from("corrupted")
    );
    const previousDefault =
      (await storage.getCustomTemplateCatalog()).defaultTemplateId;
    const response = await fetch(
      `${baseUrl}/api/custom-templates/default`,
      {
        method: "PUT",
        headers: {
          ...authorizationHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ templateId: template.id }),
      }
    );

    assert.equal(response.status, 422);
    assert.equal(
      (await storage.getCustomTemplateCatalog()).defaultTemplateId,
      previousDefault
    );
  });

  test("returns 404 for a missing stored template file", async () => {
    const upload = await uploadTemplate();
    const { template } = await readJson(upload);
    await fs.unlink(path.join(storageDirectory, template.storedFileName));
    const response = await fetch(
      `${baseUrl}/api/custom-templates/${template.id}`,
      { headers: authorizationHeaders() }
    );

    assert.equal(response.status, 404);
    assert.deepEqual(await readJson(response), {
      error: "Custom template not found",
    });
  });
});
