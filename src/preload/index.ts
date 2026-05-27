import { contextBridge, ipcRenderer } from "electron";
import type { CodexHandoffInput, CodexThreadSummary, CreateCommentInput, DiffOptions, SkepticApi, UpdateCommentInput } from "../shared/types.js";

const api: SkepticApi = {
  getWindowMode: () => ipcRenderer.invoke("window:mode"),
  getSession: () => ipcRenderer.invoke("session:get"),
  getCommits: () => ipcRenderer.invoke("commits:list"),
  getCommit: (sha: string, options?: DiffOptions) => ipcRenderer.invoke("commits:get", sha, options),
  getDiff: (sha: string, path: string | null, options?: DiffOptions) => ipcRenderer.invoke("diff:get", sha, path, options),
  setCommitReviewed: (sha: string, patchId: string, reviewed: boolean) =>
    ipcRenderer.invoke("reviews:commit", { sha, patchId, reviewed }),
  setFileReviewed: (sha: string, path: string, reviewed: boolean) =>
    ipcRenderer.invoke("reviews:file", { sha, path, reviewed }),
  setHunkAccepted: (sha: string, path: string, hunkIndex: number, accepted: boolean) =>
    ipcRenderer.invoke("reviews:hunk", { sha, path, hunkIndex, accepted }),
  createComment: (input: CreateCommentInput) => ipcRenderer.invoke("comments:create", input),
  updateComment: (input: UpdateCommentInput) => ipcRenderer.invoke("comments:update", input),
  deleteComment: (id: string) => ipcRenderer.invoke("comments:delete", id),
  listCodexThreads: () => ipcRenderer.invoke("codex:threads:list"),
  openCodexThreadWindow: (thread: CodexThreadSummary) => ipcRenderer.invoke("codex:threads:open", thread),
  copyText: (text: string) => ipcRenderer.invoke("clipboard:write-text", text),
  copyCodexHandoff: (input: CodexHandoffInput) => ipcRenderer.invoke("codex:copy-handoff", input),
  onOpenChatPicker: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("chat-picker:open", listener);
    return () => ipcRenderer.removeListener("chat-picker:open", listener);
  },
  onOpenSettings: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("settings:open", listener);
    return () => ipcRenderer.removeListener("settings:open", listener);
  },
};

contextBridge.exposeInMainWorld("skeptic", api);
