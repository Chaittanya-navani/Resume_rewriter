import assert from "node:assert/strict";
import { describe, test } from "node:test";
import bcrypt from "bcryptjs";
import { createAdminBootstrap } from "../src/services/bootstrapAdmin.js";

const adminPassword = "a-secure-test-password";

function createUserModel(existingAdmin = null) {
  const model = {
    admin: existingAdmin,
    existsCalls: 0,
    createdUsers: [],
    async exists({ role }) {
      model.existsCalls += 1;
      return role === "admin" ? model.admin : null;
    },
    async create(user) {
      model.createdUsers.push(user);
      model.admin = { _id: "created-admin" };
      return user;
    },
  };
  return model;
}

describe("initial administrator bootstrap", () => {
  test("creates an administrator with a bcrypt hash and normalized email", async () => {
    const UserModel = createUserModel();
    const bootstrap = createAdminBootstrap({
      UserModel,
      environment: {
        INITIAL_ADMIN_EMAIL: " Admin@Example.com ",
        INITIAL_ADMIN_PASSWORD: adminPassword,
      },
    });

    assert.deepEqual(await bootstrap(), { status: "created" });
    const createdAdmin = UserModel.createdUsers[0];
    assert.equal(createdAdmin.email, "admin@example.com");
    assert.equal(createdAdmin.role, "admin");
    assert.equal(createdAdmin.isActive, true);
    assert.notEqual(createdAdmin.passwordHash, adminPassword);
    assert.equal(await bcrypt.compare(adminPassword, createdAdmin.passwordHash), true);

    assert.deepEqual(await bootstrap(), { status: "created" });
    assert.equal(UserModel.existsCalls, 1);
    assert.equal(UserModel.createdUsers.length, 1);
  });

  test("is a no-op for an existing administrator without resetting its password", async () => {
    const existingAdmin = {
      _id: "existing-admin",
      passwordHash: "existing-password-hash",
    };
    const UserModel = createUserModel(existingAdmin);
    const bootstrap = createAdminBootstrap({
      UserModel,
      environment: {},
    });

    assert.deepEqual(await bootstrap(), { status: "existing" });
    assert.equal(UserModel.admin, existingAdmin);
    assert.equal(UserModel.admin.passwordHash, "existing-password-hash");
    assert.equal(UserModel.createdUsers.length, 0);
  });

  test("rejects missing or invalid bootstrap configuration safely", async () => {
    const UserModel = createUserModel();
    const missingEmail = createAdminBootstrap({
      UserModel,
      environment: { INITIAL_ADMIN_PASSWORD: adminPassword },
    });
    await assert.rejects(missingEmail(), /INITIAL_ADMIN_EMAIL/);

    const invalidEmail = createAdminBootstrap({
      UserModel,
      environment: {
        INITIAL_ADMIN_EMAIL: "not-an-email",
        INITIAL_ADMIN_PASSWORD: adminPassword,
      },
    });
    await assert.rejects(invalidEmail(), /INITIAL_ADMIN_EMAIL/);

    const shortPassword = createAdminBootstrap({
      UserModel,
      environment: {
        INITIAL_ADMIN_EMAIL: "admin@example.com",
        INITIAL_ADMIN_PASSWORD: "short",
      },
    });
    await assert.rejects(shortPassword(), /INITIAL_ADMIN_PASSWORD/);
  });

  test("retries a failed attempt instead of caching a rejected bootstrap", async () => {
    let existingAdmin = null;
    let attempts = 0;
    const UserModel = {
      async exists() {
        attempts += 1;
        if (attempts === 1) throw new Error("database failure");
        return existingAdmin;
      },
      async create(user) {
        existingAdmin = { _id: "created-admin" };
        assert.equal(await bcrypt.compare(adminPassword, user.passwordHash), true);
        return user;
      },
    };
    const bootstrap = createAdminBootstrap({
      UserModel,
      environment: {
        INITIAL_ADMIN_EMAIL: "admin@example.com",
        INITIAL_ADMIN_PASSWORD: adminPassword,
      },
    });

    await assert.rejects(bootstrap(), /Unable to check/);
    assert.deepEqual(await bootstrap(), { status: "created" });
    assert.equal(attempts, 2);
  });
});
