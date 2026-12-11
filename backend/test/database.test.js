import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import test from "node:test";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { createDatabaseConnection } from "../src/config/database.js";

const TEST_URI =
  "mongodb://test-user:test-password@mongo.example.test:27017/resume";

const createLogger = () => {
  const entries = [];
  return {
    entries,
    info: (...args) => entries.push(["info", ...args]),
    warn: (...args) => entries.push(["warn", ...args]),
    error: (...args) => entries.push(["error", ...args]),
  };
};

const createMockMongoose = (connectImplementation) => {
  const connection = new EventEmitter();
  connection.readyState = 0;
  const calls = { connect: [], disconnect: 0 };
  let mongooseClient;

  mongooseClient = {
    connection,
    connect(uri, options) {
      calls.connect.push({ uri, options });
      if (connectImplementation) {
        return connectImplementation({
          uri,
          options,
          connection,
          mongooseClient,
        });
      }

      connection.readyState = 1;
      connection.emit("connected");
      return Promise.resolve(mongooseClient);
    },
    async disconnect() {
      calls.disconnect += 1;
      connection.readyState = 0;
      connection.emit("disconnected");
    },
  };

  return { calls, connection, mongooseClient };
};

test("requires MONGODB_URI before attempting a connection", () => {
  const { calls, mongooseClient } = createMockMongoose();
  const database = createDatabaseConnection({
    mongooseClient,
    environment: { NODE_ENV: "production" },
    logger: createLogger(),
  });

  assert.throws(database.connectDatabase, /MONGODB_URI is required/);
  assert.equal(calls.connect.length, 0);
});

test("connects with the configured URI and server selection timeout", async () => {
  const { calls, mongooseClient } = createMockMongoose();
  const logger = createLogger();
  const database = createDatabaseConnection({
    mongooseClient,
    environment: { MONGODB_URI: TEST_URI },
    logger,
  });

  assert.equal(await database.connectDatabase(), mongooseClient);
  assert.deepEqual(calls.connect, [
    {
      uri: TEST_URI,
      options: { serverSelectionTimeoutMS: 10_000 },
    },
  ]);
  assert.equal(database.isDatabaseReady(), true);
  assert.ok(logger.entries.some(([level, message]) =>
    level === "info" && message === "[database] MongoDB connected"
  ));
});

test("does not expose credentials when a connection fails", async () => {
  const { calls, mongooseClient } = createMockMongoose(async ({ uri }) => {
    const error = new Error(`Failed to connect to ${uri}`);
    error.name = "MongoServerSelectionError";
    error.code = "ECONNREFUSED";
    throw error;
  });
  const logger = createLogger();
  const database = createDatabaseConnection({
    mongooseClient,
    environment: { MONGODB_URI: TEST_URI },
    logger,
  });

  await assert.rejects(database.connectDatabase(), {
    message: "Unable to connect to MongoDB",
  });
  assert.equal(calls.connect.length, 1);
  assert.equal(database.isDatabaseReady(), false);
  assert.equal(JSON.stringify(logger.entries).includes("test-password"), false);
});

test("shares an in-flight connection attempt", async () => {
  let resolveConnection;
  const { calls, connection, mongooseClient } = createMockMongoose(
    () =>
      new Promise((resolve) => {
        resolveConnection = () => {
          connection.readyState = 1;
          connection.emit("connected");
          resolve(mongooseClient);
        };
      })
  );
  const database = createDatabaseConnection({
    mongooseClient,
    environment: { MONGODB_URI: TEST_URI },
    logger: createLogger(),
  });

  const firstAttempt = database.connectDatabase();
  const secondAttempt = database.connectDatabase();
  assert.equal(firstAttempt, secondAttempt);

  await new Promise(setImmediate);
  assert.equal(calls.connect.length, 1);
  resolveConnection();
  await Promise.all([firstAttempt, secondAttempt]);
});

test("disconnects and updates readiness state", async () => {
  const { calls, mongooseClient } = createMockMongoose();
  const database = createDatabaseConnection({
    mongooseClient,
    environment: { MONGODB_URI: TEST_URI },
    logger: createLogger(),
  });

  await database.connectDatabase();
  assert.equal(database.isDatabaseReady(), true);

  await database.disconnectDatabase();

  assert.equal(calls.disconnect, 1);
  assert.equal(database.isDatabaseReady(), false);
});

test("app import does not connect to MongoDB", () => {
  assert.equal(typeof createApp, "function");
  assert.equal(mongoose.connection.readyState, 0);
});

test("health readiness reflects MongoDB state without changing liveness", async () => {
  let databaseReady = true;
  let templateStorageReady = true;
  const app = createApp({
    isDatabaseReady: () => databaseReady,
    isTemplateStorageReady: () => templateStorageReady,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const readyResponse = await fetch(`${baseUrl}/health/ready`);
    assert.equal(readyResponse.status, 200);
    assert.deepEqual(await readyResponse.json(), {
      status: "ready",
      service: "resume-rewriter-backend",
    });

    templateStorageReady = false;
    const storageUnavailableResponse = await fetch(
      `${baseUrl}/health/ready`
    );
    assert.equal(storageUnavailableResponse.status, 503);
    assert.deepEqual(await storageUnavailableResponse.json(), {
      status: "not_ready",
      service: "resume-rewriter-backend",
    });

    templateStorageReady = true;
    databaseReady = false;
    const unavailableResponse = await fetch(`${baseUrl}/health/ready`);
    assert.equal(unavailableResponse.status, 503);
    assert.deepEqual(await unavailableResponse.json(), {
      status: "not_ready",
      service: "resume-rewriter-backend",
    });

    const livenessResponse = await fetch(`${baseUrl}/health`);
    assert.equal(livenessResponse.status, 200);
    assert.deepEqual(await livenessResponse.json(), {
      status: "ok",
      service: "resume-rewriter-backend",
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
