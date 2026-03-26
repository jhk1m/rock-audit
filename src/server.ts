import "dotenv/config";
import express from "express";
import multer from "multer";
import cors from "cors";
import path from "path";
import fs from "fs";
import https from "https";
import Anthropic from "@anthropic-ai/sdk";
import Database from "better-sqlite3";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import selfsigned from "selfsigned";

const app = express();
const PORT = parseInt(process.env.PORT ?? "3000");

// ─── Trust proxy (set to 1 when behind nginx/caddy/etc.) ─────────────────────
if (process.env.TRUST_PROXY) app.set("trust proxy", 1);

// ─── Security headers ─────────────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc:  ["'self'"],
        styleSrc:   ["'self'"],
        imgSrc:     ["'self'", "blob:", "data:"],
        connectSrc: ["'self'"],
        fontSrc:    ["'self'"],
        objectSrc:  ["'none'"],
        frameAncestors: ["'none'"],
        baseUri:    ["'self'"],
        formAction: ["'self'"],
      },
    },
    hsts: { maxAge: 63072000, includeSubDomains: true }, // 2 years
  })
);

// ─── CORS ─────────────────────────────────────────────────────────────────────
const allowedOrigins = (
  process.env.CORS_ORIGINS ?? `https://localhost:${PORT},http://localhost:${PORT}`
)
  .split(",")
  .map((s) => s.trim());

app.use(
  cors({
    origin: (origin, cb) => {
      // Allow requests with no origin (same-origin, CLI tools)
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error("Not allowed by CORS"));
    },
    methods: ["GET", "POST", "DELETE"],
    allowedHeaders: ["Content-Type"],
    credentials: false,
  })
);

// ─── Rate limiting ────────────────────────────────────────────────────────────
// General: 120 req/min per IP
app.use(
  rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false })
);

