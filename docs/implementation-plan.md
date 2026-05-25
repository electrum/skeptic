# Skeptic Implementation Plan

This document is the build plan for Skeptic. The README describes the product
as it should feel to use; this document describes how to implement it without
closing off important future options.

## Goals

- Build a local review app launched from a specific Git worktree.
- Review `base..HEAD` as an ordered stack of commits.
- Track reviewed state at commit and per-file granularity.
- Support inline comments on diff lines and ranges.
- Send structured review bundles to Codex through `codex app-server`.
- Detect and review linked `fixup!` commits before comments are resolved.
- Keep the internal model independent of GitHub's PR-centric review model.

## Non-Goals For The First Build

- GitHub publishing or import.
- Multi-repo workspace management.
- Collaborative review.
- Cloud storage.
- Full autosquash orchestration.
- A packaged release channel.

## Architecture

Use a local Electron app split into three parts:

- **Launcher/window entry**: runs from a Git worktree, resolves repo metadata,
  starts the Electron app, and opens a review window for that worktree.
- **Electron main process**: owns Git commands, review state, Codex app-server
  calls, filesystem access, import/export, and typed IPC handlers.
- **React renderer**: renders commit navigation, file tree, diffs, comments,
  and fixup review state through the preload API.

Use Electron as the first desktop shell. This matches the app's web-heavy UI,
lets the desktop wrapper host the same local review surface used in browser
development, and keeps the option open for native helper binaries behind the
UI. Shell-specific code should stay behind a small window/launcher adapter.

## Repository And Session Discovery

At launch:

1. Resolve the canonical worktree path with `git rev-parse --show-toplevel`.
2. Resolve the common Git directory with `git rev-parse --git-common-dir`.
3. Resolve the current branch and `HEAD`.
4. Choose a base ref from the CLI flag, configured default, or upstream branch.
5. Compute the ordered commit list with `git rev-list --reverse base..HEAD`.
6. Compute each commit's patch-id from its normalized diff.
7. Open or create a review session keyed by repo, worktree, base ref, and head.

Use exact commit SHAs for direct lookup, but treat patch-id as the durable
logical identity for amended or rebased commits.

## State Storage

Store state in the user's app data directory, not in the repository. Use SQLite
for the first build because it gives transactions, indexing, and migration
support without running a separate service.

Minimum tables:

- `repositories`: canonical repo id, common git dir, display name.
- `worktrees`: repository id, worktree path, branch, last seen head.
- `review_sessions`: worktree id, base ref, initial head, current head,
  created/updated timestamps.
- `commits`: session id, sha, patch_id, parent sha, subject, author metadata,
  order index, reviewed state.
- `files`: commit id, path, old path, status, additions, deletions, reviewed
  state.
- `hunk_reviews`: session id, commit sha, file path, hunk index, accepted state.
- `comments`: stable local id, session id, commit id, file id, anchor fields,
  body, severity, lifecycle state.
- `comment_context`: comment id, selected text, hunk header, before/after
  context.
- `fixups`: sha, target commit sha, subject, body trailers, reviewed state.
- `comment_fixups`: comment id, fixup sha, link source, confidence.
- `codex_handoffs`: comment ids, destination thread id, payload, status,
  created timestamp.

Use append-friendly state transitions rather than destructive overwrites where
the reviewer needs an audit trail, especially for comment lifecycle changes and
Codex handoffs.

## Diff And File Data

Generate commit diffs with Git, then render them in the UI with a diff component.
Preferred renderer candidates are:

- `@pierre/diffs` / diffs.com for unified and split diff display.
- `@pierre/trees` / trees.software for file-tree navigation.

Main-process APIs should expose structured data:

- `GET /api/session`: current repo, base, head, session summary.
- `GET /api/commits`: ordered commit list with review status and comment counts.
- `GET /api/commits/:sha`: commit metadata and file summary.
- `GET /api/commits/:sha/diff`: patch text plus parsed file/hunk metadata.
- `PATCH /api/commits/:sha/reviewed`: update commit reviewed state.
- `PATCH /api/commits/:sha/files/:path/reviewed`: update file reviewed state.
- `PATCH /api/commits/:sha/files/:path/hunks/:index/accepted`: update local
  accepted state for a hunk.
- `POST /api/comments`: create an inline or range comment.
- `PATCH /api/comments/:id`: edit body, severity, or lifecycle state.
- `POST /api/comments/:id/resolve`: manually resolve after fix review.
- `GET /api/fixups`: detected fixup commits and linked comments.
- `POST /api/codex/handoff`: send selected comments to Codex or create export.

