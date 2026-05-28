import { type ButtonHTMLAttributes, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type SVGProps, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { processFile, type CodeViewLineSelection, type DiffIndicators, type DiffsThemeNames, type FileDiffMetadata, type Hunk } from "@pierre/diffs";
import { CodeView, type CodeViewHandle, type CodeViewItem, type DiffLineAnnotation, type LineDiffTypes, type ThemeTypes } from "@pierre/diffs/react";
import { FileTree, useFileTree, useFileTreeSelection } from "@pierre/trees/react";
import type { GitStatusEntry } from "@pierre/trees";
import type { ChangedFile, CodexThreadSummary, CommitDetails, CommitSummary, DiffFileContents, DiffOptions, DiffPayload, SkepticWindowMode, ReviewComment, SessionSummary } from "../shared/types";
import appIconUrl from "../../assets/icon.svg";
import codexLogoUrl from "./assets/codexTemplate@2x.png";
import "./styles.css";

type DiffStyle = "unified" | "split";
type BulkCollapsePhase = "collapsing" | "expanding";
type TopbarCopyTarget = "branch" | "worktree";
type FileCollapseControlState = { action: "collapse" | "expand"; title: string };
type DraftComment = { lineStart: number; lineEnd: number; path: string; side: "old" | "new"; text: string };
type HunkReviewState = "accepted";
type HunkActionAnnotation = {
  hunkIndex: number;
  lineEnd: number;
  lineStart: number;
  path: string;
  rejected: boolean;
  selectedText: string;
  side: "old" | "new";
  state: HunkReviewState | null;
};
type CodeReviewAnnotation =
  | { kind: "comment"; comment: ReviewComment }
  | { kind: "draft"; draft: DraftComment }
  | { kind: "hunk-action"; action: HunkActionAnnotation };
type DiffFontFamily = string;
type DiffFontSize = "12px" | "13px" | "14px" | "15px" | "16px";
type DiffLineHeight = "18px" | "20px" | "22px" | "24px" | "25px" | "26px" | "28px";
type DiffSyntaxThemePair = { dark: DiffsThemeNames; light: DiffsThemeNames };
type SettingOption<T extends string> = { value: T; label: string; description?: string };
type AppSettings = {
  diffFontFamily: DiffFontFamily;
  diffFontSize: DiffFontSize;
  diffIndicators: DiffIndicators;
  diffLineHeight: DiffLineHeight;
  diffStyle: DiffStyle;
  diffSyntaxTheme: DiffSyntaxTheme;
  expandUnchanged: boolean;
  flattenEmptyDirectories: boolean;
  hideJavaImports: boolean;
  ignoreWhitespace: boolean;
  lineDiffType: LineDiffTypes;
  showBackgrounds: boolean;
  showLineNumbers: boolean;
  themeType: ThemeTypes;
  wrapLines: boolean;
};

const defaultFontFamily = 'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';
const defaultFontFamilyOption: SettingOption<DiffFontFamily> = {
  value: defaultFontFamily,
  label: "System mono",
  description: "ui-monospace, SF Mono, Menlo",
};
const defaultFontSize: DiffFontSize = "14px";
const defaultLineHeight: DiffLineHeight = "25px";
const contextExpansionLineCount = 10;
const diffCollapsedContextThreshold = 1;
const diffVirtualizationHunkLineCount = 128;
const iconTooltipDelayMs = 220;
const handoffMessageDurationMs = 2200;
const appSettingsStorageKey = "skeptic:appSettings:v1";

const themeOptions: SettingOption<ThemeTypes>[] = [
  { value: "system", label: "Auto", description: "Match the system color mode" },
  { value: "light", label: "Light", description: "Use the light interface" },
  { value: "dark", label: "Dark", description: "Use the dark interface" },
];

const diffSyntaxThemes = {
  pierre: { dark: "pierre-dark", light: "pierre-light" },
  "pierre-soft": { dark: "pierre-dark-soft", light: "pierre-light-soft" },
  github: { dark: "github-dark", light: "github-light" },
  "github-default": { dark: "github-dark-default", light: "github-light-default" },
  "github-high-contrast": { dark: "github-dark-high-contrast", light: "github-light-high-contrast" },
  "vs-code": { dark: "dark-plus", light: "light-plus" },
  one: { dark: "one-dark-pro", light: "one-light" },
  catppuccin: { dark: "catppuccin-mocha", light: "catppuccin-latte" },
  "gruvbox-soft": { dark: "gruvbox-dark-soft", light: "gruvbox-light-soft" },
  solarized: { dark: "solarized-dark", light: "solarized-light" },
  vitesse: { dark: "vitesse-dark", light: "vitesse-light" },
  "rose-pine": { dark: "rose-pine-moon", light: "rose-pine-dawn" },
  ayu: { dark: "ayu-dark", light: "ayu-light" },
  everforest: { dark: "everforest-dark", light: "everforest-light" },
  kanagawa: { dark: "kanagawa-wave", light: "kanagawa-lotus" },
} satisfies Record<string, DiffSyntaxThemePair>;

type DiffSyntaxTheme = keyof typeof diffSyntaxThemes;

const diffSyntaxThemeOptions: SettingOption<DiffSyntaxTheme>[] = [
  { value: "pierre", label: "Pierre" },
  { value: "pierre-soft", label: "Pierre Soft" },
  { value: "github", label: "GitHub" },
  { value: "github-default", label: "GitHub Default" },
  { value: "github-high-contrast", label: "GitHub High Contrast" },
  { value: "vs-code", label: "VS Code" },
  { value: "one", label: "One" },
  { value: "catppuccin", label: "Catppuccin" },
  { value: "gruvbox-soft", label: "Gruvbox Soft" },
  { value: "solarized", label: "Solarized" },
  { value: "vitesse", label: "Vitesse" },
  { value: "rose-pine", label: "Rose Pine" },
  { value: "ayu", label: "Ayu" },
  { value: "everforest", label: "Everforest" },
  { value: "kanagawa", label: "Kanagawa" },
];

const defaultAppSettings: AppSettings = {
  diffFontFamily: defaultFontFamily,
  diffFontSize: defaultFontSize,
  diffIndicators: "bars",
  diffLineHeight: defaultLineHeight,
  diffStyle: "unified",
  diffSyntaxTheme: "pierre",
  expandUnchanged: false,
  flattenEmptyDirectories: true,
  hideJavaImports: false,
  ignoreWhitespace: false,
  lineDiffType: "word-alt",
  showBackgrounds: true,
  showLineNumbers: true,
  themeType: "system",
  wrapLines: false,
};

const lineDiffOptions: SettingOption<LineDiffTypes>[] = [
  { value: "word-alt", label: "Word-Alt", description: "Highlight entire words with enhanced grouping" },
  { value: "word", label: "Word", description: "Highlight changed words within lines" },
  { value: "char", label: "Character", description: "Highlight individual character changes" },
  { value: "none", label: "None", description: "Show line-level changes only" },
];

const fontSizeOptions: SettingOption<DiffFontSize>[] = [
  { value: "12px", label: "12px" },
  { value: "13px", label: "13px" },
  { value: "14px", label: "14px" },
  { value: "15px", label: "15px" },
  { value: "16px", label: "16px" },
];

const lineHeightOptions: SettingOption<DiffLineHeight>[] = [
  { value: "18px", label: "18px" },
  { value: "20px", label: "20px" },
  { value: "22px", label: "22px" },
  { value: "24px", label: "24px" },
  { value: defaultLineHeight, label: "25px", description: "Default" },
  { value: "26px", label: "26px" },
  { value: "28px", label: "28px" },
];

const defaultFilePaneWidth = 360;
const minFilePaneWidth = 260;
const maxFilePaneWidth = 560;

function App() {
  const [initialSettings] = useState(readInitialAppSettings);
  const [windowMode, setWindowMode] = useState<SkepticWindowMode | null>(null);
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [commits, setCommits] = useState<CommitSummary[]>([]);
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<CommitDetails | null>(null);
  const [selectedFile, setSelectedFile] = useState<ChangedFile | null>(null);
  const [diff, setDiff] = useState<DiffPayload | null>(null);
  const [reviewLoading, setReviewLoading] = useState(true);
  const [draftComment, setDraftComment] = useState<DraftComment | null>(null);
  const [handoffMessage, setHandoffMessage] = useState<string | null>(null);
  const [chatPickerOpen, setChatPickerOpen] = useState(false);
  const [copiedTopbarTarget, setCopiedTopbarTarget] = useState<TopbarCopyTarget | null>(null);
  const [codexThreads, setCodexThreads] = useState<CodexThreadSummary[]>([]);
  const [codexThreadsLoading, setCodexThreadsLoading] = useState(false);
  const [codexThreadsError, setCodexThreadsError] = useState<string | null>(null);
  const [commitStackRefreshing, setCommitStackRefreshing] = useState(false);
  const [openingThreadId, setOpeningThreadId] = useState<string | null>(null);
  const [diffStyle, setDiffStyle] = useState<DiffStyle>(initialSettings.diffStyle);
  const [diffIndicators, setDiffIndicators] = useState<DiffIndicators>(initialSettings.diffIndicators);
  const [hideJavaImports, setHideJavaImports] = useState(initialSettings.hideJavaImports);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(initialSettings.ignoreWhitespace);
  const [lineDiffType, setLineDiffType] = useState<LineDiffTypes>(initialSettings.lineDiffType);
  const [themeType, setThemeType] = useState<ThemeTypes>(initialSettings.themeType);
  const [diffSyntaxTheme, setDiffSyntaxTheme] = useState<DiffSyntaxTheme>(initialSettings.diffSyntaxTheme);
  const [availableFontFamilies, setAvailableFontFamilies] = useState<SettingOption<DiffFontFamily>[]>([defaultFontFamilyOption]);
  const [diffFontFamily, setDiffFontFamily] = useState<DiffFontFamily>(initialSettings.diffFontFamily);
  const [diffFontSize, setDiffFontSize] = useState<DiffFontSize>(initialSettings.diffFontSize);
  const [diffLineHeight, setDiffLineHeight] = useState<DiffLineHeight>(initialSettings.diffLineHeight);
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [bulkCollapsePhase, setBulkCollapsePhase] = useState<BulkCollapsePhase>("collapsing");
  const [hunkReviews, setHunkReviews] = useState<Record<string, HunkReviewState>>({});
  const [wrapLines, setWrapLines] = useState(initialSettings.wrapLines);
  const [expandUnchanged, setExpandUnchanged] = useState(initialSettings.expandUnchanged);
  const [showBackgrounds, setShowBackgrounds] = useState(initialSettings.showBackgrounds);
  const [showLineNumbers, setShowLineNumbers] = useState(initialSettings.showLineNumbers);
  const [filePaneWidth, setFilePaneWidth] = useState(readInitialFilePaneWidth);
  const [flattenEmptyDirectories, setFlattenEmptyDirectories] = useState(initialSettings.flattenEmptyDirectories);
  const [error, setError] = useState<string | null>(null);
  const chatPickerRef = useRef<HTMLDivElement>(null);
  const commitListRef = useRef<HTMLDivElement>(null);
  const selectedCommitShaRef = useRef<string | null>(null);
  const handoffMessageTimerRef = useRef<number | null>(null);
  const commitLoadVersionRef = useRef(0);
  const fileReviewVersionRef = useRef(new Map<string, number>());
  const appTheme = useResolvedTheme(themeType);
  const selectedCommitSummary = useMemo(
    () => commits.find((commit) => commit.sha === selectedCommitSha) ?? null,
    [commits, selectedCommitSha],
  );
  const activeCommit = selectedCommit?.sha === selectedCommitSha ? selectedCommit : null;
  const activeDiff = diff?.sha === selectedCommitSha ? diff : null;

  async function refresh() {
    const [nextSession, nextCommits] = await Promise.all([
      window.skeptic.getSession(),
      window.skeptic.getCommits(),
    ]);
    setSession(nextSession);
    setCommits(nextCommits);
    if (!selectedCommitSha && nextCommits.length > 0) {
      await selectCommit(nextCommits[0].sha);
    }
  }

  async function refreshCommitStack() {
    if (commitStackRefreshing) return;
    setCommitStackRefreshing(true);
    setDraftComment(null);
    try {
      const [nextSession, nextCommits] = await Promise.all([
        window.skeptic.getSession(),
        window.skeptic.getCommits(),
      ]);
      setSession(nextSession);
      setCommits(nextCommits);

      const currentSha = selectedCommitShaRef.current ?? selectedCommitSha;
      const nextSelectedSha = currentSha && nextCommits.some((commit) => commit.sha === currentSha)
        ? currentSha
        : nextCommits[0]?.sha ?? null;

      if (nextSelectedSha) {
        await selectCommit(nextSelectedSha);
        return;
      }

      selectedCommitShaRef.current = null;
      setSelectedCommitSha(null);
      setSelectedCommit(null);
      setSelectedFile(null);
      setDiff(null);
      setHunkReviews({});
    } catch (unknownError) {
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setCommitStackRefreshing(false);
    }
  }

  function diffLoadOptions(overrides: Partial<{ hideJavaImports: boolean; ignoreWhitespace: boolean }> = {}) {
    return {
      hideJavaImports,
      ignoreWhitespace,
      ...overrides,
    };
  }

  async function selectCommit(sha: string) {
    const loadVersion = commitLoadVersionRef.current + 1;
    commitLoadVersionRef.current = loadVersion;
    selectedCommitShaRef.current = sha;
    setSelectedCommitSha(sha);
    setReviewLoading(true);
    setDraftComment(null);
    try {
      const [commit, nextDiff] = await Promise.all([
        window.skeptic.getCommit(sha, diffLoadOptions()),
        window.skeptic.getDiff(sha, null, diffLoadOptions()),
      ]);
      if (commitLoadVersionRef.current !== loadVersion) return;
      setSelectedCommit(commit);
      setSelectedFile(firstTreeFile(commit.files));
      setDiff(nextDiff);
      setHunkReviewsFromDiff(nextDiff);
    } catch (unknownError) {
      if (commitLoadVersionRef.current === loadVersion) {
        setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
      }
    } finally {
      if (commitLoadVersionRef.current === loadVersion) {
        setReviewLoading(false);
      }
    }
  }

  function selectCommitByOffset(offset: number) {
    if (commits.length === 0) return;
    const currentSelectedSha = selectedCommitShaRef.current ?? selectedCommitSha;
    const selectedIndex = commits.findIndex((commit) => commit.sha === currentSelectedSha);
    const currentIndex = selectedIndex === -1 ? 0 : selectedIndex;
    const nextIndex = clamp(currentIndex + offset, 0, commits.length - 1);
    if (nextIndex === currentIndex && selectedIndex !== -1) return;
    void selectCommit(commits[nextIndex].sha);
  }

  function selectCommitAtIndex(index: number) {
    const commit = commits[index];
    if (!commit || commit.sha === (selectedCommitShaRef.current ?? selectedCommitSha)) return;
    void selectCommit(commit.sha);
  }

  function handleCommitListKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selectCommitByOffset(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      selectCommitByOffset(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectCommitAtIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      selectCommitAtIndex(commits.length - 1);
    }
  }

  async function selectFile(file: ChangedFile) {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    setSelectedFile(file);
    if (draftComment?.path === file.path) return;
    setDraftComment(null);
  }

  async function toggleCommit() {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    const commitSha = selectedCommit.sha;
    const nextReviewed = !selectedCommit.reviewed;
    const reviewedDelta = nextReviewed ? 1 : -1;
    setSelectedCommit({ ...selectedCommit, reviewed: nextReviewed });
    setCommits((current) => current.map((commit) => (
      commit.sha === commitSha ? { ...commit, reviewed: nextReviewed } : commit
    )));
    setSession((current) => current ? {
      ...current,
      reviewedCommitCount: Math.max(0, Math.min(current.commitCount, current.reviewedCommitCount + reviewedDelta)),
    } : current);
    try {
      await window.skeptic.setCommitReviewed(commitSha, selectedCommit.patchId, nextReviewed);
    } catch (unknownError) {
      if (selectedCommitShaRef.current === commitSha) {
        setSelectedCommit(selectedCommit);
      }
      setCommits((current) => current.map((commit) => (
        commit.sha === commitSha ? { ...commit, reviewed: selectedCommit.reviewed } : commit
      )));
      setSession((current) => current ? {
        ...current,
        reviewedCommitCount: Math.max(0, Math.min(current.commitCount, current.reviewedCommitCount - reviewedDelta)),
      } : current);
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    }
  }

  async function toggleTopVisibleFileViewed() {
    if (!activeCommit) return;
    const file = topVisibleDiffFile(activeCommit.files);
    if (!file) return;
    await setFileViewed(file.path, !file.reviewed);
  }

  async function setFileViewed(path: string, reviewed: boolean) {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    const commitSha = selectedCommit.sha;
    const reviewKey = fileCollapseKey(commitSha, path);
    const previousReviewed = selectedCommit.files.find((file) => file.path === path)?.reviewed ?? !reviewed;
    const previousCollapsed = collapsedFiles[reviewKey] ?? previousReviewed;
    const reviewVersion = (fileReviewVersionRef.current.get(reviewKey) ?? 0) + 1;
    fileReviewVersionRef.current.set(reviewKey, reviewVersion);
    setSelectedCommit((current) => updateCommitFileReviewed(current, commitSha, path, reviewed));
    setSelectedFile((current) => current?.path === path ? { ...current, reviewed } : current);
    setCollapsedFiles((current) => ({ ...current, [fileCollapseKey(commitSha, path)]: reviewed }));
    setBulkCollapsePhase(reviewed ? "expanding" : "collapsing");
    try {
      await window.skeptic.setFileReviewed(commitSha, path, reviewed);
      const [updatedCommit, updatedCommits, updatedSession] = await Promise.all([
        window.skeptic.getCommit(commitSha, diffLoadOptions()),
        window.skeptic.getCommits(),
        window.skeptic.getSession(),
      ]);
      if (fileReviewVersionRef.current.get(reviewKey) !== reviewVersion) return;
      if (selectedCommitShaRef.current === commitSha) {
        setSelectedCommit(updatedCommit);
        setSelectedFile(updatedCommit.files.find((file) => file.path === path) ?? firstTreeFile(updatedCommit.files));
      }
      setCommits(updatedCommits);
      setSession(updatedSession);
    } catch (unknownError) {
      if (fileReviewVersionRef.current.get(reviewKey) === reviewVersion) {
        setSelectedCommit((current) => updateCommitFileReviewed(current, commitSha, path, previousReviewed));
        setSelectedFile((current) => current?.path === path ? { ...current, reviewed: previousReviewed } : current);
        setCollapsedFiles((current) => ({ ...current, [reviewKey]: previousCollapsed }));
      }
      setError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    }
  }

  function toggleFileCollapse() {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    const files = selectedCommit.files;
    const collapsed = (file: ChangedFile) => isFileCollapsed(selectedCommit.sha, file, collapsedFiles);
    const control = fileCollapseControlState(selectedCommit.sha, files, collapsedFiles, bulkCollapsePhase);

    if (control.action === "collapse") {
      const expandedViewedFiles = files.filter((file) => file.reviewed && !collapsed(file));
      const targets = expandedViewedFiles.length > 0 ? expandedViewedFiles : files;
      setCollapsedFiles((current) => setCollapsedForFiles(selectedCommit.sha, current, targets, true));
      setBulkCollapsePhase(expandedViewedFiles.length > 0 ? "collapsing" : "expanding");
      return;
    }

    const collapsedUnviewedFiles = files.filter((file) => !file.reviewed && collapsed(file));
    const targets = collapsedUnviewedFiles.length > 0 ? collapsedUnviewedFiles : files;
    setCollapsedFiles((current) => setCollapsedForFiles(selectedCommit.sha, current, targets, false));
    setBulkCollapsePhase(collapsedUnviewedFiles.length > 0 ? "expanding" : "collapsing");
  }

  function setSingleFileCollapsed(path: string, collapsed: boolean) {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    setCollapsedFiles((current) => ({ ...current, [fileCollapseKey(selectedCommit.sha, path)]: collapsed }));
    setBulkCollapsePhase(collapsed ? "expanding" : "collapsing");
  }

  async function setHunkAccepted(path: string, hunkIndex: number, accepted: boolean) {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    const key = hunkReviewKey(selectedCommit.sha, path, hunkIndex);
    setHunkReviews((current) => {
      if (accepted) return { ...current, [key]: "accepted" };
      const { [key]: _removed, ...next } = current;
      return next;
    });
    await window.skeptic.setHunkAccepted(selectedCommit.sha, path, hunkIndex, accepted);
  }

  async function resetHunkReviews() {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) return;
    const prefix = hunkReviewPrefix(selectedCommit.sha);
    const acceptedKeys = Object.keys(hunkReviews).filter((key) => key.startsWith(prefix));
    setHunkReviews((current) => {
      const next: Record<string, HunkReviewState> = {};
      for (const [key, value] of Object.entries(current)) {
        if (!key.startsWith(prefix)) next[key] = value;
      }
      return next;
    });
    await Promise.all(acceptedKeys.map((key) => {
      const { path, hunkIndex } = parseHunkReviewKey(selectedCommit.sha, key);
      return window.skeptic.setHunkAccepted(selectedCommit.sha, path, hunkIndex, false);
    }));
  }

  async function refreshCommitReviewState(commitSha: string, selectedPath: string | null) {
    const [updatedCommit, updatedDiff, updatedCommits, updatedSession] = await Promise.all([
      window.skeptic.getCommit(commitSha, diffLoadOptions()),
      window.skeptic.getDiff(commitSha, null, diffLoadOptions()),
      window.skeptic.getCommits(),
      window.skeptic.getSession(),
    ]);
    if (selectedCommitShaRef.current === commitSha) {
      setSelectedCommit(updatedCommit);
      if (selectedPath) {
        setSelectedFile(updatedCommit.files.find((file) => file.path === selectedPath) ?? firstTreeFile(updatedCommit.files));
      }
      setDiff(updatedDiff);
      setHunkReviewsFromDiff(updatedDiff);
    }
    setCommits(updatedCommits);
    setSession(updatedSession);
  }

  async function rejectHunk(action: HunkActionAnnotation) {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current || action.rejected) return;
    const commitSha = selectedCommit.sha;
    await setHunkAccepted(action.path, action.hunkIndex, false);
    const comment = await window.skeptic.createComment({
      commitSha,
      path: action.path,
      side: action.side,
      lineStart: action.lineStart,
      lineEnd: action.lineEnd,
      body: "Remove this change.",
      context: {
        hunkIndex: action.hunkIndex,
        kind: "reject-hunk",
        selectedText: action.selectedText,
      },
    });
    applyCreatedComment(comment);
  }

  async function toggleIgnoreWhitespace() {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) {
      setIgnoreWhitespace((current) => !current);
      return;
    }

    const nextIgnoreWhitespace = !ignoreWhitespace;
    const commitSha = selectedCommit.sha;
    setIgnoreWhitespace(nextIgnoreWhitespace);
    setDraftComment(null);
    await resetHunkReviews();
    const [nextCommit, nextDiff] = await Promise.all([
      window.skeptic.getCommit(commitSha, diffLoadOptions({ ignoreWhitespace: nextIgnoreWhitespace })),
      window.skeptic.getDiff(commitSha, null, diffLoadOptions({ ignoreWhitespace: nextIgnoreWhitespace })),
    ]);
    if (selectedCommitShaRef.current !== commitSha) return;
    setSelectedCommit(nextCommit);
    setSelectedFile((current) => current ? nextCommit.files.find((file) => file.path === current.path) ?? firstTreeFile(nextCommit.files) : firstTreeFile(nextCommit.files));
    setDiff(nextDiff);
    setHunkReviewsFromDiff(nextDiff);
  }

  async function toggleHideJavaImports() {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current) {
      setHideJavaImports((current) => !current);
      return;
    }

    const nextHideJavaImports = !hideJavaImports;
    const commitSha = selectedCommit.sha;
    setHideJavaImports(nextHideJavaImports);
    setDraftComment(null);
    await resetHunkReviews();
    const [nextCommit, nextDiff] = await Promise.all([
      window.skeptic.getCommit(commitSha, diffLoadOptions({ hideJavaImports: nextHideJavaImports })),
      window.skeptic.getDiff(commitSha, null, diffLoadOptions({ hideJavaImports: nextHideJavaImports })),
    ]);
    if (selectedCommitShaRef.current !== commitSha) return;
    setSelectedCommit(nextCommit);
    setSelectedFile((current) => current ? nextCommit.files.find((file) => file.path === current.path) ?? firstTreeFile(nextCommit.files) : firstTreeFile(nextCommit.files));
    setDiff(nextDiff);
    setHunkReviewsFromDiff(nextDiff);
  }

  async function saveComment(body: string) {
    if (!selectedCommit || selectedCommit.sha !== selectedCommitShaRef.current || !draftComment || body.trim() === "") return;
    const commitSha = selectedCommit.sha;
    const draftPath = draftComment.path;
    const comment = await window.skeptic.createComment({
      commitSha,
      path: draftPath,
      side: draftComment.side,
      lineStart: draftComment.lineStart,
      lineEnd: draftComment.lineEnd,
      body: body.trim(),
      context: { selectedText: draftComment.text },
    });
    if (selectedCommitShaRef.current === commitSha) setDraftComment(null);
    applyCreatedComment(comment);
  }

  async function updateComment(comment: ReviewComment, body: string) {
    const nextBody = body.trim();
    if (nextBody === "" || comment.commitSha !== selectedCommitShaRef.current) return;
    const updatedComment = await window.skeptic.updateComment({ id: comment.id, body: nextBody });
    if (selectedCommitShaRef.current !== comment.commitSha) return;
    setDiff((current) => {
      if (!current || current.sha !== updatedComment.commitSha) return current;
      return {
        ...current,
        comments: current.comments.map((currentComment) => (
          currentComment.id === updatedComment.id ? updatedComment : currentComment
        )),
      };
    });
  }

  async function deleteComment(comment: ReviewComment) {
    if (comment.commitSha !== selectedCommitShaRef.current) return;
    await window.skeptic.deleteComment(comment.id);
    setDiff((current) => {
      if (!current || current.sha !== comment.commitSha) return current;
      return { ...current, comments: current.comments.filter((currentComment) => currentComment.id !== comment.id) };
    });
    updateCommentCounts(comment.commitSha, comment.path, -1);
  }

  function applyCreatedComment(comment: ReviewComment) {
    setDiff((current) => {
      if (!current || current.sha !== comment.commitSha) return current;
      return { ...current, comments: [...current.comments, comment] };
    });
    updateCommentCounts(comment.commitSha, comment.path, 1);
  }

  function updateCommentCounts(commitSha: string, path: string, delta: number) {
    setCommits((current) => current.map((commit) => (
      commit.sha === commitSha ? { ...commit, commentCount: addCommentCountDelta(commit.commentCount, delta) } : commit
    )));
    setSelectedCommit((current) => {
      if (!current || current.sha !== commitSha) return current;
      return {
        ...current,
        commentCount: addCommentCountDelta(current.commentCount, delta),
        files: current.files.map((file) => (
          file.path === path ? { ...file, commentCount: addCommentCountDelta(file.commentCount, delta) } : file
        )),
      };
    });
    setSelectedFile((current) => (
      current?.path === path ? { ...current, commentCount: addCommentCountDelta(current.commentCount, delta) } : current
    ));
  }

  function setHunkReviewsFromDiff(nextDiff: DiffPayload) {
    setHunkReviews((current) => {
      const prefix = hunkReviewPrefix(nextDiff.sha);
      const next: Record<string, HunkReviewState> = {};
      for (const [key, value] of Object.entries(current)) {
        if (!key.startsWith(prefix)) next[key] = value;
      }
      for (const review of nextDiff.hunkReviews) {
        if (review.accepted) next[hunkReviewKey(nextDiff.sha, review.path, review.hunkIndex)] = "accepted";
      }
      return next;
    });
  }

  async function copyCodexHandoff() {
    const handoff = await window.skeptic.copyCodexHandoff({
      commitShas: commits.map((commit) => commit.sha),
    });
    if (handoffMessageTimerRef.current !== null) {
      window.clearTimeout(handoffMessageTimerRef.current);
      handoffMessageTimerRef.current = null;
    }
    setHandoffMessage(
      handoff.commentCount === 0
        ? "No comments to copy"
        : `${handoff.commentCount} ${handoff.commentCount === 1 ? "comment" : "comments"} copied`,
    );
    handoffMessageTimerRef.current = window.setTimeout(() => {
      handoffMessageTimerRef.current = null;
      setHandoffMessage(null);
    }, handoffMessageDurationMs);
  }

  async function copyTopbarValue(target: TopbarCopyTarget) {
    if (!session) return;
    await window.skeptic.copyText(target === "branch" ? session.branch : session.worktree);
    setCopiedTopbarTarget(target);
    window.setTimeout(() => {
      setCopiedTopbarTarget((current) => current === target ? null : current);
    }, 1200);
  }

  async function loadCodexThreads() {
    setCodexThreadsLoading(true);
    setCodexThreadsError(null);
    try {
      setCodexThreads(await window.skeptic.listCodexThreads());
    } catch (unknownError) {
      setCodexThreadsError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setCodexThreadsLoading(false);
    }
  }

  async function openChatPicker() {
    setChatPickerOpen(true);
    await loadCodexThreads();
  }

  async function openCodexThreadWindow(thread: CodexThreadSummary) {
    setOpeningThreadId(thread.id);
    setCodexThreadsError(null);
    try {
      await window.skeptic.openCodexThreadWindow(thread);
      setChatPickerOpen(false);
    } catch (unknownError) {
      setCodexThreadsError(unknownError instanceof Error ? unknownError.message : String(unknownError));
    } finally {
      setOpeningThreadId(null);
    }
  }

  function resizeFilePaneFromPointer(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = filePaneWidth;

    function onPointerMove(moveEvent: PointerEvent) {
      const nextWidth = clamp(startWidth + moveEvent.clientX - startX, minFilePaneWidth, maxFilePaneWidth);
      setFilePaneWidth(nextWidth);
      window.localStorage.setItem("skeptic:filePaneWidth", String(nextWidth));
    }

    function onPointerUp() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp, { once: true });
  }

  useEffect(() => {
    window.skeptic.getWindowMode()
      .then(setWindowMode)
      .catch((unknownError: unknown) => setError(String(unknownError)));
  }, []);

  useEffect(() => {
    if (windowMode !== "review") return;
    setReviewLoading(true);
    refresh()
      .catch((unknownError: unknown) => setError(String(unknownError)))
      .finally(() => setReviewLoading(false));
  }, [windowMode]);

  useEffect(() => () => {
    if (handoffMessageTimerRef.current !== null) {
      window.clearTimeout(handoffMessageTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (windowMode !== "review") return;
    installedMonospaceFontOptions()
      .then((options) => {
        const nextOptions = withDefaultFontFamilyOption(options);
        setAvailableFontFamilies(nextOptions);
        setDiffFontFamily((current) => nextOptions.some((option) => option.value === current) ? current : defaultFontFamily);
      })
      .catch(() => {
        setAvailableFontFamilies([defaultFontFamilyOption]);
      });
  }, [windowMode]);

  useEffect(() => {
    writeAppSettings({
      diffFontFamily,
      diffFontSize,
      diffIndicators,
      diffLineHeight,
      diffStyle,
      diffSyntaxTheme,
      expandUnchanged,
      flattenEmptyDirectories,
      hideJavaImports,
      ignoreWhitespace,
      lineDiffType,
      showBackgrounds,
      showLineNumbers,
      themeType,
      wrapLines,
    });
  }, [
    diffFontFamily,
    diffFontSize,
    diffIndicators,
    diffLineHeight,
    diffStyle,
    diffSyntaxTheme,
    expandUnchanged,
    flattenEmptyDirectories,
    hideJavaImports,
    ignoreWhitespace,
    lineDiffType,
    showBackgrounds,
    showLineNumbers,
    themeType,
    wrapLines,
  ]);

  useEffect(() => {
    if (windowMode !== "picker") return;
    loadCodexThreads().catch((unknownError: unknown) => setError(String(unknownError)));
  }, [windowMode]);

  useEffect(() => {
    if (!chatPickerOpen) return;

    function closeChatPickerOnOutsideClick(event: MouseEvent) {
      if (event.target instanceof Node && !chatPickerRef.current?.contains(event.target)) {
        setChatPickerOpen(false);
      }
    }

    function closeChatPickerOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setChatPickerOpen(false);
    }

    document.addEventListener("mousedown", closeChatPickerOnOutsideClick);
    document.addEventListener("keydown", closeChatPickerOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeChatPickerOnOutsideClick);
      document.removeEventListener("keydown", closeChatPickerOnEscape);
    };
  }, [chatPickerOpen]);

  useEffect(() => window.skeptic.onOpenChatPicker(() => {
    if (windowMode === "review") void openChatPicker();
  }), [windowMode]);

  useEffect(() => {
    if (windowMode !== "review") return;

    function handleReviewKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (chatPickerOpen) return;
      if (shouldIgnoreReviewShortcut(event.target)) return;

      switch (event.key.toLowerCase()) {
        case "j":
          event.preventDefault();
          selectCommitByOffset(1);
          break;
        case "k":
          event.preventDefault();
          selectCommitByOffset(-1);
          break;
        case "c":
          event.preventDefault();
          void toggleCommit();
          break;
        case "v":
          event.preventDefault();
          void toggleTopVisibleFileViewed();
          break;
      }
    }

    document.addEventListener("keydown", handleReviewKeyDown);
    return () => document.removeEventListener("keydown", handleReviewKeyDown);
  }, [activeCommit, chatPickerOpen, commits, selectedCommit, selectedCommitSha, windowMode]);

  useEffect(() => {
    document.documentElement.dataset.appTheme = appTheme;
  }, [appTheme]);

  useEffect(() => {
    if (!selectedCommitSha) return;
    const commitButton = commitListRef.current?.querySelector<HTMLButtonElement>(`[data-commit-sha="${cssEscape(selectedCommitSha)}"]`);
    commitButton?.focus({ preventScroll: true });
    commitButton?.scrollIntoView({ block: "nearest" });
  }, [selectedCommitSha]);

  if (error) return <pre className="fatal">{error}</pre>;
  if (windowMode === null) return <main className="picker-shell" />;
  if (windowMode === "picker") {
    return (
      <CodexChatWelcome
        error={codexThreadsError}
        loading={codexThreadsLoading}
        openingThreadId={openingThreadId}
        onOpenThread={openCodexThreadWindow}
        threads={codexThreads}
      />
    );
  }

  if (windowMode === "review" && reviewLoading && !session && !selectedCommit && !diff) {
    return <ReviewLoadingScreen />;
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <div className="chat-picker-host" ref={chatPickerRef}>
            <button className="topbar-button secondary-action" type="button" onClick={openChatPicker}>
              <img className="codex-logo" src={codexLogoUrl} alt="" />
              <span>Codex Chat</span>
              <IconChevronDown />
            </button>
            {chatPickerOpen && (
              <CodexChatPicker
                codexThreads={codexThreads}
                codexThreadsError={codexThreadsError}
                codexThreadsLoading={codexThreadsLoading}
                onClose={() => setChatPickerOpen(false)}
                onOpenThread={openCodexThreadWindow}
                openingThreadId={openingThreadId}
                selectedThreadId={session?.codexThreadId ?? null}
              />
            )}
          </div>
          {session ? (
              <TopbarSessionMetadata
                copiedTarget={copiedTopbarTarget}
                onClearCopiedTarget={() => setCopiedTopbarTarget(null)}
                onCopy={copyTopbarValue}
                session={session}
              />
          ) : (
            <span className="muted topbar-repo">Loading repository...</span>
          )}
        </div>
        <div className="topbar-actions">
          <span className="codex-title">
            {session?.codexThreadTitle ? [session.codexThreadProject, session.codexThreadTitle].filter(Boolean).join(" · ") : "no chat selected"}
          </span>
          {handoffMessage && <span className="handoff-message">{handoffMessage}</span>}
          <button className="topbar-button primary-action" type="button" onClick={copyCodexHandoff}>
            <IconCopy />
            <span>Copy for Codex</span>
          </button>
        </div>
      </header>

      <section className="workspace" style={{ "--file-pane-width": `${filePaneWidth}px` } as CSSProperties}>
        <aside className="commit-pane">
          <div className="pane-header">
            <div>
              <h2>Commit Stack</h2>
              <span className="muted">{session ? `${session.reviewedCommitCount}/${session.commitCount} reviewed` : ""}</span>
            </div>
            <div className="pane-header-actions">
              <button className="pane-action-button" disabled={commitStackRefreshing} onClick={refreshCommitStack} type="button">
                <IconRefresh className={commitStackRefreshing ? "icon-spin" : undefined} />
                <span>{commitStackRefreshing ? "Refreshing" : "Refresh"}</span>
              </button>
            </div>
          </div>
          <div className="commit-list" onKeyDown={handleCommitListKeyDown} ref={commitListRef}>
            {commits.map((commit) => (
              <button
                className={`commit-card ${commit.reviewed ? "reviewed" : ""} ${commit.sha === selectedCommitSha ? "selected" : ""}`}
                data-commit-sha={commit.sha}
                key={commit.sha}
                onClick={() => selectCommit(commit.sha)}
                type="button"
              >
                <span className="commit-title-row">
                  <span className="commit-subject">{commit.subject}</span>
                  <span className="commit-sha">{commit.sha.slice(0, 8)}</span>
                </span>
                <span className="badge-row">
                  <span className={`badge ${commit.reviewed ? "green" : "amber"}`}>{commit.reviewed ? "reviewed" : "needs review"}</span>
                  <span className={commentBadgeClass(commit.commentCount)}>{formatCommentCount(commit.commentCount)}</span>
                </span>
              </button>
            ))}
          </div>
        </aside>

        <aside className="file-pane">
          <div className="pane-header">
            <h2>Commit</h2>
            <div className="pane-header-actions">
              <IconButton
                aria-pressed={flattenEmptyDirectories}
                label={flattenEmptyDirectories ? "Show full directory hierarchy" : "Flatten empty directories"}
                onClick={() => setFlattenEmptyDirectories((current) => !current)}
              >
                <IconFlattenDirectories />
              </IconButton>
              <label className={`viewed-toggle ${activeCommit?.reviewed ? "checked" : ""} ${!activeCommit ? "disabled" : ""}`}>
                <input
                  checked={activeCommit?.reviewed ?? false}
                  disabled={!activeCommit}
                  onChange={toggleCommit}
                  type="checkbox"
                />
                <span>Viewed</span>
              </label>
            </div>
          </div>
          <div className="file-list">
            <ReviewFileTree
              emptyMessage={activeCommit || !selectedCommitSha ? "No files in this commit." : "Loading commit..."}
              flattenEmptyDirectories={flattenEmptyDirectories}
              files={activeCommit?.files ?? []}
              key={`${activeCommit?.sha ?? selectedCommitSha ?? "empty"}:${flattenEmptyDirectories ? "flat" : "full"}`}
              onSelect={selectFile}
              selectedPath={activeCommit ? selectedFile?.path ?? null : null}
            />
          </div>
        </aside>

        <div
          aria-label="Resize commit file tree"
          className="pane-resizer"
          onPointerDown={resizeFilePaneFromPointer}
          role="separator"
          tabIndex={0}
        />

        <section className="diff-pane">
          <div className="pane-header">
            <div>
              <h2>{activeCommit?.subject ?? selectedCommitSummary?.subject ?? "Diff"}</h2>
              <span className="muted">
                {selectedCommitSha ? selectedCommitSha.slice(0, 8) : ""}
              </span>
            </div>
            <div className="diff-header-actions">
              <CodeViewControls
                bulkCollapsePhase={bulkCollapsePhase}
                collapsedFiles={collapsedFiles}
                commitSha={activeCommit?.sha ?? null}
                diffIndicators={diffIndicators}
                diffStyle={diffStyle}
                expandUnchanged={expandUnchanged}
                files={activeCommit?.files ?? []}
                hideJavaImports={hideJavaImports}
                hunkReviews={hunkReviews}
                ignoreWhitespace={ignoreWhitespace}
                lineDiffType={lineDiffType}
                diffFontFamily={diffFontFamily}
                fontFamilyOptions={availableFontFamilies}
                diffFontSize={diffFontSize}
                diffLineHeight={diffLineHeight}
                diffSyntaxTheme={diffSyntaxTheme}
                onToggleFileCollapse={toggleFileCollapse}
                onResetHunkReviews={resetHunkReviews}
                onToggleHideJavaImports={toggleHideJavaImports}
                onToggleIgnoreWhitespace={toggleIgnoreWhitespace}
                setDiffIndicators={setDiffIndicators}
                setDiffFontFamily={setDiffFontFamily}
                setDiffFontSize={setDiffFontSize}
                setDiffLineHeight={setDiffLineHeight}
                setDiffSyntaxTheme={setDiffSyntaxTheme}
                setDiffStyle={setDiffStyle}
                setExpandUnchanged={setExpandUnchanged}
                setLineDiffType={setLineDiffType}
                setShowBackgrounds={setShowBackgrounds}
                setShowLineNumbers={setShowLineNumbers}
                setThemeType={setThemeType}
                setWrapLines={setWrapLines}
                showBackgrounds={showBackgrounds}
                showLineNumbers={showLineNumbers}
                themeType={themeType}
                wrapLines={wrapLines}
              />
            </div>
          </div>

          <DiffsCodeView
            collapsedFiles={collapsedFiles}
            diff={activeDiff}
            diffIndicators={diffIndicators}
            diffStyle={diffStyle}
            draftComment={draftComment}
            expandUnchanged={expandUnchanged}
            files={activeCommit?.files ?? []}
            hunkReviews={hunkReviews}
            lineDiffType={lineDiffType}
            diffFontFamily={diffFontFamily}
            diffFontSize={diffFontSize}
            diffLineHeight={diffLineHeight}
            diffSyntaxTheme={diffSyntaxTheme}
            emptyMessage={selectedCommitSha ? "Loading commit..." : "Select a commit."}
            onCancelDraft={() => setDraftComment(null)}
            onCommentDelete={deleteComment}
            onCommentUpdate={updateComment}
            onFileCollapseChange={setSingleFileCollapsed}
            onFileViewedChange={setFileViewed}
            onHunkAcceptedChange={setHunkAccepted}
            onHunkReject={rejectHunk}
            onOpenDraft={(path, lineStart, lineEnd, side, text) => {
              setDraftComment({ lineStart, lineEnd, path, side, text });
            }}
            onSaveDraft={saveComment}
            scrollToPath={activeCommit ? selectedFile?.path ?? null : null}
            showBackgrounds={showBackgrounds}
            showLineNumbers={showLineNumbers}
            themeType={themeType}
            wrapLines={wrapLines}
          />
        </section>
      </section>
    </main>
  );
}

