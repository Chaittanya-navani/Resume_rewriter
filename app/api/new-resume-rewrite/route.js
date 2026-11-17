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
import { getCustomTemplateFileType } from "@/lib/customTemplateFileTypes";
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
    throw new Error("Authorization header missing");
  }
  const token = authHeader.split(" ")[1];
  if (!token) {
    throw new Error("Bearer token missing");
  }
  try {
    return jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    console.error("Authentication error:", error.message);
    throw new Error("Invalid or expired token");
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

export const POST = async (req) => {
  const requestStart = Date.now();
  const headersList = await headers();
  try {
    authenticateRequest(headersList);

    const contentType = await headersList.get("content-type");
    if (!contentType?.startsWith("multipart/form-data")) {
      throw new Error("Invalid content type");
    }

    const formData = await req.formData();
    const inputType = formData.get("inputType") || "file";
    const templateOption = formData.get("templateOption");
    const modelOption = formData.get("modelOption");
    console.log("Selected AI model:", modelOption);
    let customTemplate;
    let customTemplateFileType;
    let customTemplateAnalysis;
    let customTemplateMapping;

    if (templateOption === "custom") {
      const uploadedCustomTemplate = formData.get("customTemplate");
      if (!uploadedCustomTemplate) {
        throw new Error("Custom template file is required");
      }
      if (!(uploadedCustomTemplate instanceof Blob)) {
        throw new Error("Custom template must be a valid DOCX or PDF file");
      }
      customTemplateFileType = getCustomTemplateFileType(
        uploadedCustomTemplate.name,
        uploadedCustomTemplate.type
      );
      if (!customTemplateFileType) {
        throw new Error(
          "Custom template must have a matching DOCX or PDF extension and MIME type"
        );
      }
      validateFile(uploadedCustomTemplate);
      customTemplate = await prepareCustomTemplateForTransformation(
        uploadedCustomTemplate,
        customTemplateFileType
      );
      const templateStructure = await extractCustomTemplateStructure(
        customTemplate
      );
      customTemplateAnalysis = await analyzeCustomTemplate(
        templateStructure.html,
        modelOption
      );
      console.log("Custom template analysis:", {
        sourceFileType: customTemplateFileType,
        sectionCount: customTemplateAnalysis.sections?.length || 0,
      });
      const documentStructure =
        await readCustomTemplateDocumentStructure(customTemplate);
      customTemplateMapping = mapCustomTemplateSections(
        customTemplateAnalysis,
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
        summarizeTemplateMapping(customTemplateAnalysis, customTemplateMapping)
      );
    }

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
        if (templateOption === "custom") {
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
        }
        // Process document
        extractedText = await processDocument(file);
      } else if (inputType === "text") {
        const text = formData.get("text");
        if (!text || typeof text !== "string") {
          throw new Error("Invalid text input");
        }
        // Validate and process text
        extractedText = validateText(text);
      } else {
        throw new Error("Invalid input type specified");
      }
    } finally {
      console.log(
        `Document text extraction took ${Date.now() - extractionStart} ms`
      );
    }

    // Process content with AI model
    const aiStart = Date.now();
    let result;
    try {
      result = await getStructureData(extractedText, modelOption);
    } finally {
      console.log(`AI processing took ${Date.now() - aiStart} ms`);
    }
    console.log(
      "[Resume parsing] Redacted candidate structure diagnostics:",
      summarizeCandidateStructure(result)
    );

    // Generate document
    const docxStart = Date.now();
    let docBuffer;
    try {
      switch (templateOption) {
        case "1":
          docBuffer = await generateTemplate1(result);
          break;
        case "2":
          docBuffer = await generateTemplate2(result);
          break;
        case "custom":
          if (
            customTemplate.type !==
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          ) {
            throw new Error(
              "Custom template conversion did not produce a DOCX document"
            );
          }
          if (!customTemplateAnalysis || !customTemplateMapping) {
            throw new Error("Custom DOCX template analysis is unavailable");
          }
          docBuffer = await renderDynamicCustomTemplate(
            customTemplate,
            result,
            customTemplateAnalysis,
            customTemplateMapping,
            { candidateProfileImage }
          );
          break;
        default:
          throw new Error(`Unsupported template option: ${templateOption}`);
      }
    } finally {
      console.log(`DOCX generation took ${Date.now() - docxStart} ms`);
    }
    console.log("[Custom DOCX] Generated document diagnostics:", {
      byteLength: docBuffer.length,
    });
    // Prepare response
    const fileName = `${result?.name}_resume.docx`;
    return new NextResponse(
      JSON.stringify({
        data: result,
        file: docBuffer.toString("base64"),
        fileName,
      }),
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
      timestamp: new Date().toISOString(),
    });
    return NextResponse.json(
      { error: error.message || "Internal server error" },
      { status: error.status || 500 }
    );
  } finally {
    console.log(`Total resume rewrite request took ${Date.now() - requestStart} ms`);
  }
};
