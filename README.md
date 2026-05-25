# Skeptic

Skeptic is a local code review app for people who review commits, not pull
requests. Launch it from a Git worktree to review the branch as an ordered
commit stack, moving commit by commit while tracking exactly what has been
reviewed.

## Review Commits, Not PRs

Skeptic keeps the commit stack visible while you review. Select a commit, read
its changed files, leave inline comments, and mark files or commits reviewed as
you go.

When you send comments to Codex, Skeptic shows the selected Codex thread title
so you know where the feedback is going.

![Commit review workspace](docs/screenshots/main-review-window.svg)

## Review Fixes Before Resolving

Fixes come back as linked `fixup!` commits. Skeptic lets you inspect the change
that addressed a comment before marking it resolved.

![Fixup resolution queue](docs/screenshots/fixup-resolution.svg)

## What Skeptic Tracks

- Reviewed state for each commit.
- Reviewed state for each file within a commit.
- Accepted state for individual hunks while reviewing long files.
- Inline comments on lines and code ranges.
- Rejected hunks as Codex-bound comments that ask for the change to be removed.
- Comment status from draft through resolved.
- Links from review comments to fixup commits.
- Re-review work when reviewed commits change.

## More Detail

- [Product spec](docs/product-spec.md)
- [Implementation plan](docs/implementation-plan.md)
