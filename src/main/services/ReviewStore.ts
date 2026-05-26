import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CodexThreadSummary, HunkReview, ReviewComment } from "../../shared/types.js";

export class ReviewStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.migrate();
  }

  sessionId(repoRoot: string, worktree: string, branch: string, baseRef: string | null): string {
    return crypto.createHash("sha256").update([repoRoot, worktree, branch, baseRef ?? ""].join("\0")).digest("hex").slice(0, 24);
  }

  upsertSession(repoRoot: string, worktree: string, branch: string, baseRef: string | null, headSha: string): string {
    const now = Math.floor(Date.now() / 1000);
    const id = this.sessionId(repoRoot, worktree, branch, baseRef);
    this.db.prepare(`
      insert into sessions (id, repo_root, worktree, branch, base_ref, head_sha, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(id) do update set head_sha = excluded.head_sha, updated_at = excluded.updated_at
    `).run(id, repoRoot, worktree, branch, baseRef, headSha, now, now);
    return id;
  }

  selectedCodexThread(sessionId: string): CodexThreadSummary | null {
    const row = this.db.prepare(`
      select codex_thread_id, codex_thread_title, codex_thread_project, codex_thread_cwd, codex_thread_updated_at
      from sessions
      where id = ?
    `).get(sessionId) as DbSessionCodexThread | undefined;
    if (!row?.codex_thread_id || !row.codex_thread_title || !row.codex_thread_project || !row.codex_thread_cwd) return null;
    return {
      id: row.codex_thread_id,
      title: row.codex_thread_title,
      project: row.codex_thread_project,
      cwd: row.codex_thread_cwd,
      updatedAt: row.codex_thread_updated_at ?? 0,
      preview: "",
      available: true,
      unavailableReason: null,
    };
  }

  setSelectedCodexThread(sessionId: string, thread: CodexThreadSummary): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(`
      update sessions
      set codex_thread_id = ?,
        codex_thread_title = ?,
        codex_thread_project = ?,
        codex_thread_cwd = ?,
        codex_thread_updated_at = ?,
        updated_at = ?
      where id = ?
    `).run(thread.id, thread.title, thread.project, thread.cwd, thread.updatedAt, now, sessionId);
  }

  commitReviewed(sessionId: string, sha: string): boolean {
    const row = this.db.prepare("select reviewed from commit_reviews where session_id = ? and sha = ?").get(sessionId, sha) as { reviewed: number } | undefined;
    return Boolean(row?.reviewed);
  }

  setCommitReviewed(sessionId: string, sha: string, patchId: string, reviewed: boolean): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(`
      insert into commit_reviews (session_id, sha, patch_id, reviewed, updated_at)
      values (?, ?, ?, ?, ?)
      on conflict(session_id, sha) do update set patch_id = excluded.patch_id, reviewed = excluded.reviewed, updated_at = excluded.updated_at
    `).run(sessionId, sha, patchId, Number(reviewed), now);
  }

  fileReviews(sessionId: string, sha: string): Map<string, boolean> {
    const rows = this.db.prepare("select path, reviewed from file_reviews where session_id = ? and sha = ?").all(sessionId, sha) as Array<{ path: string; reviewed: number }>;
    return new Map(rows.map((row) => [row.path, Boolean(row.reviewed)]));
  }

  setFileReviewed(sessionId: string, sha: string, filePath: string, reviewed: boolean): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(`
      insert into file_reviews (session_id, sha, path, reviewed, updated_at)
      values (?, ?, ?, ?, ?)
      on conflict(session_id, sha, path) do update set reviewed = excluded.reviewed, updated_at = excluded.updated_at
    `).run(sessionId, sha, filePath, Number(reviewed), now);
  }

  hunkReviews(sessionId: string, sha: string): HunkReview[] {
    const rows = this.db.prepare(`
      select path, hunk_index, accepted
      from hunk_reviews
      where session_id = ? and sha = ?
      order by path, hunk_index
    `).all(sessionId, sha) as Array<{ path: string; hunk_index: number; accepted: number }>;
    return rows.map((row) => ({
      path: row.path,
      hunkIndex: row.hunk_index,
      accepted: Boolean(row.accepted),
    }));
  }

  setHunkAccepted(sessionId: string, sha: string, filePath: string, hunkIndex: number, accepted: boolean): void {
    const now = Math.floor(Date.now() / 1000);
    if (!accepted) {
      this.db.prepare("delete from hunk_reviews where session_id = ? and sha = ? and path = ? and hunk_index = ?")
        .run(sessionId, sha, filePath, hunkIndex);
      return;
    }
    this.db.prepare(`
      insert into hunk_reviews (session_id, sha, path, hunk_index, accepted, updated_at)
      values (?, ?, ?, ?, ?, ?)
      on conflict(session_id, sha, path, hunk_index) do update set accepted = excluded.accepted, updated_at = excluded.updated_at
    `).run(sessionId, sha, filePath, hunkIndex, Number(accepted), now);
  }

  comments(sessionId: string, commitSha: string | null = null): ReviewComment[] {
    const rows = commitSha
      ? this.db.prepare("select * from comments where session_id = ? and commit_sha = ? order by created_at").all(sessionId, commitSha)
      : this.db.prepare("select * from comments where session_id = ? order by created_at").all(sessionId);
    return (rows as DbComment[]).map(toComment);
  }

  createComment(input: {
    sessionId: string;
    commitSha: string;
    path: string;
    side: "old" | "new";
    lineStart: number;
    lineEnd: number;
    body: string;
    context: Record<string, unknown>;
  }): ReviewComment {
    const now = Math.floor(Date.now() / 1000);
    const id = `np_${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
    this.db.prepare(`
      insert into comments
        (id, session_id, commit_sha, path, side, line_start, line_end, body, status, context_json, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.sessionId,
      input.commitSha,
      input.path,
      input.side,
      input.lineStart,
      input.lineEnd,
      input.body,
      "draft",
      JSON.stringify(input.context),
      now,
      now,
    );
    return toComment(this.db.prepare("select * from comments where id = ?").get(id) as DbComment);
  }

  updateComment(sessionId: string, id: string, body: string): ReviewComment {
    const now = Math.floor(Date.now() / 1000);
    const result = this.db.prepare(`
      update comments
      set body = ?, updated_at = ?
      where session_id = ? and id = ?
    `).run(body, now, sessionId, id);
    if (result.changes === 0) {
      throw new Error(`Comment not found: ${id}`);
    }
    return toComment(this.db.prepare("select * from comments where session_id = ? and id = ?").get(sessionId, id) as DbComment);
  }

  deleteComment(sessionId: string, id: string): void {
    const result = this.db.prepare("delete from comments where session_id = ? and id = ?").run(sessionId, id);
    if (result.changes === 0) {
      throw new Error(`Comment not found: ${id}`);
    }
  }

  private migrate(): void {
    this.db.exec(`
      create table if not exists sessions (
        id text primary key,
        repo_root text not null,
        worktree text not null,
        branch text not null,
        base_ref text,
        head_sha text not null,
        created_at integer not null,
        updated_at integer not null
      );

      create table if not exists commit_reviews (
        session_id text not null,
        sha text not null,
        patch_id text,
        reviewed integer not null default 0,
        updated_at integer not null,
        primary key (session_id, sha)
      );

      create table if not exists file_reviews (
        session_id text not null,
        sha text not null,
        path text not null,
        reviewed integer not null default 0,
        updated_at integer not null,
        primary key (session_id, sha, path)
      );

      create table if not exists comments (
        id text primary key,
        session_id text not null,
        commit_sha text not null,
        path text not null,
        side text not null,
        line_start integer not null,
        line_end integer not null,
        body text not null,
        status text not null,
        context_json text not null,
        created_at integer not null,
        updated_at integer not null
      );

      create table if not exists hunk_reviews (
        session_id text not null,
        sha text not null,
        path text not null,
        hunk_index integer not null,
        accepted integer not null default 1,
        updated_at integer not null,
        primary key (session_id, sha, path, hunk_index)
      );
    `);
    this.ensureColumn("sessions", "codex_thread_id", "text");
    this.ensureColumn("sessions", "codex_thread_title", "text");
    this.ensureColumn("sessions", "codex_thread_project", "text");
    this.ensureColumn("sessions", "codex_thread_cwd", "text");
    this.ensureColumn("sessions", "codex_thread_updated_at", "integer");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const rows = this.db.prepare(`pragma table_info(${table})`).all() as Array<{ name: string }>;
    if (rows.some((row) => row.name === column)) return;
    this.db.prepare(`alter table ${table} add column ${column} ${definition}`).run();
  }
}

interface DbSessionCodexThread {
  codex_thread_id: string | null;
  codex_thread_title: string | null;
  codex_thread_project: string | null;
  codex_thread_cwd: string | null;
  codex_thread_updated_at: number | null;
}

interface DbComment {
  id: string;
  commit_sha: string;
  path: string;
  side: "old" | "new";
  line_start: number;
  line_end: number;
  body: string;
  status: ReviewComment["status"];
  context_json: string;
  created_at: number;
  updated_at: number;
}

function toComment(row: DbComment): ReviewComment {
  return {
    id: row.id,
    commitSha: row.commit_sha,
    path: row.path,
    side: row.side,
    lineStart: row.line_start,
    lineEnd: row.line_end,
    body: row.body,
    status: row.status,
    context: JSON.parse(row.context_json) as Record<string, unknown>,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