Do not make UI components parse raw Git output directly. The Electron main
process should own Git parsing and expose stable JSON through typed IPC. If a
local HTTP API is added later for browser development or integrations, it
should wrap the same application services rather than becoming a separate
source of truth.

## Comment Anchoring

For each comment, store:

- Commit SHA at comment time.
- Commit patch-id.
- File path and old path for renames.
- Diff side: old or new.
- Start and end line.
- Hunk header.
- Selected text.
- Context lines before and after the selection.
- The diff line index or rendered position as a convenience field only.

When commits are rewritten:

1. Match old and new commits by patch-id.
2. If patch-id changed, compare subject, parent position, touched paths, and
   diff similarity to find candidate matches.
3. Re-anchor comments by exact selected text and nearby context.
4. Fall back to hunk and line proximity.
5. Present proposed mappings to the user before applying them.

Never silently resolve conflicts in comment anchoring. If multiple plausible
anchors exist, keep the comment in an "unmapped" state until the user chooses.

## Codex Integration

Use the local `codex app-server` JSON-RPC API as the primary handoff path.

Startup:

1. Spawn `codex app-server` over stdio or connect through the app-server proxy.
2. Send `initialize`.
3. Send `initialized`.
4. Use `thread/list` to find candidate threads for the current worktree.
5. Let the user choose the destination thread, defaulting to the active/current
   thread when `CODEX_THREAD_ID` is available.
6. Display the selected thread title in the review UI, using `name`, `preview`,
   or `goal` from the thread metadata with the thread id as a fallback.

Handoff:

1. Build a compact XML payload with session, commit, file, anchor, comment, and
   requested action metadata.
2. Include stable Skeptic comment ids in every requested action.
3. Call `turn/start` with a text input containing the review bundle.
4. Persist the destination thread id, displayed thread title, request payload,
   and returned turn id.
5. If app-server fails, offer clipboard copy and file export of the same bundle.

Example JSON-RPC shape:

```json
{
  "id": 12,
  "method": "turn/start",
  "params": {
    "threadId": "019e51f1-8b45-7750-94fe-246fd9cd95ac",
    "input": [
      {
        "type": "text",
        "text": "Please address this Skeptic review bundle...",
        "text_elements": []
      }
    ],
    "cwd": "/path/to/worktree"
  }
}
```

Example review bundle:

```xml
<skeptic-review version="1">
  <session id="rev_2026_05_22_001" repo="/path/to/repo" worktree="/path/to/worktree" base="origin/main" head="HEAD" />
  <commit id="c_001" sha="8f4c2a1" patch-id="1b7a..." subject="Normalize retry handling">
    <comment id="np_001" file="src/retry.ts" side="new" start-line="42" end-line="44" severity="major">
      <anchor hunk="@@ -35,13 +35,16 @@" />
      <message>This changes retry behavior for non-idempotent requests. Please preserve the previous guard or explain why it is safe.</message>
      <requested-action>Create a fixup commit for this comment and include a Skeptic-Comment-Ids trailer.</requested-action>
    </comment>
  </commit>
</skeptic-review>
```

The XML format is intentionally small and focused on commit-stack review. It is
inspired by `wong2/diffx`, with Skeptic-specific fields for commits, file
ranges, comment state, and Codex actions.

Prompt Codex to create `fixup!` commits and include a trailer:

```text
Skeptic-Comment-Ids: np_001
```

Treat app-server as experimental. Generate protocol bindings during development
from `codex app-server generate-ts`, but keep the adapter small so protocol
changes are localized.

## Fixup Detection And Resolution

Detect fixups by scanning commits in the worktree that are not part of the
original reviewed stack or that appear after the review handoff.

Linking signals:

- `fixup!` subject targeting a reviewed commit subject.
- `Skeptic-Comment-Ids` trailer.
- Changed files overlapping the original comment anchor.
- Patch context matching the original comment location.
- Codex handoff history linking comment ids to a turn.

Resolution flow:

1. A comment sent to Codex becomes `fix_pending`.
2. A linked fixup commit changes the comment to `fix_detected`.
3. The reviewer opens the fixup diff and marks the fixup reviewed.
4. The reviewer manually marks the comment resolved or reopened.
5. Autosquash/rebase may rewrite commits, but local comment/fixup mappings
   remain the source of truth.