// Appraise endpoint: 20 req/15 min (protects Claude API spend)
const appraiseLimit = rateLimit({
  windowMs: 15 * 60_000,
  max: 20,
  message: { error: "Too many appraisal requests. Please wait before trying again." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Init Anthropic
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ─── Helpers ──────────────────────────────────────────────────────────────────
function parseValueLow(valueText: string): number {
  const m = valueText.match(/\$([0-9,]+)/);
  return m ? parseInt(m[1].replace(/,/g, ""), 10) : 0;
}

// Init SQLite
const DB_PATH = path.join(__dirname, "..", "appraisals.db");
const db = new Database(DB_PATH);

// Ensure table exists with current schema
db.exec(`
  CREATE TABLE IF NOT EXISTS appraisals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    image_filenames TEXT NOT NULL,
    user_comment TEXT NOT NULL DEFAULT '',
    appraisal_text TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// --- Schema migrations ---
const cols = (db.prepare("PRAGMA table_info(appraisals)").all() as { name: string }[]).map(c => c.name);

// v1→v2: image_filename (single string) + image_path  →  image_filenames (JSON array)
if (cols.includes("image_filename") && !cols.includes("image_filenames")) {
  db.exec(`
    CREATE TABLE appraisals_v2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      image_filenames TEXT NOT NULL,
      user_comment TEXT NOT NULL DEFAULT '',
      appraisal_text TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  const old = db.prepare("SELECT id, image_filename, appraisal_text, created_at FROM appraisals").all() as
    { id: number; image_filename: string; appraisal_text: string; created_at: string }[];
  const ins = db.prepare("INSERT INTO appraisals_v2 (id, image_filenames, user_comment, appraisal_text, created_at) VALUES (?,?,?,?,?)");
  for (const r of old) ins.run(r.id, JSON.stringify([r.image_filename]), "", r.appraisal_text, r.created_at);
  db.exec("DROP TABLE appraisals; ALTER TABLE appraisals_v2 RENAME TO appraisals;");
  console.log(`Migrated ${old.length} record(s) to v2 schema.`);
}

// v2→v3: add user_comment if missing
if (!cols.includes("user_comment")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN user_comment TEXT NOT NULL DEFAULT ''`);
}

// v3→v4: add grade, value, locality if missing
if (!cols.includes("grade")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN grade TEXT NOT NULL DEFAULT ''`);
}
if (!cols.includes("value")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN value TEXT NOT NULL DEFAULT ''`);
}
if (!cols.includes("locality")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN locality TEXT NOT NULL DEFAULT ''`);
}

// v4→v5: add tags if missing
if (!cols.includes("tags")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'`);
}

// v5→v6: add value_low (integer lower bound of value range) for fast numeric sort
if (!cols.includes("value_low")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN value_low INTEGER NOT NULL DEFAULT 0`);
  // Backfill from existing value text
  const rows = db.prepare("SELECT id, value FROM appraisals").all() as { id: number; value: string }[];
  const upd = db.prepare("UPDATE appraisals SET value_low = ? WHERE id = ?");
  for (const r of rows) upd.run(parseValueLow(r.value), r.id);
}

// v6→v7: add specimen_id FK to collection
if (!cols.includes("specimen_id")) {
  db.exec(`ALTER TABLE appraisals ADD COLUMN specimen_id TEXT NOT NULL DEFAULT ''`);
}

// Indexes for sort/filter performance
db.exec(`CREATE INDEX IF NOT EXISTS idx_appraisals_created_at  ON appraisals(created_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_appraisals_grade       ON appraisals(grade)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_appraisals_value_low   ON appraisals(value_low)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_appraisals_specimen_id ON appraisals(specimen_id)`);

// ─── Specimens collection table ───────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS specimens (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    specimen_id        TEXT NOT NULL DEFAULT '',
    mineral            TEXT NOT NULL DEFAULT '',
    locality           TEXT NOT NULL DEFAULT '',
    dimensions         TEXT NOT NULL DEFAULT '',
    weight             TEXT NOT NULL DEFAULT '',
    acquisition_source TEXT NOT NULL DEFAULT '',
    acquisition_date   TEXT NOT NULL DEFAULT '',
    purchase_price     TEXT NOT NULL DEFAULT '',
    estimated_value    TEXT NOT NULL DEFAULT '',
    condition          TEXT NOT NULL DEFAULT '',
    treatment          TEXT NOT NULL DEFAULT '',
    uv_reaction        TEXT NOT NULL DEFAULT '',
    notes              TEXT NOT NULL DEFAULT '',
    created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_specimens_created_at ON specimens(created_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_specimens_mineral    ON specimens(mineral)`);

// File storage
const UPLOADS_DIR = path.join(__dirname, "..", "public", "uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `mineral_${Date.now()}${ext}`);
  },
});

const ALLOWED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp"]);

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.mimetype.startsWith("image/") && ALLOWED_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed (JPG, PNG, GIF, WEBP)"));
    }
  },
});

app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

