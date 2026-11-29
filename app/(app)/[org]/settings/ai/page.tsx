import { getOrgBySlug, hasPerm } from "@/server/permissions";
import { aiSettings, isFresh, listPrompts, listWorkers, listWorkerTokens } from "@/server/ai/queries";
import { serverEnv } from "@/server/config/env";
import { when } from "@/server/crm/context";
import { ActionForm } from "@/components/action-form";
import { Alert, Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { NotAllowed } from "../../not-allowed";
import { revokeWorkerToken, saveAiSettings, testAiConnection } from "./actions";
import { TokenForm } from "./token-form";

export default async function AiSettingsPage({ params }: PageProps<"/[org]/settings/ai">) {
  const { org: slug } = await params;
  const org = await getOrgBySlug(slug);
  if (!(await hasPerm(org.id, "settings.manage"))) return <NotAllowed what="AI settings" />;
  const env = serverEnv();
  const [settings, workers, tokens, prompts] = await Promise.all([
    aiSettings(org.id),
    listWorkers(org.id),
    listWorkerTokens(org.id),
    listPrompts(),
  ]);
  const gatewayReady = !!(env.AI_GATEWAY_API_KEY && env.AI_GATEWAY_MODEL);
  const serverReady = !!(env.TOKEN_HASH_PEPPER && env.SUPABASE_JWT_SECRET);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">AI</h1>
        <p className="text-sm text-muted-foreground">
          &ldquo;Draft with AI&rdquo; runs on your own PC through the local worker and Ollama. AI only ever writes a
          draft: checks run on it, and you still approve it before anything goes out.
        </p>
      </div>
      {!serverReady && (
        <Alert tone="error">
          The server isn&apos;t set up for local AI yet: set <code>TOKEN_HASH_PEPPER</code> and{" "}
          <code>SUPABASE_JWT_SECRET</code> in <code>.env.local</code>, then restart the app. See{" "}
          <code>worker/README.md</code>.
        </Alert>
      )}

      <Card>
        <CardTitle className="mb-3">Settings</CardTitle>
        <ActionForm action={saveAiSettings} submitLabel="Save" className="space-y-3" testId="ai-settings-form">
          <input type="hidden" name="org" value={slug} />
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="use_local_ai" defaultChecked={settings.useLocalAi} className="mt-1" />
            <span>
              <span className="font-medium">Use local AI (Ollama)</span>
              <span className="block text-muted-foreground">
                Drafts are written on your PC. Turn off to pause the worker (for example, when you need the GPU).
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="cloud_ai_fallback" defaultChecked={settings.cloudFallback} className="mt-1" />
            <span>
              <span className="font-medium">Allow cloud fallback</span>
              <span className="block text-muted-foreground">
                When local AI isn&apos;t connected, send the prompt to the cloud AI gateway instead. Never used for
                clients whose AI policy is &ldquo;local only&rdquo;.{" "}
                {gatewayReady
                  ? "The gateway is configured."
                  : "The gateway is not configured (AI_GATEWAY_API_KEY, AI_GATEWAY_MODEL)."}
              </span>
            </span>
          </label>
        </ActionForm>
      </Card>

      <Card data-testid="worker-status">
        <CardTitle>Worker status</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {workers.length === 0 && <li className="text-muted-foreground">No worker yet.</li>}
          {workers.map((w) => {
            const token = tokens.find((t) => t.id === w.token_id);
            const fresh = isFresh(w.last_heartbeat_at) && !token?.revoked_at;
            return (
              <li key={w.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{w.name}</span>
                <Badge
                  className={fresh ? "border-emerald-500/50 text-emerald-700 dark:text-emerald-300" : ""}
                  data-testid="worker-connected"
                >
                  {token?.revoked_at ? "revoked" : fresh ? "connected" : "not connected"}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {w.last_heartbeat_at ? `last check-in ${when(w.last_heartbeat_at)}` : "never checked in"}
                  {w.models.length ? ` · models: ${w.models.join(", ")}` : ""}
                  {w.worker_version ? ` · worker ${w.worker_version}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
        <ActionForm action={testAiConnection} submitLabel="Test connection" className="mt-3 space-y-2">
          <input type="hidden" name="org" value={slug} />
        </ActionForm>
      </Card>

      <Card>
        <CardTitle>Worker tokens</CardTitle>
        <CardDescription className="mb-3 mt-1">
          One token per PC that runs the worker. Tokens last 90 days and can only fetch AI tasks and return drafts.
        </CardDescription>
        <ul className="mb-4 space-y-2 text-sm" data-testid="worker-tokens">
          {tokens.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t.name}</span>
              <span className="text-xs text-muted-foreground">
                expires {when(t.expires_at)}
                {t.last_used_at ? ` · last used ${when(t.last_used_at)}` : ""}
              </span>
              {t.revoked_at ? (
                <Badge>revoked</Badge>
              ) : (
                <ActionForm action={revokeWorkerToken} submitLabel="Revoke" className="ml-auto flex items-center gap-2">
                  <input type="hidden" name="org" value={slug} />
                  <input type="hidden" name="token_id" value={t.id} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
        <TokenForm orgSlug={slug} />
      </Card>

      <Card>
        <CardTitle>Saved prompts</CardTitle>
        <CardDescription className="mb-3 mt-1">
          Each AI draft records which prompt version wrote it. A change to a prompt is a new version.
        </CardDescription>
        <ul className="space-y-1 text-sm">
          {prompts.map((p) => (
            <li key={p.id}>
              <span className="font-medium">{p.title}</span>{" "}
              <span className="text-xs text-muted-foreground">
                v{p.latest?.version} · {p.description}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
