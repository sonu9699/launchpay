// LaunchPay server — zero dependencies (no supply-chain surface).
// Security posture: strict CSP, rate limits, small body cap, generic errors,
// SSRF-guarded URLs, locked decimals, idempotent writes, no secret in client.
// Ownership: campaign creation returns an owner token ONCE; only its SHA-256
// hash is stored. Approve / payout / full campaign read / payout status all
// require that token (x-owner-token). Public reads never expose creator
// wallets or handles. Payout destinations must exactly match the campaign's
// approved creators, so a payout can never be redirected to other wallets.
import { createServer } from "node:http";
import { createPayout, listPayouts, validatePayoutBody } from "./lib/multihopper.mjs";
import { readFile, writeFile, rename } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ApiError, TOKENS, parseAmountToRaw, requireAddress,
  requireExternalHttpsUrl, requireBoundedInt, requireString, requireIdempotencyKey,
  requireHandle, requireCreatorCount, requireDeadline,
} from "./lib/validate.mjs";

// loadEnv: read .env next to server (key never in code/chat)
try { for (const line of readFileSync(new URL("./.env", import.meta.url), "utf8").split("\n")) { const m = line.match(/^([A-Z_]+)=(.*)$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim(); } } catch {}
const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = new URL("./public/", import.meta.url).pathname;
const MAX_BODY = 16 * 1024;

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };

const DATA_FILE = process.env.LAUNCHPAY_DATA_FILE || new URL("./data.json", import.meta.url).pathname;
const campaigns = new Map();      // id -> campaign (persisted to data.json)
if (existsSync(DATA_FILE)) { try { for (const c of JSON.parse(readFileSync(DATA_FILE, "utf8"))) campaigns.set(c.id, c); } catch {} }

// Atomic persistence: write to a temp file in the same directory, then rename
// over data.json. A crash mid-write can never leave a truncated data file.
// Writes are serialized so concurrent saves cannot interleave.
let saveChain = Promise.resolve();
let saveCounter = 0;
function saveData() {
  const snapshot = JSON.stringify([...campaigns.values()]);
  saveChain = saveChain.then(async () => {
    const tmp = `${DATA_FILE}.tmp-${process.pid}-${saveCounter++}`;
    await writeFile(tmp, snapshot);
    await rename(tmp, DATA_FILE);
  }).catch(() => {});
  return saveChain;
}

// Bounded in-memory maps: TTL + hard size cap with oldest-first eviction, so
// attacker-controlled keys/IPs cannot grow memory without bound.
const IDEMPOTENCY_MAX = 1000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const RATE_MAX = 10000;
const idempotency = new Map();    // scope+key -> { hash, status, body, expiresAt }
const rate = new Map();           // ip -> { count, resetAt }

function pruneMap(map, now, isExpired, max) {
  for (const [k, v] of map) if (isExpired(v, now)) map.delete(k);
  while (map.size >= max) map.delete(map.keys().next().value);
}

function securityHeaders(res) {
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' https://cdn.tailwindcss.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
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
  if (!entry || now > entry.resetAt) {
    if (!entry && rate.size >= RATE_MAX) pruneMap(rate, now, (v) => now > v.resetAt, RATE_MAX);
    rate.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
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
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ApiError(400, "LP_022", "body must be valid JSON"); }
  // null / array / scalar bodies are a clean 400, never a downstream 500.
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError(400, "LP_022", "body must be a JSON object");
  }
  return parsed;
}

