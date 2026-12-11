import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import PizZip from "pizzip";
import { createApp } from "../src/app.js";
import { createResumeRewriteService } from "../src/services/resumeRewriteService.js";
import { createAccessToken } from "../src/utils/auth.js";
import { createMockUserModel } from "./helpers/mockUserModel.js";

const EMAIL = "rewrite-test@example.com";
const SECRET = "rewrite-test-only-signing-secret";
const userModel = createMockUserModel([
  {
    _id: "rewrite-test-user",
    email: EMAIL,
    passwordHash: "unused-test-hash",
    role: "admin",
    isActive: true,
  },
]);
const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const SELECTED_ID = "11111111-1111-4111-8111-111111111111";
const DEFAULT_ID = "22222222-2222-4222-8222-222222222222";
const RESUME_TEXT = "Candidate source information. ".repeat(20);

let server;
let baseUrl;
let calls;

function createDocxBuffer() {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("word/document.xml", "<w:document/>");
  return zip.generate({ type: "nodebuffer" });
}

function storedTemplate(id, name) {
  return {
    template: {
      id,
      name,
      fileType: "docx",
      originalFileName: `${name.toLowerCase()}.docx`,
    },
    fileType: "docx",
    fileBuffer: Buffer.from(`${name} template`),
  };
}

function formFields({ inputType = "text", templateOption = "1" } = {}) {
  const form = new FormData();
  form.append("inputType", inputType);
  form.append("templateOption", templateOption);
  form.append("modelOption", "gemini");
  if (inputType === "text") form.append("text", RESUME_TEXT);
  return form;
}

function authorizationHeaders() {
  return {
    Authorization: `Bearer ${createAccessToken(EMAIL, SECRET)}`,
  };
}

async function postForm(form, authenticated = true) {
  return fetch(`${baseUrl}/api/new-resume-rewrite`, {
    method: "POST",
    headers: authenticated ? authorizationHeaders() : {},
    body: form,
  });
}

describe("resume rewrite Express API", () => {
  before(async () => {
    process.env.JWT_SECRET = SECRET;
    calls = { parsedModels: [], rendered: [] };

    const storage = {
      async getCustomTemplateTransformationSnapshot() {
        return {
          selected: storedTemplate(SELECTED_ID, "Selected"),
          default: storedTemplate(DEFAULT_ID, "Default"),
        };
      },
    };
    const resumeRewriteService = createResumeRewriteService({
      templateStorage: storage,
      dependencies: {
        processDocument: async () => RESUME_TEXT,
        getStructureData: async (_text, model) => {
          calls.parsedModels.push(model);
          return {
            name: "Ada Example",
            fullName: "Ada Example",
            professionalSummary: ["Source-backed summary"],
          };
        },
        generateTemplate1: async () => createDocxBuffer(),
        generateTemplate2: async () => createDocxBuffer(),
        prepareCustomTemplateForTransformation: async (file) => file,
        extractCustomTemplateStructure: async () => ({
          html: "<p>Summary</p>",
          messages: [],
          imageCount: 0,
        }),
        analyzeCustomTemplate: async (_html, model) => {
          calls.parsedModels.push(model);
          return {
            sections: [{ name: "Summary", contentType: "summary" }],
            layoutDescription: "Single column",
          };
        },
        readCustomTemplateDocumentStructure: async () => ({
          elements: [],
          paragraphCount: 0,
          tableCount: 0,
          sections: [],
        }),
        mapCustomTemplateSections: () => ({
          sections: [],
          layoutDescription: "Single column",
        }),
        extractCandidateProfileImage: async () => null,
        renderDynamicCustomTemplate: async (file) => {
          calls.rendered.push(file.name);
          if (file.name === "selected.docx") {
            throw new Error("Custom DOCX is missing word/document.xml");
          }
          return createDocxBuffer();
        },
      },
    });

    server = createApp({
      templateStorage: storage,
      resumeRewriteService,
      UserModel: userModel,
    }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    delete process.env.JWT_SECRET;
  });

  test("requires authentication and returns JSON for invalid multipart requests", async () => {
    const unauthenticated = await postForm(formFields(), false);
    assert.equal(unauthenticated.status, 401);
    assert.deepEqual(await unauthenticated.json(), {
      error: "Authorization header with Bearer token is required",
    });

    const notMultipart = await fetch(`${baseUrl}/api/new-resume-rewrite`, {
      method: "POST",
      headers: {
        ...authorizationHeaders(),
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(notMultipart.status, 415);
    assert.match(notMultipart.headers.get("content-type"), /application\/json/);
  });

  test("rejects missing candidate input and unsupported file types", async () => {
    const missing = await postForm(
      formFields({ inputType: "file" })
    );
    assert.equal(missing.status, 400);
    assert.deepEqual(await missing.json(), { error: "Resume file is required" });

    const unsupportedForm = formFields({ inputType: "file" });
    unsupportedForm.append(
      "file",
      new Blob(["unsupported"], { type: "text/plain" }),
      "resume.txt"
    );
    const unsupported = await postForm(unsupportedForm);
    assert.equal(unsupported.status, 400);
    assert.deepEqual(await unsupported.json(), {
      error: "Unsupported file type",
    });
  });

  test("rejects candidate uploads larger than 5 MiB", async () => {
    const form = formFields({ inputType: "file" });
    form.append(
      "file",
      new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], {
        type: DOCX_MIME_TYPE,
      }),
      "resume.docx"
    );

    const response = await postForm(form);
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), {
      error: "Resume upload exceeds the 5 MB limit",
    });
  });

  test("returns the frontend-compatible JSON and Base64 DOCX contract", async () => {
    const response = await postForm(formFields());
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type").split(";")[0], "application/json");
    assert.equal(
      response.headers.get("content-disposition"),
      'attachment; filename="Ada Example_resume.docx"'
    );
    assert.deepEqual(Object.keys(body).sort(), ["data", "file", "fileName"]);
    assert.equal(body.fileName, "Ada Example_resume.docx");
    assert.equal(body.data.fullName, "Ada Example");
    const archive = new PizZip(Buffer.from(body.file, "base64"));
    assert.ok(archive.file("word/document.xml"));
    assert.deepEqual(calls.parsedModels, ["gemini"]);
  });

  test("uses the configured default after an eligible selected-template failure", async () => {
    const form = formFields({ templateOption: "custom" });
    form.append("customTemplateId", SELECTED_ID);
    const response = await postForm(form);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.fallbackUsed, true);
    assert.deepEqual(body.requestedTemplate, {
      id: SELECTED_ID,
      name: "Selected",
    });
    assert.deepEqual(body.usedTemplate, {
      id: DEFAULT_ID,
      name: "Default",
    });
    assert.equal(body.fallbackReason, "template_rendering_failed");
    assert.deepEqual(calls.rendered, ["selected.docx", "default.docx"]);
    assert.equal(body.fileName, "Ada Example_resume.docx");
  });
});
