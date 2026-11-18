import jwt from "jsonwebtoken";
import { NextResponse } from "next/server";

export const POST = async (req) => {
  let credentials;
  try {
    credentials = await req.json();
  } catch (error) {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const missingEnvironmentVariables = ["EMAIL", "PASSWORD", "JWT_SECRET"].filter(
    (name) => !process.env[name]
  );
  if (missingEnvironmentVariables.length > 0) {
    console.error(
      "Login route is missing required environment variables:",
      missingEnvironmentVariables.join(", ")
    );
    return NextResponse.json(
      {
        error: "Login service is missing required environment configuration",
        missingEnvironmentVariables,
      },
      { status: 500 }
    );
  }

  const { email, password } = credentials ?? {};
  if (typeof email !== "string" || typeof password !== "string") {
    return NextResponse.json(
      { error: "Email and password are required" },
      { status: 400 }
    );
  }

  if (email !== process.env.EMAIL || password !== process.env.PASSWORD) {
    return NextResponse.json(
      { error: "Invalid credentials" },
      { status: 401 }
    );
  }

  try {
    const token = jwt.sign(
      { email, password },
      process.env.JWT_SECRET
    );
    return NextResponse.json({ token }, { status: 200 });
  } catch (error) {
    console.error("Failed to create login token:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create login token",
      },
      { status: 500 }
    );
  }
};
