import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ALLOWED_MODEL_PREFERENCES,
  DEFAULT_MODEL_PREFERENCE,
  UserSettings,
} from "../src/models/UserSettings.js";

describe("UserSettings model", () => {
  test("stores one model preference per user and defaults to Gemini", () => {
    const settings = new UserSettings({
      userId: "507f1f77bcf86cd799439011",
    });
    const userIndexes = UserSettings.schema
      .indexes()
      .filter(([fields]) => fields.userId === 1);

    assert.equal(settings.modelPreference, DEFAULT_MODEL_PREFERENCE);
    assert.ok(userIndexes.some(([, options]) => options.unique === true));
    assert.deepEqual(
      UserSettings.schema.path("modelPreference").enumValues,
      ALLOWED_MODEL_PREFERENCES
    );
    assert.equal(
      UserSettings.schema.path("userId").options.ref,
      "User"
    );
  });

  test("rejects values outside the supported provider choices", async () => {
    const settings = new UserSettings({
      userId: "507f1f77bcf86cd799439011",
      modelPreference: "other",
    });

    await assert.rejects(settings.validate(), (error) => {
      assert.ok(error.errors.modelPreference);
      return true;
    });
  });
});
