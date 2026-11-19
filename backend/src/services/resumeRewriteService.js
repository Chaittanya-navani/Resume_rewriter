import { Blob, Buffer, File } from "node:buffer";
import { DocxLoader } from "@langchain/community/document_loaders/fs/docx";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileType,
} from "../utils/customTemplateFileTypes.js";
import { customTemplateStorage } from "./customTemplateStorage.js";
import {
  analyzeCustomTemplate,
} from "./resumeRewrite/analyzeCustomTemplate.js";
import {
  summarizeCandidateStructure,
  summarizeTemplateMapping,
} from "./resumeRewrite/customTemplateDiagnostics.js";
import {
  isKnownTemplateRenderFailure,
  getTemplateSourceFileType,
  TemplateProcessingError,
  transformWithTemplateFallback,
  withTemplateFailure,
} from "./resumeRewrite/customTemplateFallback.js";
import { extractCandidateProfileImage } from "./resumeRewrite/extractCandidateProfileImage.js";
import { extractCustomTemplateStructure } from "./resumeRewrite/extractCustomTemplateStructure.js";
import { getStructureData } from "./resumeRewrite/getStructureData.js";
import { mapCustomTemplateSections } from "./resumeRewrite/mapCustomTemplateSections.js";
import { prepareCustomTemplateForTransformation } from "./resumeRewrite/prepareCustomTemplateForTransformation.js";
import { readCustomTemplateDocumentStructure } from "./resumeRewrite/readCustomTemplateDocumentStructure.js";
import { renderDynamicCustomTemplate } from "./resumeRewrite/renderDynamicCustomTemplate.js";
import { generateDocx as generateTemplate1 } from "./resumeRewrite/templates/template1.js";
import { generateDocx as generateTemplate2 } from "./resumeRewrite/templates/template2.js";
import { MAX_FILE_SIZE } from "../utils/resumeRewriteLimits.js";

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
]);
const TEMPLATE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_FIELDS = new Set([
  "inputType",
  "templateOption",
  "modelOption",
  "customTemplateId",
  "text",
]);

export class ResumeRewriteInputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "ResumeRewriteInputError";
    this.status = status;
  }
}

const normalizeUploadedFile = (file) => {
  if (
    !file ||
    !Buffer.isBuffer(file.buffer) ||
    typeof file.originalname !== "string" ||
    typeof file.mimetype !== "string"
  ) {
    throw new ResumeRewriteInputError("Invalid file upload");
  }

  return new File([file.buffer], file.originalname, {
    type: file.mimetype,
  });
};

const getSingleUploadedFile = (files, fieldName) => {
  const uploadedFiles = files?.[fieldName] || [];
  if (uploadedFiles.length > 1) {
    throw new ResumeRewriteInputError(`Only one ${fieldName} file is allowed`);
  }
  return uploadedFiles.length ? normalizeUploadedFile(uploadedFiles[0]) : null;
};

const validateFields = (fields) => {
  for (const [name, value] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(name)) {
      throw new ResumeRewriteInputError(`Unexpected form field: ${name}`);
    }
    if (typeof value !== "string") {
      throw new ResumeRewriteInputError(`Form field "${name}" must be a string`);
    }
  }
};

const validateFileSizeAndMimeType = (file) => {
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new ResumeRewriteInputError("Unsupported file type");
  }
  if (file.size > MAX_FILE_SIZE) {
    throw new ResumeRewriteInputError(
      `Resume file exceeds the ${
        MAX_FILE_SIZE / (1024 * 1024)
      } MB limit`,
      413
    );
  }
};

const validateText = (text) => {
  if (!text || text.trim().length < 200) {
    throw new ResumeRewriteInputError(
      "Resume text too short or empty (minimum 200 characters required)"
    );
  }
  return text.trim();
};

