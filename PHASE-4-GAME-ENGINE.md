# WinGo Phase 4 — Server Game Engine

This patch adds the first server-managed round/betting/settlement engine to the existing modular WinGo project.

## Added behavior
- Four server-timed modes: 30, 60, 180 and 300 seconds.
- PostgreSQL-backed rounds and bet records.
- Server-generated outcomes using Node's cryptographic `randomInt(0, 10)`.
- Server-side bet validation, logged-in player requirement, round-close enforcement, balance checks, row locking and transaction-based deductions/settlement.
- Request idempotency keys to prevent a repeated request from charging the player twice.
- 2% service fee on each stake, rounded down to a whole VC because balances use integer coins.
- Displayed total credited-return multipliers: Green 2×, Red 2×, Violet 4.5×, exact number 9×, Big/Small 2×. The stake is deducted when the bet is accepted; winning return is credited when the round settles.
- Game history, personal bet history and an admin live-round status view.
- Admin ledger entries for stakes, service fees and winning returns.
- Existing account, admin login, virtual-coin request and approval modules are retained.
- Real-money payments remain disabled.

## Apply
Merge the files in this ZIP into the existing GitHub repository, preserving the directory paths, then commit and allow Render to deploy. No new package dependency is required.

The application creates/updates game tables at runtime using the existing PostgreSQL connection. Do not delete or reset the production database.

## Important testing status
JavaScript syntax checks passed, and the pure result-selection rules were checked for all outcomes 0–9. This environment did not have the project's `pg` dependency or a connected PostgreSQL database, so the full server/database integration and live Render behavior have **not** been verified here. After deployment, test with a low virtual-coin stake first and verify balance, history, close timing and settlement before relying on the engine.

## Outcome/color mapping
- Red: 0, 2, 4, 6, 8
- Green: 1, 3, 5, 7, 9
- Violet: 0 or 5 (overlaps Red at 0 and Green at 5)
- Small: 0–4; Big: 5–9

No manual outcome-control endpoint is provided. Admin can view live rounds and accepted bet totals, but cannot force or edit outcomes through this patch.
