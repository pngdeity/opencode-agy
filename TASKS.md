# Tasks

<!-- Agent contract
     Read this file before asking what to work on.
     Claim a task by appending (@agent-id) to its line, before starting.
     Remove a task only when its Verification command succeeds. Your belief that
     it works is not evidence.
     Add work you discover under the tier it belongs to, with an ID and a
     Verification command. Default to P2 when unsure.
     Do not reprioritize someone else's task. Record the concern in its Details
     and leave the priority alone.
-->

<!-- A task is a checkbox plus nested metadata fields, as in the P1 example.
     Completed tasks are removed, never checked off: put `closes <id>` in the
     commit and git log becomes the archive.
     Priority: P0 broken or users blocked. P1 planned work. P2 valuable, not
     blocking. P3 someday, kept for reference.
     Full field reference: README, Task tracking section.
-->

<!-- policy: Run tests before every commit. Never skip CI checks.
     policy: Prefer fixing root causes over symptoms. -->

## P0

## P1

- [ ] Add a `page` option for `agy_usage`'s pool table
  - **ID**: usage-pagination
  - **Tags**: feature
  - **Details**: The pool table is four rows today, but it is driven by the live
    `agy` model inventory, and an installation with more pools will scroll past
    the tool result limit. Decide between a page parameter and a summarised
    first page, then record the choice in `docs/records/`.
  - **Acceptance**: A pool table longer than the current four renders without
    truncation, and the existing four-row case is byte-identical.
  - **Verification**: `bun test`
  - **Files**: `src/index.ts`, `tests/agy.test.ts`
  - **Touches**: `src/`

## P2

- [ ] Standing audit loop — run once, then delete this block (@agent-id)
  - **ID**: standing-audit-gap-loop
  - **Tags**: standing-loop, meta
  - **Details**: Audit this repository for work that is missing from the queue:
    unfinished TODO/FIXME/HACK annotations, documentation that contradicts the
    code, CI checks that no longer match the build, and dependency or tool
    versions that have drifted. Queue what you find; fix nothing in this run.
    Rewrite this Details field for this repository before running it — a
    generic brief produces generic tasks.
  - **Acceptance**: Every finding is a task in the tier it belongs to, with an
    ID, Details, and a Verification command. No finding is duplicated by an
    existing task. This block is removed in the same commit. No source file
    outside TASKS.md changed.
  - **Verification**: `npx @tasks-md/lint TASKS.md && test -z "$(git status --porcelain -- . ':!TASKS.md')"`
  - **Files**: `TASKS.md`, `AGENTS.md`, `docs/`
  - **Touches**: `TASKS.md`

## P3
