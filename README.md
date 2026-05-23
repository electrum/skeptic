# Nitpick

Nitpick is a local code review app for people who review commits, not pull
requests. Launch it from a Git worktree to review the branch as an ordered
commit stack, moving commit by commit while tracking exactly what has been
reviewed.

The app combines a GitX-like commit list, a file tree for the selected commit,
a diff view, inline review comments, and a structured handoff back to Codex.

## Screenshots

![Commit review workspace](docs/screenshots/main-review-window.svg)

![Fixup resolution queue](docs/screenshots/fixup-resolution.svg)

## Why This Exists

GitHub's review flow is centered around an entire pull request. That works for
many teams, but it is the wrong shape when the unit of review is an individual
commit in a branch stack.

Nitpick is built around a few review habits:

- Review happens one commit at a time.
- A branch is reviewed as `base..HEAD`.
- Reviewed state is tracked at both the commit level and the file level.
- Comments belong to specific lines or ranges in a specific commit diff.
- Comments can be sent to Codex in a structured format.
- Fixes are reviewable before a comment is marked resolved.

## Core Workflow

1. Launch Nitpick from a worktree.
2. Select a base ref, usually the upstream branch.
3. Review each commit in `base..HEAD`.
4. Mark files as reviewed inside each commit.
5. Add line or range comments while reading the diff.
6. Send selected comments to Codex as a structured review bundle.
7. Ask Codex to create linked `fixup!` commits.
8. Review those fixup commits in Nitpick.
9. Manually mark comments resolved after the fix is reviewed.

## Review Model

Nitpick tracks local review state separately from Git. State lives in the
user's application data directory, keyed by repository, worktree, base ref, and
review session. Normal use does not require checked-in metadata files.

State includes:

- Review session id.
- Repository root and worktree path.
- Base ref and reviewed head.
- Commit SHA and patch-id.
- Commit reviewed status.
- Per-file reviewed status.
- Inline comments and ranges.
- Comment lifecycle state.
- Links from comments to fixup commits.

Patch-id is important because commit SHAs change after amend, rebase, and
autosquash. SHA identity is still useful, but it cannot be the only durable
key.

## Comment Anchoring

Each inline comment stores enough information to re-anchor after a commit is
rewritten:

- Stable local comment id.
- Commit SHA at comment time.
- Commit patch-id.
- File path.
- Diff side, such as old or new.
- Start and end line.
- Hunk header.
- Selected text.
- A few context lines before and after the selection.

When a branch is rewritten, Nitpick suggests carry-forward mappings using
patch-id and context matching. The user confirms those mappings before old
review state is applied to new commits.

This is similar in spirit to GitHub's pull request review comments. GitHub now
prefers `line`, `side`, `start_line`, and `start_side` for review comments,
while also storing original line, commit, position, and hunk metadata so changed
comments can survive as outdated conversations. Nitpick needs a local version
of that idea because it reviews rewritten commit stacks, not server-side PRs.

## Codex Handoff

Nitpick sends review bundles to Codex through the local `codex app-server`
JSON-RPC protocol. Because the app-server protocol is experimental, the same
payload can also be copied to the clipboard.

The UI shows the selected Codex thread title next to the handoff controls, so
the reviewer can confirm where comments will be sent before posting. The app
posts a text turn to that thread with `turn/start`. The text includes a compact
XML review bundle that Codex can parse without guessing.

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
        "text": "Please address this Nitpick review bundle...",
        "text_elements": []
      }
    ],
    "cwd": "/path/to/worktree"
  }
}
```

Example review bundle:

```xml
<nitpick-review version="1">
  <session id="rev_2026_05_22_001" repo="/path/to/repo" worktree="/path/to/worktree" base="origin/main" head="HEAD" />
  <commit id="c_001" sha="8f4c2a1" patch-id="1b7a..." subject="Normalize retry handling">
    <comment id="np_001" file="src/retry.ts" side="new" start-line="42" end-line="44" severity="major">
      <anchor hunk="@@ -35,13 +35,16 @@" />
      <message>This changes retry behavior for non-idempotent requests. Please preserve the previous guard or explain why it is safe.</message>
      <requested-action>Create a fixup commit for this comment and include a Nitpick-Comment-Ids trailer.</requested-action>
    </comment>
  </commit>
