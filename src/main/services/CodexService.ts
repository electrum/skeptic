import { spawn } from "node:child_process";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { codexThreadProjectName, isCodexChatCwd } from "../../shared/codex.js";
import type { CodexThreadSummary } from "../../shared/types.js";

interface JsonRpcMessage {
  id?: number;
  method?: string;
  result?: unknown;
  error?: unknown;
}

interface CodexThread {
  id: string;
  name: string | null;
  preview: string;
  cwd: string;
  updatedAt: number;
}

interface ThreadListResponse {
  data: CodexThread[];
  nextCursor?: string | null;
}

interface ThreadListParams {
  archived: boolean;
  cursor?: string | null;
  limit: number;
  sortDirection: "asc" | "desc";
  sortKey: "updated_at";
}

let codexExecutablePromise: Promise<string> | null = null;

export class CodexService {
  async listThreads(limit = 200): Promise<CodexThreadSummary[]> {
    const archivedThreadIds = await this.listThreadIds({ archived: true, limit });
    const threads = await this.listThreadsByArchiveState({ archived: false, limit });

    return threads.filter((thread) => !archivedThreadIds.has(thread.id)).slice(0, limit);
  }

  private async listThreadsByArchiveState(options: { archived: boolean; limit: number }): Promise<CodexThreadSummary[]> {
    const threads: CodexThreadSummary[] = [];
    let cursor: string | null = null;
    let pageCount = 0;
    const pageLimit = Math.max(options.limit, 50);

    do {
      const params: ThreadListParams = {
        archived: options.archived,
        limit: pageLimit,
        sortDirection: "desc",
        sortKey: "updated_at",
      };
      if (cursor) params.cursor = cursor;

      const response: ThreadListResponse = await this.request<ThreadListResponse>("thread/list", params);

      const summaries = await Promise.all(
        response.data
          .filter((thread: CodexThread) => !isCodexChatCwd(thread.cwd))
          .map(toThreadSummary),
      );
      threads.push(...summaries.filter((thread) => thread.available));
      cursor = response.nextCursor ?? null;
      pageCount += 1;
    } while (threads.length < options.limit && cursor && pageCount < 20);

    return threads.slice(0, options.limit);
  }

  private async listThreadIds(options: { archived: boolean; limit: number }): Promise<Set<string>> {
    const threads = await this.listThreadsByArchiveState(options);
    return new Set(threads.map((thread) => thread.id));
  }

  private async request<T>(method: string, params: unknown): Promise<T> {
    const codexExecutable = await resolveCodexExecutable();
    return new Promise((resolve, reject) => {
      const child = spawn(codexExecutable, ["app-server", "--listen", "stdio://"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error("Timed out waiting for Codex app-server"));
      }, 8000);
      let stdout = "";
      let stderr = "";
      let settled = false;

      const settle = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        child.kill();
        callback();
      };

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        let newlineIndex = stdout.indexOf("\n");
        while (newlineIndex !== -1) {
          const line = stdout.slice(0, newlineIndex).trim();
          stdout = stdout.slice(newlineIndex + 1);
          if (line) {
            try {
              const message = JSON.parse(line) as JsonRpcMessage;
              if (message.id === 2) {
                if (message.error) settle(() => reject(new Error(JSON.stringify(message.error))));
                else settle(() => resolve(message.result as T));
              }
            } catch (error) {
              settle(() => reject(error instanceof Error ? error : new Error(String(error))));
            }
          }
          newlineIndex = stdout.indexOf("\n");
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("error", (error) => {
        settle(() => reject(error));
      });

      child.on("exit", (code) => {
        if (settled) return;
        clearTimeout(timeout);
        reject(new Error(`Codex app-server exited with code ${code ?? "unknown"}${stderr ? `: ${stderr.trim()}` : ""}`));
      });

      child.stdin.write(`${JSON.stringify({
        id: 1,
        method: "initialize",
        params: {
          capabilities: { experimentalApi: true, optOutNotificationMethods: [] },
          clientInfo: { name: "skeptic", title: "Skeptic", version: "0.1.0" },
        },
      })}\n`);
      child.stdin.write(`${JSON.stringify({ id: 2, method, params })}\n`);
    });
  }
}

async function resolveCodexExecutable(): Promise<string> {
  codexExecutablePromise ??= findCodexExecutable();
  return codexExecutablePromise;
}

async function findCodexExecutable(): Promise<string> {
  const candidates = [
    process.env.CODEX_EXECUTABLE,
    ...pathCandidates("codex"),
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    "/Applications/Codex.app/Contents/Resources/codex",
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (await isExecutable(candidate)) return candidate;
  }

  throw new Error(`Could not find the Codex executable. Checked: ${candidates.join(", ")}`);
}

function pathCandidates(command: string): string[] {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((entry) => path.join(entry, command));
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function toThreadSummary(thread: CodexThread): Promise<CodexThreadSummary> {
  const availability = await cwdAvailability(thread.cwd);
  return {
    id: thread.id,
    title: thread.name || summarizePreview(thread.preview) || thread.id,
    project: codexThreadProjectName(thread.cwd),
    cwd: thread.cwd,
    updatedAt: thread.updatedAt,
    preview: thread.preview,
    available: availability.available,
    unavailableReason: availability.reason,
  };
}

async function cwdAvailability(cwd: string): Promise<{ available: boolean; reason: string | null }> {
  try {
    const stat = await fs.stat(cwd);
    return stat.isDirectory()
      ? { available: true, reason: null }
      : { available: false, reason: "Worktree missing" };
  } catch {
    return { available: false, reason: "Worktree missing" };
  }
}

function summarizePreview(preview: string): string {
  const compact = preview.replace(/\s+/g, " ").trim();
  return compact.length > 80 ? `${compact.slice(0, 77)}...` : compact;
}