function TopbarSessionMetadata({
  copiedTarget,
  onClearCopiedTarget,
  onCopy,
  session,
}: {
  copiedTarget: TopbarCopyTarget | null;
  onClearCopiedTarget(): void;
  onCopy(target: TopbarCopyTarget): void;
  session: SessionSummary;
}) {
  return (
    <span className="topbar-meta" aria-label="Repository">
      <TopbarCopyField
        copied={copiedTarget === "branch"}
        label="Branch"
        onClearCopied={onClearCopiedTarget}
        onCopy={() => onCopy("branch")}
        value={session.branch}
      />
      <TopbarCopyField
        copied={copiedTarget === "worktree"}
        label="Working directory"
        onClearCopied={onClearCopiedTarget}
        onCopy={() => onCopy("worktree")}
        value={abbreviateHomePath(session.worktree, session.homeDir)}
      />
    </span>
  );
}

function TopbarCopyField({
  copied,
  label,
  onClearCopied,
  onCopy,
  value,
}: {
  copied: boolean;
  label: string;
  onClearCopied(): void;
  onCopy(): void;
  value: string;
}) {
  return (
    <span className="topbar-copy-field" onMouseLeave={onClearCopied}>
      <span className="topbar-meta-value" title={`${label}: ${value}`}>
        {value}
      </span>
      <button className="topbar-copy-button" type="button" onClick={onCopy}>
        <IconCopy />
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
    </span>
  );
}

