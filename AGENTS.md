# AGENTS.md

visel-code — code and PR review template pack for Visel.

## Documentation & Governance Rules (`ofidd`)

This repository follows [OFIDD](https://github.com/CNJ-Devs/ofidd). When writing changes, updating docs, comments, or code anchors, managing Issues, preparing PR evidence, or checking for drift, load and follow the `ofidd` skill as the sole authoritative rule source. If it is not installed locally, install it (e.g., `npx skills add CNJ-Devs/ofidd`) or read the canonical specification under `skills/ofidd/` at the link above.

## Repository Red Lines

- The pack talks to Visel only through the standard `window.visel` bridge and the `manifest.json` v1 convention. Never depend on unpublished `@visel/core` internals at runtime or in CI.
- Every capability (`visel-git`, `visel-fs`) is progressive enhancement; the pack must stay fully usable from inline `templateData`.
- UI copy carries only domain data (repo, PR number, refs, counts, gate status). `scripts/check-manifest.mjs` rejects banned filler phrases.
- Run `pnpm verify:core` locally against a real `@visel/core` checkout before merging changes to the bridge adapter, routing, or manifest.

## Verification Checks

Run the repository verification gate before opening or updating a PR and after any subsequent edits before merge:

```bash
node scripts/run-gates.mjs
```

Active baseline gates in `trust-gates.json` enforce `L0:typecheck`, `L0:manifest`, `L1:unit`, and `L1:e2e` with latency budgets and skipped-test fake-green detection. `.github/workflows/verify.yml` runs the same command on every PR. Modifying `trust-gates.json` or baseline gate scripts requires explicit human authorization (`--human-approved`). For non-trivial changes, optional per-change acceptance gates can be locked outside Git tracking and passed via `--change-gates <path>` and `--expected-change-hash <16-hex>`.
