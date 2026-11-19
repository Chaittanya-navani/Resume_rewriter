import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import {
  deleteCustomTemplate,
  getCustomTemplateFile,
} from "@/lib/customTemplateStorage";
import { CUSTOM_TEMPLATE_FILE_TYPES } from "@/lib/customTemplateFileTypes";

export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

export const GET = async (request, { params }) => {
  const authenticationError = authenticateRequest(request);
  if (authenticationError) {
    return NextResponse.json({ error: authenticationError }, { status: 401 });
  }

  const { templateId } = await params;
  if (!UUID_PATTERN.test(templateId)) {
    return NextResponse.json(
      { error: "Invalid custom template ID" },
      { status: 400 }
    );
  }

  try {
    const savedTemplate = await getCustomTemplateFile(templateId);
    if (!savedTemplate) {
      return NextResponse.json(
        { error: "Custom template not found" },
        { status: 404 }
      );
    }
    const fileTypeInfo =
      CUSTOM_TEMPLATE_FILE_TYPES[savedTemplate.template.fileType];

    return new NextResponse(savedTemplate.fileBuffer, {
      status: 200,
      headers: {
        "Content-Type": fileTypeInfo.mimeType,
        "Content-Disposition": `attachment; filename="${savedTemplate.template.storedFileName}"`,
        "Content-Length": String(savedTemplate.fileBuffer.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      return NextResponse.json(
        { error: "Saved custom template file is missing" },
        { status: 404 }
      );
    }
    console.error("Unable to retrieve custom template:", error);
    return NextResponse.json(
      { error: "Unable to retrieve custom template due to a storage error" },
      { status: 500 }
    );
  }
};

export const DELETE = async (request, { params }) => {
  const authenticationError = authenticateRequest(request);
  if (authenticationError) {
    return NextResponse.json({ error: authenticationError }, { status: 401 });
  }

  const { templateId } = await params;
  if (!UUID_PATTERN.test(templateId)) {
    return NextResponse.json(
      { error: "Invalid custom template ID" },
      { status: 400 }
    );
  }

  try {
    const template = await deleteCustomTemplate(templateId);
    if (!template) {
      return NextResponse.json(
        { error: "Custom template not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      message: "Custom template deleted successfully",
      template: { id: template.id, name: template.name },
    });
  } catch (error) {
    if (error.code === "DEFAULT_TEMPLATE_CANNOT_DELETE") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error.code === "ENOENT") {
      return NextResponse.json(
        {
          error: "Saved custom template file is missing; template was not deleted",
        },
        { status: 404 }
      );
    }
    console.error("Unable to delete custom template:", error);
    return NextResponse.json(
      { error: "Unable to delete custom template due to a storage error" },
      { status: 500 }
    );
  }
};
