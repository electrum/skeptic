import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { GitService } from "./services/GitService.js";
import { ReviewStore } from "./services/ReviewStore.js";
import { ReviewApp } from "./services/ReviewApp.js";
import { CodexService } from "./services/CodexService.js";
import type { CodexHandoffInput, CodexThreadSummary, CreateCommentInput, DiffOptions, SkepticWindowMode, UpdateCommentInput } from "../shared/types.js";
import type { IpcMainInvokeEvent, MenuItemConstructorOptions } from "electron";

let mainWindow: BrowserWindow | null = null;
let reviewStore: ReviewStore;
let defaultBaseRef: string | null = null;
let isQuitting = false;
const codexService = new CodexService();
const windowReviewApps = new Map<number, ReviewApp>();
const windowCodexThreads = new Map<number, CodexThreadSummary>();
const windowModes = new Map<number, SkepticWindowMode>();
const reviewWindowsByThreadId = new Map<string, BrowserWindow>();
const appName = "Skeptic";
const reviewWindowMinWidth = 1640;
const reviewWindowMinHeight = 720;
const threadChangeCheckConcurrency = 8;
let previousReviewWindowState: ReviewWindowState | null = null;
let reviewWindowSizeSaveTimer: NodeJS.Timeout | null = null;

app.setName(appName);

function parseArgs(argv: string[]): { worktree: string; baseRef: string | null } {
  const options = { worktree: process.cwd(), baseRef: null as string | null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--base") {
      options.baseRef = argv[index + 1] ?? null;
      index += 1;
    } else if (!arg.startsWith("--")) {
      options.worktree = path.resolve(arg);
    }
  }
  return options;
}

function registerIpc(): void {
  ipcMain.handle("window:mode", (event) => windowModes.get(event.sender.id) ?? "review");
  ipcMain.handle("session:get", (event) => reviewAppFor(event).getSession(windowCodexThreads.get(event.sender.id) ?? null));
  ipcMain.handle("commits:list", (event) => reviewAppFor(event).getCommits());
  ipcMain.handle("commits:get", (event, sha: string, options?: DiffOptions) => reviewAppFor(event).getCommit(sha, options));
  ipcMain.handle("diff:get", (event, sha: string, filePath: string | null, options?: DiffOptions) => reviewAppFor(event).getDiff(sha, filePath, options));
  ipcMain.handle("reviews:commit", (event, input: { sha: string; patchId: string; reviewed: boolean }) => {
    reviewAppFor(event).setCommitReviewed(input.sha, input.patchId, input.reviewed);
  });
  ipcMain.handle("reviews:file", (event, input: { sha: string; path: string; reviewed: boolean }) => {
    reviewAppFor(event).setFileReviewed(input.sha, input.path, input.reviewed);
  });
  ipcMain.handle("reviews:hunk", (event, input: { sha: string; path: string; hunkIndex: number; accepted: boolean }) => {
    reviewAppFor(event).setHunkAccepted(input.sha, input.path, input.hunkIndex, input.accepted);
  });
  ipcMain.handle("comments:create", (event, input: CreateCommentInput) => reviewAppFor(event).createComment(input));
  ipcMain.handle("comments:update", (event, input: UpdateCommentInput) => reviewAppFor(event).updateComment(input));
  ipcMain.handle("comments:delete", (event, id: string) => reviewAppFor(event).deleteComment(id));
  ipcMain.handle("codex:threads:list", async () => filterThreadsWithChanges(await codexService.listThreads()));
  ipcMain.handle("codex:threads:open", async (event, thread: CodexThreadSummary) => {
    await openCodexThreadWindow(thread);
    if (windowModes.get(event.sender.id) === "picker") {
      BrowserWindow.fromWebContents(event.sender)?.close();
    }
  });
  ipcMain.handle("clipboard:write-text", (_event, text: string) => {
    clipboard.writeText(text);
  });
  ipcMain.handle("codex:copy-handoff", async (event, input: CodexHandoffInput) => {
    const handoff = await reviewAppFor(event).codexHandoff(input);
    clipboard.writeText(handoff.payload);
    const threadId = windowCodexThreads.get(event.sender.id)?.id ?? null;
    if (!threadId) return { ...handoff, focusedThread: false };
    await shell.openExternal(`codex://threads/${encodeURIComponent(threadId)}`);
    return { ...handoff, focusedThread: true };
  });
}

