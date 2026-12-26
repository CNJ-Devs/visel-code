# AGENTS.md

visel-code — code and PR review template pack for Visel.

## Documentation & Governance Rules (`ofidd`)

This repository follows [OFIDD](https://github.com/CNJ-Devs/ofidd). When writing changes, updating docs, comments, or code anchors, managing Issues, preparing PR evidence, or checking for drift, load and follow the `ofidd` skill as the sole authoritative rule source. If it is not installed locally, install it (e.g., `npx skills add CNJ-Devs/ofidd`) or read the canonical specification under `skills/ofidd/` at the link above.

## Verification Checks

Run the repository verification gate before opening or updating a PR and after any subsequent edits before merge:

```bash
node scripts/run-gates.mjs
```

Day-0 state uses explicit `"gates": []` in `trust-gates.json` until runnable source and test commands land (no placeholder commands). Modifying `trust-gates.json` or adding real L0/L1 gates requires explicit human authorization (`--human-approved`). For non-trivial changes, optional per-change acceptance gates can be locked outside Git tracking and passed via `--change-gates <path>` and `--expected-change-hash <16-hex>`.
