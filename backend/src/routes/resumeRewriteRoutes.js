import { Router } from "express";
import { createResumeRewriteController } from "../controllers/resumeRewriteController.js";
import { parseResumeUpload } from "../middleware/resumeUpload.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { customTemplateStorage } from "../services/customTemplateStorage.js";
import { createResumeRewriteService } from "../services/resumeRewriteService.js";

export function createResumeRewriteRouter({
  templateStorage = customTemplateStorage,
  resumeRewriteService = createResumeRewriteService({ templateStorage }),
} = {}) {
  const router = Router();
  const controller = createResumeRewriteController(resumeRewriteService);

  router.post("/", requireAuth, parseResumeUpload, controller);

  return router;
}
