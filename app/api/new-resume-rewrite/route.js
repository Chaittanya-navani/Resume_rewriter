import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { headers } from "next/headers";
import { DocxLoader } from "@langchain/community/document_loaders/fs/docx";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { getStructureData } from "./getStructureData";
import { extractCandidateProfileImage } from "./extractCandidateProfileImage";
import { extractCustomTemplateStructure } from "./extractCustomTemplateStructure";
import { analyzeCustomTemplate } from "./analyzeCustomTemplate";
import { readCustomTemplateDocumentStructure } from "./readCustomTemplateDocumentStructure";
import { mapCustomTemplateSections } from "./mapCustomTemplateSections";
import { renderDynamicCustomTemplate } from "./renderDynamicCustomTemplate";
import { prepareCustomTemplateForTransformation } from "./prepareCustomTemplateForTransformation";
import {
  summarizeCandidateStructure,
  summarizeTemplateMapping,
} from "./customTemplateDiagnostics.js";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileType,
} from "@/lib/customTemplateFileTypes";
import { getCustomTemplateTransformationSnapshot } from "@/lib/customTemplateStorage.js";
import {
  isKnownTemplateRenderFailure,
  getTemplateSourceFileType,
  TemplateProcessingError,
  transformWithTemplateFallback,
  withTemplateFailure,
} from "./customTemplateFallback.js";
import { generateDocx as generateTemplate1 } from "@/templates/template1";
import { generateDocx as generateTemplate2 } from "@/templates/template2";

const MAX_FILE_SIZE = process.env.MAX_FILE_SIZE || 5 * 1024 * 1024; // 5MB
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
]);

// Middleware for authentication
const authenticateRequest = async (headers) => {
  const authHeader = await headers.get("authorization");
  if (!authHeader) {
    const error = new Error("Authorization header missing");
    error.status = 401;
    throw error;
  }
  const token = authHeader.split(" ")[1];
  if (!token) {
    const error = new Error("Bearer token missing");
    error.status = 401;
    throw error;
  }
  try {
    return jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    console.error("Authentication error:", error.message);
    const authenticationError = new Error("Invalid or expired token");
    authenticationError.status = 401;
    throw authenticationError;
  }
};

const validateFile = (file) => {
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new Error("Unsupported file type");
  }
  if (file.size > MAX_FILE_SIZE) {
    throw new Error(`File size exceeds ${MAX_FILE_SIZE / 1024 / 1024}MB limit`);
  }
};

const processDocument = async (file) => {
  const fileBlob = new Blob([await file.arrayBuffer()], { type: file.type });
  let loader;
  if (file.type === "application/pdf") {
    loader = new PDFLoader(fileBlob);
  } else if (file.type === "application/msword") {
    loader = new DocxLoader(fileBlob, {
      type: "doc",
    });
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
    throw new Error("Document content too short or empty");
  }
  return extractedText;
};

const validateText = (text) => {
  if (!text || text.trim().length < 200) {
    throw new Error(
      "Resume text too short or empty (minimum 200 characters required)"
    );
  }
  return text.trim();
};

const TEMPLATE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const getSafeProviderDetails = (error) => {
  let providerError = error;
  for (let depth = 0; depth < 3 && providerError?.cause; depth += 1) {
    providerError = providerError.cause;
  }
  const details = Array.isArray(providerError?.errorDetails)
    ? providerError.errorDetails.slice(0, 5).map((detail) => ({
        reason:
          typeof detail?.reason === "string" ? detail.reason.slice(0, 120) : undefined,
        domain:
          typeof detail?.domain === "string" ? detail.domain.slice(0, 120) : undefined,
      }))
    : undefined;
  return {
    status: providerError?.status || error?.status || null,
    statusText:
      typeof providerError?.statusText === "string"
        ? providerError.statusText.slice(0, 120)
        : undefined,
    code:
      typeof providerError?.code === "string"
        ? providerError.code.slice(0, 80)
        : undefined,
    errorDetails: details,
    attemptNumber: providerError?.attemptNumber || error?.attemptNumber || null,
    retriesLeft: providerError?.retriesLeft ?? error?.retriesLeft ?? null,
  };
};

