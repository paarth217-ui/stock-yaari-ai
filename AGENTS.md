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
