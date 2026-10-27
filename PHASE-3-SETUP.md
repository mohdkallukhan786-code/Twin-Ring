# Phase 3 — Admin panel and virtual-coin requests

## Apply the patch
Upload/extract the ZIP contents into the root of the existing GitHub repository, preserving folders and replacing files when asked. Do not delete files that are not in this patch. Commit and push; Render should deploy automatically.

## Required Render environment variable
Before first administrator setup, add `ADMIN_SETUP_KEY` to the `wingo-game` web service's Environment settings. Generate a long, random value privately (at least 32 random characters). Do not paste it into chat, GitHub, source files, or screenshots. Save and redeploy.

## Create the first administrator
1. Open `https://YOUR-RENDER-SERVICE.onrender.com/admin.html`.
2. If it says first-time setup, enter the exact `ADMIN_SETUP_KEY`, choose a username (4–40 letters/numbers/underscores), and a strong password of at least 12 characters.
3. After the first admin is created, setup permanently closes because the database now contains an administrator. Log in normally thereafter.
4. Keep `ADMIN_SETUP_KEY` private. You may remove it from Render after setup; admin login will continue working, but no additional admin creation endpoint is provided in this phase.

## Player workflow
Players sign in at `/account.html`, submit a virtual-coin request, and see its status. Requests do not add coins by themselves. Admin approval credits coins once, inside a database transaction; rejected requests do not change the balance. All coin credits from approvals are recorded in `coin_transactions`.

## Scope and checks
- Real-money payments and payment gateways are not included.
- Test with a separate test player: submit a small request, verify it appears in admin pending requests, approve it, confirm the player's balance increases exactly once and the request status becomes approved. Then test rejection and confirm balance does not change.
- Keep `DATABASE_URL` and `SESSION_SECRET` private. Never include environment values in GitHub.
