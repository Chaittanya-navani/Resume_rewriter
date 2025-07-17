import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { headers } from "next/headers";
import { DocxLoader } from "@langchain/community/document_loaders/fs/docx";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { getStructureData } from "./getStructureData";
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

    let extractedText;

    if (inputType === "file") {
      const file = formData.get("file");
      if (!file || !(file instanceof Blob)) {
        throw new Error("Invalid file upload");
      }
      validateFile(file);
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

    // Process content with AI model
    const result = await getStructureData(extractedText, modelOption);
    console.log(result, "resule");

    // Generate document
    const docBuffer =
      templateOption === "1"
        ? await generateTemplate1(result)
        : await generateTemplate2(result);
   console.log(docBuffer, "docBuffer");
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
      error: error.message,
      stack: error.stack,
      timestamp: new Date().toISOString(),
    });
    return NextResponse.json(
      { error: error.message || "Internal server error" },
      { status: error.status || 500 }
    );
  }
};
