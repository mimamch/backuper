import assert from "node:assert/strict";
import { test } from "node:test";
import { describeTarget, mergeSecrets, planConfig, publicConfig } from "./handlers.ts";

const pg = { host: "db", port: 5432, database: "app", username: "u", password: "s3cret" };

test("publicConfig never sends the postgres password to the browser", () => {
  assert.deepEqual(publicConfig("postgresql", pg), { host: "db", port: 5432, database: "app", username: "u" });
});

test("a blank password on edit keeps the saved one; a new one replaces it", () => {
  const blank = planConfig.parse({ type: "postgresql", config: { ...pg, password: "" } });
  assert.equal((mergeSecrets(blank, pg).config as typeof pg).password, "s3cret");
  const changed = planConfig.parse({ type: "postgresql", config: { ...pg, password: "new" } });
  assert.equal((mergeSecrets(changed, pg).config as typeof pg).password, "new");
});

test("each database type parses its form input and hides its secret", () => {
  const cases = [
    { type: "mysql", config: { host: "db", port: "3306", database: "app", username: "root", password: "pw" }, secret: "password" },
    { type: "mongodb", config: { uri: "mongodb+srv://u:pw@cluster/", database: "app" }, secret: "uri" },
    { type: "redis", config: { host: "cache", port: "6379", username: "", password: "pw" }, secret: "password" },
  ] as const;
  for (const { type, config, secret } of cases) {
    const p = planConfig.parse({ type, config });
    assert.ok(!(secret in publicConfig(p.type, p.config)), `${type} leaks ${secret}`);
    // blank secret on edit is accepted, then filled from the saved config
    const blank = planConfig.parse({ type, config: { ...config, [secret]: "" } });
    assert.equal((mergeSecrets(blank, p.config).config as Record<string, unknown>)[secret], (config as Record<string, unknown>)[secret]);
  }
  assert.throws(() => planConfig.parse({ type: "mongodb", config: { uri: "http://x", database: "app" } }));
});

test("a restore target is logged without its password", () => {
  const mongo = planConfig.parse({ type: "mongodb", config: { uri: "mongodb+srv://u:s3cret@cluster.example.net/admin?authSource=admin", database: "app" } });
  assert.equal(describeTarget(mongo), "mongodb+srv://cluster.example.net/app");
  assert.equal(describeTarget(planConfig.parse({ type: "postgresql", config: pg })), "u@db:5432/app");
});
