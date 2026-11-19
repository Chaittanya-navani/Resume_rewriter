import {
  AuthConfigurationError,
  createAccessToken,
  getAuthConfiguration,
} from "../utils/auth.js";

export function login(request, response) {
  let configuration;
  try {
    configuration = getAuthConfiguration();
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      return response
        .status(500)
        .json({ error: "Authentication service is not configured" });
    }
    throw error;
  }

  const { email, password } = request.body ?? {};
  if (
    typeof email !== "string" ||
    !email ||
    typeof password !== "string" ||
    !password
  ) {
    return response
      .status(400)
      .json({ error: "Email and password are required" });
  }

  if (email !== configuration.email || password !== configuration.password) {
    return response.status(401).json({ error: "Invalid credentials" });
  }

  try {
    const token = createAccessToken(
      configuration.email,
      configuration.jwtSecret
    );
    return response.status(200).json({ token });
  } catch {
    console.error("Authentication token creation failed");
    return response
      .status(500)
      .json({ error: "Unable to create authentication token" });
  }
}

export function getCurrentUser(request, response) {
  return response.json({ user: { email: request.auth.sub } });
}
