# Phase 2 — Deposit player page

## Included
- Replaces the generic player coin-request form with a dedicated deposit form.
- Deposit amount validation: 100–100,000 VC.
- Mandatory UTR/reference number; duplicate UTR values are intentionally allowed.
- Optional JPG/PNG screenshot, maximum 2 MB, with MIME and file-signature validation.
- Stores deposit requests separately from the legacy generic coin-request table.
- Displays deposit instructions from `app_settings.deposit_instructions`; a default explanation is inserted if none exists. Phase 3 will add admin editing.
- Shows the player's latest 30 deposit requests and status.
- Does not credit coins on submission. Approval/crediting is Phase 3.

## Files
- `server.js`
- `src/routes/wallet.js`
- `public/wallet.html`
- `public/js/account.js`
- `public/css/account.css`

## Deployment
Upload the included files to their matching repository paths. Render's existing PostgreSQL database will create `deposit_requests` and the default `deposit_instructions` setting on the first authenticated wallet API request. No manual SQL is required.

This phase does not implement admin approval, rejection, bonus crediting, or editable instructions; those are Phase 3.
