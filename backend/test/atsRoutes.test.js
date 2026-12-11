import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { AtsPdfError } from "../src/services/atsPdfService.js";
import { AtsServiceError } from "../src/services/atsService.js";
import { createMockUserModel } from "./helpers/mockUserModel.js";

const EMAIL = "ats-test@example.com";
const PASSWORD = "ats-test-password";
const SECRET = "ats-test-only-signing-secret";
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const passwordHash = await bcrypt.hash(PASSWORD, 4);
const userModel = createMockUserModel([
  {
    _id: "ats-test-user",
    email: EMAIL,
    passwordHash,
    role: "admin",
    isActive: true,
  },
]);
const VALID_ANALYSIS = {
  name: "Ada Lovelace",
  jobDescriptionMatch: "84%",
  candidateSummary: "An experienced software engineer.",
  experienceAssessment: "Experience aligns with the role.",
  missingKeywords: ["Kubernetes"],
  matchingKeyword: ["JavaScript"],
};

let server;
let baseUrl;
let nextAnalysis;
let serviceCalls;

function formData(options = {}) {
  const file = options.file !== false;
  const jd = Object.hasOwn(options, "jd")
    ? options.jd
    : "Software engineer position";
  const form = new FormData();
  if (file) {
    form.append(
      "file",
      new Blob([Buffer.from("%PDF-1.4\nresume")], { type: "application/pdf" }),
      "resume.pdf"
    );
  }
  if (jd !== undefined) form.append("jd", jd);
  return form;
}

async function login() {
  const response = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

async function postAts(form, token) {
  return fetch(`${baseUrl}/api/ats`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
}

describe("ATS Express API", () => {
  before(async () => {
    process.env.JWT_SECRET = SECRET;
    serviceCalls = [];
    nextAnalysis = VALID_ANALYSIS;
    const atsService = {
      async analyze(input) {
        serviceCalls.push(input);
        if (nextAnalysis instanceof Error) throw nextAnalysis;
        if (typeof nextAnalysis === "function") return nextAnalysis(input);
        return nextAnalysis;
      },
    };

    server = createApp({ atsService, UserModel: userModel }).listen(
      0,
      "127.0.0.1"
    );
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

  test("rejects missing, invalid, and expired tokens", async () => {
    const missing = await postAts(formData(), undefined);
    assert.equal(missing.status, 401);

    const invalid = await postAts(formData(), "not-a-valid-token");
    assert.equal(invalid.status, 401);

    const legacyToken = jwt.sign(
      { email: EMAIL, password: PASSWORD },
      SECRET
    );
    const legacy = await postAts(formData(), legacyToken);
    assert.equal(legacy.status, 401);

    const expiredToken = jwt.sign(
      { sub: EMAIL },
      SECRET,
      { algorithm: "HS256", expiresIn: -1 }
    );
    const expired = await postAts(formData(), expiredToken);
    assert.equal(expired.status, 401);
  });

  test("accepts a token issued by the Express login endpoint", async () => {
    const token = await login();
    const response = await postAts(formData(), token);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data: VALID_ANALYSIS });
    assert.equal(serviceCalls.at(-1).jobDescription, "Software engineer position");
    assert.equal(
      serviceCalls.at(-1).fileBuffer.subarray(0, 5).toString(),
      "%PDF-"
    );
  });

  test("rejects a missing PDF or job description with 400", async () => {
    const token = await login();
    const missingFile = await postAts(formData({ file: false }), token);
    assert.equal(missingFile.status, 400);
    assert.deepEqual(await missingFile.json(), {
      error: "A resume PDF file is required",
    });

    const missingDescription = await postAts(
      formData({ jd: undefined }),
      token
    );
    assert.equal(missingDescription.status, 400);

    const blankDescription = await postAts(formData({ jd: " \n " }), token);
    assert.equal(blankDescription.status, 400);
  });

  test("rejects unsupported extensions and MIME types with 415", async () => {
    const token = await login();

    const wrongExtension = new FormData();
    wrongExtension.append(
      "file",
      new Blob([Buffer.from("%PDF-1.4")], { type: "application/pdf" }),
      "resume.txt"
    );
    wrongExtension.append("jd", "A role");
    assert.equal((await postAts(wrongExtension, token)).status, 415);

    const wrongMimeType = new FormData();
    wrongMimeType.append(
      "file",
      new Blob([Buffer.from("%PDF-1.4")], { type: "text/plain" }),
      "resume.pdf"
    );
    wrongMimeType.append("jd", "A role");
    assert.equal((await postAts(wrongMimeType, token)).status, 415);
  });

  test("rejects an invalid PDF signature with 422", async () => {
    const token = await login();
    const form = new FormData();
    form.append(
      "file",
      new Blob(["not a PDF"], { type: "application/pdf" }),
      "resume.pdf"
    );
    form.append("jd", "A role");

    const response = await postAts(form, token);
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      error: "The uploaded file is not a valid PDF",
    });
  });

  test("returns 413 when the PDF exceeds 5 MB", async () => {
    const token = await login();
    const form = new FormData();
    const oversized = Buffer.alloc(MAX_FILE_SIZE + 1);
    Buffer.from("%PDF-1.4").copy(oversized);
    form.append(
      "file",
      new Blob([oversized], { type: "application/pdf" }),
      "resume.pdf"
    );
    form.append("jd", "A role");

    const response = await postAts(form, token);
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), {
      error: "Resume PDF exceeds the 5 MB limit",
    });
  });

  test("returns only the compatible data response on success", async () => {
    const token = await login();
    nextAnalysis = { ...VALID_ANALYSIS, unexpected: "ignored" };

    const response = await postAts(formData(), token);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(body), ["data"]);
    assert.equal(body.data.unexpected, undefined);
    assert.deepEqual(Object.keys(body.data), Object.keys(VALID_ANALYSIS));
    nextAnalysis = VALID_ANALYSIS;
  });

  test("invalid model output and unreadable PDFs return 422", async () => {
    const token = await login();
    nextAnalysis = { ...VALID_ANALYSIS, missingKeywords: "Kubernetes" };

    let response = await postAts(formData(), token);
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      error: "Gemini returned invalid keyword data",
    });

    nextAnalysis = new AtsPdfError();
    response = await postAts(formData(), token);
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      error: "The uploaded PDF could not be read",
    });
    nextAnalysis = VALID_ANALYSIS;
  });

  test("provider failures and timeouts never return success-shaped responses", async () => {
    const token = await login();

    nextAnalysis = new AtsServiceError(
      502,
      "GEMINI_PROVIDER_FAILURE",
      "Gemini analysis failed"
    );
    let response = await postAts(formData(), token);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      error: "Gemini analysis failed",
    });

    nextAnalysis = new AtsServiceError(
      504,
      "GEMINI_TIMEOUT",
      "Gemini analysis timed out"
    );
    response = await postAts(formData(), token);
    assert.equal(response.status, 504);
    assert.deepEqual(await response.json(), {
      error: "Gemini analysis timed out",
    });
    nextAnalysis = VALID_ANALYSIS;
  });

  test("returns a sanitized 500 for unexpected service errors", async () => {
    const token = await login();
    nextAnalysis = new Error("sensitive internal details");

    const response = await postAts(formData(), token);

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: "Internal server error",
    });
    nextAnalysis = VALID_ANALYSIS;
  });
});
