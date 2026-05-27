import os from "node:os";
import type { ChangedFile, CodexHandoff, CodexThreadSummary, CommitDetails, CommitSummary, CreateCommentInput, DiffOptions, DiffPayload, ReviewComment, SessionSummary, UpdateCommentInput } from "../../shared/types.js";
import { codexThreadProjectName, isCodexChatCwd } from "../../shared/codex.js";
import { GitService } from "./GitService.js";
import { ReviewStore } from "./ReviewStore.js";

export class ReviewApp {
  private constructor(
    private readonly git: GitService,
    private readonly store: ReviewStore,
    private readonly sessionId: string,
    private readonly branch: string,
    private readonly baseRef: string | null,
    private readonly head: string,
  ) {}

  static async create(git: GitService, store: ReviewStore, requestedBaseRef: string | null): Promise<ReviewApp> {
    const branch = await git.branch();
    const head = await git.head();
    const baseRef = requestedBaseRef ?? await git.defaultBase();
    const sessionId = store.upsertSession(git.repoRoot, git.worktree, branch, baseRef, head);
    return new ReviewApp(git, store, sessionId, branch, baseRef, head);
  }

  async getSession(codexThreadOverride: CodexThreadSummary | null = null): Promise<SessionSummary> {
    const commits = await this.getCommits();
    const codexThread = codexThreadOverride;
    const selectedCodexThread = codexThread && !isCodexChatCwd(codexThread.cwd) ? codexThread : null;
    return {
      sessionId: this.sessionId,
      repoRoot: this.git.repoRoot,
      worktree: this.git.worktree,
      homeDir: os.homedir(),
      branch: this.branch,
      baseRef: this.baseRef,
      head: this.head,
      commitCount: commits.length,
      reviewedCommitCount: commits.filter((commit) => commit.reviewed).length,
      codexThreadId: selectedCodexThread?.id ?? null,
      codexThreadProject: selectedCodexThread ? codexThreadProjectName(selectedCodexThread.cwd, selectedCodexThread.project) : null,
      codexThreadTitle: selectedCodexThread?.title ?? process.env.CODEX_THREAD_TITLE ?? null,
    };
  }

  async getCommits(): Promise<CommitSummary[]> {
    const commits = await this.git.commits(this.baseRef);
    const comments = this.store.comments(this.sessionId);
    const commentCount = new Map<string, number>();
    for (const comment of comments) {
      commentCount.set(comment.commitSha, (commentCount.get(comment.commitSha) ?? 0) + 1);
    }
    return commits.map((commit) => ({
      ...commit,
      reviewed: this.store.commitReviewed(this.sessionId, commit.sha),
      commentCount: commentCount.get(commit.sha) ?? 0,
    }));
  }

  async getCommit(sha: string): Promise<CommitDetails> {
    const commit = await this.git.commit(sha);
    return {
      ...commit,
      reviewed: this.store.commitReviewed(this.sessionId, commit.sha),
      commentCount: this.store.comments(this.sessionId, commit.sha).length,
      files: await this.getFiles(sha),
    };
  }

  async getDiff(sha: string, path: string | null, options: DiffOptions = { ignoreWhitespace: false }): Promise<DiffPayload> {
    const comments = this.store.comments(this.sessionId, sha).filter((comment) => path === null || comment.path === path);
    const hunkReviews = this.store.hunkReviews(this.sessionId, sha).filter((review) => path === null || review.path === path);
    return {
      sha,
      path,
      patch: await this.git.diff(sha, path, options),
      files: await this.git.diffFileContents(sha, path),
      hunkReviews,
      comments,
    };
  }

  setCommitReviewed(sha: string, patchId: string, reviewed: boolean): void {
    this.store.setCommitReviewed(this.sessionId, sha, patchId, reviewed);
  }

  setFileReviewed(sha: string, path: string, reviewed: boolean): void {
    this.store.setFileReviewed(this.sessionId, sha, path, reviewed);
  }

  setHunkAccepted(sha: string, path: string, hunkIndex: number, accepted: boolean): void {
    this.store.setHunkAccepted(this.sessionId, sha, path, hunkIndex, accepted);
  }

  createComment(input: CreateCommentInput): ReviewComment {
    return this.store.createComment({
      sessionId: this.sessionId,
      ...input,
    });
  }

  updateComment(input: UpdateCommentInput): ReviewComment {
    return this.store.updateComment(this.sessionId, input.id, input.body);
  }

  deleteComment(id: string): void {
    this.store.deleteComment(this.sessionId, id);
  }

  codexHandoff(): CodexHandoff {
    const comments = this.store.comments(this.sessionId).filter((comment) => comment.status !== "resolved");
    return {
      commentCount: comments.length,
      focusedThread: false,
      payload: buildCodexHandoffXml({
        branch: this.branch,
        baseRef: this.baseRef,
        comments,
        head: this.head,
        repoRoot: this.git.repoRoot,
        worktree: this.git.worktree,
      }),
    };
  }

  private async getFiles(sha: string): Promise<ChangedFile[]> {
    const reviews = this.store.fileReviews(this.sessionId, sha);
    const comments = this.store.comments(this.sessionId, sha);
    const commentCount = new Map<string, number>();
    for (const comment of comments) {
      commentCount.set(comment.path, (commentCount.get(comment.path) ?? 0) + 1);
    }
    const files = await this.git.changedFiles(sha);
    return files.map((file) => ({
      ...file,
      reviewed: reviews.get(file.path) ?? false,
      commentCount: commentCount.get(file.path) ?? 0,
    }));
  }
}

function buildCodexHandoffXml(input: {
  repoRoot: string;
  worktree: string;
  branch: string;
  baseRef: string | null;
  head: string;
  comments: ReviewComment[];
}): string {
  const lines = [
    `<code-review-comments repo="${escapeXml(input.repoRoot)}" worktree="${escapeXml(input.worktree)}" branch="${escapeXml(input.branch)}" base="${escapeXml(input.baseRef ?? "")}" head="${escapeXml(input.head)}">`,
  ];
  const byCommit = groupBy(input.comments, (comment) => comment.commitSha);
  for (const [commitSha, commitComments] of byCommit) {
    lines.push(`  <commit sha="${escapeXml(commitSha)}">`);
    const byPath = groupBy(commitComments, (comment) => comment.path);
    for (const [filePath, fileComments] of byPath) {
      lines.push(`    <file path="${escapeXml(filePath)}">`);
      for (const comment of fileComments) {
        lines.push(`      <comment id="${escapeXml(comment.id)}" line="${comment.lineStart}" end-line="${comment.lineEnd}" side="${comment.side}" status="${comment.status}">`);
        const selectedText = typeof comment.context.selectedText === "string" ? comment.context.selectedText : "";
        if (selectedText) lines.push(`        <code>${escapeXml(selectedText)}</code>`);
        lines.push(`        <body>${escapeXml(comment.body)}</body>`);
        lines.push("      </comment>");
      }
      lines.push("    </file>");
    }
    lines.push("  </commit>");
  }
  lines.push("</code-review-comments>");
  return lines.join("\n");
}

function groupBy<T>(items: T[], keyFor: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFor(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}
