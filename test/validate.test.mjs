import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSolanaAddress, parseAmountToRaw, requireExternalHttpsUrl, requireBoundedInt,
} from "../lib/validate.mjs";

const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

test("valid Solana address passes, junk fails", () => {
  assert.equal(isSolanaAddress(WALLET), true);
  assert.equal(isSolanaAddress("not-a-wallet"), false);
  assert.equal(isSolanaAddress("0OIl".repeat(10)), false);
  assert.equal(isSolanaAddress(""), false);
});

test("amount parsing uses locked decimals", () => {
  assert.equal(parseAmountToRaw("2500", "USDC"), 2_500_000_000n);
  assert.equal(parseAmountToRaw("1.5", "SOL"), 1_500_000_000n);
  assert.throws(() => parseAmountToRaw("1", "USDC", 14), /does not match/); // fee-tier evasion attempt
  assert.throws(() => parseAmountToRaw("0.0000001", "USDC"), /decimal places/);
  assert.throws(() => parseAmountToRaw("-5", "USDC"));
  assert.throws(() => parseAmountToRaw("1e6", "USDC"));
  assert.throws(() => parseAmountToRaw("999999999999999999999", "SOL"), /too large/); // int64 overflow guard
});

test("SSRF guard blocks private, loopback and metadata URLs", () => {
  assert.equal(requireExternalHttpsUrl("https://x.com/a/status/1"), "https://x.com/a/status/1");
  for (const bad of [
    "http://x.com/a",
    "https://169.254.169.254/latest/meta-data/",
    "https://127.0.0.1/admin",
    "https://localhost/admin",
    "https://10.0.0.1/",
    "https://192.168.1.1/",
    "https://user:pass@x.com/",
    "https://x.com:8443/",
  ]) {
    assert.throws(() => requireExternalHttpsUrl(bad), undefined, bad);
  }
});

test("bounded ints never 500", () => {
  assert.equal(requireBoundedInt(3, "hops", 1, 10), 3);
  assert.throws(() => requireBoundedInt(999999999999999999, "arrivalSeconds", 0, 86400));
  assert.throws(() => requireBoundedInt(2.5, "hops", 1, 10));
});
