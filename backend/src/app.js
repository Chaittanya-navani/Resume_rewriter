import cors from "cors";
import express from "express";
import { createAuthRouter } from "./routes/authRoutes.js";
import { createCustomTemplateRouter } from "./routes/customTemplateRoutes.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFoundHandler.js";
import { createHealthRouter } from "./routes/health.js";
import { createAtsRouter } from "./routes/atsRoutes.js";
import { createResumeRewriteRouter } from "./routes/resumeRewriteRoutes.js";
import { customTemplateStorage } from "./services/customTemplateStorage.js";
import { isDatabaseReady as checkDatabaseReady } from "./config/database.js";
import { createRequireAuth } from "./middleware/requireAuth.js";
import { User } from "./models/User.js";
import { UserSettings } from "./models/UserSettings.js";
import { createSettingsRouter } from "./routes/settingsRoutes.js";

const localDevelopmentOrigin = "http://localhost:3000";

export function createApp({
  templateStorage = customTemplateStorage,
  resumeRewriteService,
  atsService,
  isDatabaseReady = checkDatabaseReady,
  isTemplateStorageReady = () => templateStorage.checkStorageHealth(),
  UserModel = User,
  SettingsModel = UserSettings,
} = {}) {
  const app = express();
  const requireAuthMiddleware = createRequireAuth({ UserModel });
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

  app.use(
    "/health",
    createHealthRouter({ isDatabaseReady, isTemplateStorageReady })
  );
  app.use("/api", createAuthRouter({ UserModel, requireAuthMiddleware }));
  app.use(
    "/api/settings",
    createSettingsRouter({ SettingsModel, requireAuthMiddleware })
  );
  app.use(
    "/api/custom-templates",
    createCustomTemplateRouter(templateStorage, { requireAuthMiddleware })
  );
  app.use(
    "/api/new-resume-rewrite",
    createResumeRewriteRouter({
      templateStorage,
      resumeRewriteService,
      requireAuthMiddleware,
    })
  );
  app.use(
    "/api/ats",
    createAtsRouter({ atsService, requireAuthMiddleware })
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

export default app;
