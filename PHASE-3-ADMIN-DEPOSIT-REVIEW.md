# WinGo Phase 3 — Admin Deposit Review

## Apply after
Deploy Phase 1 (wallet source accounting) and Phase 2 (player deposit page) first. This patch assumes the Phase 2 `deposit_requests` player submission workflow and the Phase 1 `wallet_sources` accounting schema.

## Files
- `src/routes/admin.js` — protected deposit review APIs, UTR search, screenshot viewing, instruction management, approval/rejection.
- `public/admin.html` — deposit review and instruction editor in Finance & Requests.
- `public/js/admin.js` — loads deposit requests, saves instructions, displays screenshots and review actions.

## Approval rules
- First approved deposit: 10% bonus.
- Second approved deposit: 5% bonus.
- Third and later approved deposits: no bonus.
- Pending/rejected requests do not count toward bonus sequence.
- Deposit principal is recorded as a `deposit` source with 1× wagering.
- Bonus is recorded as a `bonus` source with 4× wagering.
- Rejection requires a reason; it does not credit the wallet.
- Approval, source creation, transaction ledger entries, request status and audit record occur in one PostgreSQL transaction.
- UTR is searchable but is not unique; duplicate UTRs remain permitted.

## Deployment
Replace the three files at the paths above in GitHub and allow Render to deploy. The admin route creates/updates the deposit schema idempotently and ensures Phase 1 wallet source tables exist. Back up PostgreSQL before deployment. Test with a small manually submitted request and verify the admin approval result, wallet balance, source records and transaction ledger. Do not treat a successful HTTP response alone as full production verification.

## Not included
Player notifications and deposit history refresh after review remain Phase 6. Withdrawal workflows remain Phases 4 and 5. This patch does not connect a payment gateway.
