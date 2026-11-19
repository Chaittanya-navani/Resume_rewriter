import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { setDefaultCustomTemplate } from "@/lib/customTemplateStorage";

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

export const PUT = async (request) => {
  const authenticationError = authenticateRequest(request);
  if (authenticationError) {
    return NextResponse.json({ error: authenticationError }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Expected JSON containing a templateId" },
      { status: 400 }
    );
  }

  if (typeof body?.templateId !== "string" || !UUID_PATTERN.test(body.templateId)) {
    return NextResponse.json(
      { error: "A valid custom template ID is required" },
      { status: 400 }
    );
  }

  try {
    const template = await setDefaultCustomTemplate(body.templateId);
    if (!template) {
      return NextResponse.json(
        { error: "Custom template not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      defaultTemplateId: template.id,
      template: { id: template.id, name: template.name },
    });
  } catch (error) {
    console.error("Unable to set default custom template:", error);
    return NextResponse.json(
      { error: "Unable to set the default custom template" },
      { status: 500 }
    );
  }
};
