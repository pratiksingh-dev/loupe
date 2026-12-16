import { readFile } from "node:fs/promises";
import path from "node:path";
import { zip } from "@/lib/zip";

/** The Loupe plugin for Figma, set up for this Loupe (its API address filled in). */
export async function GET() {
  const api = (process.env.NEXT_PUBLIC_API_URL ?? process.env.API_URL ?? "http://localhost:4000").replace(/\/$/, "");
  const dir = path.join(process.cwd(), "figma-plugin");
  const enc = new TextEncoder();
  const files = await Promise.all(
    ["manifest.json", "code.js", "ui.html"].map(async (name) => ({
      name: `Loupe plugin/${name}`,
      data: enc.encode((await readFile(path.join(dir, name), "utf8")).replaceAll("__LOUPE_API__", api)),
    })),
  );
  return new Response(Buffer.from(zip(files)), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="loupe-figma-plugin.zip"',
      "cache-control": "public, max-age=300",
    },
  });
}
