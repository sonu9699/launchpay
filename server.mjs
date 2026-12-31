// LaunchPay server — zero dependencies (no supply-chain surface).
// Security posture: strict CSP, rate limits, small body cap, generic errors,
// SSRF-guarded URLs, locked decimals, idempotent writes, no secret in client.
import { createServer } from "node:http";
import { createPayout, listPayouts } from "./lib/multihopper.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  ApiError, TOKENS, parseAmountToRaw, requireAddress,
  requireExternalHttpsUrl, requireBoundedInt, requireString, requireIdempotencyKey,
} from "./lib/validate.mjs";

// loadEnv: read .env next to server (key never in code/chat)
try { for (const line of readFileSync(new URL("./.env", import.meta.url), "utf8").split("\n")) { const m = line.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); } } catch {}
const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = new URL("./public/", import.meta.url).pathname;
const MAX_BODY = 16 * 1024;

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };

const DATA_FILE = new URL("./data.json", import.meta.url).pathname;
const campaigns = new Map();      // id -> campaign (persisted to data.json)
if (existsSync(DATA_FILE)) { try { for (const c of JSON.parse(readFileSync(DATA_FILE, "utf8"))) campaigns.set(c.id, c); } catch {} }
function saveData() { writeFile(DATA_FILE, JSON.stringify([...campaigns.values()])).catch(() => {}); }
const idempotency = new Map();    // key -> { hash, status, body }
const rate = new Map();           // ip -> { count, resetAt }

function securityHeaders(res) {
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' https://cdn.tailwindcss.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res, status, obj) {
  securityHeaders(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function rateLimited(ip) {
  const now = Date.now();
  const entry = rate.get(ip);
  if (!entry || now > entry.resetAt) { rate.set(ip, { count: 1, resetAt: now + 60_000 }); return false; }
  entry.count += 1;
  return entry.count > 60;
}

async function readJsonBody(req) {
  const type = req.headers["content-type"] || "";
  if (!type.startsWith("application/json")) throw new ApiError(415, "LP_020", "Content-Type must be application/json");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, "LP_021", "request body too large");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ApiError(400, "LP_022", "body must be valid JSON"); }
}

/** Idempotent POST wrapper: same key + same body replays, different body conflicts. */
async function idempotent(req, res, handler) {
  const key = requireIdempotencyKey(req.headers["idempotency-key"]);
  const body = await readJsonBody(req);
  const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const seen = idempotency.get(key);
  if (seen) {
    if (seen.hash !== hash) throw new ApiError(409, "LP_023", "Idempotency-Key already used with a different body");
    return sendJson(res, seen.status, seen.body);
  }
  const result = handler(body);
  idempotency.set(key, { hash, status: result.status, body: result.body });
  return sendJson(res, result.status, result.body);
}

function createCampaign(body) {
  const name = requireString(body.name, "name", 80);
  const token = requireString(body.token, "token", 10).toUpperCase();
  if (!TOKENS[token]) throw new ApiError(400, "LP_013", "unsupported token");
  const budgetRaw = parseAmountToRaw(body.budget, token, body.tokenDecimals);
  const hops = body.hops === undefined ? 3 : requireBoundedInt(body.hops, "hops", 1, 10);
  const webhookUrl = body.webhookUrl ? requireExternalHttpsUrl(body.webhookUrl, "webhookUrl") : null;
  const campaign = {
    id: randomUUID(), name, token, mint: TOKENS[token].mint,
    budget: body.budget, budgetRaw: budgetRaw.toString(), hops, webhookUrl,
    kols: [], creatorCount: body.creatorCount || null, deadline: body.deadline || null, createdAt: new Date().toISOString(),
  };
  campaigns.set(campaign.id, campaign); saveData();
  return { status: 201, body: { campaign } };
}