function CodexChatPicker({
  codexThreads,
  codexThreadsError,
  codexThreadsLoading,
  onClose,
  onOpenThread,
  openingThreadId,
  selectedThreadId,
}: {
  codexThreads: CodexThreadSummary[];
  codexThreadsError: string | null;
  codexThreadsLoading: boolean;
  onClose(): void;
  onOpenThread(thread: CodexThreadSummary): void;
  openingThreadId: string | null;
  selectedThreadId: string | null;
}) {
  const pickerRef = useRef<HTMLDivElement>(null);
  const openableThreads = useMemo(() => codexThreads.filter((thread) => thread.available), [codexThreads]);
  const defaultActiveThreadId = useMemo(
    () => openableThreads.find((thread) => thread.id !== selectedThreadId)?.id ?? openableThreads[0]?.id ?? null,
    [openableThreads, selectedThreadId],
  );
  const [activeThreadId, setActiveThreadId] = useState<string | null>(defaultActiveThreadId);

  useEffect(() => {
    pickerRef.current?.focus();
  }, []);

  useEffect(() => {
    setActiveThreadId((current) => (
      current && openableThreads.some((thread) => thread.id === current) ? current : defaultActiveThreadId
    ));
  }, [defaultActiveThreadId, openableThreads]);

  function moveActiveThread(offset: number) {
    if (openableThreads.length === 0) return;
    const currentIndex = openableThreads.findIndex((thread) => thread.id === activeThreadId);
    const startIndex = currentIndex === -1 ? 0 : currentIndex;
    const nextIndex = clamp(startIndex + offset, 0, openableThreads.length - 1);
    setActiveThreadId(openableThreads[nextIndex].id);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActiveThread(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActiveThread(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveThreadId(openableThreads[0]?.id ?? null);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveThreadId(openableThreads.at(-1)?.id ?? null);
    } else if (event.key === "Enter" && event.target === event.currentTarget) {
      const activeThread = openableThreads.find((thread) => thread.id === activeThreadId);
      if (activeThread && openingThreadId === null) {
        event.preventDefault();
        onOpenThread(activeThread);
      }
    }
  }

  return (
    <div className="chat-picker" role="menu" aria-label="Codex chat" onKeyDown={handleKeyDown} ref={pickerRef} tabIndex={-1}>
      <div className="chat-picker-header">
        <strong>Recent Codex Chats</strong>
        <IconButton className="chat-picker-close" label="Close Codex chat picker" onClick={onClose}>
          <IconClose />
        </IconButton>
      </div>
      {codexThreadsLoading && codexThreads.length === 0 && <div className="chat-picker-status">Loading chats...</div>}
      {codexThreadsError && <div className="chat-picker-error">{codexThreadsError}</div>}
      {!codexThreadsLoading && !codexThreadsError && codexThreads.length === 0 && (
        <div className="chat-picker-status">No recent chats found.</div>
      )}
      {codexThreads.length > 0 && (
        <div className="chat-list">
          {codexThreads.map((thread) => (
            <button
              aria-current={thread.id === selectedThreadId ? "true" : undefined}
              className={`chat-row ${thread.id === activeThreadId ? "active" : ""} ${thread.id === selectedThreadId ? "current" : ""} ${!thread.available ? "unavailable" : ""}`}
              disabled={openingThreadId !== null || !thread.available}
              key={thread.id}
              onClick={() => onOpenThread(thread)}
              onMouseEnter={() => {
                if (thread.available) setActiveThreadId(thread.id);
              }}
              role="menuitem"
              title={!thread.available && thread.unavailableReason ? `${thread.unavailableReason}: ${thread.cwd}` : undefined}
              type="button"
            >
              <span className="chat-project">{thread.project}</span>
              <span className="chat-title">{thread.title}</span>
              <span className="chat-updated">
                {!thread.available && thread.unavailableReason
                  ? thread.unavailableReason
                  : openingThreadId === thread.id ? "Opening..." : formatUpdatedAt(thread.updatedAt)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CodexChatWelcome({
  error,
  loading,
  onOpenThread,
  openingThreadId,
  threads,
}: {
  error: string | null;
  loading: boolean;
  onOpenThread(thread: CodexThreadSummary): void;
  openingThreadId: string | null;
  threads: CodexThreadSummary[];
}) {
  return (
    <main className="picker-shell">
      <section className="picker-panel" aria-label="Codex chats">
        <header className="picker-header">
          <img className="picker-logo" src={appIconUrl} alt="" />
          <div>
            <h1>Skeptic</h1>
            <p>Choose a Codex chat</p>
          </div>
        </header>
        {loading && <div className="picker-status">Loading chats...</div>}
        {error && <div className="picker-error">{error}</div>}
        {!loading && !error && threads.length === 0 && <div className="picker-status">No recent chats found.</div>}
        <div className="picker-chat-list" role="listbox" aria-label="Codex chats">
          {threads.map((thread) => (
            <button
              className={`picker-chat-row ${!thread.available ? "unavailable" : ""}`}
              disabled={openingThreadId !== null || !thread.available}
              key={thread.id}
              onClick={() => onOpenThread(thread)}
              aria-selected="false"
              role="option"
              title={!thread.available && thread.unavailableReason ? `${thread.unavailableReason}: ${thread.cwd}` : undefined}
              type="button"
            >
              <span className="picker-chat-project">{thread.project}</span>
              <span className="picker-chat-title">{thread.title}</span>
              <span className="picker-chat-updated">
                {!thread.available && thread.unavailableReason
                  ? thread.unavailableReason
                  : openingThreadId === thread.id ? "Opening..." : formatUpdatedAt(thread.updatedAt)}
              </span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}

function ReviewLoadingScreen() {
  return (
    <main className="app-shell loading-shell">
      <div className="review-loading">
        <span className="loading-spinner" aria-hidden="true" />
        <span>Loading review...</span>
      </div>
    </main>
  );
}

function useResolvedTheme(themeType: ThemeTypes): "dark" | "light" {
  const [systemTheme, setSystemTheme] = useState<"dark" | "light">(() => (
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  ));

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const update = () => setSystemTheme(media.matches ? "dark" : "light");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  if (themeType === "system") return systemTheme;
  return themeType;
}

function readInitialAppSettings(): AppSettings {
  const stored = readStoredObject(appSettingsStorageKey);
  if (!stored) return defaultAppSettings;

  return {
    diffFontFamily: typeof stored.diffFontFamily === "string" && stored.diffFontFamily.trim() !== ""
      ? stored.diffFontFamily
      : defaultAppSettings.diffFontFamily,
    diffFontSize: settingValue(stored.diffFontSize, fontSizeOptions, defaultAppSettings.diffFontSize),
    diffIndicators: diffIndicatorValue(stored.diffIndicators, defaultAppSettings.diffIndicators),
    diffLineHeight: settingValue(stored.diffLineHeight, lineHeightOptions, defaultAppSettings.diffLineHeight),
    diffStyle: diffStyleValue(stored.diffStyle, defaultAppSettings.diffStyle),
    diffSyntaxTheme: settingValue(stored.diffSyntaxTheme, diffSyntaxThemeOptions, defaultAppSettings.diffSyntaxTheme),
    expandUnchanged: booleanValue(stored.expandUnchanged, defaultAppSettings.expandUnchanged),
    flattenEmptyDirectories: booleanValue(stored.flattenEmptyDirectories, defaultAppSettings.flattenEmptyDirectories),
    hideJavaImports: booleanValue(stored.hideJavaImports, defaultAppSettings.hideJavaImports),
    ignoreWhitespace: booleanValue(stored.ignoreWhitespace, defaultAppSettings.ignoreWhitespace),
    lineDiffType: settingValue(stored.lineDiffType, lineDiffOptions, defaultAppSettings.lineDiffType),
    showBackgrounds: booleanValue(stored.showBackgrounds, defaultAppSettings.showBackgrounds),
    showLineNumbers: booleanValue(stored.showLineNumbers, defaultAppSettings.showLineNumbers),
    themeType: settingValue(stored.themeType, themeOptions, defaultAppSettings.themeType),
    wrapLines: booleanValue(stored.wrapLines, defaultAppSettings.wrapLines),
  };
}

function writeAppSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(appSettingsStorageKey, JSON.stringify(settings));
  } catch {
    // Ignore storage failures so display controls still work in restricted contexts.
  }
}

function readStoredObject(key: string): Record<string, unknown> | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function settingValue<T extends string>(value: unknown, options: SettingOption<T>[], fallback: T): T {
  return typeof value === "string" && options.some((option) => option.value === value) ? value as T : fallback;
}

function diffStyleValue(value: unknown, fallback: DiffStyle): DiffStyle {
  return value === "unified" || value === "split" ? value : fallback;
}

function diffIndicatorValue(value: unknown, fallback: DiffIndicators): DiffIndicators {
  return value === "bars" || value === "classic" || value === "none" ? value : fallback;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function cssPixelNumber(value: string, fallback: number): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readInitialFilePaneWidth(): number {
  const stored = Number(window.localStorage.getItem("skeptic:filePaneWidth"));
  return clamp(Number.isFinite(stored) && stored > 0 ? stored : defaultFilePaneWidth, minFilePaneWidth, maxFilePaneWidth);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function installedMonospaceFontOptions(): Promise<SettingOption<DiffFontFamily>[]> {
  if (!("queryLocalFonts" in window) || typeof window.queryLocalFonts !== "function") return [];

  const fonts = await window.queryLocalFonts();
  const families = Array.from(new Set(fonts.map((font) => font.family.trim()).filter(Boolean)));
  const options = families
    .filter((family) => isMonospaceFontFamily(family))
    .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }))
    .map((family) => ({ value: quoteFontFamily(family), label: family }));
  return options;
}

function withDefaultFontFamilyOption(options: SettingOption<DiffFontFamily>[]): SettingOption<DiffFontFamily>[] {
  const withoutDuplicate = options.filter((option) => option.value !== defaultFontFamily);
  return [defaultFontFamilyOption, ...withoutDuplicate];
}

function isMonospaceFontFamily(family: string): boolean {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return false;

  context.font = `32px ${quoteFontFamily(family)}`;
  const widths = ["i", "l", "W", "m", "0", ".", "{", "}"].map((sample) => context.measureText(sample).width);
  const max = Math.max(...widths);
  const min = Math.min(...widths);
  return max > 0 && max - min < 0.5;
}

function quoteFontFamily(family: string): string {
  return `"${family.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"")}"`;
}

function CodeViewControls({
  bulkCollapsePhase,
  collapsedFiles,
  commitSha,
  diffIndicators,
  diffFontFamily,
  fontFamilyOptions,
  diffFontSize,
  diffLineHeight,
  diffStyle,
  expandUnchanged,
  files,
  hideJavaImports,
  hunkReviews,
  ignoreWhitespace,
  lineDiffType,
  diffSyntaxTheme,
  onResetHunkReviews,
  onToggleHideJavaImports,
  onToggleIgnoreWhitespace,
  onToggleFileCollapse,
  setDiffIndicators,
  setDiffFontFamily,
  setDiffFontSize,
  setDiffLineHeight,
  setDiffSyntaxTheme,
  setDiffStyle,
  setExpandUnchanged,
  setLineDiffType,
  setShowBackgrounds,
  setShowLineNumbers,
  setThemeType,
  setWrapLines,
  showBackgrounds,
  showLineNumbers,
  themeType,
  wrapLines,
}: {
  bulkCollapsePhase: BulkCollapsePhase;
  collapsedFiles: Record<string, boolean>;
  commitSha: string | null;
  diffIndicators: DiffIndicators;
  diffFontFamily: DiffFontFamily;
  fontFamilyOptions: SettingOption<DiffFontFamily>[];
  diffFontSize: DiffFontSize;
  diffLineHeight: DiffLineHeight;
  diffSyntaxTheme: DiffSyntaxTheme;
  diffStyle: DiffStyle;
  expandUnchanged: boolean;
  files: ChangedFile[];
  hideJavaImports: boolean;
  hunkReviews: Record<string, HunkReviewState>;
  ignoreWhitespace: boolean;
  lineDiffType: LineDiffTypes;
  onResetHunkReviews(): void;
  onToggleHideJavaImports(): void;
  onToggleIgnoreWhitespace(): void;
  onToggleFileCollapse(): void;
  setDiffIndicators(value: DiffIndicators): void;
  setDiffFontFamily(value: DiffFontFamily): void;
  setDiffFontSize(value: DiffFontSize): void;
  setDiffLineHeight(value: DiffLineHeight): void;
  setDiffSyntaxTheme(value: DiffSyntaxTheme): void;
  setDiffStyle(value: DiffStyle): void;
  setExpandUnchanged(value: boolean): void;
  setLineDiffType(value: LineDiffTypes): void;
  setShowBackgrounds(value: boolean): void;
  setShowLineNumbers(value: boolean): void;
  setThemeType(value: ThemeTypes): void;
  setWrapLines(value: boolean): void;
  showBackgrounds: boolean;
  showLineNumbers: boolean;
  themeType: ThemeTypes;
  wrapLines: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const nextDiffStyle = diffStyle === "split" ? "unified" : "split";
  const diffStyleTitle = diffStyle === "split" ? "Switch to unified view" : "Switch to split view";
  const javaImportsTitle = hideJavaImports ? "Show Java import changes" : "Ignore Java import changes";
  const whitespaceTitle = ignoreWhitespace ? "Show whitespace-only changes" : "Ignore whitespace changes";
  const wrapTitle = wrapLines ? "Disable line wrap" : "Enable line wrap";
  const fileCollapseControl = fileCollapseControlState(commitSha, files, collapsedFiles, bulkCollapsePhase);
  const hasHunkReviews = commitSha ? Object.keys(hunkReviews).some((key) => key.startsWith(hunkReviewPrefix(commitSha))) : false;

  useEffect(() => {
    if (!menuOpen) return;

    function closeConfigOnOutsideClick(event: PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    }

    function closeConfigOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }

    document.addEventListener("pointerdown", closeConfigOnOutsideClick);
    document.addEventListener("keydown", closeConfigOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeConfigOnOutsideClick);
      document.removeEventListener("keydown", closeConfigOnEscape);
    };
  }, [menuOpen]);

  useEffect(() => window.skeptic.onOpenSettings(() => setMenuOpen(true)), []);

  return (
    <div className="diff-controls" aria-label="Diff display controls">
      <IconButton label={diffStyleTitle} onClick={() => setDiffStyle(nextDiffStyle)}>
        {diffStyle === "split" ? <IconDiffSplit /> : <IconDiffUnified />}
      </IconButton>
      <IconButton disabled={!commitSha} label={whitespaceTitle} aria-pressed={ignoreWhitespace} onClick={onToggleIgnoreWhitespace}>
        <IconWhitespace />
      </IconButton>
      <IconButton label={wrapTitle} aria-pressed={wrapLines} onClick={() => setWrapLines(!wrapLines)}>
        <IconWordWrap />
      </IconButton>
      <IconButton disabled={!commitSha} label={javaImportsTitle} aria-pressed={hideJavaImports} onClick={onToggleHideJavaImports}>
        <IconJavaImports />
      </IconButton>
      <IconButton disabled={!commitSha || files.length === 0} label={fileCollapseControl.title} onClick={onToggleFileCollapse}>
        {fileCollapseControl.action === "collapse" ? <IconCollapseAll /> : <IconExpandAll />}
      </IconButton>
      {hasHunkReviews && (
        <IconButton label="Reset accepted hunks" onClick={onResetHunkReviews}>
          <IconUndo />
        </IconButton>
      )}
      <div className="config-menu-host" ref={menuRef}>
        <IconButton label="Diff settings" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
          <IconGear />
        </IconButton>
        {menuOpen && (
          <div className="config-panel" role="menu" aria-label="Diff settings" onKeyDown={(event) => {
            if (event.key === "Escape") setMenuOpen(false);
          }}>
            <SettingSwitch label="Backgrounds" checked={showBackgrounds} onChange={setShowBackgrounds} />
            <SettingSwitch label="Line numbers" checked={showLineNumbers} onChange={setShowLineNumbers} />
            <SettingSwitch label="Unchanged context" checked={expandUnchanged} onChange={setExpandUnchanged} />
            <div className="setting-row setting-row-group" role="menuitem">
              <span>Indicator style</span>
              <div className="icon-group" role="group" aria-label="Indicator style">
                <IconChoice label="bars" selected={diffIndicators === "bars"} onClick={() => setDiffIndicators("bars")}>
                  <IconCodeStyleBars />
                </IconChoice>
                <IconChoice label="classic" selected={diffIndicators === "classic"} onClick={() => setDiffIndicators("classic")}>
                  <IconSymbolDiffstat />
                </IconChoice>
                <IconChoice label="none" selected={diffIndicators === "none"} onClick={() => setDiffIndicators("none")}>
                  <IconEyeSlash />
                </IconChoice>
              </div>
            </div>
            <div className="config-divider" />
            <SettingDropdown
              label="Appearance"
              onChange={setThemeType}
              options={themeOptions}
              value={themeType}
            />
            <SettingDropdown
              label="Code theme"
              onChange={setDiffSyntaxTheme}
              options={diffSyntaxThemeOptions}
              value={diffSyntaxTheme}
            />
            <SettingDropdown
              label="Line diff"
              onChange={setLineDiffType}
              options={lineDiffOptions}
              value={lineDiffType}
            />
            <div className="config-divider" />
            <SettingDropdown
              label="Font"
              onChange={setDiffFontFamily}
              options={fontFamilyOptions}
              value={diffFontFamily}
            />
            <SettingDropdown
              label="Font size"
              onChange={setDiffFontSize}
              options={fontSizeOptions}
              value={diffFontSize}
            />
            <SettingDropdown
              label="Line height"
              onChange={setDiffLineHeight}
              options={lineHeightOptions}
              value={diffLineHeight}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function SettingDropdown<T extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange(value: T): void;
  options: SettingOption<T>[];
  value: T;
}) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const selectedOption = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;

    function closeDropdownOnOutsideClick(event: PointerEvent) {
      if (event.target instanceof Node && !dropdownRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }

    function closeDropdownOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("pointerdown", closeDropdownOnOutsideClick);
    document.addEventListener("keydown", closeDropdownOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeDropdownOnOutsideClick);
      document.removeEventListener("keydown", closeDropdownOnEscape);
    };
  }, [open]);

  return (
    <div className="setting-row setting-row-dropdown" role="menuitem">
      <span>{label}</span>
      <div className="setting-dropdown" ref={dropdownRef}>
        <button
          aria-expanded={open}
          aria-haspopup="menu"
          className="setting-dropdown-trigger"
          onClick={() => setOpen(!open)}
          type="button"
        >
          <span>{selectedOption.label}</span>
          <IconChevronDown />
        </button>
        {open && (
          <div
            aria-label={`${label} options`}
            className="setting-dropdown-menu"
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
            }}
            role="menu"
          >
            {options.map((option) => (
              <button
                className={option.value === value ? "setting-dropdown-option selected" : "setting-dropdown-option"}
                key={option.value}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                role="menuitem"
                type="button"
              >
                <span className="setting-dropdown-check">{option.value === value ? <IconCheck /> : null}</span>
                <span className="setting-dropdown-copy">
                  <span className="setting-dropdown-label">{option.label}</span>
                  {option.description && <span className="setting-dropdown-description">{option.description}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SettingSwitch({ checked, label, onChange }: { checked: boolean; label: string; onChange(value: boolean): void }) {
  return (
    <label className="setting-row" role="menuitem">
      <span>{label}</span>
      <input className="switch-input" type="checkbox" checked={checked} aria-label={label} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
    </label>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "title" | "type"> & {
  label: string;
};

function IconButton({ children, className, label, onBlur, onClick, onFocus, ...props }: IconButtonProps) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipIdRef = useRef(`icon-tooltip-${Math.random().toString(36).slice(2)}`);
  const [tooltipPosition, setTooltipPosition] = useState<{ left: number; top: number } | null>(null);

  function clearTooltipTimer() {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }

  function showTooltip() {
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const left = clamp(rect.left + rect.width / 2, 112, window.innerWidth - 112);
    setTooltipPosition({ left, top: rect.bottom + 8 });
  }

  function scheduleTooltip(event: ReactPointerEvent<HTMLSpanElement>) {
    if (event.pointerType === "touch") return;
    clearTooltipTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      showTooltip();
    }, iconTooltipDelayMs);
  }

  function hideTooltip() {
    clearTooltipTimer();
    setTooltipPosition(null);
  }

  useEffect(() => clearTooltipTimer, []);

  return (
    <span className="icon-tooltip-host" onPointerEnter={scheduleTooltip} onPointerLeave={hideTooltip} ref={hostRef}>
      <button
        {...props}
        aria-describedby={tooltipPosition ? tooltipIdRef.current : undefined}
        aria-label={label}
        className={`icon-button${className ? ` ${className}` : ""}`}
        onBlur={(event) => {
          hideTooltip();
          onBlur?.(event);
        }}
        onClick={(event) => {
          hideTooltip();
          onClick?.(event);
        }}
        onFocus={(event) => {
          showTooltip();
          onFocus?.(event);
        }}
        type="button"
      >
        {children}
      </button>
      {tooltipPosition && createPortal(
        <div
          className="icon-tooltip"
          id={tooltipIdRef.current}
          role="tooltip"
          style={{ left: tooltipPosition.left, top: tooltipPosition.top }}
        >
          {label}
        </div>,
        document.body,
      )}
    </span>
  );
}

function IconChoice({ children, label, onClick, selected }: { children: ReactNode; label: string; onClick(): void; selected: boolean }) {
  return (
    <button className={selected ? "icon-choice selected" : "icon-choice"} type="button" aria-label={label} aria-pressed={selected} onClick={onClick}>
      {children}
    </button>
  );
}

function IconSvg({ children, viewBox = "0 0 16 16", ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg aria-hidden="true" focusable="false" fill="currentColor" viewBox={viewBox} {...props}>
      {children}
    </svg>
  );
}

function IconChevronDown(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M5.72 7.47a.75.75 0 0 1 1.06 0L10 10.69l3.22-3.22a.75.75 0 1 1 1.06 1.06l-3.75 3.75a.75.75 0 0 1-1.06 0L5.72 8.53a.75.75 0 0 1 0-1.06" />
    </IconSvg>
  );
}

function IconChevronRight(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M7.47 4.72a.75.75 0 0 1 1.06 0l4.75 4.75a.75.75 0 0 1 0 1.06l-4.75 4.75a.75.75 0 0 1-1.06-1.06L11.69 10 7.47 5.78a.75.75 0 0 1 0-1.06" />
    </IconSvg>
  );
}

function IconCheck(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M16.53 5.47a.75.75 0 0 1 0 1.06l-7.5 7.5a.75.75 0 0 1-1.06 0l-3.5-3.5a.75.75 0 1 1 1.06-1.06l2.97 2.97 6.97-6.97a.75.75 0 0 1 1.06 0" />
    </IconSvg>
  );
}

function IconClose(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M5.47 4.47a.75.75 0 0 1 1.06 0L10 7.94l3.47-3.47a.75.75 0 1 1 1.06 1.06L11.06 9l3.47 3.47a.75.75 0 1 1-1.06 1.06L10 10.06l-3.47 3.47a.75.75 0 0 1-1.06-1.06L8.94 9 5.47 5.53a.75.75 0 0 1 0-1.06" />
    </IconSvg>
  );
}

function IconCopy(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M7 2.75A2.25 2.25 0 0 1 9.25.5h5.5A2.25 2.25 0 0 1 17 2.75v8.5a2.25 2.25 0 0 1-2.25 2.25h-5.5A2.25 2.25 0 0 1 7 11.25zM9.25 2A.75.75 0 0 0 8.5 2.75v8.5c0 .41.34.75.75.75h5.5c.41 0 .75-.34.75-.75v-8.5a.75.75 0 0 0-.75-.75z" />
      <path d="M3 6.75A2.25 2.25 0 0 1 5.25 4.5a.75.75 0 0 1 0 1.5.75.75 0 0 0-.75.75v8.5c0 .41.34.75.75.75h5.5c.41 0 .75-.34.75-.75a.75.75 0 0 1 1.5 0 2.25 2.25 0 0 1-2.25 2.25h-5.5A2.25 2.25 0 0 1 3 15.25z" />
    </IconSvg>
  );
}

function IconRefresh(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" {...props}>
      <path d="M20 11a8.1 8.1 0 0 0-14.2-4.9L4 8" />
      <path d="M4 3v5h5" />
      <path d="M4 13a8.1 8.1 0 0 0 14.2 4.9L20 16" />
      <path d="M20 21v-5h-5" />
    </IconSvg>
  );
}

function IconSend(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M17.74 2.26a.75.75 0 0 0-.77-.18l-14 5.25a.75.75 0 0 0-.05 1.38l5.33 2.36 2.36 5.33a.75.75 0 0 0 1.38-.05l5.25-14a.75.75 0 0 0-.18-.77M9.58 10.33l4.41-4.42a.75.75 0 0 0-1.06-1.06L8.52 9.27 5.25 7.82l9.99-3.74-3.74 9.99z" />
    </IconSvg>
  );
}

function IconUndo(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M8.53 4.53a.75.75 0 0 0-1.06-1.06l-4 4a.75.75 0 0 0 0 1.06l4 4a.75.75 0 1 0 1.06-1.06L5.81 8.75H12a3.75 3.75 0 1 1 0 7.5H8a.75.75 0 0 0 0 1.5h4a5.25 5.25 0 1 0 0-10.5H5.81z" />
    </IconSvg>
  );
}

function IconDiffSplit(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M14 0H8.5v16H14a2 2 0 0 0 2-2V2a2 2 0 0 0-2-2m-1.5 6.5v1h1a.5.5 0 0 1 0 1h-1v1a.5.5 0 0 1-1 0v-1h-1a.5.5 0 0 1 0-1h1v-1a.5.5 0 0 1 1 0" />
      <path d="M2 0a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5.5V0zm.5 7.5h3a.5.5 0 0 1 0 1h-3a.5.5 0 0 1 0-1" opacity="0.3" />
    </IconSvg>
  );
}

function IconDiffUnified(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path fillRule="evenodd" d="M16 14a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V8.5h16zm-8-4a.5.5 0 0 0-.5.5v1h-1a.5.5 0 0 0 0 1h1v1a.5.5 0 0 0 1 0v-1h1a.5.5 0 0 0 0-1h-1v-1A.5.5 0 0 0 8 10" clipRule="evenodd" />
      <path fillRule="evenodd" d="M14 0a2 2 0 0 1 2 2v5.5H0V2a2 2 0 0 1 2-2zM6.5 3.5a.5.5 0 0 0 0 1h3a.5.5 0 0 0 0-1z" clipRule="evenodd" opacity="0.4" />
    </IconSvg>
  );
}

function IconWhitespace(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M4 5.25h12a.75.75 0 0 1 0 1.5H4a.75.75 0 0 1 0-1.5M4 9.25h3.5a.75.75 0 0 1 0 1.5H4a.75.75 0 0 1 0-1.5M12.5 9.25H16a.75.75 0 0 1 0 1.5h-3.5a.75.75 0 0 1 0-1.5M4 13.25h12a.75.75 0 0 1 0 1.5H4a.75.75 0 0 1 0-1.5" />
      <path d="M16.53 3.47a.75.75 0 0 1 0 1.06l-12 12a.75.75 0 0 1-1.06-1.06l12-12a.75.75 0 0 1 1.06 0" opacity="0.65" />
    </IconSvg>
  );
}

function IconJavaImports(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24" {...props}>
      <path d="M6.1 8.4h9.9v6.8a4.8 4.8 0 0 1-4.8 4.8h-.8a4.8 4.8 0 0 1-4.8-4.8V8.9a.5.5 0 0 1 .5-.5Z" />
      <path d="M16 9.8h1.65a2.7 2.7 0 0 1 0 5.4H16" />
      <path d="M8.35 3.8c-.85.85-.85 1.65 0 2.5" opacity="0.7" />
      <path d="M12 3c-1.05 1.05-1.05 2.05 0 3.1" opacity="0.7" />
      <path d="M15.65 3.8c-.85.85-.85 1.65 0 2.5" opacity="0.7" />
    </IconSvg>
  );
}

function IconWordWrap(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M3.75 4.25h12.5a.75.75 0 0 1 0 1.5H3.75a.75.75 0 0 1 0-1.5M3.75 8.25h8.5a3.75 3.75 0 0 1 0 7.5H8.56l1.22 1.22a.75.75 0 1 1-1.06 1.06l-2.5-2.5a.75.75 0 0 1 0-1.06l2.5-2.5a.75.75 0 1 1 1.06 1.06l-1.22 1.22h3.69a2.25 2.25 0 0 0 0-4.5h-8.5a.75.75 0 0 1 0-1.5M3.75 12.25h1.5a.75.75 0 0 1 0 1.5h-1.5a.75.75 0 0 1 0-1.5" />
    </IconSvg>
  );
}

