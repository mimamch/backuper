// Forgot the dashboard password: `pnpm --filter server reset-password` (or `node apps/server/src/reset-password.ts` in Docker)
import readline from "node:readline/promises";
import { hashPassword } from "./auth/crypto.ts";
import { db, migrate } from "./db/index.ts";

await migrate();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const email = (await rl.question("Email: ")).trim().toLowerCase();
const password = await rl.question("New password (min 8 characters): ");
rl.close();
if (password.length < 8) {
  console.error("Password must be at least 8 characters");
  process.exit(1);
}
const user = await db
  .updateTable("users")
  .set({ password_hash: await hashPassword(password) })
  .where("email", "=", email)
  .returning("id")
  .executeTakeFirst();
if (user) await db.deleteFrom("auth_sessions").where("user_id", "=", user.id).execute(); // sign out everywhere
await db.destroy();
console.log(user ? "Password updated. Other devices were signed out." : `No user with email ${email}`);
process.exit(user ? 0 : 1);
