import { randomUUID } from "node:crypto";
import { ApiError, TOKENS, mintForToken, requireAddress, symbolForMint } from "./validate.mjs";
// MultiHopper Solana v2: one payment, up to 255 destinations.
// Key stays server-side in env. Devnet key -> devnet host, live key -> prod host.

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

export async function createPayout(body) {
  const key = process.env.MULTIHOPPER_API_KEY;
  if (!key) throw new ApiError(503, "LP_030", "payouts not configured yet");
  const refundAddress = requireAddress(body?.refundAddress, "refundAddress");
  const dests = body?.destinations;
  if (!Array.isArray(dests) || dests.length < 1 || dests.length > 255)
    throw new ApiError(400, "LP_031", "destinations must be 1-255");
  let total = 0n;
  const destinations = dests.map((d) => {
    const address = requireAddress(d?.address, "destination");
    if (typeof d?.amount !== "string" || !/^[0-9]+$/.test(d.amount))
      throw new ApiError(400, "LP_032", "amount must be raw integer string");
    const amt = BigInt(d.amount);
    if (amt <= 0n) throw new ApiError(400, "LP_032", "amount must be positive");
    total += amt;
    return { address, amount: d.amount };
  });
  const isLive = key.startsWith("mh_live_");
  const host = isLive ? "https://multihopper.com" : "https://devnet.multihopper.com";
  const payload = { refundAddress, amount: total.toString(), destinations, hopCount: 3, referenceId: String(body?.referenceId || randomUUID()).slice(0, 128) };
  const tokenMint = payoutMintFor(body, isLive);
  if (tokenMint) payload.tokenMint = tokenMint;
  const r = await fetch(host + "/api/v2/solana/transfers", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "Idempotency-Key": randomUUID() },
    body: JSON.stringify(payload),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(502, "LP_033", data?.error?.message || "payout provider error");
  return { status: 201, body: { transfer: data } };
}
export async function listPayouts() {
  const key = process.env.MULTIHOPPER_API_KEY;
  if (!key) throw new ApiError(503, "LP_030", "payouts not configured yet");
  const host = key.startsWith("mh_live_") ? "https://multihopper.com" : "https://devnet.multihopper.com";
  const r = await fetch(host + "/api/v2/solana/transfers?limit=5", { headers: { "x-api-key": key } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(502, "LP_033", "payout provider error");
  const items = (data.transfers || data.items || data || []).slice ? (data.transfers || data.items || data) : [];
  return { status: 200, body: { transfers: items.map(t => ({ id: t.transferId, status: t.status, amount: t.amount, progress: t.progress || null, createdAt: t.createdAt })) } };
}
