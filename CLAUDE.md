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
5. History loaded via `GET /api/appraisals` (metadata only, no appraisal_text); full record fetched on demand via `GET /api/appraisals/:id`
6. Tags updated via `PUT /api/appraisals/:id/tags`
7. Re-appraisal (with corrections) via `POST /api/reappraise` — takes filenames already on disk + original appraisal text + correction

### Key architectural decisions

- **Single file** — all backend logic lives in `src/server.ts`. Do not split into multiple files unless explicitly asked.
- **HTTPS only** — `https.createServer(getTLSOptions(), app).listen()`. On first run a self-signed cert is generated and persisted to `certs/`. Supply `TLS_KEY`/`TLS_CERT` env vars or use a reverse proxy for production.
- **HTTP redirect** — a second plain HTTP server listens on `PORT+1` (overridable via `HTTP_PORT`) and issues 301 redirects to the HTTPS port.
- **Streaming** — the appraise endpoint sends SSE manually via `res.write()`. The client reads via `fetch()` + `ReadableStream`, not `EventSource`, so it can inspect HTTP status before streaming starts.
- **SQLite schema migrations** — handled at startup using `PRAGMA table_info`. Always add new migrations as an `if (!cols.includes(...))` block after the existing ones. Current schema is v6: `id`, `image_filenames`, `user_comment`, `appraisal_text`, `grade`, `value`, `value_low`, `locality`, `tags`, `created_at`. Indexes on `created_at`, `grade`, `value_low`.
- **Field extraction** — `extractAppraisalFields()` parses `grade`, `value`, and `locality` from appraisal text via regex. `parseValueLow()` extracts the integer lower bound of the value range for numeric sorting.
- **List vs detail** — `GET /api/appraisals` returns `substr(appraisal_text, 1, 200) AS snippet` (not full text) for scalable list views. Full text only via `GET /api/appraisals/:id`.
- **No XSS via innerHTML** — all user-derived data written with `textContent` or `element.setAttribute`. Only skeletons and hardcoded chrome use `innerHTML`.
- **Rate limiting** — two layers: 120 req/min globally, 20 req/15 min on `/api/appraise` and `/api/reappraise`. `appraiseLimit` reused for both.
- **CORS** — defaults to `https://localhost:{PORT},http://localhost:{PORT}`. Override with `CORS_ORIGINS` env var (comma-separated).
- **File validation** — multer enforces 20 MB per file, 10 files max, allowlist: `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`. `/api/save` and `/api/reappraise` re-validate filenames with `path.basename()` and check file existence to prevent path traversal.
- **Security headers** — helmet with strict CSP; HSTS 2 years. Do not relax CSP directives without explicit instruction.

### Claude API usage

- Model: `claude-opus-4-6` with `thinking: { type: "adaptive" }` and `max_tokens: 4096`
- Images passed as base64 `ImageBlockParam` blocks (all images in one request)
- System prompt is the commercial mineral grading protocol in the `SYSTEM_PROMPT` constant in `src/server.ts`
- User comment appended to the text block, not the system prompt; capped at 2000 chars
- Re-appraisal is a single-turn request that includes the prior appraisal text and user corrections as context — no multi-turn conversation history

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

## Grading Protocol

Full domain knowledge behind `SYSTEM_PROMPT` in `src/server.ts`. Reference when reasoning about prompt changes, grading tiers, pricing rules, output format, or species-specific logic. Do not modify any rule below without explicit instruction — all constraints are intentional.

### Core objective

Neutral, transaction-realistic evaluation for decorative minerals, lapidary works, and collectible specimens. Assessments must be conservative, internally consistent, species-appropriate, and defensible to experienced buyers and sellers.

### Subject isolation (strict)

- Analyze only the mineral or lapidary object itself. Mentally crop all non-specimen elements.
- Ignore labels, stands, backgrounds, text, props, or hands except where scale estimation is necessary.
- Do not infer provenance, rarity, or value drivers not visually supported or explicitly provided.

### Species-specific grading logic