function IconFlattenDirectories(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg viewBox="0 0 20 20" {...props}>
      <path d="M3 4.75A1.75 1.75 0 0 1 4.75 3h2.12c.47 0 .92.19 1.24.52l.74.73h6.4A1.75 1.75 0 0 1 17 6v.5H4.5v8.75a.75.75 0 0 1-1.5 0z" opacity="0.45" />
      <path d="M6 8.75A1.75 1.75 0 0 1 7.75 7h7.5A1.75 1.75 0 0 1 17 8.75v5.5A1.75 1.75 0 0 1 15.25 16h-7.5A1.75 1.75 0 0 1 6 14.25zm2.25.75a.75.75 0 0 0 0 1.5h4.94l-1.22 1.22a.75.75 0 1 0 1.06 1.06l2.5-2.5a.75.75 0 0 0 0-1.06l-2.5-2.5a.75.75 0 1 0-1.06 1.06l1.22 1.22z" />
    </IconSvg>
  );
}

function IconCollapseAll(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M11.47 1.47a.75.75 0 1 1 1.06 1.06l-4 4a.75.75 0 0 1-1.06 0l-4-4a.75.75 0 0 1 1.06-1.06L8 4.94zM7.526 9.418a.75.75 0 0 1 1.004.052l4 4a.75.75 0 1 1-1.06 1.06L8 11.06l-3.47 3.47a.75.75 0 1 1-1.06-1.06l4-4z" />
    </IconSvg>
  );
}

