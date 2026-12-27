# code-review

Review surface for pull requests, PR batches, and plan/spec documents. The layout is chosen from the shape of `templateData`; the reviewer's verdict comes back through `submit`.

## Choose a layout

| Data you pass | Layout | Use it for |
| --- | --- | --- |
| `pr` with ≤ 3 files and no `chapters`, `commits`, or `spec` | **compact**: one column, summary, findings strip, diffs, decision bar | Small fixes, follow-up commits, single-file changes |
| `pr` with more files, or any of `chapters` / `commits` / `spec` | **full**: rail with Overview, Commits, Spec, Files (each tab appears only when it has data) | Feature PRs, refactors, anything that needs a reading order |
| `prs` with 2 or more items | **batch hub** at `/`, each PR at `/pr/<id>` | Reviewing a stack or a release train |
| `mode: "spec"` with `spec` | **spec**: rendered document with block comments | Plans, RFCs, issue bodies before code exists |

Force a layout with `layout: "compact"` or `layout: "full"` (root or per PR). Set the initial diff layout with `diffMode: "unified" | "split"`.

## templateData

```json
{
  "v": 1,
  "diffMode": "split",
  "pr": {
    "id": "pr-72",
    "number": 72,
    "title": "Grant capabilities at template instantiation",
    "repo": "owner/repo",
    "author": "name",
    "base": "3700dbec…", "head": "603d3b2f…",
    "baseRef": "main", "headRef": "feat/x",
    "summary": "Two or three sentences. Inline `code` is rendered.",
    "description": "Markdown PR body (shown in the Description tab when there is no spec).",
    "files": [
      { "path": "src/a.ts", "status": "modified", "patch": "@@ -1,3 +1,4 @@\n …", "tier": "must-read" },
      { "path": "pnpm-lock.yaml", "status": "modified", "additions": 212, "deletions": 40, "tier": "skip" },
      { "path": "src/new.ts", "oldPath": "src/old.ts", "status": "renamed", "moved": true }
    ],
    "chapters": [{ "id": "contract", "title": "Protocol change", "summary": "…", "files": ["src/a.ts"] }],
    "findings": [{ "id": "f1", "severity": "blocker", "title": "…", "body": "…", "file": "src/a.ts", "line": 40, "endLine": 44 }],
    "commits": [{ "hash": "a1f04c2e…", "subject": "feat: …", "author": "name", "authoredAt": "2026-12-24T09:12:00Z", "files": ["src/a.ts"] }],
    "spec": { "id": "spec", "title": "…", "lang": "en", "markdown": "## Goal\n…", "translations": { "zh-CN": { "title": "…", "markdown": "…" } } },
    "receipts": [{ "name": "L1:unit", "command": "pnpm test", "status": "pass", "durationMs": 21410, "output": "…" }]
  }
}
```

Rules that matter:

- **List every changed file.** The header's `+additions −deletions` and file count are summed from `files`. When you omit `patch`, give `additions` and `deletions` so the totals stay exact.
- `patch` is a unified diff (`git diff` output for that file; the `diff --git` / `---` / `+++` lines are optional).
- `tier`: `must-read` (core logic), `redline` (security, CI, gates, migrations, dependencies), `skip` (lockfiles, generated, moved). Skip-tier files start collapsed. Without tiers the pack guesses from paths.
- `findings[].severity`: `blocker` | `high` | `medium` | `nit`. `line`/`endLine` refer to the new file; set `side: "old"` for a deleted line. Findings with a location render inline in the diff and the reviewer can Accept, Dismiss, or add a note.
- `receipts[].status`: `pass` | `fail` | `warn` | `skip`. The Checks button and drawer appear only when receipts exist; failing receipts open expanded.
- `spec.translations`: the language switch appears only when at least one translation is present. The variant matching the host locale is selected first.
- `id` must match `[A-Za-z0-9._-]+`; it becomes the `/pr/<id>` route and the `prId` in the result.
- Batch: `prs` items have the same shape as `pr`. Set `repo` at the root when all PRs share it.
- Spec mode: `{ "mode": "spec", "repo": "…", "spec": { … }, "receipts": [ … ] }`.
- `templateData` is capped at 1 MiB. For large PRs, omit patches and grant `visel-git` (below).

