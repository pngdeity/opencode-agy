# AGENTS.md

<!-- Keep this file short. It is a table of contents, not a manual: instructions
     that are not in context while an agent is working do not exist, and a second
     full copy of the README rots into rules nobody can verify. Long-form
     decisions belong in docs/ or the README, referenced from here. -->

## This repository

`@pngdeity/opencode-agy` — an OpenCode V2 plugin exposing the Google Antigravity
CLI (`agy`) as tools: `agy` for one-shot prompts, `agy_usage` for quota pools,
`agy_models` for the live model inventory.

What lives where:

- `src/index.ts` is the whole plugin: tool registration, model inventory, quota
  parsing, timeout resolution. `tests/agy.test.ts` covers it with `bun:test`.
- `index.ts` at the root is the manifest entrypoint. Do not add `server.ts` or
  `tui.ts`: OpenCode resolves a path-loaded plugin's `<package>/server` and
  `<package>/tui` from the package root, but this plugin registers through the
  default export alone, so a named subpath would be a second, unexercised surface.
- `README.md` describes install, configuration and the local development loop.
  Read it before changing anything a user sees.
- `biome.json` is the formatter and linter of record. `bunx biome check .` must
  be clean; `noExplicitAny` is off because the OpenCode tool interfaces are
  untyped at the boundary.
- `TASKS.md` is the work queue. Claim a task before starting it; remove it only
  when its `**Verification**` command succeeds.
- Long-form decisions belong in `docs/`. `docs/records/` explains what earns a
  record and how to name one.
- `scripts/audit.py` checks that this repository still has the files the
  template assumes. Run it after moving anything at the root.

## Commands

Run these before claiming work is done. All from the repository root.

```bash
bun test
bunx biome check .
python3 scripts/audit.py
```

`bun run prepack` (which `npm publish` and `bun pm pack` both trigger) runs
`bun test`. There is no build: bun transpiles the TypeScript at load time and the
published tarball ships `index.ts` and `src/`.

## Task tracking

`TASKS.md` is the work queue. Read it before asking what to do.

- Claim a task by appending `(@agent-id)` to its line.
- Remove a task block only when its `**Verification**` command succeeds. Treat
  your own belief that the work is complete as a claim, not evidence.
- Put `closes <task-id>` in the completion commit; git log is the archive.
- Add work you discover at the end of the priority tier it belongs to, with an
  ID and a Verification command. Default to P2 when unsure of the tier.
- Do not reprioritize or restructure someone else's task. Record the concern in
  its Details and leave the priority alone.

### When the queue is blocked

If every remaining task is blocked, do not idle and do not pick a blocked task
anyway. Spend the turn on read-only research against the most promising one:

- Append findings to its `**Research**` field under a dated subheading
  (`### 2026-10-23`). Keep `**Details**` as the author wrote it — that field is
  intent, `Research` is what you found.
- Stamp `**Last-enriched**: YYYY-MM-DD`. Respect a seven-day cooldown per task;
  one enrichment per turn.
- Never edit `**Blocked**` or `**Blocked by**`. If your research shows a blocker
  is gone, say so in the task's Details and ask; clearing a blocker is the
  owner's decision.
- If a task is blocked because an action is forbidden to you rather than
  impossible, add `**Blocked**: needs-user-approval —` with the reason instead of
  silently skipping it, so the next session does not retry the same thing.

### Disagreeing with the queue

Priority and structure belong to whoever wrote the task. If you think a task is
mis-prioritised, wrong, or obsolete, write the objection into its Details and
ask. Do not move it between tiers, do not delete it, and do not quietly do
something else.

## Inline annotations

`TODO` is planned work and is allowed.
`FIXME`, `HACK`, and `BUG` mark debt that should be resolved or converted into a
task; no CI check enforces this here.
Format is the uppercase tag, a colon, then an imperative description, with an
issue or task reference when one exists.

```text
// TODO: implement retry logic (#42)
// FIXME: panics on empty input
```

## Conventions

- Long-form decisions and design notes go in `docs/`.
- Host-specific paths (this machine's config tree, its packs directory) do not
  belong in this repository. The README shows the loop with `$HOME` in it.