function addKol(campaignId, body) {
  const campaign = campaigns.get(campaignId);
  if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
  const handle = requireString(body.handle, "handle", 40);
  const wallet = requireAddress(body.wallet, "wallet");
  const postUrl = requireExternalHttpsUrl(body.postUrl, "postUrl");
  const amountRaw = parseAmountToRaw(body.amount, campaign.token, body.tokenDecimals);
  if (campaign.kols.some((k) => k.wallet === wallet)) {
    throw new ApiError(409, "LP_025", "this wallet is already in the campaign");
  }
  const kol = {
    id: randomUUID(), handle, wallet, postUrl,
    amount: body.amount, amountRaw: amountRaw.toString(),
    status: "submitted", createdAt: new Date().toISOString(),
  };
  campaign.kols.push(kol); saveData();
  return { status: 201, body: { kol } };
}

function estimate(body) {
  const token = requireString(body.token, "token", 10).toUpperCase();
  const raw = parseAmountToRaw(body.amount, token, body.tokenDecimals);
  const hops = body.hops === undefined ? 3 : requireBoundedInt(body.hops, "hops", 1, 10);
  // MultiHopper published schedule: 0.5% percent fee, half to the integrator.
  const percentFeeRaw = (raw * 50n) / 10_000n;
  const integratorRaw = percentFeeRaw / 2n;
  return {
    status: 200,
    body: {
      token, mint: TOKENS[token].mint, hops,
      amountRaw: raw.toString(),
      percentFeeRaw: percentFeeRaw.toString(),
      integratorShareRaw: integratorRaw.toString(),
      note: "Estimate only. Live quote comes from MultiHopper before signing.",
    },
  };
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = normalize(join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) throw new ApiError(403, "LP_026", "forbidden");
  try {
    const data = await readFile(filePath);
    securityHeaders(res);
    res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
    res.end(data);
  } catch {
    throw new ApiError(404, "LP_027", "not found");
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (rateLimited(req.socket.remoteAddress || "unknown")) {
      return sendJson(res, 429, { error: { code: "LP_028", message: "too many requests" } });
    }
    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, service: "launchpay" });
    }
    if (req.method === "GET" && url.pathname === "/api/campaigns") {
      return sendJson(res, 200, { campaigns: [...campaigns.values()] });
    }
    const approveMatch = url.pathname.match(/^\/api\/campaigns\/([0-9a-f-]{36})\/kols\/([0-9a-f-]{36})\/approve$/);
    if (req.method === "POST" && approveMatch) {
      const campaign = campaigns.get(approveMatch[1]);
      if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
      const kol = campaign.kols.find((k) => k.id === approveMatch[2]);
      if (!kol) throw new ApiError(404, "LP_034", "creator not found");
      kol.status = "approved"; saveData();
      return sendJson(res, 200, { campaign });
    }
    if (req.method === "POST" && url.pathname === "/api/campaigns") {
      return await idempotent(req, res, createCampaign);
    }
    const kolMatch = url.pathname.match(/^\/api\/campaigns\/([0-9a-f-]{36})\/kols$/);
    if (req.method === "POST" && kolMatch) {
      return await idempotent(req, res, (body) => addKol(kolMatch[1], body));
    }
    if (req.method === "GET" && url.pathname === "/api/payouts/status") {
      const result = await listPayouts();
      return sendJson(res, result.status, result.body);
    }
    if (req.method === "POST" && url.pathname === "/api/payouts") {
      const body = await readJsonBody(req);
      const result = await createPayout(body);
      return sendJson(res, result.status, result.body);
    }
    if (req.method === "POST" && url.pathname === "/api/estimate") {
      const body = await readJsonBody(req);
      const result = estimate(body);
      return sendJson(res, result.status, result.body);
    }
    if (req.method === "GET" || req.method === "HEAD") return await serveStatic(req, res, url.pathname);
    throw new ApiError(405, "LP_029", "method not allowed");
  } catch (err) {
    if (err instanceof ApiError) {
      return sendJson(res, err.status, { error: { code: err.code, message: err.message } });
    }
    // Never leak internals: no stack, no SQL, no schema. (Finding 2, applied.)
    console.error("unhandled error", err?.name);
    return sendJson(res, 500, { error: { code: "LP_500", message: "internal error" } });
  }
});

server.listen(PORT, () => console.log(`LaunchPay running on http://localhost:${PORT}`));
