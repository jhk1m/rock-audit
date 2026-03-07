# Rock Audit

AI-powered mineral specimen appraisal. Drop a photo, get a commercial-grade assessment — species, grade (Low / Medium / High / Collector), estimated retail value, and locality — streamed back in real time.

Built on Claude claude-opus-4-6 with adaptive extended thinking. All data stays local: SQLite database, images on disk, no cloud sync.

---

## What it does

- **Appraise** — upload one or more photos of a mineral specimen; Claude evaluates color, clarity, form, finish, and field consistency against a commercial grading protocol
- **Revise** — if Claude made wrong assumptions (wrong locality, unknown size, etc.), correct them and re-appraise without re-uploading
- **Save** — approve appraisals to a local SQLite database; discard unwanted ones
- **History** — browse saved appraisals with sort (date, grade, value) and tag filtering; full appraisal text loads on demand
- **Tags** — attach free-form tags to any record (formation type, mine, region, etc.) with built-in suggestions: Skarn, Pegmatite, Hydrothermal, Placer, and more

---

## Requirements

- Node.js 18+
- An [Anthropic API key](https://console.anthropic.com/)

---

## Local setup

```bash
git clone https://github.com/jhk1m/rock-audit.git
cd rock-audit
npm install
cp .env.example .env
```

Edit `.env` and set your API key:

```
ANTHROPIC_API_KEY=sk-ant-...
```

Start with hot-reload:

```bash
npm run dev
```

Or without:

```bash
npm start
```

On first run a self-signed TLS certificate is generated and saved to `certs/`. Open **https://localhost:3000**, click through the browser security warning once, and you're in.

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | **Required.** |
| `PORT` | `3000` | HTTPS listen port |
| `HTTP_PORT` | `PORT+1` | HTTP redirect port (issues 301 → HTTPS) |
| `TLS_KEY` / `TLS_CERT` | `certs/server.key` / `certs/server.crt` | Paths to TLS PEM files |
| `CORS_ORIGINS` | `https://localhost:{PORT}` | Comma-separated allowed origins |
| `TRUST_PROXY` | unset | Set to any value when behind a reverse proxy |

---

## Production deployment

### Reverse proxy (recommended)

Point Nginx or Caddy at the app and terminate TLS there. Set `TRUST_PROXY=1` so rate limiting works correctly behind the proxy.

**Caddy example:**

```
your.domain.com {
    reverse_proxy localhost:3000
}
```

```bash
PORT=3000 TRUST_PROXY=1 npm start
```

### Using a real TLS certificate

Set `TLS_KEY` and `TLS_CERT` to your certificate paths instead of using the auto-generated self-signed cert:

```
TLS_KEY=/etc/letsencrypt/live/your.domain.com/privkey.pem
TLS_CERT=/etc/letsencrypt/live/your.domain.com/fullchain.pem
```

### Running as a service (systemd)

```ini
[Unit]
Description=Rock Audit
After=network.target

[Service]
WorkingDirectory=/opt/rock-audit
ExecStart=/usr/bin/npm start
Restart=on-failure
EnvironmentFile=/opt/rock-audit/.env

[Install]
WantedBy=multi-user.target
```

---

## Data storage

| Path | Contents |
|---|---|
| `appraisals.db` | SQLite database — all saved appraisals |
| `public/uploads/` | Uploaded specimen images |

Both are gitignored. Back them up separately.

---

## Rate limits

- 120 requests / minute (global, per IP)
- 20 appraisal requests / 15 minutes (per IP) — protects API spend