Do not auto-resolve comments just because a fixup exists. Review completion and
resolution are separate user actions.

## UI Plan

Primary layout:

- Left pane: ordered commit stack with review status, comment counts, and fixup
  markers.
- Middle pane: files changed in the selected commit, with file reviewed state.
- Main pane: diff viewer with inline comment markers and comment editor.
- Bottom or side drawer: selected comment details, Codex thread title, handoff
  controls, handoff status, and fixup links.

Core interactions:

- Keyboard navigation between commits, files, hunks, and comments.
- Mark current file reviewed.
- Mark current commit reviewed when all files are reviewed.
- Accept a hunk to record local review progress without changing the diff.
- Reject a hunk by creating a draft `Remove this change.` comment for Codex.
- Add comment on a line or selected range.
- Send selected comments, all comments in a commit, or all open comments to
  Codex.
- Show unresolved, sent, fix pending, fix detected, reopened, and resolved
  comment states.
- Open linked fixup diff from a comment.
- Manually resolve or reopen a comment.

## Testing Plan

Unit tests:

- Git command parsing for commit lists, diffs, renames, and patch-id.
- Comment anchor serialization.
- Re-anchoring exact matches, context matches, ambiguous matches, and failures.
- Comment lifecycle state transitions.
- Codex XML payload generation.
- Trailer parsing for `Skeptic-Comment-Ids`.

Integration tests:

- Create a temporary Git repo with a branch stack and verify session discovery.
- Mark files and commits reviewed, restart the app, and verify state persists.
- Amend a commit and verify patch-id/context carry-forward suggestions.
- Create one fixup per comment and verify detection/linking.
- Create one fixup for multiple comments and verify many-to-one linking.
- Simulate Codex app-server failure and verify clipboard/export fallback.

UI tests:

- Commit navigation keeps file and diff panes in sync.
- File reviewed state updates commit progress.
- Inline comments render at the correct line/range.
- Codex handoff controls include the selected comments.
- Fixup queue shows linked comments and manual resolution controls.

Manual acceptance scenarios:

- Review a three-commit stack from start to finish.
- Send two comments to Codex and detect two linked fixups.
- Review a fixup and manually resolve the original comment.
- Rebase/amend the reviewed branch and carry comments forward.
- Keep two worktrees open in separate review windows without state mixing.

## Build Order

1. Create project scaffold and local dev loop.
2. Implement Git session discovery and commit stack API.
3. Implement SQLite state and migrations.
4. Render commit list, file tree, and diff view with mocked comment state.
5. Add reviewed state persistence for commits and files.
6. Add inline comment creation, editing, and lifecycle state.
7. Add Codex XML payload generation and clipboard export.
8. Add `codex app-server` adapter and thread selection.
9. Add fixup trailer detection and comment linking.
10. Add fixup review UI and manual resolution.
11. Add patch-id/context carry-forward suggestions for rewritten commits.
12. Package the launcher workflow for local use.

## Open Decisions

- Runtime shape: Electron + TypeScript for the app shell, main-process
  services, preload bridge, and renderer.
- Git integration: use `simple-git` for common operations, with direct `git`
  subprocess calls where Git's native output or plumbing commands are the
  durable interface.
- Native dependencies: use `better-sqlite3` for local state, rebuilt against
  Electron during development and packaging.
- Exact XML schema name and versioning policy.
- Whether to expose a local HTTP API, IPC-only API, or both.
- How much GitHub sync belongs in the first public milestone.

These decisions should stay isolated. None should change the state model,
comment anchors, or Codex payload semantics.

## Future: Remote PR Change Tracking

When Skeptic reviews commits from a remote PR, it should preserve file-level
and commit-level review state across new pushes even when commit SHAs change.
That flow needs more than the local carry-forward mapping used for amended
commits:

- Store the reviewed version of each commit and file at the time it was marked
  reviewed.
- Match updated remote commits by patch-id, subject, stack position, touched
  paths, and PR metadata.
- Show a "changed since reviewed" delta for any previously reviewed commit or
  file whose content changed.
- Keep the old reviewed state visible, but require the changed delta to be
  reviewed before the commit or file returns to fully reviewed.
- Preserve comment anchors and resolution state separately from reviewed state,
  because a file can need re-review even when no comment moved.

This is a future feature for remote PR workflows. The initial local workflow
only needs to detect rewritten commits, propose carry-forward mappings, and
avoid losing review state silently.
