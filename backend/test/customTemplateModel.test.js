import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CustomTemplate } from "../src/models/CustomTemplate.js";

describe("CustomTemplate model", () => {
  test("indexes stable IDs uniquely and uploaded dates for catalog sorting", () => {
    const indexes = CustomTemplate.schema.indexes();

    assert.ok(
      indexes.some(
        ([fields, options]) =>
          fields.id === 1 && options.unique === true
      )
    );
    assert.ok(indexes.some(([fields]) => fields.uploadedAt === -1));
  });

  test("validates template IDs, names, file types, and metadata references", async () => {
    const invalidTemplate = new CustomTemplate({
      id: "not-a-uuid",
      name: "",
      originalFileName: "resume.exe",
      fileType: "exe",
      storedFileName: "resume.exe",
      storedPath: "storage/resume.exe",
      uploadedAt: new Date(),
    });

    await assert.rejects(invalidTemplate.validate(), (error) => {
      assert.ok(error.errors.id);
      assert.ok(error.errors.name);
      assert.ok(error.errors.fileType);
      return true;
    });
  });
});
