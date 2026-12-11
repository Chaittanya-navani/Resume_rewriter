import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { apiRequest } from "./apiClient.mjs";

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

function setBrowser(token = "express-test-token", pathname = "/ats") {
  const values = new Map(token ? [["token", token]] : []);
  const redirects = [];
  globalThis.window = {
    localStorage: {
      getItem(key) {
        return values.get(key) ?? null;
      },
      removeItem(key) {
        values.delete(key);
      },
    },
    location: {
      pathname,
      replace(path) {
        redirects.push(path);
        this.pathname = path;
      },
    },
  };
  return { values, redirects };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
});

test("sends JSON requests to a relative API path with the Express Bearer token", async () => {
  setBrowser();
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ token: "new-token" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await apiRequest("/api/login", {
    method: "POST",
    auth: false,
    body: { email: "user@example.test", password: "example-password" },
  });

  assert.equal(request.url, "/api/login");
  assert.equal(request.options.headers.get("Authorization"), null);
  assert.equal(
    request.options.headers.get("Content-Type"),
    "application/json"
  );
  assert.deepEqual(JSON.parse(request.options.body), {
    email: "user@example.test",
    password: "example-password",
  });
  assert.deepEqual(result, { token: "new-token" });
});

test("sends multipart requests without setting their Content-Type header", async () => {
  setBrowser();
  const form = new FormData();
  form.append("jd", "A role");
  let request;
  globalThis.fetch = async (_url, options) => {
    request = options;
    return new Response(JSON.stringify({ data: { ok: true } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await apiRequest("/api/ats", {
    method: "POST",
    body: form,
    headers: { "Content-Type": "multipart/form-data" },
  });

  assert.equal(request.headers.get("Authorization"), "Bearer express-test-token");
  assert.equal(request.headers.get("Content-Type"), null);
  assert.equal(request.body, form);
});

test("returns binary responses as blobs", async () => {
  setBrowser();
  globalThis.fetch = async () =>
    new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "Content-Type": "application/pdf" },
    });

  const blob = await apiRequest("/api/custom-templates/template-id", {
    responseType: "blob",
  });

  assert.equal(blob.type, "application/pdf");
  assert.deepEqual(Array.from(new Uint8Array(await blob.arrayBuffer())), [
    1, 2, 3,
  ]);
});

test("safely parses backend errors and clears an invalid session on 401", async () => {
  const { values, redirects } = setBrowser();
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "Invalid or expired token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });

  await assert.rejects(
    apiRequest("/api/auth/me"),
    (error) =>
      error.status === 401 && error.message === "Invalid or expired token"
  );
  assert.equal(values.has("token"), false);
  assert.deepEqual(redirects, ["/"]);
});

test("uses an HTTP status message for HTML error responses", async () => {
  setBrowser();
  globalThis.fetch = async () =>
    new Response("<!DOCTYPE html><h1>Service unavailable</h1>", {
      status: 503,
      headers: { "Content-Type": "text/html" },
    });

  await assert.rejects(
    apiRequest("/api/custom-templates"),
    (error) =>
      error.status === 503 &&
      error.message.includes("Service unavailable") &&
      !error.message.includes("<")
  );
});
