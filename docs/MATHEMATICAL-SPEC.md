# Twin-Ring mathematical specification — draft v0.1

## Outcome space
Each ring has eight physical segments, giving 64 ordered physical outcomes. Inner distribution: Sun ×3, Moon ×2, Star ×1, Gem ×1, Flame ×1. Outer distribution: Sun ×3, Moon ×2, Star ×1, Lightning ×1, Wave ×1. The two positions are independently derived from HMAC-SHA256 output using rejection sampling.

## Fair total-return payout
For an event winning on `n` of the 64 outcomes:
- Probability: `n / 64`
- Fair total-return multiplier: `64 / n`
- Expected return per unit stake: `(n / 64) × (64 / n) = 1`
- Net expected value: zero before operating costs or external effects.

The multiplier includes returned stake. A 4× total return means 3× profit plus the original stake.

## Whole-coin stake steps
A stake must be a positive integer multiple of `n / gcd(n,64)`. This ensures the fair payout is a whole virtual coin amount; payouts are not silently rounded.

## Overlapping bets
Each selection is priced independently at fair expected return. Linearity of expectation means overlap does not change aggregate expected return if every bet is paid exactly according to its rules. It does not guarantee break-even in each round or session.

## Bet menu
Inner symbol, outer symbol, either-ring symbol for Sun/Moon/Star, same-symbol combination, different-symbol combination, shared Sun/Moon/Star combination, and curated ordered exact pairs. Exact-pair rarity labels are based on physical outcome counts, not used to determine payout.

## Special upgrades
No special rare-pair upgrade is active in this starter. Any future outcome-dependent upgrade must be mathematically priced and exhaustively tested across all 64 outcomes before activation. For a unit stake, the sum of total-return multipliers over all 64 physical outcomes must equal 64 for exact zero expected house profit.

## Validation
The automated tests enumerate all 64 outcomes and check every catalog bet's outcome count, fair expected return, stake step, whole-coin payout, and verification behavior.

## Limitations
This is a virtual-coin prototype. It has no persistent database, user accounts, production admin dashboard, real-money payments, or withdrawals. History is stored in memory and resets when the server restarts. Production use requires durable transactional storage, independent security review, operational safeguards, and legal review for the intended market.
