import { randomUUID } from "node:crypto";
import { ApiError, MAX_RAW, TOKENS, mintForToken, requireAddress, symbolForMint } from "./validate.mjs";
// MultiHopper Solana v2: one payment, up to 255 destinations.
// Key stays server-side in env. Devnet key -> devnet host, live key -> prod host.
// Provider responses are never forwarded raw: errors are generic, calls time out.

const PROVIDER_TIMEOUT_MS = 10_000;

/**
 * Resolve the tokenMint for a payout from the token symbol and key mode.
 * The client sends the symbol (`token`); a legacy client may send `tokenMint`
 * instead, which is mapped back to its symbol and re-resolved for the key's
 * network — a mainnet mint must never reach devnet (or the reverse).
 * Returns null for native SOL (omit tokenMint).
 */
export function payoutMintFor(body, isLive) {
  let symbol = null;
  if (body?.token !== undefined && body?.token !== null && body?.token !== "") {
    if (typeof body.token !== "string" || !TOKENS[body.token.toUpperCase()]) {
      throw new ApiError(400, "LP_013", "unsupported token");
    }
    symbol = body.token.toUpperCase();
  }
  if (body?.tokenMint) {
    const mint = requireAddress(body.tokenMint, "tokenMint");
    const mintSymbol = symbolForMint(mint);
    if (!mintSymbol) throw new ApiError(400, "LP_036", "unsupported tokenMint");
    if (symbol && symbol !== mintSymbol) {
      throw new ApiError(400, "LP_037", "token does not match tokenMint");
    }
    symbol = mintSymbol;
  }
  if (!symbol) return null; // no token given: native SOL payout
  return mintForToken(symbol, isLive);
}

/**
 * Validate a payout body before any provider call (and before the API-key
 * check, so bad input is a clean 400 even when payouts are unconfigured).
 * Destinations: 1-255, unique addresses, positive raw integer amounts,
 * each amount and the total inside the signed-64 ceiling.
 */
export function validatePayoutBody(body) {
  const refundAddress = requireAddress(body?.refundAddress, "refundAddress");
  const dests = body?.destinations;
  if (!Array.isArray(dests) || dests.length < 1 || dests.length > 255)
    throw new ApiError(400, "LP_031", "destinations must be 1-255");
  const seen = new Set();
  let total = 0n;
  const destinations = dests.map((d) => {
    const address = requireAddress(d?.address, "destination");
    if (seen.has(address)) throw new ApiError(400, "LP_040", "duplicate destination address");
    seen.add(address);
    if (typeof d?.amount !== "string" || !/^[0-9]+$/.test(d.amount))
      throw new ApiError(400, "LP_032", "amount must be raw integer string");
    const amt = BigInt(d.amount);
    if (amt <= 0n) throw new ApiError(400, "LP_032", "amount must be positive");
    if (amt > MAX_RAW) throw new ApiError(400, "LP_016", "amount is too large");
    total += amt;
    if (total > MAX_RAW) throw new ApiError(400, "LP_016", "total amount is too large");
    return { address, amount: amt.toString() };
  });
  return { refundAddress, destinations, total };
}

async function providerFetch(url, options) {
  let r;
  try {
    r = await fetch(url, { ...options, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  } catch {
    throw new ApiError(502, "LP_033", "payout provider error");
  }
  const data = await r.json().catch(() => ({}));
  // Generic error only: provider messages can leak internals, never forward.
  if (!r.ok) throw new ApiError(502, "LP_033", "payout provider error");
  return data;
}

export async function createPayout(body, idempotencyKey) {
  const { refundAddress, destinations, total } = validatePayoutBody(body);
  const key = process.env.MULTIHOPPER_API_KEY;
  if (!key) throw new ApiError(503, "LP_030", "payouts not configured yet");
  const isLive = key.startsWith("mh_live_");
  const host = isLive ? "https://multihopper.com" : "https://devnet.multihopper.com";
  const payload = { refundAddress, amount: total.toString(), destinations, hopCount: 3, referenceId: String(body?.referenceId || randomUUID()).slice(0, 128) };
  const tokenMint = payoutMintFor(body, isLive);
  if (tokenMint) payload.tokenMint = tokenMint;
  const data = await providerFetch(host + "/api/v2/solana/transfers", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "Idempotency-Key": idempotencyKey || randomUUID() },
    body: JSON.stringify(payload),
  });
  return { status: 201, body: { transfer: data } };
}

export async function listPayouts() {
  const key = process.env.MULTIHOPPER_API_KEY;
  if (!key) throw new ApiError(503, "LP_030", "payouts not configured yet");
  const host = key.startsWith("mh_live_") ? "https://multihopper.com" : "https://devnet.multihopper.com";
  const data = await providerFetch(host + "/api/v2/solana/transfers?limit=5", { headers: { "x-api-key": key } });
  const raw = Array.isArray(data?.transfers) ? data.transfers : Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  const transfers = raw.slice(0, 5).map((t) => ({
    id: typeof t?.transferId === "string" ? t.transferId : null,
    status: typeof t?.status === "string" ? t.status.slice(0, 40) : "unknown",
    amount: typeof t?.amount === "string" || typeof t?.amount === "number" ? String(t.amount) : null,
    progress: t?.progress && Number.isSafeInteger(t.progress?.hops?.done) && Number.isSafeInteger(t.progress?.hops?.total)
      ? { hops: { done: t.progress.hops.done, total: t.progress.hops.total } } : null,
    createdAt: typeof t?.createdAt === "string" ? t.createdAt : null,
  }));
  return { status: 200, body: { transfers } };
}
