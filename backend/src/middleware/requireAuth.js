import {
  AuthConfigurationError,
  getJwtSecret,
  verifyAccessToken,
} from "../utils/auth.js";

export function requireAuth(request, response, next) {
  const authorization = request.get("authorization");
  if (!authorization) {
    return response
      .status(401)
      .json({ error: "Authorization header with Bearer token is required" });
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  if (!match) {
    return response
      .status(401)
      .json({ error: "Authorization header must use a Bearer token" });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      return response
        .status(500)
        .json({ error: "Authentication service is not configured" });
    }
    return next(error);
  }

  try {
    request.auth = verifyAccessToken(match[1], secret);
    return next();
  } catch {
    return response.status(401).json({ error: "Invalid or expired token" });
  }
}
