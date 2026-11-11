# Twin-Ring Complete Admin Upgrade — Master Roadmap

**Scope:** Bring every verified BharatPlay admin capability into Twin-Ring while retaining every existing Twin-Ring capability and its accounting, game-engine, agent and employee controls.

**Delivery rule:** Implement in sequence. Each numbered item must be coded, reviewed, tested and checked against permissions before moving to the next item. A visible button is not considered complete unless its backend action works.

**Safety invariants:**
- Virtual coins remain virtual credits; this roadmap does not create automatic real-money payouts.
- Withdrawal requests remain subject to Twin-Ring's existing VC limits, source-based eligibility and wagering checks. Admin reviews requests; any payout is handled separately.
- Never expose passwords, password hashes, OTP values, complete bank account numbers, API keys or session secrets in the admin UI, logs or exports.
- Never add an admin control that changes a settled game outcome. Game results remain server-authoritative.
- Every financial adjustment must be transactional, idempotent where appropriate, ledger-backed and audited.
- All access control must be enforced by server-side authorization, not only by hiding navigation items.

## Phase 1 — Player Centre
1. Inventory player-related tables, routes, permissions and session behavior. **Completed during Phase 1A.**
2. Add a protected consolidated player-profile endpoint. **Completed during Phase 1A.**
3. Expand player search to accept phone number or exact player UID. **Completed during Phase 1A.**
4. Add the responsive Player Centre profile workspace. **Completed during Phase 1A.**
5. Show registration, wallet, referral, agent and betting summary information. **Completed during Phase 1A.**
6. Show recent bets and their round, mode, selection, stake, return and status. **Completed during Phase 1A.**
7. Show recent wallet transaction, deposit and withdrawal history. **Completed during Phase 1A.**
8. Add server-side player status field and a backward-compatible migration.
9. Add audited block/unblock controls and revoke active player sessions when blocked.
10. Add player account-status filters and blocked-account search.
11. Add controlled profile editing for explicitly editable, non-security fields.
12. Add an immutable player admin-note timeline with author and timestamp.
13. Add player feedback submission and moderation storage.
14. Add feedback queue, filters, status updates and internal notes.
15. Add player activity timeline combining bets, wallet events, requests, referrals and account actions.

## Phase 2 — Player Balance and Bonus Controls
16. Design a dedicated balance-adjustment service; never update a balance directly from the browser.
17. Add positive adjustment with mandatory reason, reference and confirmation.
18. Add negative adjustment with insufficient-balance and reserved/locked-funds checks.
19. Record every adjustment in the wallet source model and financial ledger.
20. Require owner-level authorization or an explicitly granted finance permission for adjustments.
21. Add separate bonus issuance with configurable source type and wagering requirement.
22. Prevent duplicate submissions with idempotency keys.
23. Add adjustment reversal workflow rather than deleting financial history.
24. Show adjustment history inside the player profile and Finance Centre.
25. Test concurrency, rollback, balance invariants and reconciliation for every adjustment type.

## Phase 3 — Player Password Recovery and Security
26. Inventory current player authentication, session storage, rate limits and password policy.
27. Add a player password-reset request workflow without disclosing whether a phone number exists.
28. Generate cryptographically random, single-use, time-limited reset tokens/OTPs.
29. Store only a hash of each reset token/OTP and enforce expiry.
30. Rate-limit issuance, resend and verification attempts per account and network source.
31. Add a protected admin recovery queue with minimal personal information.
32. Require owner or dedicated security permission to initiate administrative recovery.
33. Revoke existing player sessions after successful reset.
34. Notify the player through the configured verified channel without including the new password.
35. Audit request, issuance, verification, reset, expiry and rejection events without logging token values.

## Phase 4 — Finance Centre Parity
36. Inventory deposit, withdrawal, bank-account, QR, ledger and referral schemas and reconcile their status models.
37. Build one finance workspace with separate Deposit, Withdrawal, Bank Change, Payment Methods, Adjustments, Referral, Commission, Ledger and Profit tabs.
38. Complete deposit review with UTR, screenshot evidence, duplicate checks, admin notes and review history.
39. Add payment QR upload, file validation, safe storage, activation/deactivation and preview.
40. Add bank-detail change requests with before/after masked details, verification state and approval history.
41. Preserve the existing withdrawal eligibility calculation and display eligible, locked and reserved VC separately.
42. Preserve 110–50,000 VC request limits unless the existing game rules are deliberately changed in a separately reviewed task.
43. Show the saved bank details securely, masking account numbers except for the final four digits in list views.
44. Keep approval/rejection separate from any real-world payout; capture payout reference/status only if the product's manual process requires it.
45. Reconcile deposits, withdrawals, refunds, rewards and adjustments against wallet sources and the ledger.

