# Phase A — Invitation tracking foundation

## Included
- Unique referral codes for existing and new players.
- Optional invitation code on registration; referral attribution is stored once at account creation.
- `/referrals` player page with shareable link, totals, and masked referral list.
- Referral records are stored in PostgreSQL.
- No referral coins are credited in this phase. Reward trigger and amounts must be configured before activation.

## Deployment
Upload the included files to the same paths in the GitHub repository. Render startup runs the idempotent database migration automatically. Existing players receive unique codes; their balances and wallet source records are not modified.

## Test
1. Sign in as an existing player and open `/referrals`; copy the code/link.
2. Open the link in a private browser and create a new test account.
3. Sign in as the referrer and confirm the new account appears as `registered`.
4. Try an invalid code; registration should be rejected with a clear message.
5. Create an account without a code; it should register normally and not appear as a referral.

Referral rewards are intentionally disabled pending the reward policy decision.
