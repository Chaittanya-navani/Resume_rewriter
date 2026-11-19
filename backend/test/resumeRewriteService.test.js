import assert from "node:assert/strict";
import test from "node:test";
import PizZip from "pizzip";
import { createResumeRewriteService } from "../src/services/resumeRewriteService.js";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const SELECTED_ID = "11111111-1111-4111-8111-111111111111";
const DEFAULT_ID = "22222222-2222-4222-8222-222222222222";
const RESUME_TEXT = "Candidate source information. ".repeat(20);

function createDocxBuffer() {
  const zip = new PizZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("word/document.xml", "<w:document/>");
  return zip.generate({ type: "nodebuffer" });
}

function createStoredTemplate(id, name) {
  return {
    template: {
      id,
      name,
      fileType: "docx",
      originalFileName: `${name.toLowerCase()}.docx`,
    },
    fileType: "docx",
    fileBuffer: Buffer.from(`${name} template bytes`),
  };
}

function createMulterFile(
  name = "resume.docx",
  content = "candidate resume bytes",
  mimetype = DOCX_MIME_TYPE
) {
  const buffer = Buffer.from(content);
  return {
    buffer,
    originalname: name,
    mimetype,
    size: buffer.length,
  };
}

function createDependencies(overrides = {}) {
  const calls = {
    candidateModels: [],
    analysisModels: [],
    processDocument: 0,
    renderNames: [],
    generatedTemplates: [],
  };
  const dependencies = {
    processDocument: async () => {
      calls.processDocument += 1;
      return RESUME_TEXT;
    },
    getStructureData: async (_text, model) => {
      calls.candidateModels.push(model);
      return {
        name: "Ada Example",
        fullName: "Ada Example",
        professionalSummary: ["Source-backed summary"],
      };
    },
    generateTemplate1: async () => {
      calls.generatedTemplates.push("1");
      return createDocxBuffer();
    },
    generateTemplate2: async () => {
      calls.generatedTemplates.push("2");
      return createDocxBuffer();
    },
    prepareCustomTemplateForTransformation: async (file) => file,
    extractCustomTemplateStructure: async () => ({
      html: "<p>Summary</p>",
      messages: [],
      imageCount: 0,
    }),
    analyzeCustomTemplate: async (_html, model) => {
      calls.analysisModels.push(model);
      return {
        sections: [{ name: "Summary", contentType: "summary" }],
        layoutDescription: "Single column",
      };
    },
    readCustomTemplateDocumentStructure: async () => ({
      elements: [],
      paragraphCount: 0,
      tableCount: 0,
      sections: [],
    }),
    mapCustomTemplateSections: () => ({
      sections: [],
      layoutDescription: "Single column",
    }),
    extractCandidateProfileImage: async () => null,
    renderDynamicCustomTemplate: async (file) => {
      calls.renderNames.push(file.name);
      return createDocxBuffer();
    },
    ...overrides,
  };
  return { calls, dependencies };
}

function createRequest(templateOption, modelOption = "gemini") {
  return {
    fields: {
      inputType: "text",
      text: RESUME_TEXT,
      templateOption,
      modelOption,
    },
    files: {},
  };
}

test("selects Gemini and OpenAI options and preserves both built-in templates", async () => {
  const { calls, dependencies } = createDependencies();
  const service = createResumeRewriteService({ dependencies });

  const first = await service.rewrite(createRequest("1", "gemini"));
  const second = await service.rewrite(createRequest("2", "chatgpt"));

  assert.deepEqual(calls.candidateModels, ["gemini", "chatgpt"]);
  assert.deepEqual(calls.generatedTemplates, ["1", "2"]);
  assert.equal(first.fileName, "Ada Example_resume.docx");
  assert.equal(second.fileName, "Ada Example_resume.docx");
  assert.deepEqual(
    Buffer.from(first.file, "base64"),
    createDocxBuffer()
  );
  assert.deepEqual(
    Object.keys(first).sort(),
    ["data", "file", "fileName"].sort()
  );
});

test("loads a saved custom template snapshot and returns template metadata", async () => {
  const selected = createStoredTemplate(SELECTED_ID, "Selected");
  const defaultTemplate = createStoredTemplate(DEFAULT_ID, "Default");
  let snapshotCalls = 0;
  const storage = {
    async getCustomTemplateTransformationSnapshot(templateId) {
      snapshotCalls += 1;
      assert.equal(templateId, SELECTED_ID);
      return { selected, default: defaultTemplate };
    },
  };
  const { calls, dependencies } = createDependencies();
  const service = createResumeRewriteService({
    templateStorage: storage,
    dependencies,
  });

  const result = await service.rewrite({
    fields: {
      inputType: "file",
      templateOption: "custom",
      modelOption: "gemini",
      customTemplateId: SELECTED_ID,
    },
    files: { file: [createMulterFile()] },
  });

  assert.equal(snapshotCalls, 1);
  assert.equal(calls.processDocument, 1);
  assert.deepEqual(calls.candidateModels, ["gemini"]);
  assert.deepEqual(calls.analysisModels, ["gemini"]);
  assert.equal(result.fallbackUsed, false);
  assert.deepEqual(result.requestedTemplate, {
    id: SELECTED_ID,
    name: "Selected",
  });
  assert.deepEqual(result.usedTemplate, {
    id: SELECTED_ID,
    name: "Selected",
  });
  assert.equal(result.fallbackReason, null);
});

