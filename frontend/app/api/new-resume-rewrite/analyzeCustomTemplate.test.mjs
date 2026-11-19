import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_TEMPLATE_ANALYSIS_HTML_CHARACTERS,
  validateTemplateAnalysisHtmlSize,
} from "./analyzeCustomTemplate.js";

test("allows analysis HTML within the local safety limit", () => {
  assert.doesNotThrow(() =>
    validateTemplateAnalysisHtmlSize(
      "x".repeat(MAX_TEMPLATE_ANALYSIS_HTML_CHARACTERS)
    )
  );
});

test("classifies oversized analysis HTML as a template-specific failure", () => {
  assert.throws(
    () =>
      validateTemplateAnalysisHtmlSize(
        "x".repeat(MAX_TEMPLATE_ANALYSIS_HTML_CHARACTERS + 1)
      ),
    {
      name: "TemplateProcessingError",
      stage: "template_analysis",
      code: "template_analysis_input_too_large",
    }
  );
});