async function createReviewWindow(codexThread: CodexThreadSummary): Promise<void> {
  const git = await GitService.create(codexThread.cwd);
  const reviewApp = await ReviewApp.create(git, reviewStore, defaultBaseRef);
  const title = reviewWindowTitle(codexThread);
  const windowState = reviewWindowState();
  const window = new BrowserWindow({
    width: windowState.size.width,
    height: windowState.size.height,
    minWidth: reviewWindowMinWidth,
    minHeight: reviewWindowMinHeight,
    title,
    backgroundColor: "#0a0a0a",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 19 },
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window.setTitle(title);
  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(title);
  });
  window.setMinimumSize(reviewWindowMinWidth, reviewWindowMinHeight);
  enforceMinimumWindowSize(window, reviewWindowMinWidth, reviewWindowMinHeight);
  rememberReviewWindowSize(window);
  window.on("resize", () => rememberReviewWindowSize(window, { persist: "soon" }));
  window.on("maximize", () => rememberReviewWindowSize(window, { persist: "soon" }));
  window.on("unmaximize", () => rememberReviewWindowSize(window, { persist: "soon" }));
  window.on("close", () => rememberReviewWindowSize(window, { persist: "now" }));
  if (windowState.maximized) window.maximize();
  windowReviewApps.set(window.webContents.id, reviewApp);
  windowCodexThreads.set(window.webContents.id, codexThread);
  reviewWindowsByThreadId.set(codexThread.id, window);
  await loadWindow(window, "review");
  installApplicationMenu();
}

async function createPickerWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 760,
    height: 620,
    minWidth: 620,
    minHeight: 480,
    title: appName,
    backgroundColor: "#0a0a0a",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 19 },
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  await loadWindow(window, "picker");
}

function enforceMinimumWindowSize(window: BrowserWindow, minWidth: number, minHeight: number): void {
  const clampWindowSize = () => {
    const [width, height] = window.getSize();
    if (width >= minWidth && height >= minHeight) return;
    window.setSize(Math.max(width, minWidth), Math.max(height, minHeight));
  };

  window.on("will-resize", (event, bounds) => {
    const nextBounds = { ...bounds };
    if (bounds.width < minWidth) nextBounds.width = minWidth;
    if (bounds.height < minHeight) nextBounds.height = minHeight;
    if (nextBounds.width === bounds.width && nextBounds.height === bounds.height) return;
    event.preventDefault();
    window.setBounds(nextBounds);
  });
  window.on("resize", clampWindowSize);
  window.once("ready-to-show", clampWindowSize);
  setTimeout(clampWindowSize, 0);
}

function reviewWindowState(): ReviewWindowState {
  return {
    maximized: previousReviewWindowState?.maximized ?? false,
    size: {
      width: Math.max(previousReviewWindowState?.size.width ?? reviewWindowMinWidth, reviewWindowMinWidth),
      height: Math.max(previousReviewWindowState?.size.height ?? 900, reviewWindowMinHeight),
    },
  };
}

function rememberReviewWindowSize(window: BrowserWindow, options?: { persist?: "now" | "soon" }): void {
  if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
  const bounds = window.getNormalBounds();
  previousReviewWindowState = {
    maximized: window.isMaximized(),
    size: {
      width: Math.max(bounds.width, reviewWindowMinWidth),
      height: Math.max(bounds.height, reviewWindowMinHeight),
    },
  };
  if (options?.persist === "now") {
    saveWindowState();
  } else if (options?.persist === "soon") {
    scheduleWindowStateSave();
  }
}

