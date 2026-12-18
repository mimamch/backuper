import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { startScheduler } from "./backup/runner.ts";
import { importSqlite } from "./db/import-sqlite.ts";
import { importV1Config } from "./db/import-v1.ts";
import { migrate } from "./db/index.ts";
import { env } from "./env.ts";
import { log } from "./log.ts";
import { rest } from "./routes/rest.ts";

const indexHtmlPath = path.join(env.WEB_DIST, "index.html");
const indexHtml = fs.existsSync(indexHtmlPath)
  ? fs.readFileSync(indexHtmlPath, "utf8")
  : "Dashboard is not built. Run `pnpm build`, or use `pnpm dev` and open http://localhost:5173";

const app = new Hono()
  .use(logger())
  .get("/health", (c) => c.json({ status: "ok" }))
  .route("/rest", rest)
  .use("/assets/*", serveStatic({ root: env.WEB_DIST }))
  // SPA fallback: any other browser navigation gets the dashboard
  .get("*", (c, next) => {
    if (!c.req.header("accept")?.includes("text/html")) return next();
    return env.WEB_DEV_URL ? c.redirect(env.WEB_DEV_URL + c.req.path) : c.html(indexHtml);
  })
  .notFound((c) => c.json({ message: "Route not found" }, 404))
  .onError((err, c) => {
    if (err instanceof HTTPException) {
      return err.message ? c.json({ message: err.message }, err.status) : err.getResponse();
    }
    log("error", "system", `${c.req.method} ${c.req.path}: ${err.stack ?? err.message}`);
    return c.json({ message: env.NODE_ENV === "production" ? "Something went wrong, please try again later!" : err.message }, 500);
  });

await migrate();
await importSqlite();
await importV1Config();
await startScheduler();

serve({ fetch: app.fetch, port: env.PORT }, () => console.log(`backuper listening on http://localhost:${env.PORT}`));
