# WinGo Phase 2 — Player Accounts

This patch adds player registration, login, logout, session persistence, and an account page. It does not activate betting, real-money payments, deposits, withdrawals, or an admin panel.

## Apply the patch
Copy the files in this ZIP over the same paths in the root of the GitHub repository. Add the new files at their listed paths, then commit the changes. Do not upload the ZIP itself as a replacement for the repository contents.

## Required Render environment variables
In Render Dashboard → your web service → Environment, set:

- `DATABASE_URL`: connection string for a PostgreSQL database.
- `SESSION_SECRET`: a long random secret (at least 32 characters; use a unique value).
- `NODE_ENV`: `production`.

Do not put secrets in source files or commit them to GitHub. If no database URL is configured, account endpoints intentionally return a service-unavailable response.

## Database setup
On startup, the app creates the `players` and `app_settings` tables if they do not exist and sets the default starting balance to 10,000 virtual coins. The session store creates its own `user_sessions` table when it first needs it. Existing `database/schema.sql` remains the broader schema for later game/wallet phases.

If you need a different starting balance, update the `starting_balance_vc` row in `app_settings` using your PostgreSQL provider's SQL editor. The value is an integer virtual-coin amount.

## Test
1. Deploy the commit on Render and wait for `Live`.
2. Open `/account.html`.
3. Create an account with an Indian 10-digit mobile number (or international number in `+` format) and a password of at least 8 characters.
4. Confirm the account page shows the persistent virtual-coin balance.
5. Log out and log back in.

Passwords are hashed with bcrypt. Sessions use HTTP-only, SameSite=Lax cookies and a PostgreSQL-backed session store when `DATABASE_URL` is configured. Configure `SESSION_SECRET` before using real player accounts. This is a foundation feature and still needs a full production security review before public use.
