import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { isValidEmail, normalizeEmail } from "../utils/email.js";

export const BCRYPT_COST = 12;
export const MIN_INITIAL_ADMIN_PASSWORD_LENGTH = 12;
export const MAX_BCRYPT_PASSWORD_BYTES = 72;

export const createAdminBootstrap = ({
  UserModel = User,
  hashPassword = bcrypt.hash,
  environment = process.env,
} = {}) => {
  let bootstrapAttempt;

  const bootstrap = async () => {
    let existingAdmin;
    try {
      existingAdmin = await UserModel.exists({ role: "admin" });
    } catch {
      throw new Error("Unable to check for an existing administrator account");
    }

    if (existingAdmin) return { status: "existing" };

    const email = normalizeEmail(environment.INITIAL_ADMIN_EMAIL);
    const password = environment.INITIAL_ADMIN_PASSWORD;
    if (!isValidEmail(email)) {
      throw new Error("INITIAL_ADMIN_EMAIL must be a valid email address");
    }
    if (
      typeof password !== "string" ||
      password.length < MIN_INITIAL_ADMIN_PASSWORD_LENGTH ||
      Buffer.byteLength(password, "utf8") > MAX_BCRYPT_PASSWORD_BYTES
    ) {
      throw new Error(
        "INITIAL_ADMIN_PASSWORD must be at least 12 characters and no more than 72 UTF-8 bytes"
      );
    }

    let passwordHash;
    try {
      passwordHash = await hashPassword(password, BCRYPT_COST);
    } catch {
      throw new Error("Unable to hash the initial administrator password");
    }

    try {
      await UserModel.create({
        email,
        passwordHash,
        role: "admin",
        isActive: true,
      });
      return { status: "created" };
    } catch (error) {
      if (error?.code === 11000) {
        try {
          if (await UserModel.exists({ role: "admin" })) {
            return { status: "existing" };
          }
        } catch {
          throw new Error("Unable to verify the administrator account");
        }
      }
      throw new Error("Unable to create the initial administrator account");
    }
  };

  return () => {
    if (!bootstrapAttempt) {
      bootstrapAttempt = bootstrap().catch((error) => {
        bootstrapAttempt = null;
        throw error;
      });
    }
    return bootstrapAttempt;
  };
};

export const bootstrapInitialAdmin = createAdminBootstrap();
