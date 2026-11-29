import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/server/config/env";
import { AiConfigError, createSvcWorkerClient } from "@/server/db/worker-client";
import { bearerToken, hashWorkerToken } from "./tokens";

type WorkerCtx = { tokenHash: string; db: ReturnType<typeof createSvcWorkerClient>; body: Record<string, unknown> };

const MAX_BODY = 256 * 1024;

/**
 * Shared shell for /api/worker/*: checks the bearer token's shape, hashes it with the server pepper, and gives the
 * handler a client that acts as svc_worker. The database checks the token itself (worker_* functions).
 */
export async function workerRoute(request: NextRequest, handler: (ctx: WorkerCtx) => Promise<unknown>) {
  const env = serverEnv();
  if (!env.TOKEN_HASH_PEPPER || !env.SUPABASE_JWT_SECRET)
    return NextResponse.json(
      { error: "Local AI is not set up on the server: set TOKEN_HASH_PEPPER and SUPABASE_JWT_SECRET in .env.local." },
      { status: 503 },
    );
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return NextResponse.json({ error: "Missing or malformed worker token." }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_BODY) return NextResponse.json({ error: "Request too large." }, { status: 413 });
  let body: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Body must be a JSON object." }, { status: 400 });
    }
  }

  try {
    const result = await handler({
      tokenHash: hashWorkerToken(token, env.TOKEN_HASH_PEPPER),
      db: createSvcWorkerClient(),
      body,
    });
    return NextResponse.json(result ?? { ok: true });
  } catch (e) {
    if (e instanceof AiConfigError) return NextResponse.json({ error: e.message }, { status: 503 });
    if (e instanceof WorkerDbError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("worker route failed");
    return NextResponse.json({ error: "Something went wrong on the server." }, { status: 500 });
  }
}

export class WorkerDbError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Database refusals for the worker, in plain words. */
export function workerDbError(error: { code?: string; message?: string } | null): WorkerDbError | null {
  if (!error) return null;
  const msg = error.message ?? "Refused.";
  if (error.code === "42501") return new WorkerDbError(msg.includes("permission denied") ? "Not allowed." : msg, 401);
  if (["22023", "23514", "23505", "P0001"].includes(error.code ?? "")) return new WorkerDbError(msg, 409);
  return new WorkerDbError("The database refused the request.", 500);
}

export const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
export const int = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), 2_000_000_000) : null;