function IconExpandAll(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M11.47 9.47a.75.75 0 1 1 1.06 1.06l-4 4a.75.75 0 0 1-1.06 0l-4-4a.75.75 0 1 1 1.06-1.06L8 12.94zM7.526 1.418a.75.75 0 0 1 1.004.052l4 4a.75.75 0 1 1-1.06 1.06L8 3.06 4.53 6.53a.75.75 0 1 1-1.06-1.06l4-4z" />
    </IconSvg>
  );
}

function IconGear(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M9.095 1.058c-.108-1.41-2.182-1.41-2.29 0-.078 1.02-1.356 1.434-2.02.655-.919-1.078-2.597.137-1.853 1.342.538.871-.251 1.955-1.248 1.714C.305 4.435-.336 6.403.976 6.94c.949.39.949 1.729 0 2.118-1.312.538-.67 2.506.708 2.172.997-.24 1.786.843 1.248 1.714-.744 1.205.934 2.42 1.853 1.342.664-.78 1.942-.365 2.02.655.108 1.41 2.182 1.41 2.29 0 .078-1.02 1.356-1.434 2.02-.655.919 1.078 2.597-.137 1.853-1.342-.538-.871.251-1.955 1.248-1.714 1.379.334 2.02-1.634.708-2.172-.949-.39-.949-1.729 0-2.118 1.312-.538.67-2.506-.708-2.172-.997.24-1.786-.843-1.248-1.714.744-1.205-.934-2.42-1.853-1.342-.664.78-1.942.365-2.02-.655M7.95 10.987A2.99 2.99 0 0 1 4.955 8c0-1.65 1.34-2.987 2.995-2.987A2.99 2.99 0 0 1 10.945 8c0 1.65-1.34 2.987-2.995 2.987" />
    </IconSvg>
  );
}

function IconCodeStyleBars(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M4.25 13a.75.75 0 0 1 0 1.5h-1.5a.75.75 0 0 1 0-1.5zM6.25 1a.75.75 0 0 1 0 1.5h-3.5a.75.75 0 0 1 0-1.5zM4 4.75A.75.75 0 0 1 4.75 4h6.5a.75.75 0 0 1 0 1.5h-6.5A.75.75 0 0 1 4 4.75" opacity="0.4" />
      <path fillRule="evenodd" d="M4 7.75A.75.75 0 0 1 4.75 7h10.5a.75.75 0 0 1 0 1.5H4.75A.75.75 0 0 1 4 7.75" clipRule="evenodd" />
      <path d="M4 10.75a.75.75 0 0 1 .75-.75h8.5a.75.75 0 0 1 0 1.5h-8.5a.75.75 0 0 1-.75-.75M0 7.5A.5.5 0 0 1 .5 7h1a.5.5 0 0 1 .5.5V11a.5.5 0 0 1-.5.5h-1A.5.5 0 0 1 0 11z" />
    </IconSvg>
  );
}

function IconSymbolDiffstat(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="M1.788 4.296c.196-.88.478-1.381.802-1.706s.826-.606 1.706-.802C5.194 1.588 6.387 1.5 8 1.5s2.806.088 3.704.288c.88.196 1.381.478 1.706.802s.607.826.802 1.706c.2.898.288 2.091.288 3.704s-.088 2.806-.288 3.704c-.195.88-.478 1.381-.802 1.706s-.826.607-1.706.802c-.898.2-2.091.288-3.704.288s-2.806-.088-3.704-.288c-.88-.195-1.381-.478-1.706-.802s-.606-.826-.802-1.706C1.588 10.806 1.5 9.613 1.5 8s.088-2.806.288-3.704M8 0C1.412 0 0 1.412 0 8s1.412 8 8 8 8-1.412 8-8-1.412-8-8-8" />
      <path d="M8.75 4.296a.75.75 0 0 0-1.5 0V6.25h-2a.75.75 0 0 0 0 1.5h2v1.5h1.5v-1.5h2a.75.75 0 0 0 0-1.5h-2zM5.25 10a.75.75 0 0 0 0 1.5h5.5a.75.75 0 0 0 0-1.5z" />
    </IconSvg>
  );
}

