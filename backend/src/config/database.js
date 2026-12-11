import mongoose from "mongoose";

export const MONGODB_SERVER_SELECTION_TIMEOUT_MS = 10_000;

export const createDatabaseConnection = ({
  mongooseClient = mongoose,
  environment = process.env,
  logger = console,
  serverSelectionTimeoutMS = MONGODB_SERVER_SELECTION_TIMEOUT_MS,
} = {}) => {
  let connectionAttempt = null;
  let lifecycleListenersRegistered = false;

  const log = (level, message, details) => {
    if (typeof logger?.[level] === "function") {
      logger[level](message, details);
    }
  };

  const logSafeError = (message, error) => {
    const details = {
      errorName:
        typeof error?.name === "string" ? error.name : "UnknownError",
    };
    if (
      typeof error?.code === "string" ||
      typeof error?.code === "number"
    ) {
      details.errorCode = error.code;
    }
    log("error", message, details);
  };

  const registerLifecycleListeners = () => {
    const connection = mongooseClient.connection;
    if (
      lifecycleListenersRegistered ||
      typeof connection?.on !== "function"
    ) {
      return;
    }

    lifecycleListenersRegistered = true;
    connection.on("connected", () => {
      log("info", "[database] MongoDB connected");
    });
    connection.on("disconnected", () => {
      connectionAttempt = null;
      log("warn", "[database] MongoDB disconnected");
    });
    connection.on("error", (error) => {
      logSafeError("[database] MongoDB connection error", error);
    });
  };

  const connectDatabase = () => {
    const uri =
      typeof environment.MONGODB_URI === "string"
        ? environment.MONGODB_URI.trim()
        : "";
    if (!uri) {
      throw new Error("MONGODB_URI is required to start the backend");
    }

    if (mongooseClient.connection?.readyState === 1) {
      return Promise.resolve(mongooseClient);
    }
    if (connectionAttempt) return connectionAttempt;

    registerLifecycleListeners();
    let pendingConnection;
    try {
      pendingConnection = mongooseClient.connect(uri, {
        serverSelectionTimeoutMS,
      });
    } catch (error) {
      pendingConnection = Promise.reject(error);
    }

    const attempt = Promise.resolve(pendingConnection)
      .then(() => mongooseClient)
      .catch((error) => {
        if (connectionAttempt === attempt) connectionAttempt = null;
        logSafeError("[database] MongoDB connection attempt failed", error);
        throw new Error("Unable to connect to MongoDB");
      });

    connectionAttempt = attempt;
    return attempt;
  };

  const disconnectDatabase = async () => {
    if (mongooseClient.connection?.readyState === 0) {
      connectionAttempt = null;
      return;
    }

    try {
      await mongooseClient.disconnect();
      connectionAttempt = null;
    } catch (error) {
      logSafeError("[database] MongoDB disconnect failed", error);
      throw new Error("Unable to disconnect from MongoDB");
    }
  };

  return {
    connectDatabase,
    disconnectDatabase,
    isDatabaseReady: () => mongooseClient.connection?.readyState === 1,
  };
};

const databaseConnection = createDatabaseConnection();

export const connectDatabase = databaseConnection.connectDatabase;
export const disconnectDatabase = databaseConnection.disconnectDatabase;
export const isDatabaseReady = databaseConnection.isDatabaseReady;