const processDocument = async (file) => {
  const fileBlob = new Blob([await file.arrayBuffer()], { type: file.type });
  let loader;
  if (file.type === "application/pdf") {
    loader = new PDFLoader(fileBlob);
  } else if (file.type === "application/msword") {
    loader = new DocxLoader(fileBlob, { type: "doc" });
  } else {
    loader = new DocxLoader(fileBlob);
  }

  const docs = await loader.load();
  const extractedText = docs.map((doc) => doc.pageContent).join("\n");
  console.log("[Resume parsing] Document extraction diagnostics:", {
    sourceMimeType: file.type || "unknown",
    characterCount: extractedText.length,
    lineCount: extractedText.split(/\r?\n/).length,
  });
  if (!extractedText || extractedText.trim().length < 500) {
    throw new ResumeRewriteInputError("Document content too short or empty");
  }
  return extractedText;
};

export function createResumeRewriteService({
  templateStorage = customTemplateStorage,
  dependencies = {},
} = {}) {
  const pipeline = {
    analyzeCustomTemplate,
    extractCandidateProfileImage,
    extractCustomTemplateStructure,
    getStructureData,
    mapCustomTemplateSections,
    prepareCustomTemplateForTransformation,
    processDocument,
    readCustomTemplateDocumentStructure,
    renderDynamicCustomTemplate,
    generateTemplate1,
    generateTemplate2,
    ...dependencies,
  };

  const rewrite = async ({ fields = {}, files = {} } = {}) => {
    const diagnostics = { stage: "request_validation" };
    const requestStart = Date.now();

    try {
      validateFields(fields);
      const inputType = fields.inputType || "file";
      const templateOption = fields.templateOption;
      const modelOption = fields.modelOption;
      if (!["file", "text"].includes(inputType)) {
        throw new ResumeRewriteInputError("Invalid input type specified");
      }
      if (!["1", "2", "custom"].includes(templateOption)) {
        throw new ResumeRewriteInputError("Invalid template option");
      }
      if (!["gemini", "chatgpt"].includes(modelOption)) {
        throw new ResumeRewriteInputError("Invalid AI model option");
      }

      const candidateFile = getSingleUploadedFile(files, "file");
      const uploadedCustomTemplate = getSingleUploadedFile(
        files,
        "customTemplate"
      );
      if (inputType === "file" && !candidateFile) {
        throw new ResumeRewriteInputError("Resume file is required");
      }
      if (inputType === "text" && candidateFile) {
        throw new ResumeRewriteInputError(
          "A resume file cannot be supplied when inputType is text"
        );
      }
      if (inputType === "file") {
        validateFileSizeAndMimeType(candidateFile);
      }

      let result;
      let docBuffer;
      let customTemplateResult = null;
      const getCandidateData = async () => {
        let extractedText;
        let candidateProfileImage = null;
        const extractionStart = Date.now();

        diagnostics.stage = "candidate_extraction";
        try {
          if (inputType === "file") {
            if (templateOption === "custom") {
              try {
                const candidatePhotoSource =
                  candidateFile.type === "application/pdf"
                    ? await pipeline.prepareCustomTemplateForTransformation(
                        candidateFile,
                        "pdf"
                      )
                    : candidateFile;
                candidateProfileImage =
                  await pipeline.extractCandidateProfileImage(
                    candidatePhotoSource
                  );
                console.log(
                  `[Custom DOCX] Candidate profile photo: ${
                    candidateProfileImage ? "identified" : "not identified"
                  }`
                );
              } catch (error) {
                console.warn(
                  "[Custom DOCX] Candidate profile photo extraction failed; continuing without a photo:",
                  error.message
                );
              }
            }
            extractedText = await pipeline.processDocument(candidateFile);
          } else {
            extractedText = validateText(fields.text);
          }
        } finally {
          console.log(
            `Document text extraction took ${Date.now() - extractionStart} ms`
          );
        }

        diagnostics.stage = "candidate_parsing";
        const aiStart = Date.now();
        try {
          result = await pipeline.getStructureData(extractedText, modelOption);
        } finally {
          console.log(`AI processing took ${Date.now() - aiStart} ms`);
        }
        console.log(
          "[Resume parsing] Redacted candidate structure diagnostics:",
          summarizeCandidateStructure(result)
        );
        return { result, candidateProfileImage };
      };

      if (templateOption === "custom") {
        diagnostics.stage = "template_lookup";
        const selectedTemplateId = fields.customTemplateId ?? null;
        if (
          selectedTemplateId !== null &&
          (typeof selectedTemplateId !== "string" ||
            !TEMPLATE_ID_PATTERN.test(selectedTemplateId))
        ) {
          throw new ResumeRewriteInputError("Invalid custom template ID");
        }
        const templateSnapshot =
          await templateStorage.getCustomTemplateTransformationSnapshot(
            selectedTemplateId
          );

        let requestedTemplate;
        if (selectedTemplateId) {
          if (!templateSnapshot.selected) {
            const error = new Error(
              "Selected custom template was not found or is unavailable."
            );
            error.status = 404;
            throw error;
          }
          requestedTemplate = templateSnapshot.selected;
        } else {
          if (!uploadedCustomTemplate) {
            throw new ResumeRewriteInputError(
              "Custom template file is required"
            );
          }
          const fileType = getCustomTemplateFileType(
            uploadedCustomTemplate.name,
            uploadedCustomTemplate.type
          );
          if (!fileType) {
            throw new ResumeRewriteInputError(
              "Custom template must have a matching DOCX or PDF extension and MIME type"
            );
          }
          validateFileSizeAndMimeType(uploadedCustomTemplate);
          requestedTemplate = {
            template: null,
            fileBuffer: Buffer.from(await uploadedCustomTemplate.arrayBuffer()),
            fileType,
            blob: uploadedCustomTemplate,
          };
        }

        const prepareTemplate = async (templateSource) => {
          diagnostics.stage = "template_preparation";
          const fileType = getTemplateSourceFileType(templateSource);
          const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
          if (!fileTypeInfo) {
            throw new Error("Custom template file type is unavailable");
          }
          const sourceFile =
            templateSource.blob ||
            new File(
              [templateSource.fileBuffer],
              templateSource.template?.originalFileName ||
                templateSource.template?.name ||
                `custom-template${fileTypeInfo.extension}`,
              { type: fileTypeInfo.mimeType }
            );

          let preparedTemplate;
          try {
            preparedTemplate = await pipeline.prepareCustomTemplateForTransformation(
              sourceFile,
              fileType
            );
          } catch (error) {
            if (
              /^(?:PDF-to-DOCX conversion failed|PDF-to-DOCX conversion exceeded|PDF-to-DOCX conversion produced)/.test(
                error?.message || ""
              )
            ) {
              throw new TemplateProcessingError(
                "template_preparation",
                "template_conversion_failed",
                error
              );
            }
            throw error;
          }

          const templateStructure = await withTemplateFailure(
            "template_structure_extraction",
            "template_structure_extraction_failed",
            () => pipeline.extractCustomTemplateStructure(preparedTemplate)
          );
          if (!templateStructure.html?.trim()) {
            throw new TemplateProcessingError(
              "template_structure_extraction",
              "template_structure_empty"
            );
          }

          diagnostics.stage = "template_analysis";
          const templateAnalysis = await pipeline.analyzeCustomTemplate(
            templateStructure.html,
            modelOption
          );
          console.log("Custom template analysis:", {
            sourceFileType: fileType,
            sectionCount: templateAnalysis.sections.length,
            htmlCharacterCount: templateStructure.html.length,
            imageCount: templateStructure.imageCount || 0,
          });

          let documentStructure;
          try {
            documentStructure =
              await pipeline.readCustomTemplateDocumentStructure(
                preparedTemplate
              );
          } catch (error) {
            if (
              /^(?:Unable to parse|Unable to open custom DOCX archive|Custom DOCX is missing)/i.test(
                error?.message || ""
              )
            ) {
              throw new TemplateProcessingError(
                "template_document_structure",
                "template_document_structure_invalid",
                error
              );
            }
            throw error;
          }
          const templateMapping = pipeline.mapCustomTemplateSections(
            templateAnalysis,
            documentStructure
          );
          console.log("Custom DOCX document structure:", {
            elementCount: documentStructure.elements.length,
            paragraphCount: documentStructure.paragraphCount,
            tableCount: documentStructure.tableCount,
            sectionCount: documentStructure.sections.length,
          });
          console.log(
            "[Custom DOCX] Redacted template mapping diagnostics:",
            summarizeTemplateMapping(templateAnalysis, templateMapping)
          );
          return {
            file: preparedTemplate,
            analysis: templateAnalysis,
            mapping: templateMapping,
          };
        };

        const renderTemplate = async (
          templateSource,
          preparedTemplate,
          candidateData
        ) => {
          diagnostics.stage = "template_rendering";
          if (
            preparedTemplate.file.type !==
            CUSTOM_TEMPLATE_FILE_TYPES.docx.mimeType
          ) {
            throw new TemplateProcessingError(
              "template_rendering",
              "template_output_not_docx"
            );
          }
          try {
            return await pipeline.renderDynamicCustomTemplate(
              preparedTemplate.file,
              candidateData.result,
              preparedTemplate.analysis,
              preparedTemplate.mapping,
              { candidateProfileImage: candidateData.candidateProfileImage }
            );
          } catch (error) {
            if (isKnownTemplateRenderFailure(error)) {
              throw new TemplateProcessingError(
                "template_rendering",
                "template_rendering_failed",
                error
              );
            }
            throw error;
          }
        };

        customTemplateResult = await transformWithTemplateFallback({
          requestedTemplate,
          defaultTemplate: templateSnapshot.default,
          prepareTemplate,
          getCandidateData,
          renderTemplate,
          onFallback: (failure, fallbackTemplate) => {
            console.warn("[Resume rewrite] Retrying with default template:", {
              reason: failure.code,
              requestedTemplateId: requestedTemplate.template?.id || null,
              fallbackTemplateId: fallbackTemplate.template.id,
            });
          },
        });
        docBuffer = customTemplateResult.docBuffer;
      } else {
        diagnostics.stage = "candidate_extraction";
        const extractedText =
          inputType === "file"
            ? await pipeline.processDocument(candidateFile)
            : validateText(fields.text);
        diagnostics.stage = "candidate_parsing";
        result = await pipeline.getStructureData(extractedText, modelOption);
        console.log(
          "[Resume parsing] Redacted candidate structure diagnostics:",
          summarizeCandidateStructure(result)
        );
        diagnostics.stage = "document_rendering";
        docBuffer =
          templateOption === "1"
            ? await pipeline.generateTemplate1(result)
            : await pipeline.generateTemplate2(result);
      }

      if (!Buffer.isBuffer(docBuffer)) {
        docBuffer = Buffer.from(docBuffer);
      }
      const fileName = `${result?.name}_resume.docx`;
      const responseBody = {
        data: result,
        file: docBuffer.toString("base64"),
        fileName,
      };
      if (customTemplateResult) {
        responseBody.fallbackUsed = customTemplateResult.fallbackUsed;
        responseBody.requestedTemplate = customTemplateResult.requestedTemplate
          ? {
              id: customTemplateResult.requestedTemplate.id,
              name: customTemplateResult.requestedTemplate.name,
            }
          : null;
        responseBody.usedTemplate = customTemplateResult.usedTemplate
          ? {
              id: customTemplateResult.usedTemplate.id,
              name: customTemplateResult.usedTemplate.name,
            }
          : null;
        responseBody.fallbackReason = customTemplateResult.fallbackReason;
      }
      return responseBody;
    } catch (error) {
      if (error && typeof error === "object" && !error.rewriteStage) {
        error.rewriteStage = diagnostics.stage;
      }
      throw error;
    } finally {
      console.log(
        `Total resume rewrite request took ${Date.now() - requestStart} ms`
      );
    }
  };

  return { rewrite };
}
