"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { FormStatus } from "@/components/form-status";
import { createWorkerToken } from "./actions";

type State = { status: "idle" | "ok" | "error"; message?: string; id?: string };

/** Creates a worker token and shows it once. */
export function TokenForm({ orgSlug }: { orgSlug: string }) {
  const [state, action, pending] = useActionState<State, FormData>(createWorkerToken, { status: "idle" });
  return (
    <form action={action} className="space-y-3" data-testid="token-form">
      <input type="hidden" name="org" value={orgSlug} />
      <div className="space-y-1">
        <Label htmlFor="worker_name">Worker name</Label>
        <Input id="worker_name" name="name" placeholder="Chris's PC" maxLength={80} required className="max-w-xs" />
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Creating…" : "Create worker token"}
      </Button>
      <FormStatus state={state} />
      {state.status === "ok" && state.id && (
        <div className="space-y-1 text-sm">
          <p>
            Put this in the worker&apos;s <code>worker/.env</code> file as <code>OPS_WORKER_TOKEN</code>:
          </p>
          <code
            className="block select-all break-all rounded-md border border-border bg-muted p-2 font-mono text-xs"
            data-testid="new-worker-token"
          >
            {state.id}
          </code>
        </div>
      )}
    </form>
  );
}
