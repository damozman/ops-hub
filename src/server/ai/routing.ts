// Where an AI draft runs (BUILD_PLAN §4.8, reduced to what Slice 2 needs): local first, cloud only as an opt-in
// fallback, and never cloud for a local_only client. The database (ai_enqueue) enforces the same rules.

export type RouteInput = {
  aiPolicy: "default" | "local_only";
  useLocalAi: boolean;
  workerConnected: boolean;
  cloudFallback: boolean;
  gatewayConfigured: boolean;
};

export type Route = { target: "local" | "cloud" } | { error: string };

export function decideRoute(r: RouteInput): Route {
  if (r.useLocalAi && r.workerConnected) return { target: "local" };
  const why = !r.useLocalAi ? "Local AI is turned off in Settings → AI." : "Your local AI is not connected.";
  if (r.aiPolicy === "local_only")
    return { error: `${why} This client's AI policy is local only, so cloud AI is never used. Nothing was changed.` };
  if (!r.cloudFallback) return { error: `${why} Cloud fallback is off, so nothing was changed.` };
  if (!r.gatewayConfigured)
    return {
      error: `${why} Cloud fallback is on, but AI_GATEWAY_API_KEY or AI_GATEWAY_MODEL is not set. Nothing was changed.`,
    };
  return { target: "cloud" };
}