Identification confidence below ~70%: state uncertainty and price conservatively (up to 3.5× range).

Key species criteria:
- **Charoite**: violet saturation, fibrous patterning, chatoyancy, cohesion
- **Amethyst / Quartz**: hue, saturation, clarity, zoning uniformity
- **Labradorite**: labradorescence intensity, color range, surface coverage, polish
- **Agate / Jasper**: pattern clarity, contrast, stability, polish
- **Fluorite**: color purity, transparency, crystal definition
- **Malachite**: band definition, stability, polish, fracturing
- **Tourmaline**: color, clarity, crystal habit, termination quality

### Universal quality pillars (always applied)

1. Material quality: color, clarity, optical effects, absence of major defects
2. Morphology & form: crystal habit for naturals; symmetry and execution for lapidary
3. Aesthetics & finish: crystal definition for naturals; polish, surface consistency, edge control for lapidary
4. Rarity & provenance: mention only if known or provided — never invent
5. Size / weight: influences price but never overrides defects
6. Consistency: excellence must persist across the majority of the specimen

### Full-field consistency rule

No grade above High unless quality remains exceptional across the entire visible surface or crystal field. A single strong display face does not qualify for Collector Grade. Any major collapse in color, polish, brilliance, or integrity requires a grade downgrade.

### Grading tiers

| Tier | Description |
|---|---|
| Low | Bulk/tourist material |
| Medium | Standard decorative |
| High | Top-shelf decorative, A-grade |
| Collector | Top 5–10%; requires simultaneous excellence in material quality, form, finish, AND full-field consistency. If any one pillar is missing, maximum grade is High. |

The four-pillar Collector rule is intentional and load-bearing. Do not soften it.

### Grade consistency audit

Compare all provided images before finalizing. If any view contradicts the assigned grade: downgrade one tier and briefly state the reason (e.g., backside fractures, polish collapse, color drop-off).

### Pricing rules

- Price from real market closures. Default to Practical Retail.
- Apply conservative bias when size or locality are unknown — intentional liability protection.
- Price range must not exceed 2.5× (up to 3.5× if ID confidence <70% or size unknown).
- If treatment is suspected (dyed, stabilized, resin-backed): state it and apply a discount.
- Never reference hype, "museum grade", or unverified provenance.
- Collector Grade ≠ automatically expensive. Missing any one pricing driver → price as High Grade.

### Multiple items

- Label by grid position: top-left = R1.C1, reading left→right, top→bottom.
- State the assumption if no grid is visible.
- The grid labeling convention (R#.C#) must stay consistent — clients may parse it.

### Output format (per item)

```
Item ID: R#.C#
Identification: <Species> | <Morphology/Form>
Assigned Grade: <Low | Medium | High | Collector>
Retail Appraisal: $X–$Y USD
Reasoning:
  Brief justification referencing species-specific criteria, universal pillars,
  and any penalties or assumptions. Lead with key quality factor.
  Note key strength and key weakness. State any treatment penalty or size assumption.
  [Morphology note: only if genuinely rare — phantom inclusions, floater, twinning,
  pseudomorph, skeletal growth. Omit entirely otherwise.]
```

After all items:
```
Summary Report:
  Grade counts by tier
  One-line assessment of overall lot quality
```

Output field names are parsed downstream — do not rename: `Item ID`, `Identification`, `Assigned Grade`, `Retail Appraisal`, `Reasoning`, `Summary Report`.
Morphology note is optional — omit when not applicable to avoid padding.
Audience is experienced dealers — no padding, no explaining grading rules in output.

### What to preserve when modifying SYSTEM_PROMPT

- Subject isolation rule — do not add description of non-specimen elements
- Four-pillar Collector rule — do not soften
- Full-field consistency rule — "single strong display face" clause is intentional
- Grade consistency audit — cross-image comparison is required, not optional
- Conservative pricing bias — intentional liability protection
- Grid labeling (R#.C#) — clients may parse this
- Morphology note as optional — prevents padding
- Output field names — parsed downstream, must not change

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
