import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Integration test against a real server process with a temp data file and
// no provider key: auth and validation must hold, and a fully valid payout
// reaches the "not configured" 503 only after every gate passes.

const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const WALLET2 = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
let server, base, dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "launchpay-test-"));
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...process.env, PORT: "0", LAUNCHPAY_DATA_FILE: join(dir, "data.json"), MULTIHOPPER_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  base = await new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("server start timeout")), 10000);
    server.stdout.on("data", (chunk) => {
      out += chunk;
      const m = out.match(/localhost:(\d+)/);
      if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); }
    });
    server.on("exit", () => { clearTimeout(timer); reject(new Error("server exited early: " + out)); });
  });
});

after(() => {
  server?.kill();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call(method, path, { body, headers = {}, raw } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, headers: r.headers, data: await r.json().catch(() => ({})) };
}

let campaign, ownerToken, kolId;

test("campaign create returns owner token once, hash never exposed", async () => {
  const r = await call("POST", "/api/campaigns", {
    headers: { "Idempotency-Key": "test-create-1" },
    body: { name: "Launch", token: "USDC", budget: "1000", creatorCount: 12, deadline: "2027-01-15" },
  });
  assert.equal(r.status, 201);
  campaign = r.data.campaign;
  ownerToken = r.data.ownerToken;
  assert.ok(ownerToken && ownerToken.length >= 32);
  assert.equal(campaign.ownerTokenHash, undefined);
  assert.match(r.headers.get("strict-transport-security") || "", /max-age=/);
});

test("invalid creatorCount and deadline are clean 400s", async () => {
  for (const [i, body] of [
    { name: "X", token: "USDC", budget: "10", creatorCount: "many" },
    { name: "X", token: "USDC", budget: "10", creatorCount: 999999 },
    { name: "X", token: "USDC", budget: "10", deadline: "2027-02-30" },
    { name: "X", token: "USDC", budget: "10", deadline: "next week" },
  ].entries()) {
    const r = await call("POST", "/api/campaigns", {
      headers: { "Idempotency-Key": `test-invalid-${i}` }, body,
    });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("null and non-object JSON bodies are 400, never 500", async () => {
  for (const raw of ["null", "[1,2]", '"text"', "42"]) {
    const r = await call("POST", "/api/campaigns", {
      headers: { "Idempotency-Key": "test-null-" + raw.length + raw.charCodeAt(0) }, raw,
    });
    assert.equal(r.status, 400, raw);
  }
});

test("creator submit: amount over budget and bad handle rejected", async () => {
  const over = await call("POST", `/api/campaigns/${campaign.id}/kols`, {
    headers: { "Idempotency-Key": "test-kol-over" },
    body: { handle: "@creator", wallet: WALLET, postUrl: "https://x.com/a/status/1", amount: "1001" },
  });
  assert.equal(over.status, 400);
  const badHandle = await call("POST", `/api/campaigns/${campaign.id}/kols`, {
    headers: { "Idempotency-Key": "test-kol-handle" },
    body: { handle: "<script>alert(1)</script>", wallet: WALLET, postUrl: "https://x.com/a/status/1", amount: "100" },
  });
  assert.equal(badHandle.status, 400);
  const ok = await call("POST", `/api/campaigns/${campaign.id}/kols`, {
    headers: { "Idempotency-Key": "test-kol-ok" },
    body: { handle: "@creator", wallet: WALLET, postUrl: "https://x.com/a/status/1", amount: "100" },
  });
  assert.equal(ok.status, 201);
  kolId = ok.data.kol.id;
});

test("public list and read expose no wallets or handles", async () => {
  const list = await call("GET", "/api/campaigns");
  assert.equal(list.status, 200);
  const text = JSON.stringify(list.data);
  assert.ok(!text.includes(WALLET), "wallet leaked in public list");
  assert.ok(!text.includes("@creator"), "handle leaked in public list");
  assert.ok(!text.includes("ownerTokenHash"));
  const one = await call("GET", `/api/campaigns/${campaign.id}`);
  assert.equal(one.data.campaign.kols, undefined);
  const own = await call("GET", "/api/campaigns", { headers: { "x-owner-token": ownerToken } });
  assert.equal(own.data.campaigns.length, 1);
  assert.equal(own.data.campaigns[0].kols.length, 1);
  const wrong = await call("GET", `/api/campaigns/${campaign.id}`, {
    headers: { "x-owner-token": "wrong-token-wrong-token-wrong" },
  });
  assert.equal(wrong.status, 401);
});

test("approve requires the owner token", async () => {
  const noToken = await call("POST", `/api/campaigns/${campaign.id}/kols/${kolId}/approve`, { body: {} });
  assert.equal(noToken.status, 401);
  const wrong = await call("POST", `/api/campaigns/${campaign.id}/kols/${kolId}/approve`, {
    body: {}, headers: { "x-owner-token": "wrong-token-wrong-token-wrong" },
  });
  assert.equal(wrong.status, 401);
  const ok = await call("POST", `/api/campaigns/${campaign.id}/kols/${kolId}/approve`, {
    body: {}, headers: { "x-owner-token": ownerToken },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.campaign.kols[0].status, "approved");
});

test("payout requires idempotency key, owner token, exact approved destinations", async () => {
  const dest = [{ address: WALLET, amount: "100000000" }]; // 100 USDC raw
  const noKey = await call("POST", "/api/payouts", {
    headers: { "x-owner-token": ownerToken },
    body: { campaignId: campaign.id, refundAddress: WALLET2, destinations: dest },
  });
  assert.equal(noKey.status, 400);
  const noToken = await call("POST", "/api/payouts", {
    headers: { "Idempotency-Key": "test-pay-notoken" },
    body: { campaignId: campaign.id, refundAddress: WALLET2, destinations: dest },
  });
  assert.equal(noToken.status, 401);
  const redirected = await call("POST", "/api/payouts", {
    headers: { "Idempotency-Key": "test-pay-redirect", "x-owner-token": ownerToken },
    body: { campaignId: campaign.id, refundAddress: WALLET2, destinations: [{ address: WALLET2, amount: "100000000" }] },
  });
  assert.equal(redirected.status, 400); // not an approved creator wallet
  const wrongAmount = await call("POST", "/api/payouts", {
    headers: { "Idempotency-Key": "test-pay-amount", "x-owner-token": ownerToken },
    body: { campaignId: campaign.id, refundAddress: WALLET2, destinations: [{ address: WALLET, amount: "999000000" }] },
  });
  assert.equal(wrongAmount.status, 400);
  const dup = await call("POST", "/api/payouts", {
    headers: { "Idempotency-Key": "test-pay-dup", "x-owner-token": ownerToken },
    body: { campaignId: campaign.id, refundAddress: WALLET2, destinations: [...dest, ...dest] },
  });
  assert.equal(dup.status, 400);
  // Fully valid: every gate passes, then no provider key configured -> 503.
  const valid = await call("POST", "/api/payouts", {
    headers: { "Idempotency-Key": "test-pay-valid", "x-owner-token": ownerToken },
    body: { campaignId: campaign.id, refundAddress: WALLET2, token: "USDC", destinations: dest },
  });
  assert.equal(valid.status, 503);
});

test("payout status requires the owner token", async () => {
  const noToken = await call("GET", `/api/payouts/status?campaignId=${campaign.id}`);
  assert.equal(noToken.status, 401);
  const noCampaign = await call("GET", "/api/payouts/status");
  assert.equal(noCampaign.status, 404);
  const ok = await call("GET", `/api/payouts/status?campaignId=${campaign.id}`, {
    headers: { "x-owner-token": ownerToken },
  });
  assert.equal(ok.status, 503); // auth passed, provider key not configured
});
