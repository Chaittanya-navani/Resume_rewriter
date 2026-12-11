import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import {
  createAccessToken,
  verifyAccessToken,
} from "../src/utils/auth.js";
import { createMockUserModel } from "./helpers/mockUserModel.js";

const mockEmail = "auth-test@example.com";
const mockPassword = "mock-auth-password";
const mockSecret = "mock-only-signing-secret-for-tests";
let passwordHash;
let users;
let userModel;
let server;
let baseUrl;

async function send(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

async function submitLogin(
  body,
  headers = { "Content-Type": "application/json" }
) {
  return send("/api/login", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function createTestUser(overrides = {}) {
  return {
    _id: "test-user-id",
    email: mockEmail,
    passwordHash,
    role: "recruiter",
    isActive: true,
    ...overrides,
  };
}

describe("backend authentication", () => {
  before(async () => {
    passwordHash = await bcrypt.hash(mockPassword, 4);
    users = [];
    userModel = createMockUserModel(users);
    process.env.JWT_SECRET = mockSecret;

    server = createApp({ UserModel: userModel }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    users.splice(0, users.length, createTestUser());
    userModel.findOneError = null;
    userModel.findOneCalls.length = 0;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }

    delete process.env.JWT_SECRET;
  });

  test("successful login normalizes email and returns the existing JWT contract", async () => {
    const response = await submitLogin({
      email: ` ${mockEmail.toUpperCase()} `,
      password: mockPassword,
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(typeof body.token, "string");
    assert.deepEqual(userModel.findOneCalls, [{ email: mockEmail }]);

    const payload = jwt.decode(body.token);
    assert.equal(payload.sub, mockEmail);
    assert.equal(payload.password, undefined);
    assert.equal(payload.email, undefined);
    assert.equal(payload.role, undefined);
    assert.equal(payload.exp - payload.iat, 3600);
    assert.deepEqual(verifyAccessToken(body.token, mockSecret), {
      sub: mockEmail,
    });
  });

  test("unknown email and incorrect password return the same generic 401", async () => {
    const unknownEmail = await submitLogin({
      email: "wrong@example.com",
      password: mockPassword,
    });
    const incorrectPassword = await submitLogin({
      email: mockEmail,
      password: "wrong-password",
    });

    assert.equal(unknownEmail.status, 401);
    assert.deepEqual(await unknownEmail.json(), {
      error: "Invalid credentials",
    });
    assert.equal(incorrectPassword.status, 401);
    assert.deepEqual(await incorrectPassword.json(), {
      error: "Invalid credentials",
    });
  });

  test("inactive users cannot log in", async () => {
    users[0].isActive = false;
    const response = await submitLogin({
      email: mockEmail,
      password: mockPassword,
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Invalid credentials",
    });
  });

  test("missing credentials return 400", async () => {
    const response = await submitLogin({ email: mockEmail });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "Email and password are required",
    });
  });

  test("invalid email and oversized bcrypt inputs are rejected", async () => {
    const invalidEmail = await submitLogin({
      email: "not-an-email",
      password: mockPassword,
    });
    const oversizedPassword = await submitLogin({
      email: mockEmail,
      password: "x".repeat(73),
    });

    assert.equal(invalidEmail.status, 400);
    assert.deepEqual(await invalidEmail.json(), {
      error: "Invalid email address",
    });
    assert.equal(oversizedPassword.status, 401);
    assert.deepEqual(await oversizedPassword.json(), {
      error: "Invalid credentials",
    });
  });

  test("malformed JSON returns a consistent 400 JSON response", async () => {
    const response = await submitLogin("{");

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "Invalid JSON request body",
    });
  });

  test("database failures return a JSON 500 instead of invalid credentials", async () => {
    userModel.findOneError = new Error("database unavailable");
    const response = await submitLogin({
      email: mockEmail,
      password: mockPassword,
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Internal server error" });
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

  test("JWT utility rejects invalid and expired tokens", () => {
    assert.throws(
      () => verifyAccessToken("not-a-valid-token", mockSecret),
      jwt.JsonWebTokenError
    );

    const expiredToken = jwt.sign({ sub: mockEmail }, mockSecret, {
      algorithm: "HS256",
      expiresIn: -1,
    });
    assert.throws(
      () => verifyAccessToken(expiredToken, mockSecret),
      jwt.TokenExpiredError
    );
  });

  test("protected endpoint rejects missing, malformed, invalid, and expired tokens", async () => {
    const missing = await send("/api/auth/me");
    assert.equal(missing.status, 401);

    const malformed = await send("/api/auth/me", {
      headers: { Authorization: "Bearer token extra" },
    });
    assert.equal(malformed.status, 401);

    const invalid = await send("/api/auth/me", {
      headers: { Authorization: "Bearer invalid-token" },
    });
    assert.equal(invalid.status, 401);

    const expiredToken = jwt.sign({ sub: mockEmail }, mockSecret, {
      algorithm: "HS256",
      expiresIn: -1,
    });
    const expired = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expired.status, 401);
  });

  test("valid token uses the database identity and makes one user lookup", async () => {
    const token = jwt.sign({ sub: mockEmail, role: "admin" }, mockSecret, {
      algorithm: "HS256",
      expiresIn: "1h",
    });
    const response = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: { email: mockEmail, role: "recruiter" },
    });
    assert.equal(userModel.findOneCalls.length, 1);
    assert.deepEqual(userModel.findOneCalls[0], {
      email: mockEmail,
      isActive: true,
    });
  });

  test("deleted and deactivated users cannot reuse valid tokens", async () => {
    const token = createAccessToken(mockEmail, mockSecret);
    users.splice(0, users.length);
    const deletedUser = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deletedUser.status, 401);

    users.push(createTestUser({ isActive: false }));
    const deactivatedUser = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deactivatedUser.status, 401);
  });

  test("database failures during authorization return a JSON 500", async () => {
    userModel.findOneError = new Error("database unavailable");
    const token = createAccessToken(mockEmail, mockSecret);
    const response = await send("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Internal server error" });
  });
});
