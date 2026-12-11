import { Router } from "express";
import { createCustomTemplateController } from "../controllers/customTemplateController.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { parseTemplateUpload } from "../middleware/templateUpload.js";
import { customTemplateStorage } from "../services/customTemplateStorage.js";

export function createCustomTemplateRouter(
  storage = customTemplateStorage,
  { requireAuthMiddleware = requireAuth } = {}
) {
  const router = Router();
  const controller = createCustomTemplateController(storage);

  router.use(requireAuthMiddleware);
  router.get("/", controller.list);
  router.post("/", parseTemplateUpload, controller.upload);
  router.put("/default", controller.setDefault);
  router.get("/:templateId", controller.getFile);
  router.delete("/:templateId", controller.delete);

  return router;
}