const getPublicErrorMessage = (error, stage) => {
  if (error?.code === "default_template_unavailable") return error.message;
  if (error?.code === "default_template_fallback_failed") return error.message;
  if (error instanceof TemplateProcessingError) {
    return "The selected custom template could not be processed.";
  }
  if (stage === "authentication" || error?.status === 404) {
    return error?.message || "The request could not be completed.";
  }
  if (stage === "template_lookup") {
    return "Unable to load the selected or default custom template.";
  }
  if (
    stage === "template_analysis" ||
    stage === "candidate_parsing" ||
    error?.name === "InsufficientQuotaError"
  ) {
    return "The AI provider could not process the request. Please try again later.";
  }
  return error?.message || "Internal server error";
};

export const POST = async (req) => {
  const requestStart = Date.now();
  const headersList = await headers();
  const diagnostics = {
    stage: "authentication",
    provider: null,
    requestedTemplateId: null,
    requestedTemplateName: null,
    requestedTemplateFileSize: null,
    templateHtmlCharacterCount: null,
    fallbackAttempted: false,
    fallbackTemplateId: null,
    fallbackTemplateName: null,
    fallbackTemplateFileSize: null,
    activeTemplateId: null,
    activeTemplateName: null,
    preparationSubstage: null,
  };
  try {
    await authenticateRequest(headersList);

    const contentType = await headersList.get("content-type");
    if (!contentType?.startsWith("multipart/form-data")) {
      throw new Error("Invalid content type");
    }

    const formData = await req.formData();
    const inputType = formData.get("inputType") || "file";
    const templateOption = formData.get("templateOption");
    const modelOption = formData.get("modelOption");
    console.log("Selected AI model:", modelOption);
    let result;
    let docBuffer;
    let customTemplateResult = null;

    if (templateOption === "custom") {
      diagnostics.stage = "template_lookup";
      const selectedTemplateId = formData.get("customTemplateId");
      if (
        selectedTemplateId !== null &&
        (typeof selectedTemplateId !== "string" ||
          !TEMPLATE_ID_PATTERN.test(selectedTemplateId))
      ) {
        throw new Error("Invalid custom template ID");
      }

      const templateSnapshot =
        await getCustomTemplateTransformationSnapshot(selectedTemplateId);
      let requestedTemplate;
      if (selectedTemplateId) {
        if (!templateSnapshot.selected) {
          const error = new Error("Selected custom template was not found or is unavailable.");
          error.status = 404;
          throw error;
        }
        requestedTemplate = templateSnapshot.selected;
      } else {
        const uploadedCustomTemplate = formData.get("customTemplate");
        if (!uploadedCustomTemplate) {
          throw new Error("Custom template file is required");
        }
        if (!(uploadedCustomTemplate instanceof Blob)) {
          throw new Error("Custom template must be a valid DOCX or PDF file");
        }
        const fileType = getCustomTemplateFileType(
          uploadedCustomTemplate.name,
          uploadedCustomTemplate.type
        );
        if (!fileType) {
          throw new Error(
            "Custom template must have a matching DOCX or PDF extension and MIME type"
          );
        }
        validateFile(uploadedCustomTemplate);
        requestedTemplate = {
          template: null,
          fileBuffer: Buffer.from(await uploadedCustomTemplate.arrayBuffer()),
          fileType,
          blob: uploadedCustomTemplate,
        };
      }

      diagnostics.requestedTemplateId = requestedTemplate.template?.id || null;
      diagnostics.requestedTemplateName =
        requestedTemplate.template?.name || null;
      diagnostics.requestedTemplateFileSize =
        requestedTemplate.fileBuffer.length;
      diagnostics.provider =
        modelOption === "gemini"
          ? "Google Gemini"
          : modelOption === "chatgpt"
            ? "OpenAI"
            : null;

      const prepareTemplate = async (templateSource) => {
        diagnostics.stage = "template_preparation";
        diagnostics.activeTemplateId = templateSource.template?.id || null;
        diagnostics.activeTemplateName = templateSource.template?.name || null;
        diagnostics.preparationSubstage = "source_blob_creation";
        const fileType = getTemplateSourceFileType(templateSource);
        const fileTypeInfo = CUSTOM_TEMPLATE_FILE_TYPES[fileType];
        if (!fileTypeInfo) {
          throw new Error("Custom template file type is unavailable");
        }
        const sourceBlob =
          templateSource.blob ||
          new Blob(
            [templateSource.fileBuffer],
            {
              type: fileTypeInfo.mimeType,
            }
          );
        let preparedTemplate;
        diagnostics.preparationSubstage = "file_preparation";
        try {
          preparedTemplate = await prepareCustomTemplateForTransformation(
            sourceBlob,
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
        diagnostics.preparationSubstage = null;
        const templateStructure = await withTemplateFailure(
          "template_structure_extraction",
          "template_structure_extraction_failed",
          () => extractCustomTemplateStructure(preparedTemplate)
        );
        if (!templateStructure.html?.trim()) {
          throw new TemplateProcessingError(
            "template_structure_extraction",
            "template_structure_empty"
          );
        }
        diagnostics.templateHtmlCharacterCount = templateStructure.html.length;
        diagnostics.stage = "template_analysis";
        const templateAnalysis = await analyzeCustomTemplate(
          templateStructure.html,
          modelOption
        );
        console.log("Custom template analysis:", {
          sourceFileType: fileType,
          sectionCount: templateAnalysis.sections.length,
          htmlCharacterCount: templateStructure.html.length,
        });
        let documentStructure;
        try {
          documentStructure =
            await readCustomTemplateDocumentStructure(preparedTemplate);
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
        const templateMapping = mapCustomTemplateSections(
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

      const getCandidateData = async () => {
        diagnostics.stage = "candidate_extraction";
        let extractedText;
        let candidateProfileImage = null;
        const extractionStart = Date.now();
        try {
          if (inputType === "file") {
            const file = formData.get("file");
            if (!file || !(file instanceof Blob)) {
              throw new Error("Invalid file upload");
            }
            validateFile(file);
            try {
              const candidatePhotoSource =
                file.type === "application/pdf"
                  ? await prepareCustomTemplateForTransformation(file, "pdf")
                  : file;
              candidateProfileImage =
                await extractCandidateProfileImage(candidatePhotoSource);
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
            extractedText = await processDocument(file);
          } else if (inputType === "text") {
            const text = formData.get("text");
            if (!text || typeof text !== "string") {
              throw new Error("Invalid text input");
            }
            extractedText = validateText(text);
          } else {
            throw new Error("Invalid input type specified");
          }
        } finally {
          console.log(
            `Document text extraction took ${Date.now() - extractionStart} ms`
          );
        }
        diagnostics.stage = "candidate_parsing";
        const aiStart = Date.now();
        try {
          result = await getStructureData(extractedText, modelOption);
        } finally {
          console.log(`AI processing took ${Date.now() - aiStart} ms`);
        }
        console.log(
          "[Resume parsing] Redacted candidate structure diagnostics:",
          summarizeCandidateStructure(result)
        );
        return { result, candidateProfileImage };
      };

      const renderTemplate = async (
        templateSource,
        preparedTemplate,
        candidateData
      ) => {
        diagnostics.stage = "template_rendering";
        diagnostics.activeTemplateId = templateSource.template?.id || null;
        diagnostics.activeTemplateName =
          templateSource.template?.name || null;
        if (
          preparedTemplate.file.type !==
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ) {
          throw new TemplateProcessingError(
            "template_rendering",
            "template_output_not_docx"
          );
        }
        try {
          return await renderDynamicCustomTemplate(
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
          diagnostics.fallbackAttempted = true;
          diagnostics.fallbackTemplateId = fallbackTemplate.template.id;
          diagnostics.fallbackTemplateName = fallbackTemplate.template.name;
          diagnostics.fallbackTemplateFileSize =
            fallbackTemplate.fileBuffer.length;
          console.warn("[Resume rewrite] Retrying with default template:", {
            reason: failure.code,
            requestedTemplateId: diagnostics.requestedTemplateId,
            fallbackTemplateId: diagnostics.fallbackTemplateId,
          });
        },
      });
      docBuffer = customTemplateResult.docBuffer;
    } else {
      let extractedText;
      const extractionStart = Date.now();
      try {
      diagnostics.stage = "candidate_extraction";
        if (inputType === "file") {
          const file = formData.get("file");
          if (!file || !(file instanceof Blob)) {
            throw new Error("Invalid file upload");
          }
          validateFile(file);
          extractedText = await processDocument(file);
        } else if (inputType === "text") {
          const text = formData.get("text");
          if (!text || typeof text !== "string") {
            throw new Error("Invalid text input");
          }
          extractedText = validateText(text);
        } else {
          throw new Error("Invalid input type specified");
        }
      } finally {
        console.log(
          `Document text extraction took ${Date.now() - extractionStart} ms`
        );
      }
      diagnostics.stage = "candidate_parsing";
      const aiStart = Date.now();
      try {
        result = await getStructureData(extractedText, modelOption);
      } finally {
        console.log(`AI processing took ${Date.now() - aiStart} ms`);
      }
      console.log(
        "[Resume parsing] Redacted candidate structure diagnostics:",
        summarizeCandidateStructure(result)
      );
      diagnostics.stage = "document_rendering";
      if (templateOption === "1") {
        docBuffer = await generateTemplate1(result);
      } else if (templateOption === "2") {
        docBuffer = await generateTemplate2(result);
      } else {
        throw new Error(`Unsupported template option: ${templateOption}`);
      }
    }

    console.log("[Custom DOCX] Generated document diagnostics:", {
      byteLength: docBuffer.length,
    });
    // Prepare response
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
    return new NextResponse(
      JSON.stringify(responseBody),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="${fileName}"`,
        },
      }
    );
  } catch (error) {
    console.error("API Error:", {
      errorName: error?.name || "Error",
      stage: error?.stage || diagnostics.stage,
      category: error?.code || error?.name || "unexpected_error",
      providerFailureCategory:
        getSafeProviderDetails(error).status === 429
          ? "provider_rate_limit_or_quota"
          : null,
      provider: diagnostics.provider,
      ...getSafeProviderDetails(error),
      requestedTemplateId: diagnostics.requestedTemplateId,
      requestedTemplateName: diagnostics.requestedTemplateName,
      requestedTemplateFileSize: diagnostics.requestedTemplateFileSize,
      templateHtmlCharacterCount: diagnostics.templateHtmlCharacterCount,
      fallbackAttempted: diagnostics.fallbackAttempted,
      fallbackTemplateId: diagnostics.fallbackTemplateId,
      fallbackTemplateName: diagnostics.fallbackTemplateName,
      fallbackTemplateFileSize: diagnostics.fallbackTemplateFileSize,
      activeTemplateId: diagnostics.activeTemplateId,
      activeTemplateName: diagnostics.activeTemplateName,
      preparationSubstage: diagnostics.preparationSubstage,
      ...(error instanceof TypeError
        ? {
            errorMessage: String(error.message || "").slice(0, 240),
            errorStack: String(error.stack || "")
              .split("\n")
              .slice(0, 6)
              .map((line) => line.slice(0, 240)),
          }
        : {}),
      timestamp: new Date().toISOString(),
    });
    return NextResponse.json(
      { error: getPublicErrorMessage(error, diagnostics.stage) },
      {
        status:
          error.status ||
          (error instanceof TemplateProcessingError ||
          error?.code === "default_template_unavailable" ||
          error?.code === "default_template_fallback_failed"
            ? 422
            : 500),
      }
    );
  } finally {
    console.log(`Total resume rewrite request took ${Date.now() - requestStart} ms`);
  }
};
