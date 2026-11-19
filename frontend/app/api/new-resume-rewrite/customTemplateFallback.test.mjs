import assert from "node:assert/strict";
import test from "node:test";
import {
  getTemplateSourceFileType,
  isKnownTemplateRenderFailure,
  TemplateProcessingError,
  transformWithTemplateFallback,
} from "./customTemplateFallback.js";

const createTemplate = (id, name = id) => ({
  template: { id, name },
  fileBuffer: Buffer.from(id),
  fileType: "docx",
});

test("resolves stored and legacy template file-type shapes", () => {
  assert.equal(
    getTemplateSourceFileType({
      template: { fileType: "docx" },
      fileBuffer: Buffer.from("saved"),
    }),
    "docx"
  );
  assert.equal(
    getTemplateSourceFileType({ fileType: "pdf", blob: new Blob() }),
    "pdf"
  );
  assert.equal(getTemplateSourceFileType({ template: {}, fileBuffer: Buffer.alloc(0) }), null);
});

test("render failure classification is limited to known template errors", () => {
  assert.equal(
    isKnownTemplateRenderFailure(
      new Error("Custom DOCX is missing word/document.xml")
    ),
    true
  );
  assert.equal(
    isKnownTemplateRenderFailure(
      new Error("Candidate profile image must contain non-empty image data")
    ),
    false
  );
  assert.equal(isKnownTemplateRenderFailure(new Error("Unexpected error")), false);
});

test("a successful selected template does not invoke fallback", async () => {
  let prepareCount = 0;
  const result = await transformWithTemplateFallback({
    requestedTemplate: createTemplate("selected"),
    defaultTemplate: createTemplate("default"),
    prepareTemplate: async () => {
      prepareCount += 1;
      return "prepared";
    },
    getCandidateData: async () => ({ candidate: true }),
    renderTemplate: async () => Buffer.from("selected document"),
  });

  assert.equal(prepareCount, 1);
  assert.equal(result.fallbackUsed, false);
  assert.equal(result.usedTemplate.id, "selected");
  assert.equal(result.docBuffer.toString(), "selected document");
});

test("an eligible preparation failure retries once with the default", async () => {
  const attempts = [];
  let candidateCalls = 0;
  let fallbackReason;
  const result = await transformWithTemplateFallback({
    requestedTemplate: createTemplate("selected"),
    defaultTemplate: createTemplate("default", "Default Resume"),
    prepareTemplate: async (template) => {
      attempts.push(template.template.id);
      if (template.template.id === "selected") {
        throw new TemplateProcessingError(
          "template_preparation",
          "template_conversion_failed"
        );
      }
      return "default prepared";
    },
    getCandidateData: async () => {
      candidateCalls += 1;
      return { candidate: true };
    },
    renderTemplate: async (template) => Buffer.from(template.template.id),
    onFallback: (error) => {
      fallbackReason = error.code;
    },
  });

  assert.deepEqual(attempts, ["selected", "default"]);
  assert.equal(candidateCalls, 1);
  assert.equal(result.docBuffer.toString(), "default");
  assert.equal(result.fallbackUsed, true);
  assert.equal(result.requestedTemplate.id, "selected");
  assert.equal(result.usedTemplate.name, "Default Resume");
  assert.equal(result.fallbackReason, "template_conversion_failed");
  assert.equal(fallbackReason, "template_conversion_failed");
});

test("a render failure reuses candidate data and returns the default document", async () => {
  let candidateCalls = 0;
  const rendered = [];
  const result = await transformWithTemplateFallback({
    requestedTemplate: createTemplate("selected"),
    defaultTemplate: createTemplate("default"),
    prepareTemplate: async (template) => template.template.id,
    getCandidateData: async () => {
      candidateCalls += 1;
      return { candidate: "same facts" };
    },
    renderTemplate: async (template, prepared, candidate) => {
      rendered.push({ id: template.template.id, candidate });
      if (prepared === "selected") {
        throw new TemplateProcessingError(
          "template_rendering",
          "template_rendering_failed"
        );
      }
      return Buffer.from(prepared);
    },
  });

  assert.equal(candidateCalls, 1);
  assert.deepEqual(rendered, [
    { id: "selected", candidate: { candidate: "same facts" } },
    { id: "default", candidate: { candidate: "same facts" } },
  ]);
  assert.equal(result.docBuffer.toString(), "default");
  assert.equal(result.fallbackUsed, true);
});

