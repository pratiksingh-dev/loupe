import { createDb } from "@loupe/db";
import { buildApp } from "./app.js";

const db = process.env.DATABASE_URL ? createDb().db : undefined;
const app = await buildApp({ db, version: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) });

const port = Number(process.env.PORT ?? 4000);
await app.listen({ port, host: "0.0.0.0" });
