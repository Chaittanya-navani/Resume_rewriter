import app from "./app.js";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/database.js";
import { bootstrapInitialAdmin } from "./services/bootstrapAdmin.js";
import { customTemplateStorage } from "./services/customTemplateStorage.js";

const port = Number(process.env.PORT || 5000);
const host = "0.0.0.0";

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}

let server;
let shuttingDown = false;
let shutdownPromise;

const listen = () =>
  new Promise((resolve, reject) => {
    const httpServer = app.listen(port, host);
    const onListening = () => {
      httpServer.off("error", onError);
      resolve(httpServer);
    };
    const onError = (error) => {
      httpServer.off("listening", onListening);
      httpServer.close(() => reject(error));
    };

    httpServer.once("listening", onListening);
    httpServer.once("error", onError);
  });

const closeServer = (httpServer) =>
  new Promise((resolve, reject) => {
    httpServer.close((error) => (error ? reject(error) : resolve()));
  });

const shutdown = (signal) => {
  if (shutdownPromise) return shutdownPromise;
  shuttingDown = true;
  console.info(`[server] Received ${signal}; shutting down`);

  shutdownPromise = (async () => {
    let shutdownFailed = false;
    if (server) {
      const currentServer = server;
      server = null;
      try {
        await closeServer(currentServer);
        console.info("[server] HTTP server closed");
      } catch (error) {
        shutdownFailed = true;
        console.error(
          "[server] HTTP server shutdown failed:",
          error?.code || error?.name || "UnknownError"
        );
      }
    }

    try {
      await disconnectDatabase();
      console.info("[server] MongoDB connection closed");
    } catch (error) {
      shutdownFailed = true;
      console.error(
        "[server] MongoDB shutdown failed:",
        error?.message || "Unable to disconnect from MongoDB"
      );
    }

    if (shutdownFailed) process.exitCode = 1;
  })();

  return shutdownPromise;
};

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  await connectDatabase();
  if (shuttingDown) {
    await disconnectDatabase();
  } else {
    const adminBootstrap = await bootstrapInitialAdmin();
    console.info(`[server] Initial administrator: ${adminBootstrap.status}`);

    const metadataMigration =
      await customTemplateStorage.migrateLegacyMetadata();
    console.info(
      `[server] Custom-template metadata migration: ${metadataMigration.status}`
    );

    const initialization =
      await customTemplateStorage.initializeDefaultCustomTemplate();
    if (initialization.status === "asset-missing") {
      console.warn(
        `Initial DOCX template is missing: ${initialization.assetPath}`
      );
    } else if (initialization.status === "invalid-default") {
      throw new Error(
        "Configured default custom template is invalid or its file is missing"
      );
    }

    if (!(await customTemplateStorage.checkStorageHealth())) {
      throw new Error(
        "Custom-template storage is not readable, writable, or valid"
      );
    }

    if (!shuttingDown) {
      server = await listen();
      server.on("error", (error) => {
        console.error(
          "[server] HTTP server error:",
          error?.code || error?.name || "UnknownError"
        );
        void shutdown("HTTP server error");
      });

      if (shuttingDown) {
        const currentServer = server;
        server = null;
        await closeServer(currentServer);
        await disconnectDatabase();
      } else {
        console.log(
          `Resume Rewriter backend listening on ${host}:${port}`
        );
      }
    }
  }
} catch (error) {
  if (!shuttingDown) {
    console.error(
      "[server] Startup failed:",
      error?.message || "Unexpected startup error"
    );
    process.exitCode = 1;
  }
  try {
    await disconnectDatabase();
  } catch (disconnectError) {
    console.error(
      "[server] MongoDB cleanup failed:",
      disconnectError?.message || "Unable to disconnect from MongoDB"
    );
  }
}
