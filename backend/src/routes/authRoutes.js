import { Router } from "express";
import {
  getCurrentUser,
  login,
} from "../controllers/authController.js";
import { requireAuth } from "../middleware/requireAuth.js";

const router = Router();

router.post("/login", login);
router.get("/auth/me", requireAuth, getCurrentUser);

export default router;
