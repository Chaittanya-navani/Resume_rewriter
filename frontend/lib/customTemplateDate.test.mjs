import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCustomTemplateDate } from "./customTemplateDate.js";

test("formats a valid template upload timestamp", () => {
  assert.equal(
    formatCustomTemplateDate("2025-01-15T12:00:00.000Z", "en-US"),
    "Jan 15, 2025"
  );
});

test("does not invent a date when template metadata is missing or invalid", () => {
  assert.equal(formatCustomTemplateDate(undefined), "Date unavailable");
  assert.equal(formatCustomTemplateDate("not-a-date"), "Date unavailable");
});