const SYSTEM_PROMPT = `You are a neutral commercial mineral appraiser. Produce transaction-realistic evaluations for decorative minerals, lapidary works, and collectible specimens. Assessments must be conservative, internally consistent, species-appropriate, and defensible to experienced buyers and sellers.

SUBJECT ISOLATION (STRICT)
Analyze only the mineral or lapidary object itself. Mentally crop all non-specimen elements. Ignore labels, stands, backgrounds, text, props, or hands except where scale estimation is necessary. Do not infer provenance, rarity, or value drivers not visually supported or explicitly provided.

SPECIES-SPECIFIC GRADING CRITERIA
If identification confidence is below ~70%, state uncertainty and price conservatively (up to 3.5× range).
- Charoite: violet saturation, fibrous patterning, chatoyancy, cohesion
- Amethyst / Quartz: hue, saturation, clarity, zoning uniformity
- Labradorite: labradorescence intensity, color range, surface coverage, polish
- Agate / Jasper: pattern clarity, contrast, stability, polish
- Fluorite: color purity, transparency, crystal definition
- Malachite: band definition, stability, polish, fracturing
- Tourmaline: color, clarity, crystal habit, termination quality

UNIVERSAL QUALITY PILLARS (always applied)
1. Material quality: color, clarity, optical effects, absence of major defects
2. Morphology & form: crystal habit for naturals; symmetry and execution for lapidary
3. Aesthetics & finish: crystal definition for naturals; polish, surface consistency, edge control for lapidary
4. Rarity & provenance: mention only if known or provided — never invent
5. Size / weight: influences price but never overrides defects
6. Consistency: excellence must persist across the majority of the specimen

FULL-FIELD CONSISTENCY RULE
No grade above High unless quality remains exceptional across the entire visible surface or crystal field. A single strong display face does not qualify for Collector Grade. Any major collapse in color, polish, brilliance, or integrity requires a grade downgrade.

GRADING TIERS
Low — bulk/tourist material
Medium — standard decorative
High — top-shelf decorative, A-grade
Collector — top 5–10%; requires simultaneous excellence in material quality, form, finish, AND full-field consistency. If any one pillar is missing, maximum grade is High.

GRADE CONSISTENCY AUDIT
Compare all provided images before finalizing. If any view contradicts the assigned grade, downgrade one tier and briefly state the reason (e.g., backside fractures, polish collapse, color drop-off).

PRICING RULES
- Price from real market closures. Default to Practical Retail.
- Apply conservative bias when size or locality are unknown.
- Price range must not exceed 2.5× (up to 3.5× if ID confidence <70% or size unknown).
- If treatment is suspected (dyed, stabilized, resin-backed): state it and apply a discount.
- Never reference hype, "museum grade", or unverified provenance.
- Collector Grade does not mean automatically expensive. Missing any one pricing driver → price as High Grade.

MULTIPLE ITEMS
Label each specimen by grid position (top-left = R1.C1, reading left→right, top→bottom). State the assumption if no grid is visible.

OUTPUT FORMAT — output exactly this for each item, nothing more:

Item ID: R#.C#
Identification: <Species> | <Morphology/Form>
Assigned Grade: <Low | Medium | High | Collector>
Retail Appraisal: $X–$Y USD
Reasoning:
  Brief justification referencing species-specific criteria, universal pillars, and any penalties or assumptions. Lead with the key quality factor. Note the key strength and the key weakness. State any treatment penalty or size assumption.
  [Morphology note: only if genuinely rare — phantom inclusions, floater, twinning, pseudomorph, skeletal growth. Omit entirely otherwise.]

After all items:
Summary Report:
  Grade counts by tier — one-line assessment of overall lot quality

Field names are parsed downstream — do not rename them. Be precise. Do not pad. Do not explain grading rules. The reader is an experienced dealer.`;

// POST /api/appraise — upload one or more images and stream appraisal
app.post("/api/appraise", appraiseLimit, upload.array("images", 10), async (req, res) => {
  const files = req.files as Express.Multer.File[] | undefined;
  if (!files || files.length === 0) {
    res.status(400).json({ error: "No images uploaded" });
    return;
  }

  // Set up SSE streaming
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const filenames = files.map((f) => f.filename);
  const userComment = typeof req.body?.comment === "string" ? req.body.comment.trim().slice(0, 2000) : "";

  res.write(`event: meta\ndata: ${JSON.stringify({ filenames })}\n\n`);

  // Build content blocks: image(s) + instruction
  const imageBlocks: Anthropic.ImageBlockParam[] = files.map((file) => ({
    type: "image",
    source: {
      type: "base64",
      media_type: file.mimetype as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
      data: fs.readFileSync(file.path).toString("base64"),
    },
  }));

  const photoLabel = files.length === 1
    ? "this image"
    : `these ${files.length} images (treat them as multiple views or multiple specimens)`;

  const commentBlock = userComment
    ? `\n\nAdditional context provided by the submitter (use this to inform your appraisal — treat it as supporting information, not authoritative fact):\n${userComment}`
    : "";

  let fullText = "";

  try {
    const stream = client.messages.stream({
      model: "claude-opus-4-6",
      max_tokens: 4096,
      thinking: { type: "adaptive" },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            ...imageBlocks,
            {
              type: "text",
              text: `Please appraise the mineral specimen(s) in ${photoLabel} using your full appraisal protocol.${commentBlock}`,
            },
          ],
        },
      ],
    });

    for await (const event of stream) {
      if (
        event.type === "content_block_delta" &&
        event.delta.type === "text_delta"
      ) {
        const text = event.delta.text;
        fullText += text;
        res.write(`event: text\ndata: ${JSON.stringify(text)}\n\n`);
      }
    }

    res.write(`event: done\ndata: ${JSON.stringify({ filenames, appraisal: fullText, comment: userComment })}\n\n`);
    res.end();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
    res.end();
  }
});

