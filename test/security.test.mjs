import { test } from "node:test";
import assert from "node:assert/strict";
import {
  requireExternalHttpsUrl, requireHandle, requireCreatorCount, requireDeadline,
} from "../lib/validate.mjs";
import { validatePayoutBody } from "../lib/multihopper.mjs";

const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const WALLET2 = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

test("SSRF guard rejects IP literals, mapped v6 and single-label hosts", () => {
  assert.equal(requireExternalHttpsUrl("https://x.com/a/status/1"), "https://x.com/a/status/1");
  for (const bad of [
    "https://8.8.8.8/admin", // public IP literal: still rejected
    "https://[::1]/admin",
    "https://[::ffff:127.0.0.1]/admin", // v4-mapped v6 loopback
    "https://[::ffff:7f00:1]/admin", // v4-mapped v6, hex form
    "https://[fe80::1]/admin",
    "https://2130706433/admin", // integer IP form of 127.0.0.1
    "https://0x7f000001/admin", // hex IP form
    "https://intranet/admin", // single-label host
    "https://metadata.google.internal/",
    "https://foo.localhost/",
    "https://example.123/", // numeric TLD
  ]) {
    assert.throws(() => requireExternalHttpsUrl(bad), undefined, bad);
  }
});

test("URLs with quotes, spaces or markup breakers are rejected", () => {
  for (const bad of [
    "https://x.com/a' onclick='alert(1)",
    'https://x.com/a"onmouseover="alert(1)',
    "https://x.com/a b",
    "https://x.com/<script>",
    "https://x.com/`alert(1)`",
    "https://x.com\\@evil.example/",
  ]) {
    assert.throws(() => requireExternalHttpsUrl(bad), undefined, bad);
  }
});

test("handle charset blocks markup and attribute breakers", () => {
  assert.equal(requireHandle("@sol_researcher"), "@sol_researcher");
  assert.equal(requireHandle("creator.one-2"), "creator.one-2");
  for (const bad of ["<script>alert(1)</script>", "a'b", 'a"b', "a b", "@", "", "x".repeat(41), 42, null]) {
    assert.throws(() => requireHandle(bad), undefined, String(bad));
  }
});

test("creatorCount is a bounded integer, deadline a real date", () => {
  assert.equal(requireCreatorCount(null), null);
  assert.equal(requireCreatorCount("12"), 12);
  assert.equal(requireCreatorCount(40), 40);
  for (const bad of [0, -1, 10001, 2.5, "abc", "1e3", {}, []]) {
    assert.throws(() => requireCreatorCount(bad), undefined, String(bad));
  }
  assert.equal(requireDeadline(null), null);
  assert.equal(requireDeadline("2027-01-15"), "2027-01-15");
  for (const bad of ["2027-02-30", "2027-13-01", "15-01-2027", "2027/01/15", "tomorrow", 20270115]) {
    assert.throws(() => requireDeadline(bad), undefined, String(bad));
  }
});

test("payout body: duplicate destinations and int64 overflow rejected", () => {
  const ok = validatePayoutBody({
    refundAddress: WALLET,
    destinations: [{ address: WALLET2, amount: "100000000" }],
  });
  assert.equal(ok.total, 100000000n);
  assert.throws(() => validatePayoutBody({
    refundAddress: WALLET,
    destinations: [
      { address: WALLET2, amount: "100" },
      { address: WALLET2, amount: "200" },
    ],
  }), /duplicate destination/);
  const int64Max = ((1n << 63n) - 1n).toString();
  assert.throws(() => validatePayoutBody({
    refundAddress: WALLET,
    destinations: [{ address: WALLET2, amount: (BigInt(int64Max) + 1n).toString() }],
  }), /too large/);
  assert.throws(() => validatePayoutBody({
    refundAddress: WALLET,
    destinations: [
      { address: WALLET2, amount: int64Max },
      { address: WALLET, amount: "1" },
    ],
  }), /too large/); // total overflow, each amount alone is in range
  assert.throws(() => validatePayoutBody({
    refundAddress: WALLET,
    destinations: [{ address: WALLET2, amount: "0" }],
  }), /positive/);
  assert.throws(() => validatePayoutBody({ refundAddress: WALLET, destinations: [] }), /1-255/);
});