</nitpick-review>
```

The XML format is intentionally small and focused on commit-stack review. It is
inspired by [wong2/diffx](https://github.com/wong2/diffx), with Nitpick-specific
fields for commits, file ranges, comment state, and Codex actions.

## Fixup And Resolution Workflow

Comment resolution is a separate review step. Codex can write code, but the
reviewer decides whether the issue is resolved.

Default flow:

1. Reviewer writes a Nitpick comment.
2. Reviewer sends the comment to Codex.
3. Codex creates a `fixup!` commit.
4. The fixup commit includes a trailer linking it to the comment.
5. Nitpick detects the fixup commit.
6. Reviewer reviews the fixup diff.
7. Reviewer manually marks the comment resolved.

Recommended trailer:

```text
Nitpick-Comment-Ids: np_001
```

The default is one fixup commit per comment, because that gives the cleanest
traceability. Nitpick also supports one fixup for multiple comments, and
multiple fixups for one comment.

Autosquash and rebase can rewrite commit messages. For that reason, the local
Nitpick state database is the source of truth. Commit trailers are a discovery
and linking mechanism, not the only persistent record.

## Comment States

Comment lifecycle:

- `draft`: written locally but not sent.
- `sent`: included in a Codex handoff.
- `fix_pending`: Codex has been asked to fix it.
- `fix_detected`: a linked fixup commit exists.
- `fix_reviewed`: the linked fix has been reviewed.
- `resolved`: the reviewer manually accepted the fix.
- `reopened`: the reviewer found the fix incomplete.

## UI Principles

Nitpick feels like a workbench, not a PR landing page.

- The commit list is always visible.
- The selected commit's file tree is always visible.
- The diff is the main surface.
- Reviewed state is visible without opening a modal.
- Comment markers are visible inline.
- Keyboard navigation works across commits, files, hunks, and comments.
- The UI is dense, quiet, and optimized for repeated review.

UI building blocks:

- [diffs.com](https://diffs.com/) for unified and split diff rendering.
- [trees.software](https://trees.software/) for file-tree navigation.
- A local renderer for status badges, comment chips, and fixup markers.

## Local App

Nitpick launches from a Git worktree and opens an independent desktop review
window for that worktree. Multiple worktrees can be reviewed at the same time,
with separate windows and separate review state.

The local app owns the review workspace:

- The Git working directory is the source of commit and diff data.
- Review state lives outside the repo by default.
- Codex handoff uses the local app-server when available.
- Clipboard export keeps the review bundle portable.
- The internal model stays independent of GitHub's PR-centric review model.

Nitpick keeps a few invariants so review history survives normal branch work:

- Review identity is not based on commit SHA alone.
- Comment anchors include both diff position and surrounding context.
- One fixup per comment is the default, not a storage limitation.
- `codex app-server` is the primary handoff path, not the only export path.

## GitHub Sync

GitHub sync translates Nitpick's local commit-stack review model into GitHub's
pull request review model when a branch also has a PR.

Nitpick can:

- Publish Nitpick comments as GitHub pull request review comments.
- Import GitHub review comment state.
- Mark local comments as linked to GitHub comment ids.
- Preserve local commit-stack review even when GitHub shows a PR-wide diff.

GitHub's current pull request review comment API uses `line`, `side`,
`start_line`, and `start_side` for line anchoring, while response data includes
original location and hunk metadata. Nitpick stores equivalent local data, so
sync is a translation layer rather than a rewrite of the review model.

## Remote PR Review

When reviewing commits from a remote pull request, Nitpick preserves file-level
and commit-level reviewed state across new pushes. If a reviewed commit changes,
Nitpick keeps the prior review state visible and shows what changed since that
review, so the reviewer can inspect the new delta before marking it reviewed
again.

## References

- [diffs.com](https://diffs.com/)
- [trees.software](https://trees.software/)
- [DiffsHub example pull request](https://diffshub.com/airlift/airlift/pull/1938)
- [wong2/diffx](https://github.com/wong2/diffx)
- [GitHub pull request review comments API](https://docs.github.com/en/rest/pulls/comments?apiVersion=2022-11-28)
