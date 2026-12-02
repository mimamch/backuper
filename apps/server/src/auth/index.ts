import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { db, now, type DB } from "../db/index.ts";
import { randomToken, sha256 } from "./crypto.ts";

export type User = Omit<DB["users"], "password_hash">;
export type AuthEnv = { Variables: { user: User } };

const COOKIE = "backuper_session";
const SESSION_DAYS = 30;

export const startLoginSession = async (c: Context, userId: string) => {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db
    .insertInto("auth_sessions")
    .values({ id: sha256(token), user_id: userId, expires_at: expires.toISOString() })
    .execute();
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: new URL(c.req.url).protocol === "https:",
    path: "/",
    expires,
  });
};

export const endLoginSession = async (c: Context) => {
  const token = getCookie(c, COOKIE);
  if (token) await db.deleteFrom("auth_sessions").where("id", "=", sha256(token)).execute();
  deleteCookie(c, COOKIE, { path: "/" });
};

export const getCurrentUser = async (c: Context): Promise<User | undefined> => {
  const token = getCookie(c, COOKIE);
  if (!token) return;
  return db
    .selectFrom("auth_sessions")
    .innerJoin("users", "users.id", "auth_sessions.user_id")
    .select(["users.id", "email", "name", "created_at"])
    .where("auth_sessions.id", "=", sha256(token))
    .where("expires_at", ">", now())
    .executeTakeFirst();
};

export const requireUser = createMiddleware<AuthEnv>(async (c, next) => {
  const user = await getCurrentUser(c);
  if (!user) throw new HTTPException(401, { message: "Unauthorized" });
  c.set("user", user);
  await next();
});