test("eligible render failures retry the request snapshot default once and reuse candidate data", async () => {
  const selected = createStoredTemplate(SELECTED_ID, "Selected");
  const snapshotDefault = createStoredTemplate(DEFAULT_ID, "Default snapshot");
  const changedDefault = createStoredTemplate(
    "33333333-3333-4333-8333-333333333333",
    "Changed default"
  );
  let currentDefault = snapshotDefault;
  let snapshotCalls = 0;
  const storage = {
    async getCustomTemplateTransformationSnapshot() {
      snapshotCalls += 1;
      return { selected, default: currentDefault };
    },
  };
  const { calls, dependencies } = createDependencies({
    renderDynamicCustomTemplate: async (file) => {
      calls.renderNames.push(file.name);
      if (file.name === "selected.docx") {
        currentDefault = changedDefault;
        throw new Error("Custom DOCX is missing word/document.xml");
      }
      return createDocxBuffer();
    },
  });
  const service = createResumeRewriteService({
    templateStorage: storage,
    dependencies,
  });

  const result = await service.rewrite({
    fields: {
      inputType: "file",
      templateOption: "custom",
      modelOption: "gemini",
      customTemplateId: SELECTED_ID,
    },
    files: { file: [createMulterFile()] },
  });

  assert.equal(snapshotCalls, 1);
  assert.equal(calls.processDocument, 1);
  assert.deepEqual(calls.candidateModels, ["gemini"]);
  assert.deepEqual(calls.analysisModels, ["gemini", "gemini"]);
  assert.deepEqual(calls.renderNames, ["selected.docx", "default snapshot.docx"]);
  assert.equal(result.fallbackUsed, true);
  assert.deepEqual(result.requestedTemplate, {
    id: SELECTED_ID,
    name: "Selected",
  });
  assert.deepEqual(result.usedTemplate, {
    id: DEFAULT_ID,
    name: "Default snapshot",
  });
  assert.equal(result.fallbackReason, "template_rendering_failed");
});

test("provider quota, timeout, candidate parsing, and unexpected errors never trigger fallback", async (t) => {
  const cases = [
    {
      name: "provider quota",
      overrides: {
        analyzeCustomTemplate: async () => {
          throw Object.assign(new Error("quota"), { status: 429 });
        },
      },
      expectedStage: "template_analysis",
    },
    {
      name: "provider timeout",
      overrides: {
        analyzeCustomTemplate: async () => {
          throw Object.assign(new Error("provider timeout"), {
            code: "ETIMEDOUT",
          });
        },
      },
      expectedStage: "template_analysis",
    },
    {
      name: "candidate parsing failure",
      overrides: {
        getStructureData: async () => {
          throw new Error("candidate parsing failed");
        },
      },
      expectedStage: "candidate_parsing",
    },
    {
      name: "unexpected render TypeError",
      overrides: {
        renderDynamicCustomTemplate: async () => {
          throw new TypeError("unexpected renderer bug");
        },
      },
      expectedStage: "template_rendering",
    },
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, async () => {
      let renderCalls = 0;
      const { dependencies } = createDependencies({
        ...testCase.overrides,
        renderDynamicCustomTemplate: async (...args) => {
          renderCalls += 1;
          if (testCase.overrides.renderDynamicCustomTemplate) {
            return testCase.overrides.renderDynamicCustomTemplate(...args);
          }
          return createDocxBuffer();
        },
      });
      const service = createResumeRewriteService({
        templateStorage: {
          async getCustomTemplateTransformationSnapshot() {
            return {
              selected: createStoredTemplate(SELECTED_ID, "Selected"),
              default: createStoredTemplate(DEFAULT_ID, "Default"),
            };
          },
        },
        dependencies,
      });

      await assert.rejects(
        service.rewrite({
          fields: {
            inputType: "file",
            templateOption: "custom",
            modelOption: "gemini",
            customTemplateId: SELECTED_ID,
          },
          files: { file: [createMulterFile()] },
        }),
        (error) => {
          assert.equal(error.rewriteStage, testCase.expectedStage);
          return true;
        }
      );
      assert.equal(renderCalls, testCase.expectedStage === "template_rendering" ? 1 : 0);
    });
  }
});

test("does not retry when the selected template is already the default", async () => {
  const defaultTemplate = createStoredTemplate(SELECTED_ID, "Default");
  let renderCalls = 0;
  const { dependencies } = createDependencies({
    renderDynamicCustomTemplate: async () => {
      renderCalls += 1;
      throw new Error("Custom DOCX is missing word/document.xml");
    },
  });
  const service = createResumeRewriteService({
    templateStorage: {
      async getCustomTemplateTransformationSnapshot() {
        return { selected: defaultTemplate, default: defaultTemplate };
      },
    },
    dependencies,
  });

  await assert.rejects(
    service.rewrite({
      fields: {
        inputType: "file",
        templateOption: "custom",
        modelOption: "gemini",
        customTemplateId: SELECTED_ID,
      },
      files: { file: [createMulterFile()] },
    }),
    { name: "TemplateProcessingError" }
  );
  assert.equal(renderCalls, 1);
});
