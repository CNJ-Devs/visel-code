# visel-code

Code review template pack for [Visel](https://github.com/CNJ-Devs/visel). One pack, four layouts picked from the data you pass:

- **compact**: small PRs in one column
- **full**: rail with Overview (walkthrough, tiers, findings), Commits, Spec, and Files
- **batch hub**: several PRs, each routed at `/pr/<id>`
- **spec**: plan or RFC review with block comments

Reviewers comment on lines and line ranges, triage findings, mark files viewed, read verification receipts, and submit a verdict that returns to the agent as `code_review.submitted` (or `spec_review.submitted`).

## Quick start

Point the Visel runtime at this repository's `templates/` directory (or copy `templates/code-review` into `<dataDir>/templates/`), then from the agent session:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "template.get", "params": { "id": "code-review" } }
```

Read `instructions` in the response, build `templateData`, and instantiate:

```json
{
  "jsonrpc": "2.0", "id": 2, "method": "template.instantiate",
  "params": {
    "templateId": "code-review", "key": "review-72", "title": "PR #72",
    "data": { "v": 1, "pr": { "id": "pr-72", "number": 72, "title": "…", "repo": "owner/repo", "files": [ … ] } },
    "capabilities": [{ "provider": "visel-git", "methods": ["git.diff", "git.show"], "scope": { "repoRoot": "/abs/path/to/repo" } }]
  }
}
```

`capabilities` is optional. Without grants the pack renders everything from `data`.

## Pack layout

```
templates/code-review/
  manifest.json      v1 manifest, dataSchema, optional capability hints
  instructions.md    when to use each layout, data shape, result payloads, overrides
  assets/            index.html, styles/, js/ (ES modules, no build step)
```

The data contract, result payloads, keyboard shortcuts, and per-module override table are in [`templates/code-review/instructions.md`](templates/code-review/instructions.md).

## Development

```bash
pnpm install
pnpm serve                 # static harness at http://127.0.0.1:4173 (no bridge)
pnpm verify                # L0 typecheck + manifest, L1 unit + e2e (via pinned trust-gates)
pnpm verify:core           # local: drive the pack through a real @visel/core checkout (VISEL_CORE=<path>)
pnpm screenshots --out <dir>
```

CI (`.github/workflows/verify.yml`) runs the same gates. Browser tests use `tests/harness/bridge.js`, which emulates the standard `window.visel` bridge (`templateData`, `ready`, `request`, `capability`, `visel:context`), so CI needs no unpublished packages.

## License

[MIT](LICENSE)
