import { Router } from "express";
import { createSettingsController } from "../controllers/settingsController.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { UserSettings } from "../models/UserSettings.js";

export function createSettingsRouter({
  SettingsModel = UserSettings,
  requireAuthMiddleware = requireAuth,
} = {}) {
  const router = Router();
  const controller = createSettingsController({ SettingsModel });

  router.get("/", requireAuthMiddleware, controller.get);
  router.put("/", requireAuthMiddleware, controller.update);

  return router;
}
