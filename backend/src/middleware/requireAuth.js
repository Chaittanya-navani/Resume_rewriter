import {
  AuthConfigurationError,
  getJwtSecret,
  verifyAccessToken,
} from "../utils/auth.js";
import { User } from "../models/User.js";
import { isValidEmail, normalizeEmail } from "../utils/email.js";

export const createRequireAuth = ({
  UserModel = User,
  jwtSecretProvider = getJwtSecret,
  tokenVerifier = verifyAccessToken,
} = {}) =>
  async function requireAuth(request, response, next) {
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
      secret = jwtSecretProvider();
    } catch (error) {
      if (error instanceof AuthConfigurationError) {
        return response
          .status(500)
          .json({ error: "Authentication service is not configured" });
      }
      return next(error);
    }

    let tokenPayload;
    try {
      tokenPayload = tokenVerifier(match[1], secret);
    } catch {
      return response.status(401).json({ error: "Invalid or expired token" });
    }

    const email = normalizeEmail(tokenPayload.sub);
    if (!isValidEmail(email)) {
      return response.status(401).json({ error: "Invalid or expired token" });
    }

    try {
      const user = await UserModel.findOne({
        email,
        isActive: true,
      }).select("_id email role isActive");
      if (!user) {
        return response.status(401).json({ error: "Invalid or expired token" });
      }

      request.auth = tokenPayload;
      request.user = {
        id: user._id.toString(),
        email: user.email,
        role: user.role,
      };
      return next();
    } catch (error) {
      return next(error);
    }
  };

export const requireAuth = createRequireAuth();