function IconEyeSlash(props: SVGProps<SVGSVGElement>) {
  return (
    <IconSvg {...props}>
      <path d="m13.47 1.47-12 12 1.06 1.06 12-12zM8 14c-.92 0-1.802-.208-2.624-.547l1.173-1.174c.476.142.963.221 1.451.221 1.66 0 3.307-.949 4.626-2.196a10.4 10.4 0 0 0 1.494-1.751A5 5 0 0 0 14.443 8a5 5 0 0 0-.323-.553 10 10 0 0 0-1.238-1.5l1.061-1.062C15.222 6.173 16 7.511 16 8c0 1.05-3.582 6-8 6" />
      <path d="M8 11q-.084 0-.167-.005l3.162-3.162q.006.083.005.167a3 3 0 0 1-3 3M5.005 8.167l3.162-3.162a3 3 0 0 0-3.162 3.162" />
      <path d="M8 3.5c.485 0 .97.081 1.445.227l1.168-1.169C9.794 2.212 8.915 2 8 2 3.582 2 0 6.8 0 8c0 .555.766 1.88 2.027 3.144l1.06-1.06a9.5 9.5 0 0 1-1.203-1.461 4.3 4.3 0 0 1-.345-.617L1.536 8l.003-.006c.064-.149.176-.359.345-.617a9.8 9.8 0 0 1 1.482-1.73C4.675 4.427 6.326 3.5 8 3.5" />
    </IconSvg>
  );
}

function ReviewFileTree({
  emptyMessage,
  flattenEmptyDirectories,
  files,
  onSelect,
  selectedPath,
}: {
  emptyMessage: string;
  flattenEmptyDirectories: boolean;
  files: ChangedFile[];
  onSelect(file: ChangedFile): void;
  selectedPath: string | null;
}) {
  const paths = useMemo(() => files.map((file) => file.path), [files]);
  const treeRowCount = useMemo(() => Math.max(1, visibleTreeRowCount(paths)), [paths]);
  const fileByPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files]);
  const gitStatus = useMemo<GitStatusEntry[]>(
    () => files.map((file) => ({ path: file.path, status: gitStatusFor(file.status) })),
    [files],
  );
  const { model } = useFileTree({
    density: "compact",
    flattenEmptyDirectories,
    paths,
    gitStatus,
    icons: "minimal",
    initialExpansion: "open",
    initialSelectedPaths: selectedPath ? [selectedPath] : [],
    initialVisibleRowCount: treeRowCount,
    onSelectionChange: (selectedPaths) => {
      const nextPath = selectedPaths[0];
      const file = nextPath ? fileByPath.get(nextPath) : null;
      if (file && file.path !== selectedPath) onSelect(file);
    },
  });
  const selectedPaths = useFileTreeSelection(model);

  useEffect(() => {
    model.resetPaths(paths);
    model.setGitStatus(gitStatus);
  }, [gitStatus, model, paths]);

  useEffect(() => {
    const nextPath = selectedPaths[0];
    const file = nextPath ? fileByPath.get(nextPath) : null;
    if (file && file.path !== selectedPath) onSelect(file);
  }, [fileByPath, onSelect, selectedPath, selectedPaths]);

  useEffect(() => {
    if (!selectedPath) return;
    const item = model.getItem(selectedPath);
    item?.select();
    item?.focus();
    model.scrollToPath(selectedPath, { offset: "nearest" });
  }, [model, selectedPath]);

  if (files.length === 0) return <div className="empty-state">{emptyMessage}</div>;

  const selectedFile = selectedPath ? fileByPath.get(selectedPath) : null;
  return (
    <>
      <FileTree className="review-file-tree" model={model} />
      {selectedFile && (
        <div className="file-summary">
          <span className={`badge ${selectedFile.reviewed ? "green" : "amber"}`}>{selectedFile.reviewed ? "reviewed" : "open"}</span>
          <span className="badge blue">+{selectedFile.additions} -{selectedFile.deletions}</span>
          <span className={commentBadgeClass(selectedFile.commentCount)}>{formatCommentCount(selectedFile.commentCount)}</span>
        </div>
      )}
    </>
  );
}

function DiffsCodeView({
  collapsedFiles,
  diff,
  diffIndicators,
  diffFontFamily,
  diffFontSize,
  diffLineHeight,
  emptyMessage,
  diffStyle,
  draftComment,
  expandUnchanged,
  files,
  hunkReviews,
  lineDiffType,
  diffSyntaxTheme,
  onCancelDraft,
  onCommentDelete,
  onCommentUpdate,
  onFileCollapseChange,
  onFileViewedChange,
  onHunkAcceptedChange,
  onHunkReject,
  onOpenDraft,
  onSaveDraft,
  scrollToPath,
  showBackgrounds,
  showLineNumbers,
  themeType,
  wrapLines,
}: {
  collapsedFiles: Record<string, boolean>;
  diff: DiffPayload | null;
  diffIndicators: DiffIndicators;
  diffFontFamily: DiffFontFamily;
  diffFontSize: DiffFontSize;
  diffLineHeight: DiffLineHeight;
  diffSyntaxTheme: DiffSyntaxTheme;
  emptyMessage: string;
  diffStyle: DiffStyle;
  draftComment: DraftComment | null;
  expandUnchanged: boolean;
  files: ChangedFile[];
  hunkReviews: Record<string, HunkReviewState>;
  lineDiffType: LineDiffTypes;
  onCancelDraft(): void;
  onCommentDelete(comment: ReviewComment): void;
  onCommentUpdate(comment: ReviewComment, body: string): void;
  onFileCollapseChange(path: string, collapsed: boolean): void;
  onFileViewedChange(path: string, reviewed: boolean): void;
  onHunkAcceptedChange(path: string, hunkIndex: number, accepted: boolean): void;
  onHunkReject(action: HunkActionAnnotation): void;
  onOpenDraft(path: string, lineStart: number, lineEnd: number, side: "old" | "new", text: string): void;
  onSaveDraft(body: string): void;
  scrollToPath: string | null;
  showBackgrounds: boolean;
  showLineNumbers: boolean;
  themeType: ThemeTypes;
  wrapLines: boolean;
}) {
  const codeViewRef = useRef<CodeViewHandle<CodeReviewAnnotation>>(null);
  const ignoreNextSelectionEndRef = useRef(false);
  const [selectedLines, setSelectedLines] = useState<CodeViewLineSelection | null>(null);
  const fileByPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files]);
  const items = useMemo(
    () => diff ? toCodeViewItems(diff, files, collapsedFiles, hunkReviews, draftComment) : [],
    [collapsedFiles, diff, draftComment, files, hunkReviews],
  );
  const codeViewStyle = {
    "--diffs-font-family": diffFontFamily,
    "--diffs-font-size": diffFontSize,
    "--diffs-line-height": diffLineHeight,
  } as CSSProperties;
  const codeViewItemMetrics = useMemo(() => ({
    hunkLineCount: codeViewHunkLineCount(items, diffStyle, expandUnchanged, diff?.options),
    lineHeight: cssPixelNumber(diffLineHeight, cssPixelNumber(defaultLineHeight, 25)),
  }), [diff?.options, diffLineHeight, diffStyle, expandUnchanged, items]);
  const effectiveLineDiffType = diff?.options.hideJavaImports || diff?.options.ignoreWhitespace ? "none" : lineDiffType;

  useEffect(() => {
    if (!diff) return;
    if (!scrollToPath) return;
    const viewer = codeViewRef.current?.getInstance();
    codeViewRef.current?.scrollTo({
      type: "item",
      id: codeViewItemId(diff.sha, scrollToPath),
      align: "start",
      behavior: "instant",
    });
    viewer?.render(true);
  }, [diff?.sha, scrollToPath]);

  useEffect(() => {
    setSelectedLines(null);
  }, [diff?.sha]);

  useEffect(() => {
    if (!diff || !draftComment) return;
    const frame = window.requestAnimationFrame(() => {
      scrollDraftIntoViewIfNeeded(codeViewRef.current, diff.sha, draftComment);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [diff, draftComment]);

  function clearLineSelection() {
    setSelectedLines(null);
    codeViewRef.current?.clearSelectedLines();
  }

  function pathForItem(item: CodeViewItem<CodeReviewAnnotation>): string | null {
    if (item.type !== "diff") return null;
    return fileForDiff(fileByPath, item.fileDiff.name, item.fileDiff.prevName)?.path ?? item.fileDiff.name;
  }

  function openSingleLineDraft(path: string, line: number, side: "old" | "new") {
    clearLineSelection();
    onOpenDraft(path, line, line, side, "");
  }

  function openRangeDraft(item: CodeViewItem<CodeReviewAnnotation>, range: CodeViewLineSelection["range"]) {
    const path = pathForItem(item);
    if (!path) return false;
    const normalizedRange = normalizeSelectedLineRange(range);
    if (!normalizedRange) {
      const side = range.endSide ?? range.side;
      if (!side || !isCommentLineNumber(range.end)) return false;
      clearLineSelection();
      onOpenDraft(path, range.end, range.end, side === "deletions" ? "old" : "new", "");
      return true;
    }
    clearLineSelection();
    onOpenDraft(
      path,
      normalizedRange.lineStart,
      normalizedRange.lineEnd,
      normalizedRange.side === "deletions" ? "old" : "new",
      "",
    );
    return true;
  }

  function openSelectionDraft(selection: CodeViewLineSelection | null, item: CodeViewItem<CodeReviewAnnotation>) {
    if (!selection || item.type !== "diff") return;
    const normalizedRange = normalizeSelectedLineRange(selection.range);
    if (!normalizedRange || normalizedRange.lineStart === normalizedRange.lineEnd) return;
    openRangeDraft(item, selection.range);
  }

  function cancelDraft() {
    clearLineSelection();
    onCancelDraft();
  }

  function saveDraft(body: string) {
    clearLineSelection();
    onSaveDraft(body);
  }

  if (!diff) return <div className="diff-code-view-empty">{emptyMessage}</div>;

  return (
    <CodeView<CodeReviewAnnotation>
      className="diff-code-view"
      items={items}
      onSelectedLinesChange={setSelectedLines}
      ref={codeViewRef}
      selectedLines={selectedLines}
      style={codeViewStyle}
      renderAnnotation={(annotation) => (
        annotation.metadata ? (
          <ReviewAnnotation
            annotation={annotation.metadata}
            onCancel={cancelDraft}
            onCommentDelete={onCommentDelete}
            onCommentUpdate={onCommentUpdate}
            onHunkAcceptedChange={onHunkAcceptedChange}
            onHunkReject={onHunkReject}
            onSave={saveDraft}
          />
        ) : null
      )}
      renderHeaderMetadata={(item) => {
        if (item.type !== "diff") return null;
        const file = fileForDiff(fileByPath, item.fileDiff.name, item.fileDiff.prevName);
        if (!file) return null;
        return (
          <ViewedHeaderCheckbox
            checked={file.reviewed}
            onChange={(reviewed) => onFileViewedChange(file.path, reviewed)}
          />
        );
      }}
      renderHeaderPrefix={(item) => {
        if (item.type !== "diff") return null;
        const file = fileForDiff(fileByPath, item.fileDiff.name, item.fileDiff.prevName);
        if (!file || !diff) return null;
        const collapsed = isFileCollapsed(diff.sha, file, collapsedFiles);
        return (
          <FileHeaderCollapseButton
            collapsed={collapsed}
            onToggle={() => onFileCollapseChange(file.path, !collapsed)}
            path={file.path}
          />
        );
      }}
      options={{
        diffIndicators,
        diffStyle,
        disableBackground: !showBackgrounds,
        disableFileHeader: false,
        disableLineNumbers: !showLineNumbers,
        enableGutterUtility: true,
        enableLineSelection: true,
        collapsedContextThreshold: diffCollapsedContextThreshold,
        expansionLineCount: contextExpansionLineCount,
        expandUnchanged,
        hunkSeparators: "line-info",
        itemMetrics: codeViewItemMetrics,
        layout: { gap: 0, paddingBottom: 0, paddingTop: 0 },
        lineDiffType: effectiveLineDiffType,
        lineHoverHighlight: "number",
        onGutterUtilityClick: (range, context) => {
          if (context.type !== "diff") return;
          ignoreNextSelectionEndRef.current = openRangeDraft(context.item, range);
        },
        onLineSelectionEnd: (_range, context) => {
          if (ignoreNextSelectionEndRef.current) {
            ignoreNextSelectionEndRef.current = false;
            clearLineSelection();
            return;
          }
          openSelectionDraft(codeViewRef.current?.getSelectedLines() ?? null, context.item);
        },
        onLineNumberClick: (line, context) => {
          if (line.type !== "diff-line") return;
          if (context.type !== "diff") return;
          const path = pathForItem(context.item);
          if (!path) return;
          openSingleLineDraft(path, line.lineNumber, line.annotationSide === "deletions" ? "old" : "new");
        },
        overflow: wrapLines ? "wrap" : "scroll",
        stickyHeaders: true,
        theme: diffSyntaxThemes[diffSyntaxTheme],
        themeType,
      }}
    />
  );
}

function ReviewAnnotation({
  annotation,
  onCancel,
  onCommentDelete,
  onCommentUpdate,
  onHunkAcceptedChange,
  onHunkReject,
  onSave,
}: {
  annotation: CodeReviewAnnotation;
  onCancel(): void;
  onCommentDelete(comment: ReviewComment): Promise<void> | void;
  onCommentUpdate(comment: ReviewComment, body: string): Promise<void> | void;
  onHunkAcceptedChange(path: string, hunkIndex: number, accepted: boolean): void;
  onHunkReject(action: HunkActionAnnotation): void;
  onSave(body: string): Promise<void> | void;
}) {
  const [body, setBody] = useState("");
  const [editingComment, setEditingComment] = useState(false);
  const [saving, setSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftKey = annotation.kind === "draft" ? `${annotation.draft.path}:${annotation.draft.side}:${annotation.draft.lineStart}:${annotation.draft.lineEnd}` : "";
  const commentKey = annotation.kind === "comment" ? `${annotation.comment.id}:${annotation.comment.updatedAt}` : "";

  useEffect(() => {
    if (annotation.kind === "draft") setBody("");
    if (annotation.kind === "comment") {
      setBody(annotation.comment.body);
      setEditingComment(false);
    }
  }, [annotation.kind, draftKey, commentKey]);

  useEffect(() => {
    if (annotation.kind !== "draft" && !editingComment) return;
    textareaRef.current?.focus({ preventScroll: true });
  }, [annotation.kind, draftKey, editingComment]);

  function handleSaveShortcut(event: React.KeyboardEvent<HTMLTextAreaElement>, save: () => Promise<void>) {
    if (!event.metaKey || event.key !== "Enter" || body.trim() === "" || saving) return;
    event.preventDefault();
    void save();
  }

  function handleDraftKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape" && body.trim() === "") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    handleSaveShortcut(event, saveDraftComment);
  }

  async function saveEditedComment() {
    if (annotation.kind !== "comment" || body.trim() === "" || saving) return;
    setSaving(true);
    try {
      await onCommentUpdate(annotation.comment, body);
      setEditingComment(false);
    } finally {
      setSaving(false);
    }
  }

  async function saveDraftComment() {
    if (body.trim() === "" || saving) return;
    setSaving(true);
    try {
      await onSave(body);
    } finally {
      setSaving(false);
    }
  }

  async function deleteExistingComment(comment: ReviewComment) {
    if (saving || !window.confirm("Delete this?")) return;
    setSaving(true);
    try {
      await onCommentDelete(comment);
    } finally {
      setSaving(false);
    }
  }

  if (annotation.kind === "comment") {
    if (editingComment) {
      return (
        <div className="comment-chip comment-chip-editing" onPointerDown={(event) => event.stopPropagation()}>
          <div className="comment-draft-header">
            <strong>{formatReviewStatus(annotation.comment.status)}</strong>
            <button type="button" onClick={() => {
              setBody(annotation.comment.body);
              setEditingComment(false);
            }}>
              Cancel
            </button>
          </div>
          <textarea
            onChange={(event) => setBody(event.target.value)}
            onKeyDownCapture={(event) => handleSaveShortcut(event, saveEditedComment)}
            ref={textareaRef}
            rows={3}
            value={body}
          />
          <div className="comment-draft-actions">
            <button disabled={body.trim() === "" || saving} type="button" onClick={() => void saveEditedComment()}>Save</button>
          </div>
        </div>
      );
    }

    return (
      <div className="comment-chip" onPointerDown={(event) => event.stopPropagation()}>
        <span className="comment-chip-status">{formatReviewStatus(annotation.comment.status)}</span>
        <span className="comment-chip-body">{annotation.comment.body}</span>
        <span className="comment-chip-actions">
          <button disabled={saving} type="button" onClick={() => setEditingComment(true)}>Edit</button>
          <button disabled={saving} type="button" onClick={() => {
            void deleteExistingComment(annotation.comment);
          }}>
            Delete
          </button>
        </span>
      </div>
    );
  }

  if (annotation.kind === "hunk-action") {
    return (
      <HunkActionControls
        action={annotation.action}
        onAcceptChange={onHunkAcceptedChange}
        onReject={onHunkReject}
      />
    );
  }

  return (
    <div className="comment-draft" onPointerDown={(event) => event.stopPropagation()}>
      <div className="comment-draft-header">
        <strong>{formatDraftCommentTitle(annotation.draft)}</strong>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
      <textarea
        onChange={(event) => setBody(event.target.value)}
        onKeyDownCapture={handleDraftKeyDown}
        placeholder="Leave a note"
        ref={textareaRef}
        rows={4}
        value={body}
      />
      <div className="comment-draft-actions">
        <button disabled={body.trim() === "" || saving} type="button" onClick={() => void saveDraftComment()}>Save</button>
      </div>
    </div>
  );
}

function HunkActionControls({
  action,
  onAcceptChange,
  onReject,
}: {
  action: HunkActionAnnotation;
  onAcceptChange(path: string, hunkIndex: number, accepted: boolean): void;
  onReject(action: HunkActionAnnotation): void;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const [floatingStyle, setFloatingStyle] = useState<CSSProperties | null>(null);
  const [visible, setVisible] = useState(false);

  function showControls() {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setVisible(true);
  }

  function hideControlsSoon() {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setVisible(false);
    }, 120);
  }

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const scroller = controls.closest<HTMLElement>(".diff-code-view");

    let frame = 0;
    const scheduleUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setFloatingStyle((current) => reconcileFloatingStyle(current, hunkActionFloatingStyle(controls, action)));
      });
    };
    const interval = window.setInterval(scheduleUpdate, 120);

    scheduleUpdate();
    window.addEventListener("resize", scheduleUpdate);
    scroller?.addEventListener("scroll", scheduleUpdate, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.clearInterval(interval);
      window.removeEventListener("resize", scheduleUpdate);
      scroller?.removeEventListener("scroll", scheduleUpdate);
    };
  }, [action.hunkIndex, action.lineEnd, action.lineStart, action.path, action.side, action.state, action.rejected]);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const scroller = controls.closest<HTMLElement>(".diff-code-view");
    if (!scroller) return;
    const controlsElement = controls;
    const scrollerElement = scroller;

    function updateVisibilityForPointer(event: PointerEvent) {
      const geometry = hunkActionGeometry(controlsElement, scrollerElement, action);
      if (!geometry) return;
      if (pointInHunkActionZone(event.clientX, event.clientY, geometry)) {
        showControls();
      } else {
        hideControlsSoon();
      }
    }

    scrollerElement.addEventListener("pointermove", updateVisibilityForPointer, { passive: true });
    scrollerElement.addEventListener("pointerleave", hideControlsSoon);
    controlsElement.addEventListener("focusin", showControls);
    controlsElement.addEventListener("focusout", hideControlsSoon);
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      scrollerElement.removeEventListener("pointermove", updateVisibilityForPointer);
      scrollerElement.removeEventListener("pointerleave", hideControlsSoon);
      controlsElement.removeEventListener("focusin", showControls);
      controlsElement.removeEventListener("focusout", hideControlsSoon);
    };
  }, [action.hunkIndex, action.lineEnd, action.lineStart, action.path, action.side, action.state, action.rejected]);

  const buttons = (
    <>
      {action.state === "accepted" ? (
        <button className="accept" type="button" onClick={() => onAcceptChange(action.path, action.hunkIndex, false)}>
          Accepted
        </button>
      ) : action.rejected ? (
        <button className="reject" disabled type="button">
          Rejected
        </button>
      ) : (
        <>
          <button type="button" onClick={() => onAcceptChange(action.path, action.hunkIndex, true)}>
            Accept
          </button>
          <button type="button" onClick={() => onReject(action)}>
            Reject
          </button>
        </>
      )}
    </>
  );

  return (
    <>
      <div
        ref={controlsRef}
        className="hunk-action-controls"
        data-hunk-action-placeholder={floatingStyle ? "true" : undefined}
        data-visible={visible ? "true" : undefined}
        data-line-end={action.lineEnd}
        data-line-start={action.lineStart}
        data-side={action.side}
        onPointerEnter={showControls}
        onPointerLeave={hideControlsSoon}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {buttons}
      </div>
      {floatingStyle ? (
        createPortal(
          <div
            className="hunk-action-controls hunk-action-controls-floating"
            data-visible={visible ? "true" : undefined}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerEnter={showControls}
            onPointerLeave={hideControlsSoon}
            style={floatingStyle}
          >
            {buttons}
          </div>,
          document.body,
        )
      ) : null}
    </>
  );
}

