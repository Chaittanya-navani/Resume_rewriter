import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createApp } from "../src/app.js";
import { createAccessToken } from "../src/utils/auth.js";
import { createMockUserModel } from "./helpers/mockUserModel.js";

const SECRET = "settings-test-signing-secret";
const firstUser = {
  _id: "settings-user-1",
  email: "settings-one@example.test",
  passwordHash: "unused-test-hash",
  role: "recruiter",
  isActive: true,
};
const secondUser = {
  _id: "settings-user-2",
  email: "settings-two@example.test",
  passwordHash: "unused-test-hash",
  role: "recruiter",
  isActive: true,
};

function createMockSettingsModel() {
  const model = {
    records: new Map(),
    error: null,
    findOneCalls: [],
    async findOne({ userId }) {
      model.findOneCalls.push(String(userId));
      if (model.error) throw model.error;
      const settings = model.records.get(String(userId));
      return settings ? { ...settings } : null;
    },
    async findOneAndUpdate({ userId }, update, options = {}) {
      if (model.error) throw model.error;
      const key = String(userId);
      let settings = model.records.get(key);
      if (!settings && !options.upsert) return null;
      if (!settings) settings = { userId: key, modelPreference: "gemini" };
      Object.assign(settings, update.$set);
      model.records.set(key, settings);
      return { ...settings };
    },
  };
  return model;
}

let server;
let baseUrl;
let userModel;
let settingsModel;

const getToken = (email) => createAccessToken(email, SECRET);

async function request(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("authenticated user settings API", () => {
  before(async () => {
    process.env.JWT_SECRET = SECRET;
    userModel = createMockUserModel([firstUser, secondUser]);
    settingsModel = createMockSettingsModel();
    server = createApp({
      UserModel: userModel,
      SettingsModel: settingsModel,
    }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    settingsModel.records.clear();
    settingsModel.error = null;
    settingsModel.findOneCalls.length = 0;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    delete process.env.JWT_SECRET;
  });

  test("returns the Gemini default when the user has no saved settings", async () => {
    const response = await request("/api/settings", {
      token: getToken(firstUser.email),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      settings: { modelPreference: "gemini" },
      hasSavedPreference: false,
    });
    assert.equal(settingsModel.records.size, 0);
    assert.deepEqual(settingsModel.findOneCalls, [firstUser._id]);
  });

  test("saves and retrieves a user preference", async () => {
    const saveResponse = await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: { modelPreference: "chatgpt" },
    });

    assert.equal(saveResponse.status, 200);
    assert.deepEqual(await saveResponse.json(), {
      settings: { modelPreference: "chatgpt" },
      hasSavedPreference: true,
    });

    const getResponse = await request("/api/settings", {
      token: getToken(firstUser.email),
    });
    assert.equal(getResponse.status, 200);
    assert.deepEqual(await getResponse.json(), {
      settings: { modelPreference: "chatgpt" },
      hasSavedPreference: true,
    });
  });

  test("updates an existing user preference", async () => {
    await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: { modelPreference: "chatgpt" },
    });
    const response = await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: { modelPreference: "gemini" },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      settings: { modelPreference: "gemini" },
      hasSavedPreference: true,
    });
    assert.equal(settingsModel.records.size, 1);
  });

  test("rejects unsupported values and fields, including a client-supplied user ID", async () => {
    const unsupportedValue = await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: { modelPreference: "gpt-4o" },
    });
    const unsupportedField = await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: {
        modelPreference: "chatgpt",
        userId: secondUser._id,
      },
    });

    assert.equal(unsupportedValue.status, 400);
    assert.deepEqual(await unsupportedValue.json(), {
      error: "Invalid settings payload",
    });
    assert.equal(unsupportedField.status, 400);
    assert.deepEqual(await unsupportedField.json(), {
      error: "Invalid settings payload",
    });
    assert.equal(settingsModel.records.size, 0);
  });

  test("settings are isolated to the authenticated user", async () => {
    await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: { modelPreference: "chatgpt" },
    });

    const secondUserResponse = await request("/api/settings", {
      token: getToken(secondUser.email),
    });
    assert.deepEqual(await secondUserResponse.json(), {
      settings: { modelPreference: "gemini" },
      hasSavedPreference: false,
    });
    assert.equal(settingsModel.records.get(firstUser._id).modelPreference, "chatgpt");
    assert.equal(settingsModel.records.has(secondUser._id), false);
  });

  test("rejects unauthenticated requests", async () => {
    const response = await request("/api/settings");

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: "Authorization header with Bearer token is required",
    });
  });

  test("returns sanitized JSON when settings storage is unavailable", async () => {
    settingsModel.error = new Error("sensitive database failure");
    const getResponse = await request("/api/settings", {
      token: getToken(firstUser.email),
    });
    const updateResponse = await request("/api/settings", {
      method: "PUT",
      token: getToken(firstUser.email),
      body: { modelPreference: "chatgpt" },
    });

    assert.equal(getResponse.status, 500);
    assert.deepEqual(await getResponse.json(), {
      error: "Unable to load user settings",
    });
    assert.equal(updateResponse.status, 500);
    assert.deepEqual(await updateResponse.json(), {
      error: "Unable to save user settings",
    });
  });
});
