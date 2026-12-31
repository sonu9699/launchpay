# LaunchPay

Private KOL payouts for Solana token launches, routed by [MultiHopper](https://business.multihopper.com/build-and-route/).
Built for the MultiHopper Build & Route Challenge (Superteam Earn).

**Problem:** launch teams pay 20–40 KOLs by hand, chase wallets and post links in DMs,
pay before verifying, and publicly link their treasury wallet to every creator wallet.

**LaunchPay:** one campaign → KOLs submit wallet + post link → team verifies and approves →
MultiHopper routes each payout → proof pack export (handle, post, amount, status, tx).

## Run it

```bash
node server.mjs        # http://localhost:4173
node --test            # security/validation tests
```

Zero dependencies. Node >= 20.

## Security model

Built by a researcher who placed in MultiHopper's "Break It Before Users Do" security
bounty (7 reproduced findings). Each lesson is applied here:

- **Decimals locked server-side** per mint; client-supplied `tokenDecimals` is rejected
  if it disagrees (fee-tier evasion class).
- **SSRF guard** on every user URL: https only, no loopback/private/link-local/metadata
  hosts, no credentials, no non-standard ports; re-check at delivery time for webhooks.
- **Numeric bounds before storage**: amounts are BigInt-parsed with an int64 ceiling;
  bounded fields return clean `LP_xxx` errors, never 500s.
- **No internal leaks**: error responses carry only a code and a safe message.
- **Idempotent writes**: `Idempotency-Key` required; replay returns the original result,
  key reuse with a different body conflicts — retries never double-pay.
- **Duplicate wallet blocking** inside a campaign.
- **Owner-token authorization**: campaign creation returns an owner token once;
  only its SHA-256 hash is stored. Approve, payout creation, full campaign
  reads and payout status require it (`x-owner-token`). Public campaign
  reads expose no creator wallets or handles. Payout destinations must
  exactly match the campaign's approved creators — funds cannot be
  redirected to other wallets, and creator amounts cannot exceed budget.
- **Strict CSP**, security headers, rate limiting, 16 KB body cap, path-traversal guard.
- **Non-custodial**: LaunchPay never holds keys or funds; the team wallet signs.
  The MultiHopper API key stays server-side only (env var, never shipped to the browser).

## Status

MVP: landing, campaign creation, KOL submission, verification/approval flow,
fee estimation, proof-pack CSV export. Next: live MultiHopper quote/create/prepare
with browser-wallet signing, status webhooks (HMAC-verified), Telegram bot intake.
