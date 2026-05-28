import os from "node:os";
import type { ChangedFile, CodexHandoff, CodexHandoffInput, CodexThreadSummary, CommitDetails, CommitSummary, CreateCommentInput, DiffOptions, DiffPayload, ReviewComment, SessionSummary, UpdateCommentInput } from "../../shared/types.js";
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

  async getCommit(sha: string, options: DiffOptions = { hideJavaImports: false, ignoreWhitespace: false }): Promise<CommitDetails> {
    const commit = await this.git.commit(sha);
    return {
      ...commit,
      reviewed: this.store.commitReviewed(this.sessionId, commit.sha),
      commentCount: this.store.comments(this.sessionId, commit.sha).length,
      files: await this.getFiles(sha, options),
    };
  }

  async getDiff(sha: string, path: string | null, options: DiffOptions = { hideJavaImports: false, ignoreWhitespace: false }): Promise<DiffPayload> {
    const comments = this.store.comments(this.sessionId, sha).filter((comment) => path === null || comment.path === path);
    const hunkReviews = this.store.hunkReviews(this.sessionId, sha).filter((review) => path === null || review.path === path);
    return {
      sha,
      path,
      options,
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

  async codexHandoff(input: CodexHandoffInput): Promise<CodexHandoff> {
    const visibleCommitShas = new Set(input.commitShas);
    const comments = this.store.comments(this.sessionId).filter((comment) => visibleCommitShas.has(comment.commitSha));
    return {
      commentCount: comments.length,
      focusedThread: false,
      payload: await buildCodexHandoffPayload(comments, this.git),
    };
  }

  private async getFiles(sha: string, options: DiffOptions = { hideJavaImports: false, ignoreWhitespace: false }): Promise<ChangedFile[]> {
    const reviews = this.store.fileReviews(this.sessionId, sha);
    const comments = this.store.comments(this.sessionId, sha);
    const commentCount = new Map<string, number>();
    for (const comment of comments) {
      commentCount.set(comment.path, (commentCount.get(comment.path) ?? 0) + 1);
    }
    const files = await this.git.changedFiles(sha, options);
    return files.map((file) => ({
      ...file,
      reviewed: reviews.get(file.path) ?? false,
      commentCount: commentCount.get(file.path) ?? 0,
    }));
  }
}

async function buildCodexHandoffPayload(comments: ReviewComment[], git: GitService): Promise<string> {
  const subjects = await subjectsByCommit(comments, git);
  const patches = await patchesByCommentTarget(comments, git);
  const lines = comments.map((comment) => {
    const selectedText = typeof comment.context.selectedText === "string" ? comment.context.selectedText : "";
    const patch = patches.get(commentTargetKey(comment.commitSha, comment.path)) ?? "";
    const diffHunk = hunkForComment(patch, comment);
    const targetCommitSubject = subjects.get(comment.commitSha) ?? "";
    return JSON.stringify({
      commit: comment.commitSha,
      path: comment.path,
      side: comment.side,
      line: comment.lineStart,
      ...(comment.lineEnd !== comment.lineStart ? { endLine: comment.lineEnd } : {}),
      ...(selectedText ? { selected_text: selectedText } : {}),
      ...(diffHunk ? { diff_hunk: diffHunk } : {}),
      ...(targetCommitSubject ? { target_commit_subject: targetCommitSubject } : {}),
      body: comment.body,
    });
  });
  return lines.length > 0
    ? `Address the following comments in the appropriate commits. Summarize the comments that were addressed.\n\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`
    : "";
}

async function subjectsByCommit(comments: ReviewComment[], git: GitService): Promise<Map<string, string>> {
  const commits = [...new Set(comments.map((comment) => comment.commitSha))];
  const entries = await Promise.all(commits.map(async (sha) => [sha, await git.commitSubject(sha)] as const));
  return new Map(entries);
}

async function patchesByCommentTarget(comments: ReviewComment[], git: GitService): Promise<Map<string, string>> {
  const targets = [...new Map(comments.map((comment) => [
    commentTargetKey(comment.commitSha, comment.path),
    { commitSha: comment.commitSha, path: comment.path },
  ])).values()];
  const entries = await Promise.all(targets.map(async (target) => [
    commentTargetKey(target.commitSha, target.path),
    await git.diff(target.commitSha, target.path),
  ] as const));
  return new Map(entries);
}

function commentTargetKey(commitSha: string, path: string): string {
  return `${commitSha}\0${path}`;
}

const codexHandoffHunkContextLines = 4;

function hunkForComment(patch: string, comment: ReviewComment): string {
  const lines = patch.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const header = parseHunkHeader(lines[index]);
    if (!header) continue;

    let nextIndex = index + 1;
    while (nextIndex < lines.length && !lines[nextIndex].startsWith("@@ ") && !lines[nextIndex].startsWith("diff --git ")) {
      nextIndex += 1;
    }

    const range = comment.side === "old" ? header.oldRange : header.newRange;
    if (rangesIntersect(comment.lineStart, comment.lineEnd, range.start, range.end)) {
      return trimHunkForComment(lines.slice(index, nextIndex), comment);
    }
  }
  return "";
}

