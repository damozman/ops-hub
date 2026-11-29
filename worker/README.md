# Ops Hub local AI worker

This small program runs on your PC, next to Ollama. When you click **Draft with AI** in Ops Hub, the worker picks up
the request, asks your local model to write the draft, and sends the draft back. The draft then goes through the
normal checks, and you review and approve it like any other draft.

- It only makes **outgoing** requests: to Ops Hub, and to Ollama on this PC. Nothing on your PC is opened up.
- It handles **one draft at a time**, so it doesn't hog the GPU your other systems use.
- It refuses Ollama **cloud** model tags (anything with `cloud` in the name). Those run on Ollama's servers, not on
  your PC.
- Its token can only fetch AI tasks and return drafts. It can't approve anything, move jobs, or send anything.

## One-time setup

### 1. Pick and download a model

The plan's suggestion for your 32 GB GPU is `gemma4:31b` (about 20 GB to download), with `gpt-oss:20b` (about 14 GB) as
a faster option. Check what you already have:

```powershell
ollama list
```

To download the suggested model:

```powershell
ollama pull gemma4:31b
```

You can start with a model you already have (for example `qwen2.5:14b`) by setting `OLLAMA_MODEL` in step 4.

### 2. Set up the Ops Hub server (once)

In the Ops Hub folder, add two lines to `.env.local`, then restart `npm run dev`:

- `TOKEN_HASH_PEPPER=` followed by a random value. Make one with:
  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
- `SUPABASE_JWT_SECRET=` followed by the `JWT_SECRET` value from:
  ```powershell
  npx supabase status -o env
  ```

Don't paste either value into a chat or commit it.

### 3. Create a worker token

In Ops Hub: **More → AI → Worker tokens**. Name it (for example "Chris's PC") and click **Create worker token**. Copy
the token right away: it's shown only once. Tokens last 90 days; make a new one when it expires, and revoke the old
one on the same page.

### 4. Configure the worker

In the Ops Hub folder:

```powershell
Copy-Item worker\.env.example worker\.env
```

Open `worker\.env` and set:

| Setting            | What to put                                              |
| ------------------ | -------------------------------------------------------- |
| `OPS_HUB_URL`      | `http://127.0.0.1:3000` while you run Ops Hub on this PC |
| `OPS_WORKER_TOKEN` | the token from step 3 (starts with `ohw_`)               |
| `OLLAMA_MODEL`     | `gemma4:31b`, or another model from `ollama list`        |

Leave `OLLAMA_URL` as `http://127.0.0.1:11434`. The worker refuses any address that isn't this PC, because Ollama has
no login of its own.

## Start the worker

Make sure Ollama is running (its icon is in the system tray), then:

```powershell
node worker\index.mjs
```

You should see `Connected. Waiting for tasks`. In Ops Hub, **More → AI** shows the worker as **connected** with the
models it found, and **Test connection** confirms it. Leave the window open while you work. Press **Ctrl+C** to stop.

If you want to keep the GPU free for a while, untick **Use local AI** in **More → AI**. Tasks will wait until you turn
it back on.

## When something goes wrong

| What you see                                     | What to do                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `Ops Hub refused the token`                      | The token was revoked or expired. Create a new one (step 3).                                 |
| `Ops Hub isn't set up for local AI yet`          | Do step 2, then restart `npm run dev`.                                                       |
| `Can't reach Ollama`                             | Start Ollama, or check `OLLAMA_URL`.                                                         |
| `The model … isn't installed`                    | Run `ollama pull <model>` or change `OLLAMA_MODEL`.                                          |
| In Ops Hub: "Local AI is not connected"          | The worker isn't running, or hasn't checked in for 90 seconds.                               |
| A draft says "did not match the expected format" | The model's answer wasn't valid JSON. It retries once; if it fails again, try another model. |

## Cloud fallback (optional, off by default)

If **Allow cloud fallback** is ticked in **More → AI**, and `AI_GATEWAY_API_KEY` and `AI_GATEWAY_MODEL` are set in
`.env.local`, Ops Hub sends a request to the cloud AI gateway when your worker isn't connected. It never does this for a
client whose AI policy is **local only**.
