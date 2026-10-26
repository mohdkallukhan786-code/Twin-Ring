# Twin-Ring — new project starter

A clean, independent project with a mobile-friendly website, server-side outcome engine, mathematical specification, and automated tests.

## Included
- Two rings, 8 physical segments per ring, 64 equally likely ordered outcomes.
- Inner: Sun ×3, Moon ×2, Star ×1, Gem ×1, Flame ×1.
- Outer: Sun ×3, Moon ×2, Star ×1, Lightning ×1, Wave ×1.
- Cryptographic server-seed commitment, deterministic HMAC-SHA256 outcomes, rejection sampling, and result verification.
- Bet categories: ring-specific symbol, either-ring symbol, curated combinations, and curated exact pairs.
- Exact fair multipliers and stake increments that prevent fractional virtual-coin payouts.
- Mobile-friendly black/gold/violet UI and sequential ring reveal.
- Virtual coins only. No accounts, deposits, withdrawals, or real-money wagering.

## Run
Requires Node.js 20+.
1. Extract the ZIP.
2. Open a terminal in this folder.
3. Run `npm install`
4. Run `npm test`
5. Run `npm start`
6. Open `http://localhost:3000`

## Prototype limitations
History is in memory and resets when the server restarts. This is not production-ready. Persistent transactional storage, independent security review, operational protections, and legal review are required before any public production launch. Real-money wagering is intentionally not implemented.