function reconcileFloatingStyle(current: CSSProperties | null, next: CSSProperties | null): CSSProperties | null {
  if (!current && !next) return current;
  if (!current || !next) return next;
  return current.top === next.top && current.right === next.right ? current : next;
}

function hunkActionFloatingStyle(controls: HTMLDivElement, action: HunkActionPositionData): CSSProperties | null {
  const scroller = controls.closest<HTMLElement>(".diff-code-view");
  if (!scroller) return null;
  const geometry = hunkActionGeometry(controls, scroller, action);
  if (!geometry) return null;

  const { hunkBottom, hunkTop, scrollerRect } = geometry;
  const controlsHeight = controls.offsetHeight || 30;
  const controlsOffset = 8;
  const inlineOffset = 12;
  const stickyHeaderOffset = Number.parseFloat(window.getComputedStyle(scroller).getPropertyValue("--hunk-action-sticky-offset")) || 44;
  const defaultTop = hunkTop - controlsHeight - 5;
  const stickyTop = scrollerRect.top + stickyHeaderOffset + controlsOffset;
  const stickyBottom = scrollerRect.bottom - controlsHeight - controlsOffset;
  const hunkStillVisible = hunkBottom > stickyTop + controlsHeight;
  if (defaultTop >= stickyTop || !hunkStillVisible || stickyBottom <= stickyTop) return null;

  return {
    position: "fixed",
    right: Math.max(window.innerWidth - scrollerRect.right + inlineOffset, inlineOffset),
    top: Math.max(stickyTop, Math.min(stickyTop, hunkBottom - controlsHeight - controlsOffset, stickyBottom)),
    zIndex: 1000,
  };
}

type HunkActionPositionData = Pick<HunkActionAnnotation, "lineEnd" | "lineStart" | "side">;

function hunkActionGeometry(
  controls: HTMLDivElement,
  scroller: HTMLElement,
  action: HunkActionPositionData,
): { hunkBottom: number; hunkTop: number; scrollerRect: DOMRect } | null {
  const assignedSlot = controls.parentElement?.assignedSlot;
  const shadowRoot = assignedSlot?.getRootNode();
  if (!(shadowRoot instanceof ShadowRoot)) return null;

  const annotationRow = assignedSlot?.closest<HTMLElement>("[data-line-annotation]");
  const codeColumn = annotationRow?.closest<HTMLElement>("[data-code]") ?? shadowRoot;
  const startRow = diffLineRow(codeColumn, action.side, action.lineStart);
  const endRow = diffLineRow(codeColumn, action.side, action.lineEnd);
  const scrollerRect = scroller.getBoundingClientRect();
  const annotationRect = annotationRow?.getBoundingClientRect();
  const startRect = startRow?.getBoundingClientRect();
  const endRect = endRow?.getBoundingClientRect();
  if (!annotationRect && !startRect && !endRect) return null;

  return {
    hunkBottom: endRect?.bottom ?? annotationRect?.bottom ?? startRect?.bottom ?? scrollerRect.top,
    hunkTop: startRect?.top ?? annotationRect?.top ?? scrollerRect.top,
    scrollerRect,
  };
}

function pointInHunkActionZone(
  clientX: number,
  clientY: number,
  geometry: { hunkBottom: number; hunkTop: number; scrollerRect: DOMRect },
): boolean {
  const verticalPadding = 12;
  return clientX >= geometry.scrollerRect.left
    && clientX <= geometry.scrollerRect.right
    && clientY >= geometry.hunkTop - verticalPadding
    && clientY <= geometry.hunkBottom + verticalPadding;
}

function diffLineRow(root: Element | ShadowRoot, side: "old" | "new", lineNumber: number): HTMLElement | null {
  const expectedType = side === "old" ? "change-deletion" : "change-addition";
  const rows = Array.from(root.querySelectorAll<HTMLElement>(`[data-line="${lineNumber}"]`));
  return rows.find((row) => row.dataset.lineType === expectedType) ?? rows.find((row) => row.dataset.lineType?.startsWith("change-")) ?? rows[0] ?? null;
}

function scrollDraftIntoViewIfNeeded(codeView: CodeViewHandle<CodeReviewAnnotation> | null, sha: string, draft: DraftComment): void {
  if (!codeView) return;
  const scroller = codeView?.getInstance()?.getContainerElement();
  if (!scroller) return;
  const draftGeometry = draftCommentGeometry(codeView, scroller, sha, draft);
  if (!draftGeometry) return;

  const bottomPadding = 16;
  const overflowBottom = draftGeometry.annotationBottom + bottomPadding - draftGeometry.scrollerRect.bottom;
  if (overflowBottom <= 0) return;

  scroller.scrollTo({
    top: scroller.scrollTop + overflowBottom,
    behavior: "instant",
  });
}

function draftCommentGeometry(
  codeView: CodeViewHandle<CodeReviewAnnotation>,
  scroller: HTMLElement,
  sha: string,
  draft: DraftComment,
): { annotationBottom: number; scrollerRect: DOMRect } | null {
  const { lineRow } = draftCommentLine(codeView, sha, draft) ?? {};
  if (!lineRow) return null;
  const annotationRow =
    lineRow.nextElementSibling instanceof HTMLElement && lineRow.nextElementSibling.matches("[data-line-annotation]")
      ? lineRow.nextElementSibling
      : null;
  const annotationRect = annotationRow?.getBoundingClientRect();
  const lineRect = lineRow.getBoundingClientRect();

  return {
    annotationBottom: annotationRect?.bottom ?? lineRect.bottom,
    scrollerRect: scroller.getBoundingClientRect(),
  };
}

function draftCommentLine(codeView: CodeViewHandle<CodeReviewAnnotation>, sha: string, draft: DraftComment): { lineRow: HTMLElement } | null {
  const itemId = codeViewItemId(sha, draft.path);
  const renderedItem = codeView.getInstance()?.getRenderedItems().find((item) => item.id === itemId);
  const shadowRoot = renderedItem?.element.shadowRoot;
  if (!shadowRoot) return null;
  const lineRow = diffLineRow(shadowRoot, draft.side, draft.lineStart);
  return lineRow ? { lineRow } : null;
}

function ViewedHeaderCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange(checked: boolean): void;
}) {
  return (
    <label
      className={checked ? "file-header-viewed checked" : "file-header-viewed"}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <input
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
      <span>Viewed</span>
    </label>
  );
}
function FileHeaderCollapseButton({
  collapsed,
  onToggle,
  path,
}: {
  collapsed: boolean;
  onToggle(): void;
  path: string;
}) {
  const label = collapsed ? "Expand file" : "Collapse file";
  return (
    <IconButton
      aria-pressed={collapsed}
      className={collapsed ? "file-header-collapse collapsed" : "file-header-collapse"}
      data-review-file-path={path}
      label={label}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <IconChevronRight />
    </IconButton>
  );
}

function normalizeSelectedLineRange(range: CodeViewLineSelection["range"]): { lineStart: number; lineEnd: number; side: "additions" | "deletions" } | null {
  if (!isCommentLineNumber(range.start) || !isCommentLineNumber(range.end)) return null;
  // Unchanged context lines do not have a diff side; comments on them belong to the new file.
  const side = range.side ?? range.endSide ?? "additions";
  if (!side) return null;
  const endSide = range.endSide ?? range.side ?? side;
  if (side !== endSide) return null;
  return {
    lineStart: Math.min(range.start, range.end),
    lineEnd: Math.max(range.start, range.end),
    side,
  };
}

function isCommentLineNumber(line: number): boolean {
  return Number.isSafeInteger(line) && line > 0;
}

function formatDraftCommentTitle(draft: DraftComment): string {
  const side = draft.side === "old" ? "old" : "new";
  if (draft.lineStart === draft.lineEnd) return `Comment on ${side} line ${draft.lineStart}`;
  return `Comment on ${side} lines ${draft.lineStart}-${draft.lineEnd}`;
}

function formatReviewStatus(status: ReviewComment["status"]): string {
  const labels: Record<ReviewComment["status"], string> = {
    draft: "Comment",
    fix_detected: "Fix detected",
    fix_pending: "Fix pending",
    fix_reviewed: "Fix reviewed",
    reopened: "Reopened",
    resolved: "Resolved",
    sent: "Sent",
  };
  return labels[status];
}

function formatCommentCount(count: number): string {
  return `${count} ${count === 1 ? "comment" : "comments"}`;
}

function addCommentCountDelta(count: number, delta: number): number {
  return Math.max(0, count + delta);
}

function commentBadgeClass(count: number): string {
  return count === 0 ? "badge muted" : "badge blue";
}

function toCodeViewItems(
  diff: DiffPayload,
  files: ChangedFile[],
  collapsedFiles: Record<string, boolean>,
  hunkReviews: Record<string, HunkReviewState>,
  draftComment: DraftComment | null,
): CodeViewItem<CodeReviewAnnotation>[] {
  const fileByPath = new Map(files.map((file) => [file.path, file]));
  const parsedDiffs = parseDiffFilesWithContents(diff, fileByPath);
  const parsedByPath = new Map(parsedDiffs.map(({ path, fileDiff }) => [path, fileDiff]));
  const orderedPaths = files.length > 0 ? treeOrderedFiles(files).map((file) => file.path) : parsedDiffs.map(({ path }) => path);

  return orderedPaths.flatMap((path) => {
    const fileDiff = parsedByPath.get(path);
    if (!fileDiff) return [];
    const file = fileByPath.get(path);
    const comments = diff.comments.filter((comment) => comment.path === path);
    const collapsed = file ? isFileCollapsed(diff.sha, file, collapsedFiles) : false;
    const hunkReviewVersionForFile = hunkReviewVersion(diff.sha, path, hunkReviews);
    return [{
      annotations: toDiffAnnotations(diff.sha, path, fileDiff, comments, hunkReviews, draftComment),
      collapsed,
      fileDiff,
      id: codeViewItemId(diff.sha, path),
      type: "diff" as const,
      version: itemVersion(comments, draftComment, path, collapsed, file?.reviewed ?? false, hunkReviewVersionForFile, diff.options),
    }];
  });
}