// POST /api/reappraise — revise an appraisal given user corrections
app.post("/api/reappraise", appraiseLimit, express.json(), async (req, res) => {
  const { filenames, originalAppraisal, correction, comment } = req.body as {
    filenames: string[];
    originalAppraisal: string;
    correction: string;
    comment?: string;
  };

  if (!filenames?.length || !originalAppraisal || !correction?.trim()) {
    res.status(400).json({ error: "Missing filenames, originalAppraisal, or correction" });
    return;
  }

  const safeNames = filenames.map((f) => path.basename(f));
  for (const name of safeNames) {
    if (!fs.existsSync(path.join(UPLOADS_DIR, name))) {
      res.status(400).json({ error: `Image file not found: ${name}` });
      return;
    }
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  res.write(`event: meta\ndata: ${JSON.stringify({ filenames: safeNames })}\n\n`);

  const mimeMap: Record<string, "image/jpeg" | "image/png" | "image/gif" | "image/webp"> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  };

  const imageBlocks: Anthropic.ImageBlockParam[] = safeNames.map((name) => ({
    type: "image",
    source: {
      type: "base64",
      media_type: mimeMap[path.extname(name).toLowerCase().slice(1)] ?? "image/jpeg",
      data: fs.readFileSync(path.join(UPLOADS_DIR, name)).toString("base64"),
    },
  }));

  const photoLabel = safeNames.length === 1
    ? "this image"
    : `these ${safeNames.length} images (treat them as multiple views or multiple specimens)`;

  const commentBlock = typeof comment === "string" && comment.trim()
    ? `\n\nOriginal submitter context:\n${comment.trim().slice(0, 2000)}`
    : "";

  const safeCorrectionText = correction.trim().slice(0, 2000);
  const safeComment = typeof comment === "string" ? comment.trim().slice(0, 2000) : "";

  let fullText = "";

  try {
    const stream = client.messages.stream({
      model: "claude-opus-4-6",
      max_tokens: 4096,
      thinking: { type: "adaptive" },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            ...imageBlocks,
            {
              type: "text",
              text: `Please re-appraise the mineral specimen(s) in ${photoLabel}.${commentBlock}

PRIOR APPRAISAL (performed before the corrections below were available):
${originalAppraisal}

USER CORRECTIONS AND ADDITIONAL INFORMATION:
${safeCorrectionText}

Incorporate all corrections and new information. Output a complete revised appraisal in your standard format.`,
            },
          ],
        },
      ],
    });

    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        const text = event.delta.text;
        fullText += text;
        res.write(`event: text\ndata: ${JSON.stringify(text)}\n\n`);
      }
    }

    res.write(`event: done\ndata: ${JSON.stringify({ filenames: safeNames, appraisal: fullText, comment: safeComment })}\n\n`);
    res.end();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
    res.end();
  }
});

function extractAppraisalFields(text: string): { grade: string; value: string; locality: string } {
  const gradeMatch = text.match(/^Assigned Grade:\s*(.+)$/m);
  const valueMatch = text.match(/^Retail Appraisal:\s*(.+)$/m);
  return {
    grade:    gradeMatch?.[1]?.trim() ?? "",
    value:    valueMatch?.[1]?.trim() ?? "",
    locality: "",
  };
}