function trimHunkForComment(hunkLines: string[], comment: ReviewComment): string {
  if (hunkLines.length <= 1) return hunkLines.join("\n");

  const parsedLines = parseHunkBodyLines(hunkLines);
  const selectedIndexes = parsedLines.flatMap((line, index) => (
    hunkBodyLineIntersectsComment(line, comment) ? [index] : []
  ));
  if (selectedIndexes.length === 0) return hunkLines.join("\n");

  const startIndex = Math.max(0, Math.min(...selectedIndexes) - codexHandoffHunkContextLines);
  const endIndex = Math.min(parsedLines.length - 1, Math.max(...selectedIndexes) + codexHandoffHunkContextLines);
  const bodyLines = parsedLines.slice(startIndex, endIndex + 1).map((line) => line.text);
  if (startIndex > 0) bodyLines.unshift("...");
  if (endIndex < parsedLines.length - 1) bodyLines.push("...");
  return [hunkLines[0], ...bodyLines].join("\n");
}

function parseHunkBodyLines(hunkLines: string[]): HunkBodyLine[] {
  const header = parseHunkHeader(hunkLines[0] ?? "");
  if (!header) return [];

  let oldLine = header.oldRange.start;
  let newLine = header.newRange.start;
  return hunkLines.slice(1).map((text) => {
    const parsedLine: HunkBodyLine = { text };
    if (text.startsWith(" ")) {
      parsedLine.oldLine = oldLine;
      parsedLine.newLine = newLine;
      oldLine += 1;
      newLine += 1;
    } else if (text.startsWith("-")) {
      parsedLine.oldLine = oldLine;
      oldLine += 1;
    } else if (text.startsWith("+")) {
      parsedLine.newLine = newLine;
      newLine += 1;
    }
    return parsedLine;
  });
}

function hunkBodyLineIntersectsComment(line: HunkBodyLine, comment: ReviewComment): boolean {
  const lineNumber = comment.side === "old" ? line.oldLine : line.newLine;
  return lineNumber !== undefined && lineNumber >= comment.lineStart && lineNumber <= comment.lineEnd;
}

function parseHunkHeader(line: string): { oldRange: LineRange; newRange: LineRange } | null {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
  if (!match) return null;
  return {
    oldRange: lineRange(Number(match[1]), match[2] ? Number(match[2]) : 1),
    newRange: lineRange(Number(match[3]), match[4] ? Number(match[4]) : 1),
  };
}

function lineRange(start: number, count: number): LineRange {
  return { start, end: count === 0 ? start : start + count - 1 };
}

function rangesIntersect(leftStart: number, leftEnd: number, rightStart: number, rightEnd: number): boolean {
  return leftStart <= rightEnd && rightStart <= leftEnd;
}

interface LineRange {
  start: number;
  end: number;
}

interface HunkBodyLine {
  text: string;
  oldLine?: number;
  newLine?: number;
}