function parseDiffFilesWithContents(
  diff: DiffPayload,
  fileByPath: Map<string, ChangedFile>,
): { path: string; fileDiff: FileDiffMetadata }[] {
  const contentsByPath = new Map<string, DiffFileContents>();
  for (const file of diff.files) {
    contentsByPath.set(file.path, file);
    if (file.oldPath) contentsByPath.set(file.oldPath, file);
  }

  return splitGitDiffFiles(diff.patch).flatMap((filePatch, index) => {
    const partial = processFile(filePatch, {
      cacheKey: `${diff.sha}:${diff.path ?? "all"}:${diffOptionsCacheKey(diff.options)}:${index}:partial`,
      isGitDiff: true,
      throwOnError: true,
    });
    if (!partial) return [];

    const file = fileForDiff(fileByPath, partial.name, partial.prevName);
    const path = file?.path ?? partial.name;
    const contents = contentsByPath.get(path) ?? contentsByPath.get(partial.name) ?? (partial.prevName ? contentsByPath.get(partial.prevName) : undefined);
    if (!contents) return [{ path, fileDiff: partial }];

    const full = processFile(filePatch, {
      cacheKey: `${diff.sha}:${diff.path ?? "all"}:${diffOptionsCacheKey(diff.options)}:${index}:full`,
      isGitDiff: true,
      oldFile: {
        contents: contents.oldContents,
        name: contents.oldPath ?? contents.path,
      },
      newFile: {
        contents: contents.newContents,
        name: contents.path,
      },
      throwOnError: true,
    });
    return [{ path, fileDiff: full ?? partial }];
  });
}

function diffOptionsCacheKey(options: DiffOptions): string {
  return `${options.hideJavaImports ? "java" : "all"}:${options.ignoreWhitespace ? "ws" : "space"}`;
}

function codeViewHunkLineCount(
  items: CodeViewItem<CodeReviewAnnotation>[],
  diffStyle: DiffStyle,
  expandUnchanged: boolean,
  options: DiffOptions | undefined,
): number {
  if (!options?.hideJavaImports && !options?.ignoreWhitespace) return diffVirtualizationHunkLineCount;

  let maxLineCount = diffVirtualizationHunkLineCount;
  for (const item of items) {
    if (item.type !== "diff") continue;
    maxLineCount = Math.max(maxLineCount, collapsedRenderedLineCount(item.fileDiff, diffStyle, expandUnchanged));
  }
  return maxLineCount;
}

function collapsedRenderedLineCount(fileDiff: FileDiffMetadata, diffStyle: DiffStyle, expandUnchanged: boolean): number {
  const hunkLineCount = (hunk: Hunk) => diffStyle === "split" ? hunk.splitLineCount : hunk.unifiedLineCount;
  if (fileDiff.isPartial) return fileDiff.hunks.reduce((total, hunk) => total + hunkLineCount(hunk), 0);

  let count = 0;
  for (const hunk of fileDiff.hunks) {
    count += hunkLineCount(hunk);
    count += collapsedContextVisibleLineCount(hunk.collapsedBefore, expandUnchanged);
  }

  const lastHunk = fileDiff.hunks.at(-1);
  if (!lastHunk) return count;

  const additionRemaining = fileDiff.additionLines.length - (lastHunk.additionLineIndex + lastHunk.additionCount);
  const deletionRemaining = fileDiff.deletionLines.length - (lastHunk.deletionLineIndex + lastHunk.deletionCount);
  if (additionRemaining === deletionRemaining) {
    count += collapsedContextVisibleLineCount(additionRemaining, expandUnchanged);
  }
  return count;
}

function collapsedContextVisibleLineCount(lineCount: number, expandUnchanged: boolean): number {
  if (lineCount <= 0) return 0;
  if (expandUnchanged) return lineCount;
  return lineCount <= diffCollapsedContextThreshold ? lineCount : 0;
}

function splitGitDiffFiles(patch: string): string[] {
  const starts = Array.from(patch.matchAll(/^diff --git /gm), (match) => match.index ?? 0);
  if (starts.length === 0) return patch.trim() ? [patch] : [];
  return starts.map((start, index) => patch.slice(start, starts[index + 1] ?? patch.length));
}

function firstTreeFile(files: ChangedFile[]): ChangedFile | null {
  return treeOrderedFiles(files)[0] ?? null;
}

const pathSegmentCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function treeOrderedFiles(files: ChangedFile[]): ChangedFile[] {
  return [...files].sort((left, right) => compareTreePaths(left.path, right.path));
}

function compareTreePaths(left: string, right: string): number {
  const leftParts = left.split("/");
  const rightParts = right.split("/");
  const length = Math.min(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index] ?? "";
    const rightPart = rightParts[index] ?? "";
    if (leftPart === rightPart) continue;

    const leftIsDirectory = index < leftParts.length - 1;
    const rightIsDirectory = index < rightParts.length - 1;
    if (leftIsDirectory !== rightIsDirectory) return leftIsDirectory ? -1 : 1;

    const segmentComparison = pathSegmentCollator.compare(leftPart, rightPart);
    if (segmentComparison !== 0) return segmentComparison;
    return leftPart < rightPart ? -1 : 1;
  }
  return leftParts.length - rightParts.length;
}

function itemVersion(
  comments: ReviewComment[],
  draftComment: DraftComment | null,
  path: string,
  collapsed: boolean,
  reviewed: boolean,
  hunkReviewVersionForFile: number,
  options: DiffOptions,
): number {
  const draftPart = draftComment?.path === path ? draftComment.lineStart * 3 + draftComment.lineEnd * 5 + (draftComment.side === "old" ? 0 : 1) : 0;
  return hashVersionString(
    commentsVersion(comments) * 100000 + hunkReviewVersionForFile * 1000 + draftPart * 10 + Number(collapsed) * 2 + Number(reviewed),
    diffOptionsCacheKey(options),
  );
}

function commentsVersion(comments: ReviewComment[]): number {
  let version = comments.length;
  for (const comment of comments) {
    version = hashVersionString(version, `${comment.id}:${comment.updatedAt}:${comment.status}:${comment.body}`);
  }
  return version;
}

function hashVersionString(seed: number, value: string): number {
  let hash = seed;
  for (let index = 0; index < value.length; index++) {
    hash = (hash * 31 + value.charCodeAt(index)) % 1000000;
  }
  return hash;
}

function toDiffAnnotations(
  sha: string,
  path: string,
  fileDiff: FileDiffMetadata,
  comments: ReviewComment[],
  hunkReviews: Record<string, HunkReviewState>,
  draftComment: DraftComment | null,
): DiffLineAnnotation<CodeReviewAnnotation>[] {
  const annotations = comments.map(toDiffAnnotation);
  annotations.push(...toHunkActionAnnotations(sha, path, fileDiff, comments, hunkReviews));
  if (draftComment?.path === path) {
    annotations.push({
      lineNumber: draftComment.lineStart,
      metadata: { kind: "draft", draft: draftComment },
      side: draftComment.side === "old" ? "deletions" : "additions",
    });
  }
  return annotations;
}

function toHunkActionAnnotations(
  sha: string,
  path: string,
  fileDiff: FileDiffMetadata,
  comments: ReviewComment[],
  hunkReviews: Record<string, HunkReviewState>,
): DiffLineAnnotation<CodeReviewAnnotation>[] {
  return fileDiff.hunks.flatMap((hunk, hunkIndex) => {
    if (!hunkContainsChange(hunk)) return [];
    const target = hunkActionTarget(fileDiff, hunk);
    return [{
      lineNumber: target.lineStart,
      metadata: {
        kind: "hunk-action",
        action: {
          hunkIndex,
          lineEnd: target.lineEnd,
          lineStart: target.lineStart,
          path,
          rejected: comments.some((comment) => isRejectHunkComment(comment, hunkIndex)),
          selectedText: target.selectedText,
          side: target.side,
          state: hunkReviews[hunkReviewKey(sha, path, hunkIndex)] ?? null,
        },
      },
      side: target.side === "old" ? "deletions" : "additions",
    }];
  });
}

function hunkContainsChange(hunk: Hunk): boolean {
  return hunk.hunkContent.some((content) => content.type === "change" && (content.additions > 0 || content.deletions > 0));
}

function hunkActionTarget(fileDiff: FileDiffMetadata, hunk: Hunk): { lineStart: number; lineEnd: number; side: "old" | "new"; selectedText: string } {
  const additionRanges: Array<{ start: number; end: number }> = [];
  const deletionRanges: Array<{ start: number; end: number }> = [];
  const selectedText: string[] = [];

  for (const content of hunk.hunkContent) {
    if (content.type !== "change") continue;
    if (content.additions > 0) {
      const start = hunk.additionStart + content.additionLineIndex - hunk.additionLineIndex;
      additionRanges.push({ start, end: start + content.additions - 1 });
      selectedText.push(...fileDiff.additionLines.slice(content.additionLineIndex, content.additionLineIndex + content.additions).map((line) => `+${line}`));
    }
    if (content.deletions > 0) {
      const start = hunk.deletionStart + content.deletionLineIndex - hunk.deletionLineIndex;
      deletionRanges.push({ start, end: start + content.deletions - 1 });
      selectedText.push(...fileDiff.deletionLines.slice(content.deletionLineIndex, content.deletionLineIndex + content.deletions).map((line) => `-${line}`));
    }
  }

  const ranges = additionRanges.length > 0 ? additionRanges : deletionRanges;
  if (ranges.length === 0) return { lineStart: hunk.additionStart, lineEnd: hunk.additionStart, side: "new", selectedText: "" };
  return {
    lineStart: Math.min(...ranges.map((range) => range.start)),
    lineEnd: Math.max(...ranges.map((range) => range.end)),
    selectedText: selectedText.join("\n"),
    side: additionRanges.length > 0 ? "new" : "old",
  };
}

function isRejectHunkComment(comment: ReviewComment, hunkIndex: number): boolean {
  return comment.context.kind === "reject-hunk" && comment.context.hunkIndex === hunkIndex && comment.status !== "resolved";
}

function hunkReviewVersion(sha: string, path: string, hunkReviews: Record<string, HunkReviewState>): number {
  const prefix = hunkReviewFilePrefix(sha, path);
  let version = 0;
  for (const key of Object.keys(hunkReviews)) {
    if (key.startsWith(prefix)) version += Number(key.slice(prefix.length)) + 1;
  }
  return version;
}

function toDiffAnnotation(comment: ReviewComment): DiffLineAnnotation<CodeReviewAnnotation> {
  return {
    lineNumber: comment.lineStart,
    metadata: { kind: "comment", comment },
    side: comment.side === "old" ? "deletions" : "additions",
  };
}

function codeViewItemId(sha: string, path: string): string {
  return `${sha}:${path}`;
}

function fileCollapseKey(sha: string, path: string): string {
  return `${sha}:${path}`;
}

function hunkReviewPrefix(sha: string): string {
  return `${sha}\0`;
}

function hunkReviewFilePrefix(sha: string, path: string): string {
  return `${hunkReviewPrefix(sha)}${path}\0`;
}

function hunkReviewKey(sha: string, path: string, hunkIndex: number): string {
  return `${hunkReviewFilePrefix(sha, path)}${hunkIndex}`;
}

function parseHunkReviewKey(sha: string, key: string): { path: string; hunkIndex: number } {
  const keyWithoutSha = key.slice(hunkReviewPrefix(sha).length);
  const separatorIndex = keyWithoutSha.lastIndexOf("\0");
  return {
    path: keyWithoutSha.slice(0, separatorIndex),
    hunkIndex: Number(keyWithoutSha.slice(separatorIndex + 1)),
  };
}

function isFileCollapsed(sha: string, file: ChangedFile, collapsedFiles: Record<string, boolean>): boolean {
  return collapsedFiles[fileCollapseKey(sha, file.path)] ?? file.reviewed;
}

function updateCommitFileReviewed(
  commit: CommitDetails | null,
  commitSha: string,
  path: string,
  reviewed: boolean,
): CommitDetails | null {
  if (!commit || commit.sha !== commitSha) return commit;
  let changed = false;
  const files = commit.files.map((file) => {
    if (file.path !== path) return file;
    changed = true;
    return { ...file, reviewed };
  });
  return changed ? { ...commit, files } : commit;
}

function setCollapsedForFiles(
  sha: string,
  current: Record<string, boolean>,
  files: ChangedFile[],
  collapsed: boolean,
): Record<string, boolean> {
  const next = { ...current };
  for (const file of files) {
    next[fileCollapseKey(sha, file.path)] = collapsed;
  }
  return next;
}

function fileCollapseControlState(
  sha: string | null,
  files: ChangedFile[],
  collapsedFiles: Record<string, boolean>,
  phase: BulkCollapsePhase,
): FileCollapseControlState {
  if (!sha || files.length === 0) return { action: "collapse", title: "Collapse files" };
  const collapsed = (file: ChangedFile) => isFileCollapsed(sha, file, collapsedFiles);
  const allCollapsed = files.every(collapsed);
  const allExpanded = files.every((file) => !collapsed(file));
  const hasExpandedViewed = files.some((file) => file.reviewed && !collapsed(file));
  const hasCollapsedUnviewed = files.some((file) => !file.reviewed && collapsed(file));

  if (allCollapsed) {
    return { action: "expand", title: hasCollapsedUnviewed ? "Expand unviewed files" : "Expand all files" };
  }
  if (allExpanded) {
    return { action: "collapse", title: hasExpandedViewed ? "Collapse viewed files" : "Collapse all files" };
  }
  if (phase === "expanding") {
    return { action: "expand", title: hasCollapsedUnviewed ? "Expand unviewed files" : "Expand all files" };
  }
  return { action: "collapse", title: hasExpandedViewed ? "Collapse viewed files" : "Collapse all files" };
}

function topVisibleDiffFile(files: ChangedFile[]): ChangedFile | null {
  const scroller = document.querySelector<HTMLElement>(".diff-code-view");
  const root: ParentNode = scroller ?? document;
  const markers = Array.from(root.querySelectorAll<HTMLElement>("[data-review-file-path]"))
    .map((marker) => ({
      path: marker.dataset.reviewFilePath ?? "",
      rect: marker.getBoundingClientRect(),
    }))
    .filter((marker) => marker.path.length > 0)
    .sort((left, right) => left.rect.top - right.rect.top);
  if (markers.length === 0) return files[0] ?? null;

  const scrollerRect = scroller?.getBoundingClientRect();
  const viewportTop = scrollerRect?.top ?? 0;
  const viewportBottom = scrollerRect?.bottom ?? window.innerHeight;
  const topSlack = 4;
  const currentMarker = markers.filter((marker) => marker.rect.top <= viewportTop + topSlack).at(-1)
    ?? markers.find((marker) => marker.rect.bottom >= viewportTop && marker.rect.top <= viewportBottom)
    ?? markers[0];
  return files.find((file) => file.path === currentMarker.path) ?? null;
}

function shouldIgnoreReviewShortcut(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='plaintext-only'], .chat-picker, .config-panel"));
}

function fileForDiff(fileByPath: Map<string, ChangedFile>, name: string, previousName?: string): ChangedFile | null {
  return fileByPath.get(name) ?? (previousName ? fileByPath.get(previousName) : undefined) ?? null;
}

function visibleTreeRowCount(paths: string[]): number {
  const rows = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let index = 0; index < parts.length; index += 1) {
      rows.add(parts.slice(0, index + 1).join("/"));
    }
  }
  return rows.size;
}

function gitStatusFor(status: string): GitStatusEntry["status"] {
  if (status.startsWith("A")) return "added";
  if (status.startsWith("D")) return "deleted";
  if (status.startsWith("R")) return "renamed";
  return "modified";
}

function formatUpdatedAt(updatedAt: number): string {
  if (!updatedAt) return "";
  return new Date(updatedAt * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function abbreviateHomePath(filePath: string, homeDir: string): string {
  const normalizedHome = homeDir.replace(/\/+$/, "");
  if (!normalizedHome) return filePath;
  if (filePath === normalizedHome) return "~";
  return filePath.startsWith(`${normalizedHome}/`) ? `~/${filePath.slice(normalizedHome.length + 1)}` : filePath;
}

function cssEscape(value: string): string {
  return window.CSS?.escape ? window.CSS.escape(value) : value.replace(/["\\]/g, "\\$&");
}

createRoot(document.getElementById("root")!).render(<App />);
