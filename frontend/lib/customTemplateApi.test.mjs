import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  deleteCustomTemplate,
  getCustomTemplateFile,
  listCustomTemplates,
  setCustomTemplateDefault,
  uploadCustomTemplate,
} from "./customTemplateApi.mjs";

const originalApiUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
const originalNodeEnv = process.env.NODE_ENV;
const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

const setupRequest = (responseBody, inspectRequest) => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:5000";
  process.env.NODE_ENV = "test";
  globalThis.window = {
    localStorage: {
      getItem: (key) => (key === "token" ? "test-token" : null),
      removeItem: () => {},
    },
    location: { pathname: "/resume-templates", replace: () => {} },
  };
  globalThis.fetch = async (url, options) => {
    inspectRequest(url, options);
    if (responseBody instanceof Response) return responseBody;
    return new Response(JSON.stringify(responseBody), {
      headers: { "Content-Type": "application/json" },
    });
  };
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalApiUrl === undefined) {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
  } else {
    process.env.NEXT_PUBLIC_API_BASE_URL = originalApiUrl;
  }
  if (originalNodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = originalNodeEnv;
  }
});

test("lists saved templates and validates the catalog response", async () => {
  setupRequest(
    { templates: [{ id: "template-id", uploadedAt: "2025-01-15T12:00:00Z" }], defaultTemplateId: "template-id" },
    (url, options) => {
      assert.equal(url, "http://localhost:5000/api/custom-templates");
      assert.equal(options.headers.get("Authorization"), "Bearer test-token");
    }
  );

  const result = await listCustomTemplates();
  assert.equal(result.templates[0].id, "template-id");
});

test("uploads the existing multipart fields without setting Content-Type", async () => {
  const file = new Blob(["template"], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  setupRequest({ template: { id: "template-id" } }, (url, options) => {
    assert.equal(url, "http://localhost:5000/api/custom-templates");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.has("Content-Type"), false);
    assert.equal(options.headers.get("Authorization"), "Bearer test-token");
    assert.equal(options.body.get("name"), "My template");
    assert.equal(options.body.get("file").size, file.size);
  });

  const result = await uploadCustomTemplate("My template", file);
  assert.equal(result.id, "template-id");
});

test("sets the default and deletes templates using their existing API contracts", async () => {
  const responseBodies = [
    { defaultTemplateId: "template-id", template: { id: "template-id" } },
    { template: { id: "template-id" } },
  ];
  let requestIndex = 0;
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:5000";
  process.env.NODE_ENV = "test";
  globalThis.window = {
    localStorage: { getItem: () => "test-token", removeItem: () => {} },
    location: { pathname: "/resume-templates", replace: () => {} },
  };
  globalThis.fetch = async (url, options) => {
    const body = responseBodies[requestIndex++];
    assert.equal(
      url,
      requestIndex === 1
        ? "http://localhost:5000/api/custom-templates/default"
        : "http://localhost:5000/api/custom-templates/template-id"
    );
    assert.equal(options.method, requestIndex === 1 ? "PUT" : "DELETE");
    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
    });
  };

  await setCustomTemplateDefault("template-id");
  await deleteCustomTemplate("template-id");
  assert.equal(requestIndex, 2);
});

test("retrieves a saved template as a binary Blob", async () => {
  const fileBlob = new Blob(["pdf"], { type: "application/pdf" });
  setupRequest(
    new Response(fileBlob, { headers: { "Content-Type": "application/pdf" } }),
    (url, options) => {
      assert.equal(url, "http://localhost:5000/api/custom-templates/template-id");
      assert.equal(options.headers.get("Authorization"), "Bearer test-token");
    }
  );

  const result = await getCustomTemplateFile("template-id");
  assert.equal(result.type, "application/pdf");
  assert.equal(result.size, 3);
});
