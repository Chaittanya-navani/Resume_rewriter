import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_MODEL_PREFERENCE,
  MODEL_PREFERENCE_STORAGE_KEY,
  readModelPreference,
  writeModelPreference,
} from "./modelPreference.js";

const createStorage = (initialEntries = {}) => {
  const entries = new Map(Object.entries(initialEntries));
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
};

test("uses Gemini when there is no valid saved model preference", () => {
  assert.equal(readModelPreference(createStorage()), DEFAULT_MODEL_PREFERENCE);
  assert.equal(
    readModelPreference(
      createStorage({ [MODEL_PREFERENCE_STORAGE_KEY]: "unsupported" })
    ),
    DEFAULT_MODEL_PREFERENCE
  );
});

test("persists and restores the selected model preference", () => {
  const storage = createStorage();

  writeModelPreference(storage, "chatgpt");

  assert.equal(readModelPreference(storage), "chatgpt");
});

test("rejects model preferences that do not match the backend contract", () => {
  assert.throws(
    () => writeModelPreference(createStorage(), "gpt-4o"),
    /Unsupported resume rewrite model preference/
  );
});
