# WinGo — Phase 1 Modular Foundation

Fresh mobile-first WinGo-style virtual-coin game foundation. It is an independent implementation and does not use the referenced website's private source or assets.

## Included
- Responsive dark/gold UI with 30sec, 1 Min, 3 Min and 5 Min selectors.
- Number, colour, Big/Small selection, amount/multiplier/quantity controls.
- Separate HTML, CSS, JS and backend modules.
- Express security headers, API rate limiting, health endpoint and PostgreSQL helper.
- Initial database schema for players, admins, settings, virtual-coin requests, ledger, rounds and bets.
- UI clearly says preview only; bets, countdown, settlement and wallet are NOT live yet.

## Run on a computer
Requires Node.js 20+ and PostgreSQL.
1. Extract ZIP.
2. Run `npm install`.
3. Copy `.env.example` to `.env`, configure environment variables.
4. Apply `database/schema.sql` in your PostgreSQL SQL editor.
5. Run `npm start`, then open `http://localhost:3000`.

Never commit `.env` or production secrets to GitHub.

## Render
Create a Render Web Service using this repository/ZIP's extracted files, Build Command `npm install`, Start Command `npm start`. Configure secrets in Render Environment settings. The web app can be free-tier hosted; check Render's current free PostgreSQL lifetime and limits before using it for persistent player records. The schema can use a compatible external PostgreSQL provider if needed.

## Planned phases
1. Persistent database migrations and health verification.
2. Player phone/password registration/login and secure sessions.
3. Admin login and configurable starting balance.
4. Player virtual-coin request page and idempotent admin approval/rejection.
5. Server-authoritative rounds, deadlines, cryptographically secure results, bet validation, payout settlement and audit trail.
6. Persisted game history, chart, personal history and result popup.
7. End-to-end tests and security review.

Initial release boundary: non-redeemable virtual coins only. No real-money deposit/withdrawal endpoints or payment gateway are included. Future money features require separate legal/compliance and security review.