/** Idempotent POST wrapper: same key + same body replays, different body conflicts. */
async function idempotent(req, res, scope, handler) {
  const key = requireIdempotencyKey(req.headers["idempotency-key"]);
  const body = await readJsonBody(req);
  const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const storeKey = `${scope}:${key}`;
  const seen = idempotency.get(storeKey);
  if (seen && seen.expiresAt > Date.now()) {
    if (seen.hash !== hash) throw new ApiError(409, "LP_023", "Idempotency-Key already used with a different body");
    return sendJson(res, seen.status, seen.body);
  }
  const result = await handler(body, key);
  if (idempotency.size >= IDEMPOTENCY_MAX) {
    pruneMap(idempotency, Date.now(), (v, now) => v.expiresAt <= now, IDEMPOTENCY_MAX);
  }
  idempotency.set(storeKey, { hash, status: result.status, body: result.body, expiresAt: Date.now() + IDEMPOTENCY_TTL_MS });
  return sendJson(res, result.status, result.body);
}

// --- Ownership -------------------------------------------------------------
function hashOwnerToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function isOwner(req, campaign) {
  const token = req.headers["x-owner-token"];
  if (typeof token !== "string" || !token || !campaign?.ownerTokenHash) return false;
  const given = Buffer.from(hashOwnerToken(token), "hex");
  const stored = Buffer.from(campaign.ownerTokenHash, "hex");
  return given.length === stored.length && timingSafeEqual(given, stored);
}

function requireOwner(req, campaign) {
  if (!isOwner(req, campaign)) throw new ApiError(401, "LP_041", "owner token required");
}

/** Full campaign for its owner. The token hash never leaves the server. */
function fullCampaign(campaign) {
  const { ownerTokenHash, webhookUrl, ...rest } = campaign;
  return rest;
}

/** Public summary: no creator wallets, handles, post URLs or webhook. */
function publicCampaign(campaign) {
  return {
    id: campaign.id, name: campaign.name, token: campaign.token,
    creatorCount: campaign.creatorCount ?? null, deadline: campaign.deadline ?? null,
    creatorsSubmitted: Array.isArray(campaign.kols) ? campaign.kols.length : 0,
    createdAt: campaign.createdAt,
  };
}

function createCampaign(body) {
  const name = requireString(body.name, "name", 80);
  const token = requireString(body.token, "token", 10).toUpperCase();
  if (!TOKENS[token]) throw new ApiError(400, "LP_013", "unsupported token");
  const budgetRaw = parseAmountToRaw(body.budget, token, body.tokenDecimals);
  const hops = body.hops === undefined ? 3 : requireBoundedInt(body.hops, "hops", 1, 10);
  const webhookUrl = body.webhookUrl ? requireExternalHttpsUrl(body.webhookUrl, "webhookUrl") : null;
  const creatorCount = requireCreatorCount(body.creatorCount);
  const deadline = requireDeadline(body.deadline);
  const ownerToken = randomBytes(32).toString("base64url");
  const campaign = {
    id: randomUUID(), name, token, mint: TOKENS[token].mint,
    budget: body.budget, budgetRaw: budgetRaw.toString(), hops, webhookUrl,
    kols: [], creatorCount, deadline, createdAt: new Date().toISOString(),
    ownerTokenHash: hashOwnerToken(ownerToken),
  };
  campaigns.set(campaign.id, campaign); saveData();
  // ownerToken is returned only here, at creation. Store it client-side;
  // it cannot be recovered later (only its hash is kept).
  return { status: 201, body: { campaign: fullCampaign(campaign), ownerToken } };
}

