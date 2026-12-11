import { Router } from "express";
import { createAuthController } from "../controllers/authController.js";
import { createRequireAuth } from "../middleware/requireAuth.js";
import { User } from "../models/User.js";

export function createAuthRouter({
  UserModel = User,
  requireAuthMiddleware = createRequireAuth({ UserModel }),
} = {}) {
  const router = Router();
  const { getCurrentUser, login } = createAuthController({ UserModel });

  router.post("/login", login);
  router.get("/auth/me", requireAuthMiddleware, getCurrentUser);

  return router;
}

export default createAuthRouter();
