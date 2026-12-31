// LaunchPay validation — lessons applied from the MultiHopper security review:
// 1) SSRF: external URLs are https-only, no private/link-local/metadata hosts.
// 2) Numeric bounds checked BEFORE any DB/API call; overflow never reaches storage.
// 3) Decimals are locked server-side per mint; client-supplied decimals are rejected.
// 4) Errors are generic codes; internals (SQL, stack, schema) never leak.

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Server-side mint registry. Decimals come from here, never from the client.
// `mint` is mainnet; `devnetMint` is the devnet equivalent (null = none known,
// so test payouts in that token are rejected instead of sent to the wrong mint).
export const TOKENS = {
  SOL:  { mint: "So11111111111111111111111111111111111111112", devnetMint: "So11111111111111111111111111111111111111112", decimals: 9 },
  USDC: { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", devnetMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", decimals: 6 },
  USDT: { mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", devnetMint: null, decimals: 6 },
};

/** Symbol for any known mint (either network), or null. */
export function symbolForMint(mint) {
  for (const [symbol, token] of Object.entries(TOKENS)) {
    if (mint === token.mint || mint === token.devnetMint) return symbol;
  }
  return null;
}

/**
 * Mint to send the payout provider for a token symbol, chosen by key mode:
 * live key -> mainnet mint, test key -> devnet mint. SOL is native, so it
 * returns null (omit tokenMint). Throws a clear error when the token has
 * no mint on the selected network.
 */
export function mintForToken(symbol, isLive) {
  const token = TOKENS[symbol];
  if (!token) throw new ApiError(400, "LP_013", "unsupported token");
  if (symbol === "SOL") return null;
  const mint = isLive ? token.mint : token.devnetMint;
  if (!mint) {
    throw new ApiError(400, "LP_035",
      `${symbol} is not available on devnet — use USDC or SOL for test payouts`);
  }
  return mint;
}

export const MAX_RAW = (1n << 63n) - 1n; // stay inside signed-64 storage, always

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_INDEX = new Map([...B58].map((c, i) => [c, i]));

/** Decode base58 and require exactly 32 bytes (a real Solana pubkey). */
export function isSolanaAddress(value) {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  let bytes = [0];
  for (const ch of value) {
    const idx = B58_INDEX.get(ch);
    if (idx === undefined) return false;
    let carry = idx;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let leadingZeros = 0;
  while (leadingZeros < value.length && value[leadingZeros] === "1") leadingZeros++;
  return bytes.length + leadingZeros === 32 || (bytes.length === 1 && bytes[0] === 0 && leadingZeros === 32);
}

export function requireAddress(value, field = "wallet") {
  if (!isSolanaAddress(value)) throw new ApiError(400, "LP_011", `${field} must be a valid Solana address`);
  return value;
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}

/**
 * Host must be a public DNS name: no IP literals at all (v4, v6, v4-mapped
 * v6 like ::ffff:127.0.0.1, integer/hex IP forms), no single-label hosts
 * (intranet names), no private suffixes. Public post/webhook URLs always
 * have a real domain, so this loses nothing and kills whole SSRF classes
 * without needing DNS resolution at validation time.
 */
function isAllowedPublicHost(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (!h || h.length > 253) return false;
  if (h.includes(":") || h.includes("[") || h.includes("]")) return false; // IPv6 literal (incl. mapped)
  if (/^[0-9.]+$/.test(h)) return false; // IPv4 literal / integer IP form
  if (/^0x[0-9a-f.]+$/.test(h)) return false; // hex IP form
  if (!h.includes(".")) return false; // single-label host
  if (isPrivateHost(h)) return false;
  const labels = h.split(".");
  if (labels.some((l) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l))) return false;
  if (/^\d+$/.test(labels[labels.length - 1])) return false; // numeric TLD = IP-ish
  return true;
}

/** SSRF guard for any user-supplied URL (post links, webhooks). */
export function requireExternalHttpsUrl(value, field = "url") {
  if (typeof value !== "string" || value.length > 2048) throw new ApiError(400, "LP_012", `${field} is invalid`);
  // Quotes/space/control/backslash break out of HTML attributes and parsers
  // downstream; a real URL percent-encodes them, so reject them raw.
  if (/[\s"'<>`\\\u0000-\u001f\u007f]/.test(value)) throw new ApiError(400, "LP_012", `${field} is invalid`);
  let url;
  try { url = new URL(value); } catch { throw new ApiError(400, "LP_012", `${field} is invalid`); }
  if (url.protocol !== "https:") throw new ApiError(400, "LP_012", `${field} must use https`);
  if (url.username || url.password) throw new ApiError(400, "LP_012", `${field} must not contain credentials`);
  if (url.port && url.port !== "443") throw new ApiError(400, "LP_012", `${field} port is not allowed`);
  if (!isAllowedPublicHost(url.hostname)) throw new ApiError(400, "LP_012", `${field} host is not allowed`);
  return url.toString();
}

/** Creator handle: optional @, then letters/digits/._- only. No markup, ever. */
export function requireHandle(value) {
  if (typeof value !== "string") throw new ApiError(400, "LP_038", "handle is invalid");
  const handle = value.trim();
  if (!/^@?[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(handle)) {
    throw new ApiError(400, "LP_038", "handle must be 1-40 chars: letters, digits, dot, underscore or dash");
  }
  return handle;
}

/** Optional creator count: null/empty, or a bounded integer (numeric string ok). */
export function requireCreatorCount(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return requireBoundedInt(n, "creatorCount", 1, 10000);
}

/** Optional deadline: null/empty, or a real YYYY-MM-DD calendar date. */
export function requireDeadline(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, "LP_039", "deadline must be a YYYY-MM-DD date");
  }
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 2020 || y > 2100 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new ApiError(400, "LP_039", "deadline must be a real calendar date");
  }
  return value;
}

/**
 * Parse a human amount ("1250.50") into raw units using LOCKED decimals.
 * Rejects exponent notation, negatives, excess precision and int64 overflow.
 */
export function parseAmountToRaw(amount, tokenSymbol, clientDecimals) {
  const token = TOKENS[tokenSymbol];
  if (!token) throw new ApiError(400, "LP_013", "unsupported token");
  if (clientDecimals !== undefined && clientDecimals !== token.decimals) {
    throw new ApiError(400, "LP_014", "tokenDecimals does not match the mint");
  }
  if (typeof amount !== "string" || !/^(0|[1-9]\d*)(\.\d+)?$/.test(amount)) {
    throw new ApiError(400, "LP_015", "amount must be a plain positive decimal string");
  }
  const [whole, frac = ""] = amount.split(".");
  if (frac.length > token.decimals) throw new ApiError(400, "LP_015", "amount has too many decimal places");
  const raw = BigInt(whole) * 10n ** BigInt(token.decimals) + BigInt(frac.padEnd(token.decimals, "0") || "0");
  if (raw <= 0n) throw new ApiError(400, "LP_015", "amount must be greater than zero");
  if (raw > MAX_RAW) throw new ApiError(400, "LP_016", "amount is too large");
  return raw;
}

/** Bounded integer field (hops, arrivalSeconds, counts). Never 500s. */
export function requireBoundedInt(value, field, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ApiError(400, "LP_017", `${field} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function requireString(value, field, maxLen) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLen) {
    throw new ApiError(400, "LP_018", `${field} is required (max ${maxLen} chars)`);
  }
  return value.trim();
}

export function requireIdempotencyKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._-]{8,64}$/.test(value)) {
    throw new ApiError(400, "LP_019", "Idempotency-Key header (8-64 chars) is required");
  }
  return value;
}