function addKol(campaignId, body) {
  const campaign = campaigns.get(campaignId);
  if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
  const handle = requireHandle(body.handle);
  const wallet = requireAddress(body.wallet, "wallet");
  const postUrl = requireExternalHttpsUrl(body.postUrl, "postUrl");
  const amountRaw = parseAmountToRaw(body.amount, campaign.token, body.tokenDecimals);
  if (amountRaw > BigInt(campaign.budgetRaw)) {
    throw new ApiError(400, "LP_042", "amount exceeds the campaign budget");
  }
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

/**
 * Payout gate: owner-only, and destinations must exactly match the
 * campaign's approved creators (same wallets, same raw amounts, no extras,
 * no omissions, total within budget). Funds can only go where the owner
 * approved them to go.
 */
async function createCampaignPayout(req, body, idempotencyKey) {
  const campaignId = typeof body.campaignId === "string" ? body.campaignId : "";
  const campaign = campaigns.get(campaignId);
  if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
  requireOwner(req, campaign);
  if (body.token !== undefined && body.token !== null && body.token !== "" &&
      String(body.token).toUpperCase() !== campaign.token) {
    throw new ApiError(400, "LP_037", "token does not match the campaign");
  }
  const { destinations, total } = validatePayoutBody(body);
  const approved = campaign.kols.filter((k) => k.status === "approved");
  if (!approved.length) throw new ApiError(400, "LP_043", "no approved creators in this campaign");
  const approvedByWallet = new Map(approved.map((k) => [k.wallet, k.amountRaw]));
  const matches = destinations.length === approved.length &&
    destinations.every((d) => approvedByWallet.get(d.address) === d.amount);
  if (!matches) {
    throw new ApiError(400, "LP_044", "destinations must exactly match the approved creators");
  }
  if (total > BigInt(campaign.budgetRaw)) {
    throw new ApiError(400, "LP_042", "amount exceeds the campaign budget");
  }
  return createPayout({ ...body, token: campaign.token, referenceId: campaign.id }, idempotencyKey);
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
      // With an owner token: only that owner's campaigns, in full.
      // Without: public summaries only — no wallets, handles or post URLs.
      if (req.headers["x-owner-token"]) {
        const own = [...campaigns.values()].filter((c) => isOwner(req, c));
        return sendJson(res, 200, { campaigns: own.map(fullCampaign) });
      }
      return sendJson(res, 200, { campaigns: [...campaigns.values()].map(publicCampaign) });
    }
    const campaignMatch = url.pathname.match(/^\/api\/campaigns\/([0-9a-f-]{36})$/);
    if (req.method === "GET" && campaignMatch) {
      const campaign = campaigns.get(campaignMatch[1]);
      if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
      if (req.headers["x-owner-token"]) {
        requireOwner(req, campaign);
        return sendJson(res, 200, { campaign: fullCampaign(campaign) });
      }
      return sendJson(res, 200, { campaign: publicCampaign(campaign) });
    }
    const approveMatch = url.pathname.match(/^\/api\/campaigns\/([0-9a-f-]{36})\/kols\/([0-9a-f-]{36})\/approve$/);
    if (req.method === "POST" && approveMatch) {
      const campaign = campaigns.get(approveMatch[1]);
      if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
      requireOwner(req, campaign);
      await readJsonBody(req); // body must still be a valid JSON object
      const kol = campaign.kols.find((k) => k.id === approveMatch[2]);
      if (!kol) throw new ApiError(404, "LP_034", "creator not found");
      kol.status = "approved"; saveData();
      return sendJson(res, 200, { campaign: fullCampaign(campaign) });
    }
    if (req.method === "POST" && url.pathname === "/api/campaigns") {
      return await idempotent(req, res, "create-campaign", createCampaign);
    }
    const kolMatch = url.pathname.match(/^\/api\/campaigns\/([0-9a-f-]{36})\/kols$/);
    if (req.method === "POST" && kolMatch) {
      return await idempotent(req, res, `add-kol:${kolMatch[1]}`, (body) => addKol(kolMatch[1], body));
    }
    if (req.method === "GET" && url.pathname === "/api/payouts/status") {
      const campaign = campaigns.get(url.searchParams.get("campaignId") || "");
      if (!campaign) throw new ApiError(404, "LP_024", "campaign not found");
      requireOwner(req, campaign);
      const result = await listPayouts();
      return sendJson(res, result.status, result.body);
    }
    if (req.method === "POST" && url.pathname === "/api/payouts") {
      return await idempotent(req, res, "create-payout",
        (body, key) => createCampaignPayout(req, body, key));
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

server.listen(PORT, () => console.log(`LaunchPay running on http://localhost:${server.address().port}`));
