# StockYaari — Codex Agent Rules

## Data Sources (DO NOT change without explicit instruction)
- Stage 1 bulk scan: NSE Direct APIs
- Stage 2 per-stock detail: Yahoo Finance Chart API
- FII/DII data: NOT available, marked "coming soon" — do not fabricate

## Strict Rules
- One function edited per prompt, no exceptions
- No hardcoded/seeded prices, scores, or labels
- ATR-based calculations only — no fixed percentages
- All scores must be derived from live API data

## Known Past Mistakes (never repeat)
- Volume threshold was not gating 52-week high check — fixed
- Modulo confidence scores were seeded — removed
- FII/DII labels were simulated — removed

## Output Rules
- Code only, no explanations, no preamble
- Show only the changed function

## Branch Safety
- Active working branch for auth/dashboard stabilization is `auth-user-system`.
- Never push `main` unless explicitly instructed.
- `main` may be ahead of `origin/main`; do not assume it is safe to sync or push.
- Always confirm current branch with `git branch --show-current` before edits.

## Local Auth
- Local development uses the normal auth flow by default; do not add production auth bypasses.
- If a newly registered dev account requires verification, use the dev verification token shown by the register response/UI, then log in normally.
- Any future auth bypass must be gated by an explicit development-only environment flag and must never be enabled in production.
