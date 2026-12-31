import { test } from "node:test";
import assert from "node:assert/strict";
import { payoutMintFor } from "../lib/multihopper.mjs";

const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_DEVNET = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const USDT_MAINNET = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

test("mint is chosen by key mode, not by the client", () => {
  assert.equal(payoutMintFor({ token: "USDC" }, false), USDC_DEVNET); // mh_test_
  assert.equal(payoutMintFor({ token: "USDC" }, true), USDC_MAINNET); // mh_live_
  assert.equal(payoutMintFor({ token: "usdc" }, false), USDC_DEVNET);
  assert.equal(payoutMintFor({ token: "USDT" }, true), USDT_MAINNET);
  assert.equal(payoutMintFor({ token: "SOL" }, false), null); // native, omit tokenMint
  assert.equal(payoutMintFor({ token: "SOL" }, true), null);
  assert.equal(payoutMintFor({}, false), null); // no token: native SOL payout
});

test("legacy client tokenMint is re-resolved for the key's network", () => {
  // The reported bug: mainnet USDC mint sent with a devnet test key.
  assert.equal(payoutMintFor({ tokenMint: USDC_MAINNET }, false), USDC_DEVNET);
  assert.equal(payoutMintFor({ tokenMint: USDC_DEVNET }, true), USDC_MAINNET);
  assert.equal(payoutMintFor({ token: "USDC", tokenMint: USDC_MAINNET }, false), USDC_DEVNET);
});

test("USDT on devnet is rejected clearly, never sent to a wrong mint", () => {
  assert.throws(() => payoutMintFor({ token: "USDT" }, false), /not available on devnet/);
  assert.throws(() => payoutMintFor({ tokenMint: USDT_MAINNET }, false), /not available on devnet/);
});

test("unknown token, unknown mint and token/mint mismatch are rejected", () => {
  assert.throws(() => payoutMintFor({ token: "DOGE" }, true), /unsupported token/);
  assert.throws(
    () => payoutMintFor({ tokenMint: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" }, true),
    /unsupported tokenMint/);
  assert.throws(
    () => payoutMintFor({ token: "USDT", tokenMint: USDC_MAINNET }, true),
    /does not match/);
  assert.throws(() => payoutMintFor({ tokenMint: "not-an-address" }, true), /valid Solana address/);
});
