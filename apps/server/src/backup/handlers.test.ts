import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeSecrets, planConfig, publicConfig } from "./handlers.ts";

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
