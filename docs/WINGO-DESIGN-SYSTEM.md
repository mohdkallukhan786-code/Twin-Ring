# WIN&Go Design System — Phase 2

**Product:** WIN&Go  
**Server / platform identity:** Twin-Ring  
**Logo:** retain the existing digital `W` mark (the existing `.brand-mark` HTML/CSS treatment).  
**Reference:** four screens in `Game.pdf`.

## Visual direction

The reference uses a compact, mobile-first charcoal interface with warm gold wallet/round surfaces, high-contrast white labels, and distinct Green, Red, Violet and Blue game states. The game screen is dense and vertically stacked: balance/actions, notice strip, round selectors, gold countdown panel, bet controls, history tabs and a compact results table. This phase establishes shared tokens and primitives; individual screen geometry and component-by-component matching remain later phase work.

## Tokens

The canonical token layer is `public/css/design-system.css`.

- **Colour:** `--wg-bg`, `--wg-bg-deep`, `--wg-surface*`, `--wg-gold*`, `--wg-text*`, `--wg-line`, semantic `--wg-green`, `--wg-red`, `--wg-violet`, `--wg-blue`, and status colours.
- **Typography:** `--wg-font-sans`, `--wg-font-display`, `--wg-text-*`, `--wg-title-*`, `--wg-leading`.
- **Spacing:** `--wg-space-1` through `--wg-space-10` on a 4px base.
- **Radii:** `--wg-radius-xs` through `--wg-radius-xl` and `--wg-radius-pill`.
- **Borders/shadows:** `--wg-border`, `--wg-border-soft`, `--wg-shadow-card`, `--wg-shadow-popover`, `--wg-shadow-gold`.
- **Sizing:** `--wg-control-*`, `--wg-icon-*`.
- **Motion:** `--wg-fast`, `--wg-normal`, `--wg-slow`, `--wg-ease`; reduced-motion preference is respected.
- **Breakpoints:** `--wg-mobile` (480px), `--wg-tablet` (760px), `--wg-desktop` (1100px). CSS media queries use literal values because custom properties cannot be substituted into media-query conditions.

Legacy variables (`--bg`, `--panel`, `--gold`, `--gold2`, `--text`, `--muted`, `--green`, `--red`, `--violet`, `--line`, `--radius`) are bridged to the new tokens to reduce cascade disruption.

## Component contracts

Opt-in classes are provided for reusable cards (`.wg-card`), buttons (`.wg-button`, `--gold`, `--secondary`), fields (`.wg-field`), statuses (`.wg-status--success|warning|danger`), separators, empty/error/loading states, skeletons, modal overlays/dialogs and toasts. Existing page-specific classes remain authoritative until their screen is reconstructed; no broad selector rewrites are intended in this phase.

## Navigation and brand

The existing `.brand-mark` W glyph is preserved and receives token-based colour/weight. `.wg-brand-name` is available for the WIN&Go wordmark. Twin-Ring remains the server/platform name and may continue to appear in admin/server context.

## State and interaction guidance

- Buttons must expose disabled/loading states and visible keyboard focus.
- Inputs/selects/textareas inherit shared font and gold focus accent.
- Empty, loading and error messages should be distinct; never display fabricated balances or results as fallback data.
- Modal surfaces use `.wg-overlay` + `.wg-dialog`; toasts use `.wg-toast`.
- Use short state transitions and honour `prefers-reduced-motion`.

## Loading order and reversibility

`design-system.css` is linked last in each existing HTML page that already loads CSS, so tokens and opt-in primitives are available after the legacy styles. Remove that single link from a page to roll back the shared layer. No JavaScript, API, database, game-rule, wallet, authentication, server or permission code is changed in Phase 2.

## Deferred decisions

1. Exact font asset/licensing and whether to self-host Inter.
2. Final icon set and whether to replace existing emoji/text glyphs screen-by-screen.
3. Exact banner artwork and copy for the home lobby.
4. Final animation curves/durations for each game event after interaction review.
5. Whether admin should share all player surfaces or retain its current blue-toned workspace palette; this phase only makes shared tokens available.
