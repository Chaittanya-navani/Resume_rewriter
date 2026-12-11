import bcrypt from "bcryptjs";
import {
  AuthConfigurationError,
  createAccessToken,
  getJwtSecret,
} from "../utils/auth.js";
import { User } from "../models/User.js";
import { isValidEmail, normalizeEmail } from "../utils/email.js";

const MAX_BCRYPT_PASSWORD_BYTES = 72;

export const createAuthController = ({
  UserModel = User,
  passwordVerifier = bcrypt.compare,
  jwtSecretProvider = getJwtSecret,
} = {}) => {
  const login = async (request, response, next) => {
    const { email, password } = request.body ?? {};
    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return response
        .status(400)
        .json({ error: "Email and password are required" });
    }

    const normalizedEmail = normalizeEmail(email);
    if (!isValidEmail(normalizedEmail)) {
      return response.status(400).json({ error: "Invalid email address" });
    }
    if (Buffer.byteLength(password, "utf8") > MAX_BCRYPT_PASSWORD_BYTES) {
      return response.status(401).json({ error: "Invalid credentials" });
    }

    let jwtSecret;
    try {
      jwtSecret = jwtSecretProvider();
    } catch (error) {
      if (error instanceof AuthConfigurationError) {
        return response
          .status(500)
          .json({ error: "Authentication service is not configured" });
      }
      return next(error);
    }

    try {
      const user = await UserModel.findOne({ email: normalizedEmail }).select(
        "+passwordHash"
      );
      if (!user || !user.isActive) {
        return response.status(401).json({ error: "Invalid credentials" });
      }

      const passwordMatches = await passwordVerifier(
        password,
        user.passwordHash
      );
      if (!passwordMatches) {
        return response.status(401).json({ error: "Invalid credentials" });
      }

      const token = createAccessToken(user.email, jwtSecret);
      return response.status(200).json({ token });
    } catch (error) {
      return next(error);
    }
  };

  const getCurrentUser = (request, response) =>
    response.json({
      user: {
        email: request.user.email,
        role: request.user.role,
      },
    });

  return { getCurrentUser, login };
};

const authController = createAuthController();

export const { getCurrentUser, login } = authController;
