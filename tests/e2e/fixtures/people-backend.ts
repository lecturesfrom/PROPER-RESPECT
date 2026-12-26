import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

// The repository's own Convex functions and schema, run in memory by convex-test. Nothing here reaches a deployment, Clerk
// or a provider. It answers the page through `call` (tests/e2e/new-people.spec.ts) and the Next server through the same
// HTTP query route a deployment has, so a page published in the browser is the one the site then serves.

export type Person = Readonly<{ id: string; email: string; fullName: string | null }>;
export type CallKind = "query" | "mutation" | "action";
export type CallResult = { value: unknown } | { failure: { message: string; data?: unknown } };

type Callable = { query: Run; mutation: Run; action: Run };
type Run = (reference: unknown, args: unknown) => Promise<unknown>;
type Ctx = { db: { insert: (table: string, row: Record<string, unknown>) => Promise<string>; query: (table: string) => { collect: () => Promise<Record<string, unknown>[]> } } };
type Backend = Callable & { withIdentity: (identity: Record<string, unknown>) => Callable; run: <T>(work: (ctx: Ctx) => Promise<T>) => Promise<T> };

// Inside node_modules so the bundle finds its packages and no source check reads it.
const output = path.resolve("node_modules/.cache/new-people-backend");

async function backendModule(): Promise<{ start: () => Backend; tables: readonly string[]; reference: (name: string) => unknown }> {
  const files = [...readdirSync("convex").filter(name => /^[A-Za-z]+\.(ts|js)$/.test(name) && !name.endsWith(".config.ts")), "_generated/api.js", "_generated/server.js"];
  await build({
    stdin: { resolveDir: process.cwd(), loader: "ts", contents: `
      import { convexTest } from "convex-test";
      import { makeFunctionReference } from "convex/server";
      import schema from "./convex/schema";
      const modules = {${files.map(name => `"./${name}": () => import("./convex/${name}")`).join(",")}};
      export const start = () => convexTest(schema, modules);
      export const tables = Object.keys(schema.tables);
      export const reference = name => makeFunctionReference(name);` },
    bundle: true, platform: "node", format: "esm", packages: "external", outfile: `${output}/backend.mjs`, logLevel: "error",
  });
  return import(pathToFileURL(`${output}/backend.mjs`).href);
}

/** A deployment hides a plain error's text from the browser, so a message only a developer should see fails the run here too. */
function failure(error: unknown): CallResult {
  if (error && typeof error === "object" && Symbol.for("ConvexError") in error) {
    const { data } = error as { data: unknown };
    return { failure: { message: String((error as Error).message), data } };
  }
  return { failure: { message: "[CONVEX] Server Error" } };
}

// The browser and the HTTP route both send plain JSON; none of these functions takes a value JSON can't carry.
const plain = (value: unknown) => value === undefined ? null : JSON.parse(JSON.stringify(value)) as unknown;

export async function startPeopleBackend(port: number) {
  mkdirSync(output, { recursive: true });
  writeFileSync(`${output}/package.json`, JSON.stringify({ type: "module" }));
  const { start, tables, reference } = await backendModule();
  const backend = start();
  const call = async (kind: CallKind, name: string, args: unknown, person: Person | null): Promise<CallResult> => {
    const caller = person ? backend.withIdentity({ subject: person.id, email: person.email, ...(person.fullName ? { name: person.fullName } : {}) }) : backend;
    try {
      return { value: plain(await caller[kind](reference(name), args ?? {})) };
    } catch (error) {
      return failure(error);
    }
  };
  const server: Server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", part => parts.push(part));
    request.on("end", () => void (async () => {
      const respond = (status: number, body: unknown) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
      if (request.method !== "POST" || !request.url?.startsWith("/api/query")) return respond(404, {});
      const { path: name, args } = JSON.parse(Buffer.concat(parts).toString("utf8")) as { path: string; args: unknown[] };
      // A visitor is never signed in, so the site's own reads get no identity.
      const result = await call("query", name, args[0], null);
      if ("failure" in result) return respond(200, { status: "error", errorMessage: result.failure.message, logLines: [] });
      return respond(200, { status: "success", value: result.value, logLines: [] });
    })());
  });
  await new Promise<void>(resolve => server.listen(port, "127.0.0.1", resolve));
  return {
    call,
    /** Every stored row, by table. */
    rows: () => backend.run(async ctx => Object.fromEntries(await Promise.all(tables.map(async table => [table, await ctx.db.query(table).collect()] as const)))),
    /** Gives a person a connected mailbox, which only Google's own consent screen can do for real. */
    connectMailbox: (person: Person) => backend.run(async ctx => {
      const owner = (await ctx.db.query("users").collect()).find(user => user.authSubject === person.id)!;
      const at = new Date().toISOString();
      const evidenceSourceId = await ctx.db.insert("evidenceSources", { userId: owner._id, type: "GMAIL", connectedAt: at });
      await ctx.db.insert("mailboxAccounts", { ownerId: owner._id, provider: "GOOGLE", providerAccountId: person.id, evidenceSourceId, accountLabel: "Synthetic mailbox", scopes: [],
        status: "CONNECTED", generation: 1, cursor: null, connectedAt: at, updatedAt: at });
    }),
    stop: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
export type PeopleBackend = Awaited<ReturnType<typeof startPeopleBackend>>;