function loadWindowState(): void {
  try {
    const raw = fs.readFileSync(windowStatePath(), "utf8");
    const state = JSON.parse(raw) as { reviewWindowState?: unknown; reviewWindowSize?: unknown };
    if (isReviewWindowState(state.reviewWindowState)) {
      previousReviewWindowState = {
        maximized: state.reviewWindowState.maximized,
        size: {
          width: Math.max(state.reviewWindowState.size.width, reviewWindowMinWidth),
          height: Math.max(state.reviewWindowState.size.height, reviewWindowMinHeight),
        },
      };
      return;
    }
    if (isReviewWindowSize(state.reviewWindowSize)) {
      previousReviewWindowState = {
        maximized: false,
        size: {
          width: Math.max(state.reviewWindowSize.width, reviewWindowMinWidth),
          height: Math.max(state.reviewWindowSize.height, reviewWindowMinHeight),
        },
      };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("Unable to load window state:", error);
    }
  }
}

function scheduleWindowStateSave(): void {
  if (reviewWindowSizeSaveTimer) clearTimeout(reviewWindowSizeSaveTimer);
  reviewWindowSizeSaveTimer = setTimeout(() => {
    reviewWindowSizeSaveTimer = null;
    saveWindowState();
  }, 250);
}

function saveWindowState(): void {
  if (!previousReviewWindowState) return;
  if (reviewWindowSizeSaveTimer) {
    clearTimeout(reviewWindowSizeSaveTimer);
    reviewWindowSizeSaveTimer = null;
  }
  try {
    const statePath = windowStatePath();
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(`${statePath}.tmp`, `${JSON.stringify({ reviewWindowState: previousReviewWindowState }, null, 2)}\n`);
    fs.renameSync(`${statePath}.tmp`, statePath);
  } catch (error) {
    console.warn("Unable to save window state:", error);
  }
}

function windowStatePath(): string {
  return path.join(app.getPath("userData"), "window-state.json");
}

function isReviewWindowSize(value: unknown): value is { height: number; width: number } {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { height?: unknown; width?: unknown };
  return Number.isFinite(candidate.width) && Number.isFinite(candidate.height);
}

function isReviewWindowState(value: unknown): value is ReviewWindowState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { maximized?: unknown; size?: unknown };
  return typeof candidate.maximized === "boolean" && isReviewWindowSize(candidate.size);
}

interface ReviewWindowState {
  maximized: boolean;
  size: {
    height: number;
    width: number;
  };
}

async function loadWindow(window: BrowserWindow, mode: SkepticWindowMode): Promise<void> {
  mainWindow = window;
  const webContentsId = window.webContents.id;
  windowModes.set(webContentsId, mode);
  window.on("focus", installApplicationMenu);
  window.on("closed", () => {
    windowReviewApps.delete(webContentsId);
    const codexThread = windowCodexThreads.get(webContentsId);
    if (codexThread && reviewWindowsByThreadId.get(codexThread.id) === window) {
      reviewWindowsByThreadId.delete(codexThread.id);
    }
    windowCodexThreads.delete(webContentsId);
    windowModes.delete(webContentsId);
    if (mainWindow === window) mainWindow = null;
    installApplicationMenu();
    if (mode === "review" && !isQuitting && noReviewWindowsOpen()) {
      queueMicrotask(() => {
        if (!isQuitting && noReviewWindowsOpen() && BrowserWindow.getAllWindows().length === 0) {
          createPickerWindow().catch((error: unknown) => console.error(error));
        }
      });
    }
  });
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await window.loadURL(devServerUrl);
  } else {
    await window.loadFile(path.join(__dirname, "../../dist/index.html"));
  }
}

app.whenReady().then(async () => {
  app.setName(appName);
  installApplicationMenu();
  app.setAboutPanelOptions({
    applicationName: appName,
    applicationVersion: app.getVersion(),
    iconPath: path.join(app.getAppPath(), "build/icon.png"),
  });
  setDockIcon();
  const options = parseArgs(process.argv.slice(2));
  defaultBaseRef = options.baseRef;
  const statePath = path.join(app.getPath("userData"), "skeptic.sqlite");
  loadWindowState();
  reviewStore = new ReviewStore(statePath);
  registerIpc();
  await createPickerWindow();
});

