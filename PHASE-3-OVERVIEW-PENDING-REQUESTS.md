# Overview: Pending Deposits and Withdrawals

This patch updates the admin overview to include pending deposit requests alongside legacy virtual-coin requests. It also detects and includes `withdrawal_requests` automatically when that table is created by the later withdrawal phases.

## Files
- `src/routes/admin.js` — overview counts and latest pending list now aggregate deposits, withdrawals (when present), and legacy requests.
- `public/js/admin.js` — shows request type in the overview and routes deposit review into Finance > Deposit Requests.
- `public/admin.html` — clarifies the overview panel description.

## Compatibility
The overview checks for the withdrawal table using PostgreSQL `to_regclass`, which returns NULL if a relation does not exist. Therefore this patch works before the withdrawal phases are deployed. No schema migration or data changes are performed.

## Deploy
Upload the three files to the matching paths in GitHub. Render should redeploy automatically. Verify that a pending deposit appears in Overview and that its Review link opens Finance > Deposit Requests. Pending withdrawals will appear automatically after the withdrawal workflow creates `public.withdrawal_requests`.
