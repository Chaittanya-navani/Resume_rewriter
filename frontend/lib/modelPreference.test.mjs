import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_MODEL_PREFERENCE,
  MODEL_PREFERENCE_STORAGE_KEY,
  loadModelPreference,
  readLegacyModelPreference,
  saveModelPreference,
} from "./modelPreference.js";

const createStorage = (initialEntries = {}) => {
  const entries = new Map(Object.entries(initialEntries));
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
    has: (key) => entries.has(key),
  };
};

const createSettingsApi = (initialPreference = null) => {
  let savedPreference = initialPreference;
  const calls = [];
  const apiRequest = async (path, options = {}) => {
    calls.push({ path, ...options });
    if (options.method === "PUT") {
      savedPreference = options.body.modelPreference;
    }

    return {
      settings: {
        modelPreference: savedPreference || DEFAULT_MODEL_PREFERENCE,
      },
      hasSavedPreference: savedPreference !== null,
    };
  };

  return { apiRequest, calls, getSavedPreference: () => savedPreference };
};

test("migrates a valid legacy browser preference to the backend once", async () => {
  const storage = createStorage({
    [MODEL_PREFERENCE_STORAGE_KEY]: "chatgpt",
  });
  const { apiRequest, calls, getSavedPreference } = createSettingsApi();

  assert.equal(await loadModelPreference(apiRequest, storage), "chatgpt");
  assert.equal(getSavedPreference(), "chatgpt");
  assert.equal(storage.has(MODEL_PREFERENCE_STORAGE_KEY), false);

  assert.equal(await loadModelPreference(apiRequest, storage), "chatgpt");
  assert.deepEqual(
    calls.map(({ method = "GET" }) => method),
    ["GET", "PUT", "GET"]
  );
});

test("uses a saved backend preference instead of a stale local value", async () => {
  const storage = createStorage({
    [MODEL_PREFERENCE_STORAGE_KEY]: "gemini",
  });
  const { apiRequest, calls } = createSettingsApi("chatgpt");

  assert.equal(await loadModelPreference(apiRequest, storage), "chatgpt");
  assert.equal(storage.has(MODEL_PREFERENCE_STORAGE_KEY), false);
  assert.equal(calls.length, 1);
});

test("uses the Gemini default when neither backend nor browser has a preference", async () => {
  const storage = createStorage();
  const { apiRequest, calls } = createSettingsApi();

  assert.equal(await loadModelPreference(apiRequest, storage), "gemini");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, undefined);
});

test("retains a legacy preference if loading or migration fails", async () => {
  const storage = createStorage({
    [MODEL_PREFERENCE_STORAGE_KEY]: "chatgpt",
  });
  const apiRequest = async () => {
    throw new Error("backend unavailable");
  };

  await assert.rejects(loadModelPreference(apiRequest, storage), /backend unavailable/);
  assert.equal(storage.has(MODEL_PREFERENCE_STORAGE_KEY), true);
});

test("saves updated preferences through the backend", async () => {
  const storage = createStorage();
  const { apiRequest, calls, getSavedPreference } = createSettingsApi();

  assert.equal(await saveModelPreference(apiRequest, storage, "chatgpt"), "chatgpt");
  assert.equal(getSavedPreference(), "chatgpt");
  assert.deepEqual(calls[0], {
    path: "/api/settings",
    method: "PUT",
    body: { modelPreference: "chatgpt" },
  });
});

test("rejects preferences outside the supported provider choices", async () => {
  const { apiRequest, calls } = createSettingsApi();

  await assert.rejects(
    saveModelPreference(apiRequest, createStorage(), "gpt-4o"),
    /Unsupported resume rewrite model preference/
  );
  assert.equal(calls.length, 0);
  assert.equal(
    readLegacyModelPreference(
      createStorage({ [MODEL_PREFERENCE_STORAGE_KEY]: "unsupported" })
    ),
    null
  );
});