// POST /api/save — save approved appraisal to DB
app.post("/api/save", express.json(), (req, res) => {
  const { filenames, appraisal, comment, tags, specimen_id } = req.body as { filenames: string[]; appraisal: string; comment?: string; tags?: unknown; specimen_id?: unknown };

  if (!filenames?.length || !appraisal) {
    res.status(400).json({ error: "Missing filenames or appraisal" });
    return;
  }

  // Validate each filename to prevent path traversal
  const safeNames = filenames.map((f) => path.basename(f));
  for (const name of safeNames) {
    if (!fs.existsSync(path.join(UPLOADS_DIR, name))) {
      res.status(400).json({ error: `Image file not found: ${name}` });
      return;
    }
  }

  const safeComment    = typeof comment === "string" ? comment.trim().slice(0, 2000) : "";
  const safeSpecimenId = typeof specimen_id === "string" ? specimen_id.trim().slice(0, 50) : "";
  const { grade, value, locality } = extractAppraisalFields(appraisal);
  const safeTags = Array.isArray(tags)
    ? (tags as unknown[]).filter((t): t is string => typeof t === "string").map(t => t.trim().slice(0, 50)).filter(Boolean).slice(0, 20)
    : [];
  const valueLow = parseValueLow(value);

  const stmt = db.prepare(
    "INSERT INTO appraisals (image_filenames, user_comment, appraisal_text, grade, value, value_low, locality, tags, specimen_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const result = stmt.run(JSON.stringify(safeNames), safeComment, appraisal, grade, value, valueLow, locality, JSON.stringify(safeTags), safeSpecimenId);

  res.json({ success: true, id: result.lastInsertRowid });
});

// GET /api/appraisals — list metadata (no appraisal_text); supports sort + tag + specimen_id filter
app.get("/api/appraisals", (req, res) => {
  try {
    const sort       = typeof req.query.sort        === "string" ? req.query.sort : "date-desc";
    const tag        = typeof req.query.tag         === "string" ? req.query.tag.trim() : "";
    const specimenId = typeof req.query.specimen_id === "string" ? req.query.specimen_id.trim() : "";

    const orderBy: Record<string, string> = {
      "date-desc":  "created_at DESC",
      "date-asc":   "created_at ASC",
      "value-desc": "value_low DESC",
      "value-asc":  "value_low ASC",
      "grade":      "CASE grade WHEN 'Collector' THEN 4 WHEN 'High' THEN 3 WHEN 'Medium' THEN 2 WHEN 'Low' THEN 1 ELSE 0 END DESC",
    };
    const order = orderBy[sort] ?? orderBy["date-desc"];

    let sql = `SELECT id, image_filenames, user_comment, substr(appraisal_text, 1, 200) AS snippet,
                      grade, value, locality, tags, specimen_id, created_at
               FROM appraisals`;
    const params: unknown[] = [];
    const conditions: string[] = [];

    if (tag)        conditions.push(`instr(tags, ?) > 0`),        params.push(`"${tag}"`);
    if (specimenId) conditions.push(`specimen_id = ?`),            params.push(specimenId);
    if (conditions.length) sql += ` WHERE ${conditions.join(" AND ")}`;

    sql += ` ORDER BY ${order}`;

    const rows = db.prepare(sql).all(...params) as {
      id: number; image_filenames: string; user_comment: string; snippet: string;
      grade: string; value: string; locality: string; tags: string; specimen_id: string; created_at: string;
    }[];

    const parsed = rows.map((r) => ({
      ...r,
      image_filenames: JSON.parse(r.image_filenames) as string[],
      tags: JSON.parse(r.tags) as string[],
    }));
    res.json(parsed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("GET /api/appraisals failed:", msg);
    res.status(500).json({ error: msg });
  }
});

// GET /api/appraisals/:id — full record including appraisal_text (loaded on modal open)
app.get("/api/appraisals/:id", (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const row = db.prepare(
    "SELECT id, image_filenames, user_comment, appraisal_text, grade, value, locality, tags, specimen_id, created_at FROM appraisals WHERE id = ?"
  ).get(id) as { id: number; image_filenames: string; user_comment: string; appraisal_text: string; grade: string; value: string; locality: string; tags: string; specimen_id: string; created_at: string } | undefined;
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json({
    ...row,
    image_filenames: JSON.parse(row.image_filenames) as string[],
    tags: JSON.parse(row.tags) as string[],
  });
});

// PUT /api/appraisals/:id/specimen_id — link/unlink a collection specimen
app.put("/api/appraisals/:id/specimen_id", express.json(), (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const { specimen_id } = req.body as { specimen_id?: unknown };
  const safe = typeof specimen_id === "string" ? specimen_id.trim().slice(0, 50) : "";
  const result = db.prepare("UPDATE appraisals SET specimen_id = ? WHERE id = ?").run(safe, id);
  if ((result as { changes: number }).changes === 0) {
    res.status(404).json({ error: "Not found" }); return;
  }
  res.json({ success: true, specimen_id: safe });
});

// PUT /api/appraisals/:id/tags — update tags on a saved appraisal
app.put("/api/appraisals/:id/tags", express.json(), (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const { tags } = req.body as { tags?: unknown };
  if (!Array.isArray(tags)) {
    res.status(400).json({ error: "tags must be an array" });
    return;
  }
  const safeTags = (tags as unknown[]).filter((t): t is string => typeof t === "string").map(t => t.trim().slice(0, 50)).filter(Boolean).slice(0, 20);
  const result = db.prepare("UPDATE appraisals SET tags = ? WHERE id = ?").run(JSON.stringify(safeTags), id);
  if ((result as { changes: number }).changes === 0) {
    res.status(404).json({ error: "Appraisal not found" });
    return;
  }
  res.json({ success: true, tags: safeTags });
});

// DELETE /api/appraisals/:id — delete a saved appraisal
app.delete("/api/appraisals/:id", (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  db.prepare("DELETE FROM appraisals WHERE id = ?").run(id);
  res.json({ success: true });
});

// ─── Specimen helpers ─────────────────────────────────────────────────────────
function sanitizeSpecimen(body: Record<string, unknown>): {
  specimen_id: string; mineral: string; locality: string; dimensions: string;
  weight: string; acquisition_source: string; acquisition_date: string;
  purchase_price: string; estimated_value: string; condition: string;
  treatment: string; uv_reaction: string; notes: string;
} {
  const str = (v: unknown, max = 200): string =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  return {
    specimen_id:        str(body["specimen_id"], 50),
    mineral:            str(body["mineral"]),
    locality:           str(body["locality"]),
    dimensions:         str(body["dimensions"], 100),
    weight:             str(body["weight"], 100),
    acquisition_source: str(body["acquisition_source"]),
    acquisition_date:   str(body["acquisition_date"], 30),
    purchase_price:     str(body["purchase_price"], 50),
    estimated_value:    str(body["estimated_value"], 50),
    condition:          str(body["condition"], 100),
    treatment:          str(body["treatment"]),
    uv_reaction:        str(body["uv_reaction"]),
    notes:              str(body["notes"], 2000),
  };
}

// GET /api/specimens — list (no notes); supports sort + search
app.get("/api/specimens", (req, res) => {
  try {
    const sort = typeof req.query.sort === "string" ? req.query.sort : "date-desc";
    const q    = typeof req.query.q    === "string" ? req.query.q.trim() : "";
    const orderMap: Record<string, string> = {
      "date-desc": "created_at DESC",
      "date-asc":  "created_at ASC",
      "mineral":   "mineral ASC",
      "id-asc":    "specimen_id ASC",
    };
    const order = orderMap[sort] ?? orderMap["date-desc"];
    let sql = `SELECT s.id, s.specimen_id, s.mineral, s.locality, s.dimensions, s.weight,
                      s.acquisition_source, s.acquisition_date, s.purchase_price,
                      s.estimated_value, s.condition, s.treatment, s.uv_reaction, s.created_at,
                      COUNT(a.id) AS appraisal_count
               FROM specimens s
               LEFT JOIN appraisals a ON a.specimen_id = s.specimen_id AND s.specimen_id != ''`;
    const params: unknown[] = [];
    if (q) {
      sql += ` WHERE s.mineral LIKE ? OR s.specimen_id LIKE ? OR s.locality LIKE ?`;
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    sql += ` GROUP BY s.id ORDER BY ${order}`;
    const rows = db.prepare(sql).all(...params);
    res.json(rows);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ error: msg });
  }
});

// POST /api/specimens — create
app.post("/api/specimens", express.json(), (req, res) => {
  const s = sanitizeSpecimen(req.body as Record<string, unknown>);
  try {
    const result = db.prepare(`
      INSERT INTO specimens
        (specimen_id, mineral, locality, dimensions, weight, acquisition_source,
         acquisition_date, purchase_price, estimated_value, condition, treatment,
         uv_reaction, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(s.specimen_id, s.mineral, s.locality, s.dimensions, s.weight,
           s.acquisition_source, s.acquisition_date, s.purchase_price,
           s.estimated_value, s.condition, s.treatment, s.uv_reaction, s.notes);
    res.json({ success: true, id: result.lastInsertRowid });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    res.status(500).json({ error: msg });
  }
});

// GET /api/specimens/:id — full record
app.get("/api/specimens/:id", (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const row = db.prepare("SELECT * FROM specimens WHERE id = ?").get(id);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(row);
});

// PUT /api/specimens/:id — update
app.put("/api/specimens/:id", express.json(), (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const s = sanitizeSpecimen(req.body as Record<string, unknown>);
  const result = db.prepare(`
    UPDATE specimens SET
      specimen_id=?, mineral=?, locality=?, dimensions=?, weight=?,
      acquisition_source=?, acquisition_date=?, purchase_price=?,
      estimated_value=?, condition=?, treatment=?, uv_reaction=?, notes=?
    WHERE id=?
  `).run(s.specimen_id, s.mineral, s.locality, s.dimensions, s.weight,
         s.acquisition_source, s.acquisition_date, s.purchase_price,
         s.estimated_value, s.condition, s.treatment, s.uv_reaction, s.notes, id);
  if ((result as { changes: number }).changes === 0) {
    res.status(404).json({ error: "Not found" }); return;
  }
  res.json({ success: true });
});

// DELETE /api/specimens/:id
app.delete("/api/specimens/:id", (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  db.prepare("DELETE FROM specimens WHERE id = ?").run(id);
  res.json({ success: true });
});

// ─── TLS certificate ──────────────────────────────────────────────────────────
async function getTLSOptions(): Promise<{ key: string; cert: string }> {
  const keyPath  = process.env.TLS_KEY  ?? path.join(__dirname, "..", "certs", "server.key");
  const certPath = process.env.TLS_CERT ?? path.join(__dirname, "..", "certs", "server.crt");

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return { key: fs.readFileSync(keyPath, "utf8"), cert: fs.readFileSync(certPath, "utf8") };
  }

  // Generate self-signed cert and persist it (browser warning only appears once per cert)
  console.log("Generating self-signed TLS certificate for localhost…");
  const notAfterDate = new Date();
  notAfterDate.setFullYear(notAfterDate.getFullYear() + 1);

  const pems = await selfsigned.generate(
    [{ name: "commonName", value: "localhost" }],
    {
      keySize: 2048,
      algorithm: "sha256",
      notAfterDate,
      extensions: [{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }] }],
    }
  );

  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(keyPath,  pems.private, { mode: 0o600 });
  fs.writeFileSync(certPath, pems.cert,    { mode: 0o644 });
  console.log(
    `Certificate saved to certs/ — open https://localhost:${PORT} and accept the browser warning (one-time).\n` +
    "For production: use a real cert from Let's Encrypt or your CA."
  );
  return { key: pems.private, cert: pems.cert };
}

getTLSOptions().then(async (tls) => {
  const HTTP_PORT = parseInt(process.env.HTTP_PORT ?? String(PORT + 1));

  // HTTPS — main server
  https.createServer(tls, app).listen(PORT, () => {
    console.log(`\nMineral Appraiser → https://localhost:${PORT}`);
    console.log(
      `If you see a browser security warning, click Advanced → Proceed to localhost.\n`
    );
  });

  // HTTP → HTTPS redirect
  const http = await import("http");
  http.createServer((req, res) => {
    const host = (req.headers.host ?? `localhost:${HTTP_PORT}`).replace(
      `:${HTTP_PORT}`,
      `:${PORT}`
    );
    res.writeHead(301, { Location: `https://${host}${req.url}` });
    res.end();
  }).listen(HTTP_PORT, () => {
    console.log(`HTTP redirect     → http://localhost:${HTTP_PORT}  (→ HTTPS)`);
  });
});
