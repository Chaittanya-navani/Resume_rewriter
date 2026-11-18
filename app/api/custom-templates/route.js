import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import PizZip from "pizzip";
import {
  getCustomTemplateCatalog,
  initializeDefaultCustomTemplate,
  saveCustomTemplate,
} from "@/lib/customTemplateStorage";
import {
  CUSTOM_TEMPLATE_FILE_TYPES,
  getCustomTemplateFileType,
} from "@/lib/customTemplateFileTypes";

export const runtime = "nodejs";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const PDF_SIGNATURE = Buffer.from("%PDF-");

const authenticateRequest = (request) => {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return "Authorization header with Bearer token is required";

  try {
    jwt.verify(token, process.env.JWT_SECRET);
    return null;
  } catch {
    return "Invalid or expired token";
  }
};

export const GET = async (request) => {
  const authenticationError = authenticateRequest(request);
  if (authenticationError) {
    return NextResponse.json({ error: authenticationError }, { status: 401 });
  }

  try {
    await initializeDefaultCustomTemplate();
    const catalog = await getCustomTemplateCatalog();
    return NextResponse.json({
      ...catalog,
      templates: catalog.templates.map((template) => ({
        ...template,
        isDefault: template.id === catalog.defaultTemplateId,
      })),
    });
  } catch (error) {
    console.error("Unable to list custom templates:", error);
    return NextResponse.json(
      { error: "Unable to read saved custom templates" },
      { status: 500 }
    );
  }
};

export const POST = async (request) => {
  const authenticationError = authenticateRequest(request);
  if (authenticationError) {
    return NextResponse.json({ error: authenticationError }, { status: 401 });
  }

  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    return NextResponse.json(
      {
        error:
          "Expected multipart form data with a DOCX or PDF file and template name",
      },
      { status: 415 }
    );
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Unable to read uploaded form data" },
      { status: 400 }
    );
  }

  const name = formData.get("name");
  const file = formData.get("file");
  if (typeof name !== "string" || !name.trim()) {
    return NextResponse.json(
      { error: "A template name is required" },
      { status: 400 }
    );
  }
  if (name.trim().length > 120) {
    return NextResponse.json(
      { error: "Template name must be 120 characters or fewer" },
      { status: 400 }
    );
  }
  if (
    !file ||
    typeof file.arrayBuffer !== "function" ||
    typeof file.name !== "string"
  ) {
    return NextResponse.json(
      { error: "A DOCX or PDF template file is required" },
      { status: 400 }
    );
  }
  const fileType = getCustomTemplateFileType(file.name, file.type);
  if (!fileType) {
    return NextResponse.json(
      { error: "Template file must be a valid DOCX or PDF document" },
      { status: 415 }
    );
  }
  if (!file.size) {
    return NextResponse.json(
      { error: "Template file cannot be empty" },
      { status: 400 }
    );
  }
  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "Template file exceeds the 5 MB limit" },
      { status: 413 }
    );
  }

  let fileBuffer;
  try {
    fileBuffer = Buffer.from(await file.arrayBuffer());
  } catch {
    return NextResponse.json(
      { error: "Unable to read uploaded template file" },
      { status: 400 }
    );
  }
  if (fileType === "pdf") {
    if (
      !fileBuffer
        .subarray(0, Math.min(fileBuffer.length, 1024))
        .includes(PDF_SIGNATURE)
    ) {
      return NextResponse.json(
        { error: "Uploaded file is not a valid PDF document" },
        { status: 400 }
      );
    }
  } else {
    try {
      const zip = new PizZip(fileBuffer);
      if (!zip.file("word/document.xml")) {
        return NextResponse.json(
          { error: "Uploaded file is not a valid DOCX document" },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Uploaded file is not a valid DOCX document" },
        { status: 400 }
      );
    }
  }

  try {
    const template = await saveCustomTemplate({
      name: name.trim(),
      originalFileName: file.name,
      fileBuffer,
      fileType,
    });
    return NextResponse.json({ template }, { status: 201 });
  } catch (error) {
    console.error("Unable to save custom template:", error);
    return NextResponse.json(
      { error: "Unable to save custom template due to a storage error" },
      { status: 500 }
    );
  }
};
