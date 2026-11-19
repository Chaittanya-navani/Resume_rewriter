import jwt from "jsonwebtoken";

const TOKEN_EXPIRY = "1h";

export class AuthConfigurationError extends Error {
  constructor() {
    super("Authentication service is not configured");
    this.name = "AuthConfigurationError";
  }
}

export function getAuthConfiguration(environment = process.env) {
  const { EMAIL, PASSWORD } = environment;
  const jwtSecret = getJwtSecret(environment);

  if (
    typeof EMAIL !== "string" ||
    !EMAIL.trim() ||
    typeof PASSWORD !== "string" ||
    !PASSWORD
  ) {
    throw new AuthConfigurationError();
  }

  return { email: EMAIL, password: PASSWORD, jwtSecret };
}

export function getJwtSecret(environment = process.env) {
  const secret = environment.JWT_SECRET;
  if (typeof secret !== "string" || !secret.trim()) {
    throw new AuthConfigurationError();
  }
  return secret;
}

export function createAccessToken(subject, secret) {
  if (typeof secret !== "string" || !secret.trim()) {
    throw new AuthConfigurationError();
  }
  if (typeof subject !== "string" || !subject) {
    throw new TypeError("A token subject is required");
  }

  return jwt.sign({ sub: subject }, secret, {
    algorithm: "HS256",
    expiresIn: TOKEN_EXPIRY,
  });
}

export function verifyAccessToken(token, secret) {
  if (typeof secret !== "string" || !secret.trim()) {
    throw new AuthConfigurationError();
  }

  const payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
  if (
    typeof payload !== "object" ||
    payload === null ||
    typeof payload.sub !== "string" ||
    !payload.sub
  ) {
    throw new jwt.JsonWebTokenError("Token subject is invalid");
  }

  return { sub: payload.sub };
}
