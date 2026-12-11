import { Router } from "express";
import { isDatabaseReady as checkDatabaseReady } from "../config/database.js";
import { customTemplateStorage } from "../services/customTemplateStorage.js";

export const createHealthRouter = ({
  isDatabaseReady = checkDatabaseReady,
  isTemplateStorageReady = () => customTemplateStorage.checkStorageHealth(),
} = {}) => {
  const router = Router();

  router.get("/", (request, response) => {
    response.json({
      status: "ok",
      service: "resume-rewriter-backend",
    });
  });

  router.get("/ready", async (request, response) => {
    let ready = false;
    try {
      ready =
        isDatabaseReady() && (await isTemplateStorageReady()) === true;
    } catch (error) {
      console.error(
        "[health] Readiness check failed:",
        error?.code || error?.name || "UnknownError"
      );
    }

    response.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      service: "resume-rewriter-backend",
    });
  });

  return router;
};

const healthRouter = createHealthRouter();

export default healthRouter;
