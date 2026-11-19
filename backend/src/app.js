import cors from "cors";
import express from "express";
import authRouter from "./routes/authRoutes.js";
import { createCustomTemplateRouter } from "./routes/customTemplateRoutes.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFoundHandler.js";
import healthRouter from "./routes/health.js";
import { createAtsRouter } from "./routes/atsRoutes.js";
import { createResumeRewriteRouter } from "./routes/resumeRewriteRoutes.js";
import { customTemplateStorage } from "./services/customTemplateStorage.js";

const localDevelopmentOrigin = "http://localhost:3000";

export function createApp({
  templateStorage = customTemplateStorage,
  resumeRewriteService,
  atsService,
} = {}) {
  const app = express();
  const allowedOrigins = new Set(
    (process.env.FRONTEND_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  );

  if (process.env.NODE_ENV !== "production") {
    allowedOrigins.add(localDevelopmentOrigin);
  }

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          return callback(null, false);
        }

        return callback(null, allowedOrigins.has(origin));
      },
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type"],
    })
  );
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  app.use("/health", healthRouter);
  app.use("/api", authRouter);
  app.use(
    "/api/custom-templates",
    createCustomTemplateRouter(templateStorage)
  );
  app.use(
    "/api/new-resume-rewrite",
    createResumeRewriteRouter({ templateStorage, resumeRewriteService })
  );
  app.use("/api/ats", createAtsRouter({ atsService }));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

export default app;
