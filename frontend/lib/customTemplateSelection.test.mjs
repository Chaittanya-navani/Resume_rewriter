import assert from "node:assert/strict";
import { test } from "node:test";
import { removeCustomTemplateFromSelection } from "./customTemplateSelection.js";

const templates = [
  { id: "custom-a", name: "Template A" },
  { id: "custom-b", name: "Template B" },
];

test("removes only the deleted template and preserves another selection", () => {
  const result = removeCustomTemplateFromSelection(
    templates,
    "custom-a",
    "custom-b"
  );

  assert.deepEqual(result.templates, [templates[1]]);
  assert.equal(result.selectedTemplateId, "custom-b");
  assert.equal(result.resetToDefault, false);
});

test("clears selection and requests the built-in default when deleted", () => {
  const result = removeCustomTemplateFromSelection(
    templates,
    "custom-a",
    "custom-a"
  );

  assert.deepEqual(result.templates, [templates[1]]);
  assert.equal(result.selectedTemplateId, "");
  assert.equal(result.resetToDefault, true);
});