test("provider quota, rate-limit, timeout, and auth failures do not fallback", async (t) => {
  const providerErrors = [
    Object.assign(new Error("rate limited"), { status: 429 }),
    Object.assign(new Error("quota exhausted"), {
      name: "InsufficientQuotaError",
    }),
    Object.assign(new Error("provider unavailable"), { status: 503 }),
    Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" }),
    Object.assign(new Error("unauthorized"), { status: 401 }),
  ];

  for (const [index, providerError] of providerErrors.entries()) {
    await t.test(providerError.message, async () => {
      let candidateCalls = 0;
      let renderCalls = 0;

      await assert.rejects(
        transformWithTemplateFallback({
          requestedTemplate: createTemplate(`selected-${index}`),
          defaultTemplate: createTemplate(`default-${index}`),
          prepareTemplate: async () => {
            throw providerError;
          },
          getCandidateData: async () => {
            candidateCalls += 1;
          },
          renderTemplate: async () => {
            renderCalls += 1;
          },
        }),
        (error) => error === providerError
      );
      assert.equal(candidateCalls, 0);
      assert.equal(renderCalls, 0);
    });
  }
});

test("candidate parsing failures do not trigger fallback", async () => {
  const parsingError = new Error("candidate parse failed");
  let prepareCalls = 0;

  await assert.rejects(
    transformWithTemplateFallback({
      requestedTemplate: createTemplate("selected"),
      defaultTemplate: createTemplate("default"),
      prepareTemplate: async () => {
        prepareCalls += 1;
        return "prepared";
      },
      getCandidateData: async () => {
        throw parsingError;
      },
      renderTemplate: async () => Buffer.from("unused"),
    }),
    (error) => error === parsingError
  );
  assert.equal(prepareCalls, 1);
});

test("an unclassified preparation TypeError does not trigger fallback", async () => {
  const programmingError = new TypeError(
    "Cannot read properties of undefined"
  );
  let prepareCalls = 0;

  await assert.rejects(
    transformWithTemplateFallback({
      requestedTemplate: createTemplate("selected"),
      defaultTemplate: createTemplate("default"),
      prepareTemplate: async () => {
        prepareCalls += 1;
        throw programmingError;
      },
      getCandidateData: async () => ({}),
      renderTemplate: async () => Buffer.from("unused"),
    }),
    (error) => error === programmingError
  );
  assert.equal(prepareCalls, 1);
});

test("the configured default is not retried as the selected template", async () => {
  let prepareCalls = 0;

  await assert.rejects(
    transformWithTemplateFallback({
      requestedTemplate: createTemplate("same"),
      defaultTemplate: createTemplate("same"),
      prepareTemplate: async () => {
        prepareCalls += 1;
        throw new TemplateProcessingError(
          "template_preparation",
          "template_conversion_failed"
        );
      },
      getCandidateData: async () => ({}),
      renderTemplate: async () => Buffer.from("unused"),
    }),
    (error) => error.code === "template_conversion_failed"
  );
  assert.equal(prepareCalls, 1);
});

test("an unavailable default produces a meaningful error without retrying", async () => {
  let prepareCalls = 0;

  await assert.rejects(
    transformWithTemplateFallback({
      requestedTemplate: createTemplate("selected"),
      defaultTemplate: null,
      prepareTemplate: async () => {
        prepareCalls += 1;
        throw new TemplateProcessingError(
          "template_document_structure",
          "template_document_structure_invalid"
        );
      },
      getCandidateData: async () => ({}),
      renderTemplate: async () => Buffer.from("unused"),
    }),
    {
      code: "default_template_unavailable",
      message:
        "The selected custom template could not be processed, and no usable default custom template is configured.",
    }
  );
  assert.equal(prepareCalls, 1);
});

test("a failed default attempt is not retried recursively", async () => {
  let prepareCalls = 0;

  await assert.rejects(
    transformWithTemplateFallback({
      requestedTemplate: createTemplate("selected"),
      defaultTemplate: createTemplate("default"),
      prepareTemplate: async () => {
        prepareCalls += 1;
        throw new TemplateProcessingError(
          "template_preparation",
          "template_conversion_failed"
        );
      },
      getCandidateData: async () => ({}),
      renderTemplate: async () => Buffer.from("unused"),
    }),
    {
      code: "default_template_fallback_failed",
      message:
        "The selected custom template could not be processed, and the configured default template could not be used.",
    }
  );
  assert.equal(prepareCalls, 2);
});

test("concurrent transformations keep template and candidate state isolated", async () => {
  const transform = (id) =>
    transformWithTemplateFallback({
      requestedTemplate: createTemplate(`${id}-selected`),
      defaultTemplate: createTemplate(`${id}-default`),
      prepareTemplate: async (template) => template.template.id,
      getCandidateData: async () => ({ candidate: id }),
      renderTemplate: async (template, prepared, candidate) =>
        Buffer.from(`${prepared}:${candidate.candidate}`),
    });

  const [first, second] = await Promise.all([
    transform("first"),
    transform("second"),
  ]);
  assert.equal(first.docBuffer.toString(), "first-selected:first");
  assert.equal(second.docBuffer.toString(), "second-selected:second");
});
