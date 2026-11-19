import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import jwt from "jsonwebtoken";
import app from "../src/app.js";
import {
  createAccessToken,
  verifyAccessToken,
} from "../src/utils/auth.js";

const mockEmail = "auth-test@example.com";
const mockPassword = "mock-auth-password";
const mockSecret = "mock-only-signing-secret-for-tests";
const environmentKeys = ["EMAIL", "PASSWORD", "JWT_SECRET"];

let server;
let baseUrl;

async function send(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

async function submitLogin(body, headers = { "Content-Type": "application/json" }) {
  return send("/api/login", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("backend authentication", () => {
  before(async () => {
    process.env.EMAIL = mockEmail;
    process.env.PASSWORD = mockPassword;
    process.env.JWT_SECRET = mockSecret;

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }

    for (const key of environmentKeys) {
      delete process.env[key];
    }
  });

  test("successful login returns a short-lived token without credentials", async () => {
    const response = await submitLogin({
      email: mockEmail,
      password: mockPassword,
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(typeof body.token, "string");

    const payload = jwt.decode(body.token);
    assert.equal(payload.sub, mockEmail);
    assert.equal(payload.password, undefined);
    assert.equal(payload.email, undefined);
    assert.equal(payload.GOOGLE_API_KEY, undefined);
    assert.equal(payload.OPENAI_API_KEY, undefined);
    assert.equal(payload.exp - payload.iat, 3600);
    assert.deepEqual(verifyAccessToken(body.token, mockSecret), {
      sub: mockEmail,
    });
  });

  test("incorrect email returns 401 without identifying the failed field", async () => {
    const response = await submitLogin({
      email: "wrong@example.com",
      password: mockPassword,
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Invalid credentials" });
  });

  test("incorrect password returns 401", async () => {
    const response = await submitLogin({
      email: mockEmail,
      password: "wrong-password",
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Invalid credentials" });
  });

  test("missing credentials return 400", async () => {
    const response = await submitLogin({ email: mockEmail });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "Email and password are required",
    });
  });

  test("malformed JSON returns a consistent 400 JSON response", async () => {
    const response = await submitLogin("{");

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "Invalid JSON request body",
    });
  });

  test("missing JWT secret rejects login without disclosing configuration", async () => {
    const configuredSecret = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;

    try {
      const response = await submitLogin({
        email: mockEmail,
        password: mockPassword,
      });

      assert.equal(response.status, 500);
      const body = await response.json();
      assert.deepEqual(body, {
        error: "Authentication service is not configured",
      });
      assert.equal(JSON.stringify(body).includes("JWT_SECRET"), false);
      assert.equal(JSON.stringify(body).includes(mockSecret), false);
    } finally {
      process.env.JWT_SECRET = configuredSecret;
    }
  });

  test("JWT utility verifies a valid token", () => {
    const token = createAccessToken(mockEmail, mockSecret);

    assert.deepEqual(verifyAccessToken(token, mockSecret), {
      sub: mockEmail,
    });
  });

  test("JWT utility rejects an invalid token", () => {
    assert.throws(
      () => verifyAccessToken("not-a-valid-token", mockSecret),
      jwt.JsonWebTokenError
    );
  });

  test("JWT utility rejects an expired token", () => {
    const expiredToken = jwt.sign({ sub: mockEmail }, mockSecret, {
      algorithm: "HS256",
      expiresIn: -1,
    });

    assert.throws(
      () => verifyAccessToken(expiredToken, mockSecret),
      jwt.TokenExpiredError
    );
  });

  test("protected endpoint rejects a missing Authorization header", async () => {
    const response = await send("/api/auth/me");

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Authorization header with Bearer token is required",
    });
  });

  test("protected endpoint rejects a malformed Bearer header", async () => {
    const response = await send("/api/auth/me", {
      headers: { Authorization: "Bearer token extra" },
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Authorization header must use a Bearer token",
    });
  });

  test("protected endpoint rejects an invalid token", async () => {
    const response = await send("/api/auth/me", {
      headers: { Authorization: "Bearer invalid-token" },
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Invalid or expired token",
    });
  });

  test("protected endpoint rejects an expired token", async () => {
    const expiredToken = jwt.sign({ sub: mockEmail }, mockSecret, {
      algorithm: "HS256",
      expiresIn: -1,
    });
    const response = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Invalid or expired token",
    });
  });

  test("protected endpoint returns the identity for a valid token", async () => {
    const token = createAccessToken(mockEmail, mockSecret);
    const response = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: { email: mockEmail },
    });
  });
});