## Result payloads

Submitted with `intent: "main"`.

```json
{
  "type": "code_review.submitted", "v": 1, "prId": "pr-72",
  "verdict": "approve | request_changes | comment",
  "summary": "…",
  "annotations": [{ "id": "…", "file": "src/a.ts", "startLine": 40, "endLine": 44, "side": "new", "tag": "must-fix | question | suggestion | nit", "body": "…" }],
  "specAnnotations": [{ "id": "…", "section": "goal", "block": 0, "quote": "…", "tag": "…", "body": "…" }],
  "findingDecisions": { "f1": { "status": "accepted | dismissed | open", "note": "…" } },
  "reviewedFiles": ["src/a.ts"]
}
```

`specAnnotations` is present only when the reviewer commented in the Spec tab. Spec mode sends `{ "type": "spec_review.submitted", "v": 1, "specId", "verdict", "summary", "annotations": [ …specAnnotations shape ] }`.

Treat `must-fix` annotations and `blocker` findings that were not dismissed as required changes. A reviewer can submit more than once; use the latest submission.

Drafts (comments, decisions, viewed files, summary) are stored with `kv` under `code-review:pr:<id>` or `code-review:spec:<id>`, so a reload keeps them.

## Optional capabilities

The pack works fully offline from `templateData`. Grants add:

| Grant | Required `scope` | Enables |
| --- | --- | --- |
| `visel-git` `git.diff` | `{ "repoRoot": "/abs/path/to/repo" }` | Files without `patch` load their diff when scrolled into view (uses `base`/`head`, or `baseRef`/`headRef`). |
| `visel-git` `git.show` | `{ "repoRoot": "/abs/path/to/repo" }` | "Show hidden lines" between hunks, read from `head`. |
| `visel-fs` `fs.read` | `{ "rootDir": "/abs/path/to/workspace" }` | Context expansion from the working tree when `git.show` is not granted. |

Example `capabilities` array when instantiating:

```json
[
  { "provider": "visel-git", "methods": ["git.diff", "git.show"], "scope": { "repoRoot": "/abs/path/to/repo" } },
  { "provider": "visel-fs", "methods": ["fs.read"], "scope": { "rootDir": "/abs/path/to/workspace" } }
]
```

Expansion controls are hidden when neither read capability is granted. Without `git.diff`, a file with no `patch` shows "Diff not included in review data."

## Keyboard

`j` / `k` next / previous file · `n` / `p` next / previous finding (or hunk when there are no findings) · `v` toggle viewed · `u` / `s` unified / split · `Esc` close composer or drawer · `⌘↵` save comment. Click a line number to comment; Shift+click another line on the same side to extend the range.

## Overriding modules

Assets are plain ES modules and CSS; replace any file with `overrides` at instantiation, keyed by its path under `assets/`:

| File | Responsibility |
| --- | --- |
| `styles/tokens.css` | Colors, type, radii, shadows (light and dark via `light-dark()`) |
| `styles/workbench.css` | Layout and components |
| `js/data.js` | templateData normalization, layout and tab selection, auto-tiering |
| `js/diff.js` | Patch parsing, split pairing, context gaps |
| `js/highlight.js` | Syntax tokenizer |
| `js/annotations.js` | Draft store, composer, result payloads |
| `js/router.js` | `/` and `/pr/<id>` routes |
| `js/components/*.js` | File diff, findings, receipts drawer, decision bar, spec document |
| `js/views/*.js` | Hub, review (compact and full), spec review |

Example: restyle without touching behavior.

```json
{ "templateId": "code-review", "key": "review-72", "title": "PR #72", "data": { … },
  "overrides": { "styles/tokens.css": ":root { --accent: #7c3aed; … }" } }
```

Keep exported function names when overriding a module; other modules import them. `manifest.json` sets default outer frame `chrome` aligned with `styles/tokens.css` (and shifts to `--surface` in full-workbench mode); pass `chrome` (or `null`) to `template.instantiate` to override or reset it.
