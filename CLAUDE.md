# CLAUDE.md

## Commands

```bash
npm run dev      # start with hot-reload (tsx watch)
npm start        # start without hot-reload
npx tsc --noEmit # type-check only — run before shipping any change
```

No test suite. No build step. `tsx` runs TypeScript directly.
`.env` must exist with `ANTHROPIC_API_KEY` set — loaded via `dotenv/config` at the top of `src/server.ts`.

## Architecture

Single-file backend (`src/server.ts`) + vanilla JS frontend (`public/`). No framework, no bundler. Do not introduce either.

### Request flow

1. User drops images + optional comment → `POST /api/appraise` (multipart)
2. Server reads each file as base64, sends all images + comment to `claude-opus-4-6` via `client.messages.stream()`
3. Response streams back as SSE with named events: `meta` → `text` (repeated) → `done` | `error`
4. On "Approve", client posts filenames + full appraisal text to `POST /api/save` → stored in SQLite
5. History loaded via `GET /api/appraisals`, individual records deleted via `DELETE /api/appraisals/:id`

### Key architectural decisions

- **Single file** — all backend logic lives in `src/server.ts`. Do not split into multiple files unless explicitly asked.
- **HTTPS only** — `https.createServer(getTLSOptions(), app).listen()`. On first run a self-signed cert is generated and persisted to `certs/`. Supply `TLS_KEY`/`TLS_CERT` env vars or use a reverse proxy for production.
- **HTTP redirect** — a second plain HTTP server listens on `PORT+1` (overridable via `HTTP_PORT`) and issues 301 redirects to the HTTPS port.
- **Streaming** — the appraise endpoint sends SSE manually via `res.write()`. The client reads via `fetch()` + `ReadableStream`, not `EventSource`, so it can inspect HTTP status before streaming starts.
- **SQLite schema migrations** — handled at startup using `PRAGMA table_info`. Always add new migrations as an `if (!cols.includes(...))` block after the existing ones. Current schema version is v4 with columns: `id`, `image_filenames`, `user_comment`, `appraisal_text`, `grade`, `value`, `locality`, `created_at`.
- **Field extraction** — `extractAppraisalFields()` parses `grade`, `value`, and `locality` from appraisal text via regex (first match of `^Grade:`, `^Value:`, `^Locality:`).
- **No XSS via innerHTML** — all user-derived data written with `textContent` or `element.setAttribute`. Only skeletons and hardcoded chrome use `innerHTML`.
- **Rate limiting** — two layers: 120 req/min globally, 20 req/15 min on `/api/appraise`. `appraiseLimit` applied both as `app.use` and inline on the route handler.
- **CORS** — defaults to `https://localhost:{PORT},http://localhost:{PORT}`. Override with `CORS_ORIGINS` env var (comma-separated).
- **File validation** — multer enforces 20 MB per file, 10 files max, allowlist: `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`. `/api/save` re-validates filenames with `path.basename()` and checks file existence to prevent path traversal.
- **Security headers** — helmet with strict CSP; HSTS 2 years. Do not relax CSP directives without explicit instruction.

### Claude API usage

- Model: `claude-opus-4-6` with `thinking: { type: "adaptive" }` and `max_tokens: 4096`
- Images passed as base64 `ImageBlockParam` blocks (all images in one request)
- System prompt is the commercial mineral grading protocol in the `SYSTEM_PROMPT` constant in `src/server.ts`
- User comment appended to the text block, not the system prompt; capped at 2000 chars

### File layout

```
src/server.ts        # entire backend: middleware, routes, DB, HTTPS startup
public/index.html    # SPA shell — three views: upload, result, history
public/app.js        # all client logic; state machine for upload → streaming → approve/reject
public/style.css     # dark theme, CSS variables, skeleton animations
public/uploads/      # multer upload destination; filenames: mineral_{timestamp}.{ext}
certs/               # auto-generated self-signed cert (gitignored)
appraisals.db        # SQLite database (gitignored)
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Required. |
| `PORT` | `3000` | HTTPS listen port. |
| `HTTP_PORT` | `PORT+1` | HTTP redirect server port. |
| `TLS_KEY` / `TLS_CERT` | `certs/server.key` / `certs/server.crt` | Paths to TLS PEM files. |
| `CORS_ORIGINS` | `https://localhost:{PORT},http://localhost:{PORT}` | Comma-separated allowed origins. |
| `TRUST_PROXY` | unset | Set to any truthy value when behind a reverse proxy. |

## TypeScript

- Strict mode is not confirmed in `tsconfig.json` — run `npx tsc --noEmit` to catch type errors before assuming a change is clean.
- No `any` unless unavoidable; prefer explicit types on all function signatures.
- Imports: `import type` for type-only imports.

## Verification

- IMPORTANT: After any change to `src/server.ts`, run `npx tsc --noEmit` and fix all errors before declaring the task done.
- No test suite exists. Manual verification: start server with `npm run dev`, confirm HTTPS on the configured port, confirm HTTP redirect, exercise the changed route.

## Compaction

When compacting, always preserve:
- Current schema version and full column list
- List of files modified in the session
- Any unresolved `npx tsc --noEmit` errors
- Active task and any open subtasks