app.on("window-all-closed", () => {
  if (isQuitting) app.quit();
});

app.on("before-quit", () => {
  isQuitting = true;
  saveWindowState();
});

function noReviewWindowsOpen(): boolean {
  for (const mode of windowModes.values()) {
    if (mode === "review") return false;
  }
  return true;
}

function setDockIcon(): void {
  if (!app.dock) return;

  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), "build/icon.png"));
  if (!icon.isEmpty()) app.dock.setIcon(icon);
}

function reviewAppFor(event: IpcMainInvokeEvent): ReviewApp {
  const reviewApp = windowReviewApps.get(event.sender.id);
  if (!reviewApp) {
    throw new Error("No review session is associated with this window.");
  }
  return reviewApp;
}

async function openCodexThreadWindow(thread: CodexThreadSummary): Promise<void> {
  const existingWindow = reviewWindowsByThreadId.get(thread.id);
  if (existingWindow && !existingWindow.isDestroyed()) {
    if (existingWindow.isMinimized()) existingWindow.restore();
    existingWindow.show();
    existingWindow.focus();
    return;
  }
  reviewWindowsByThreadId.delete(thread.id);
  await createReviewWindow(thread);
}

async function filterThreadsWithChanges(threads: CodexThreadSummary[]): Promise<CodexThreadSummary[]> {
  const hasChanges = await mapWithConcurrency(threads, threadChangeCheckConcurrency, threadHasChanges);
  return threads.filter((_thread, index) => hasChanges[index]);
}

async function threadHasChanges(thread: CodexThreadSummary): Promise<boolean> {
  try {
    const git = await GitService.create(thread.cwd);
    const baseRef = defaultBaseRef ?? await git.defaultBase();
    return git.hasReviewableChanges(baseRef);
  } catch {
    return false;
  }
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function reviewWindowTitle(thread: CodexThreadSummary): string {
  return [thread.project, thread.title].filter(Boolean).join(" - ");
}

function installApplicationMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: appName,
      submenu: [
        { role: "about", label: `About ${appName}` },
        { type: "separator" },
        {
          label: "Settings...",
          accelerator: "Command+,",
          click: openSettingsForFocusedWindow,
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide", label: `Hide ${appName}` },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit", label: `Quit ${appName}` },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "Open Chat...",
          accelerator: "Command+O",
          click: openChatPickerForFocusedWindow,
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: windowMenuItems(),
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function openSettingsForFocusedWindow(): void {
  const window = BrowserWindow.getFocusedWindow() ?? mainWindow;
  window?.webContents.send("settings:open");
}

function openChatPickerForFocusedWindow(): void {
  const window = BrowserWindow.getFocusedWindow() ?? mainWindow;
  window?.webContents.send("chat-picker:open");
}

function windowMenuItems(): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [
    { role: "minimize" },
    { role: "zoom" },
  ];
  const reviewWindows = Array.from(reviewWindowsByThreadId.entries())
    .map(([threadId, window]) => ({ threadId, window, thread: windowCodexThreads.get(window.webContents.id) }))
    .filter((entry) => entry.thread && !entry.window.isDestroyed())
    .sort((left, right) => reviewWindowTitle(left.thread!).localeCompare(reviewWindowTitle(right.thread!)));

  if (reviewWindows.length > 0) {
    items.push({ type: "separator" });
    for (const { threadId, window, thread } of reviewWindows) {
      items.push({
        checked: BrowserWindow.getFocusedWindow()?.id === window.id,
        label: reviewWindowTitle(thread!),
        type: "checkbox",
        click: () => {
          const target = reviewWindowsByThreadId.get(threadId);
          if (!target || target.isDestroyed()) return;
          if (target.isMinimized()) target.restore();
          target.show();
          target.focus();
        },
      });
    }
  }

  items.push({ type: "separator" }, { role: "front" });
  return items;
}
