import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { User } from "../src/models/User.js";

describe("User model", () => {
  test("normalizes email and applies safe user defaults", () => {
    const user = new User({
      email: " Admin@Example.com ",
      passwordHash: "bcrypt-hash",
    });

    assert.equal(user.email, "admin@example.com");
    assert.equal(user.role, "recruiter");
    assert.equal(user.isActive, true);
    assert.equal(user.passwordHash, "bcrypt-hash");
  });

  test("requires unique indexed email, password hash, and a valid role", async () => {
    const emailIndexes = User.schema
      .indexes()
      .filter(([fields]) => fields.email === 1);
    assert.ok(emailIndexes.some(([, options]) => options.unique === true));
    assert.equal(User.schema.path("passwordHash").options.select, false);

    const invalidUser = new User({
      email: "invalid",
      passwordHash: "hash",
      role: "superuser",
    });
    await assert.rejects(invalidUser.validate(), (error) => {
      assert.ok(error.errors.email);
      assert.ok(error.errors.role);
      return true;
    });
  });

  test("does not serialize password hashes or MongoDB identifiers", () => {
    const user = new User({
      email: "admin@example.com",
      passwordHash: "private-hash",
      role: "admin",
    });
    const serialized = user.toJSON();

    assert.equal(serialized.passwordHash, undefined);
    assert.equal(serialized._id, undefined);
    assert.equal(serialized.email, "admin@example.com");
  });
});
