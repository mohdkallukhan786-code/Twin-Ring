# Twin-Ring Full Reconstruction Plan

## Goal

Rebuild both the player experience and the administrator experience while preserving the existing game and financial business rules. The reconstruction is a staged migration, not a big-bang rewrite.

## Non-negotiable compatibility boundaries

The first UI milestones must not change:

- Express API route paths, request shapes, response shapes, and status codes.
- Authentication/session semantics, player/admin/agent roles, and permission checks.
- Round timing, period identifiers, result generation, bet validation, service fee, payout multipliers, and settlement semantics.
- Wallet ledger entries, funding-source allocation, idempotency keys, deposit/withdrawal review rules, and transaction history.
- Existing PostgreSQL data and identifiers.

Any later API or schema change must be versioned, migrated, and covered by tests before old behaviour is removed.

## Target architecture

### Frontend

Use the existing Express static hosting and browser-native JavaScript initially. Avoid adding a framework/build chain until the migration demonstrates a concrete need.

Proposed structure:

```text
public/
  assets/
    icons/
    images/
  css/
    tokens.css
    reset.css
    typography.css
    components/
    player/
    admin/
    agent/
  js/
    core/
      api-client.js
      auth-state.js
      events.js
      formatters.js
      dom.js
    components/
      dialog.js
      toast.js
      table.js
      navigation.js
      status-badge.js
    player/
      pages/
      features/
    admin/
      app.js
      pages/
      features/
    agent/
```

Shared components should own repeated behaviour and accessibility. Page modules should compose components rather than duplicating fetch/render/format logic. The player and admin shells should have separate navigation and responsive layouts but share tokens, typography, buttons, forms, dialogs, tables, and notification primitives.

### Backend

Keep Express and the existing API surface during UI migration. Refactor large route files incrementally into route registration, controllers, validation, and services. Keep business rules in services and never duplicate settlement or wallet calculations in route handlers or browser code.

Proposed direction:

```text
src/
  app.js
  config/
  middleware/
  routes/
  controllers/
  validators/
  services/
  repositories/
  db/
    migrations/
```

The existing `server.js` can remain the bootstrap entry point until the extraction is complete.

## Workstreams and order

1. **Baseline and contracts** — inventory pages, assets, routes, schemas, permissions, and current tests. Record API and business-rule contracts.
2. **Safety foundation** — repair preflight, externalize CSP-blocked inline code/styles, enforce production secrets, validate database TLS configuration, and establish migration discipline.
3. **Shared design system** — define tokens, typography, spacing, responsive breakpoints, accessible controls, dialogs, toasts, tables, and navigation.
4. **Player experience** — rebuild home/game, results/history, bets, wallet/deposit/withdrawal, notifications, referrals, profile, and help pages.
5. **Admin experience** — rebuild login/setup, overview, game operations, players, finance, agents, communications, reports, audit, and system settings.
6. **Agent experience** — align its shell and shared components without broadening agent permissions.
7. **Regression and release** — API contract tests, database integration tests, browser tests at mobile/tablet/desktop widths, keyboard/accessibility checks, security review, and deployment preflight.

## Initial audit facts

- The archive contains a Node/Express application with PostgreSQL-backed services and static HTML/CSS/JavaScript pages.
- The four root-level `account.js`, `api.js`, `app.js`, and `navigation.js` files are not byte-identical to their `public/js/` counterparts. They must be checked for unique behaviour before removal.
- The player results and game-history page scripts are very small, separate page entry points. Consolidation should happen at the shared data/rendering layer, not by assuming the two pages are interchangeable.
- The admin frontend is concentrated in `public/js/admin.js` (about 100 KB); the admin route module is also large. Both need feature-level extraction.
- The current CSP allows only same-origin scripts/styles, while multiple HTML pages still contain inline script/style blocks or style attributes. This should be resolved by externalizing those assets, not by broadly weakening CSP.
- `package.json` referenced a missing `scripts/production-preflight.js`; this plan adds a static preflight implementation.
- The included Node test suite currently reports 20 passing tests. These tests are a baseline, not complete end-to-end or production certification.

## Acceptance criteria

- Existing API and game/wallet contract tests pass throughout the migration.
- No client-side code determines official outcomes, payouts, wallet balances, or permissions.
- Player, admin, and agent permissions remain enforced server-side.
- All interactive pages work at common mobile and desktop widths.
- CSP is strict and does not block required application assets.
- No dead navigation, inert controls, missing local assets, or duplicate sources of truth remain.
- New and migrated modules have focused unit/integration coverage and documented ownership.

## Progress update — WIN&Go lobby foundation

- Confirmed product naming: **WIN&Go** is the game; **Twin-Ring** is the server/project name.
- Retained the existing gold `W` player mark and updated the player game-page title/wordmark to WIN&Go.
- Added a dedicated `/home.html` lobby page, leaving the existing `/` game page and game APIs intact.
- Created original local SVG promotional artwork for Gift Rewards, Daily Check-in, Lucky 10 Days, Invite Friends, and VIP Benefits. The art is illustrative; it does not assert that a reward, promotion, deposit bonus, or VIP entitlement is active.
- Connected lobby shortcuts to existing wallet, referral, results, account, and game routes. The balance display reads the authenticated player balance through the existing `/api/auth/me` client method and does not fabricate a balance for signed-out visitors.
- Kept the existing menu button ID and handler intact to avoid breaking the current player script.
- Updated the game-page navigation to distinguish Home from Play.
- Validation after this change: `node --check` passed for the new lobby script and updated navigation script; all 20 existing automated tests pass.
- Production preflight remains blocked by missing deployment-only `DATABASE_URL` and `SESSION_SECRET`. It also reports existing inline scripts/styles/attributes across pages; these still need a CSP-safe externalization pass. No security policy was relaxed.
