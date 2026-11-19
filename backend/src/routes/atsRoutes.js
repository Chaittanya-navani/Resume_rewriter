import { Router } from "express";
import { createAtsController } from "../controllers/atsController.js";
import { parseAtsUpload } from "../middleware/atsUpload.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { createAtsService } from "../services/atsService.js";

export function createAtsRouter({ atsService = createAtsService() } = {}) {
  const router = Router();
  router.post("/", requireAuth, parseAtsUpload, createAtsController(atsService));
  return router;
}