## Phase 5 — Referral and Rewards
46. Audit referral reward settings, first/second qualifying deposit rules, caps and wagering requirements.
47. Retain separate inviter/invitee percentages and independent caps.
48. Add referral tree/list search and inviter/invitee profile navigation.
49. Add referral reward history filters and export.
50. Add daily activity reward configuration with title, description, amount and enable/disable state.
51. Define eligibility windows, timezone behavior and daily reset semantics before enabling claims.
52. Add unique claim records and database constraints to prevent duplicate claims.
53. Credit rewards through wallet sources and the ledger with the configured wagering requirement.
54. Add reward campaign preview and a dry-run estimate before publishing changes.
55. Add reward reconciliation and audit reports.

## Phase 6 — Communication Centre
56. Consolidate player announcements, agent announcements, notifications, feedback and delivery history.
57. Add audience targeting by all players, selected player, agent-assigned players or selected cohorts where supported.
58. Add preview, character limits, publish scheduling only if supported, and confirmation before sending.
59. Add notification delivery status and failure visibility.
60. Add sent-message search, filters and export.
61. Add administrator alert preferences and in-panel notifications.
62. Add email provider health and configuration status without exposing secrets.
63. Add notification templates for deposit, withdrawal and security events.
64. Test delivery failure, retries, duplicate suppression and opt-out/preferences rules where applicable.
65. Add communication audit records and retention policy.

## Phase 7 — Game Operations
66. Build a live game dashboard with active period, phase, countdown and server health.
67. Add live wager totals and choice-wise exposure breakdown.
68. Add potential payout/exposure calculations with documented assumptions.
69. Add round detail view with every bet, player, selection, stake, fee, payout and settlement status.
70. Add round search by period, mode, date and status.
71. Add safe pause/resume controls for accepting new bets, with role checks and audit trail.
72. Add recovery/resynchronisation diagnostics that cannot rewrite settled outcomes.
73. Add control-operation history and incident notes.
74. Add game rules, payout configuration visibility and safety guidance.
75. Test timing boundaries, concurrent bets, settlement idempotency and recovery after process restart.

## Phase 8 — Reports and Analytics
76. Build date-range filters with validated timezone boundaries and sensible maximum ranges.
77. Add player growth, active-player and retention summaries.
78. Add round-level wager, payout, fees and net-result reports.
79. Add deposit, withdrawal, adjustment, bonus and referral reports.
80. Add agent assignment, activity and commission performance reports.
81. Add per-player financial and betting exports with permission checks and privacy-safe fields.
82. Add CSV exports with formula-injection protection and clear export limits.
83. Add audit-log search by actor, action, target, date and outcome.
84. Reconcile all report totals to source tables and the wallet ledger.
85. Add report-generation tests for empty ranges, timezone edges, large datasets and pagination.

## Phase 9 — People, Roles and Access
86. Preserve employee creation, activation, deactivation, password reset and permission editing.
87. Preserve agent creation, activation, assignment/reassignment, limits, reports and commission controls.
88. Create a central permission matrix mapping every page and API action to owner/staff/agent capabilities.
89. Enforce deny-by-default permissions on every sensitive API route.
90. Add role-change and permission-change audit history, including who changed access and when.

## Phase 10 — System Reliability, QA and Release
91. Expand system health with database, game engine, wallet ledger, mail provider and storage checks.
92. Add stuck-round, failed-settlement, queue-backlog and ledger-mismatch alerts.
93. Add incident history, severity, acknowledgement and resolution notes.
94. Add production audit and recovery preflight checks.
95. Add backup verification and documented restore drill.
96. Add admin UI loading, empty, error, success and confirmation states consistently.
97. Complete desktop, tablet and mobile responsive testing for every admin page.
98. Complete security tests for authentication, authorization, CSRF/origin checks, rate limits, input validation and sensitive-data exposure.
99. Complete end-to-end regression tests across player, game, wallet, withdrawal, referral, agent, employee and admin workflows.
100. Produce a release checklist, deployment instructions, rollback package and final acceptance report.

## Current execution checkpoint

**Phase 1A is the first delivered slice:** protected player profile API, phone/UID search, profile workspace, betting summary, recent bets, wallet transactions, deposits, withdrawals, referral summary and assigned-agent information. Items 8–100 remain pending and will be implemented in order. This checkpoint does not claim the entire Player Centre or roadmap is complete.
