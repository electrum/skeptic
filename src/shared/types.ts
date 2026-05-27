export type ReviewStatus = "open" | "reviewed";

export interface SessionSummary {
  sessionId: string;
  repoRoot: string;
  worktree: string;
  homeDir: string;
  branch: string;
  baseRef: string | null;
  head: string;
  commitCount: number;
  reviewedCommitCount: number;
  codexThreadId: string | null;
  codexThreadProject: string | null;
  codexThreadTitle: string | null;
}

export interface CodexThreadSummary {
  id: string;
  title: string;
  project: string;
  cwd: string;
  updatedAt: number;
  preview: string;
  available: boolean;
  unavailableReason: string | null;
}

export interface CommitSummary {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  timestamp: number;
  subject: string;
  patchId: string;
  reviewed: boolean;
  commentCount: number;
}

export interface ChangedFile {
  path: string;
  oldPath: string | null;
  status: string;
  additions: number;
  deletions: number;
  reviewed: boolean;
  commentCount: number;
}

export interface CommitDetails extends CommitSummary {
  files: ChangedFile[];
}

export interface ReviewComment {
  id: string;
  commitSha: string;
  path: string;
  side: "old" | "new";
  lineStart: number;
  lineEnd: number;
  body: string;
  status: "draft" | "sent" | "fix_pending" | "fix_detected" | "fix_reviewed" | "resolved" | "reopened";
  context: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface DiffFileContents {
  path: string;
  oldPath: string | null;
  oldContents: string;
  newContents: string;
}

export interface HunkReview {
  path: string;
  hunkIndex: number;
  accepted: boolean;
}

export interface CodexHandoff {
  commentCount: number;
  focusedThread: boolean;
  payload: string;
}

export interface CodexHandoffInput {
  commitShas: string[];
}

export interface DiffPayload {
  sha: string;
  path: string | null;
  options: DiffOptions;
  patch: string;
  files: DiffFileContents[];
  hunkReviews: HunkReview[];
  comments: ReviewComment[];
}

export interface DiffOptions {
  hideJavaImports: boolean;
  ignoreWhitespace: boolean;
}

export interface CreateCommentInput {
  commitSha: string;
  path: string;
  side: "old" | "new";
  lineStart: number;
  lineEnd: number;
  body: string;
  context: Record<string, unknown>;
}

export interface UpdateCommentInput {
  id: string;
  body: string;
}

export type SkepticWindowMode = "picker" | "review";

export interface SkepticApi {
  getWindowMode(): Promise<SkepticWindowMode>;
  getSession(): Promise<SessionSummary>;
  getCommits(): Promise<CommitSummary[]>;
  getCommit(sha: string, options?: DiffOptions): Promise<CommitDetails>;
  getDiff(sha: string, path: string | null, options?: DiffOptions): Promise<DiffPayload>;
  setCommitReviewed(sha: string, patchId: string, reviewed: boolean): Promise<void>;
  setFileReviewed(sha: string, path: string, reviewed: boolean): Promise<void>;
  setHunkAccepted(sha: string, path: string, hunkIndex: number, accepted: boolean): Promise<void>;
  createComment(input: CreateCommentInput): Promise<ReviewComment>;
  updateComment(input: UpdateCommentInput): Promise<ReviewComment>;
  deleteComment(id: string): Promise<void>;
  listCodexThreads(): Promise<CodexThreadSummary[]>;
  openCodexThreadWindow(thread: CodexThreadSummary): Promise<void>;
  copyText(text: string): Promise<void>;
  copyCodexHandoff(input: CodexHandoffInput): Promise<CodexHandoff>;
  onOpenChatPicker(callback: () => void): () => void;
  onOpenSettings(callback: () => void): () => void;
}
