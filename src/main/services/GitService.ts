import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { simpleGit, type SimpleGit } from "simple-git";
import type { ChangedFile, CommitSummary, DiffFileContents, DiffOptions } from "../../shared/types.js";

export const WORKTREE_CHANGE_SHA = "WORKTREE";
const defaultDiffOptions: DiffOptions = { hideJavaImports: false, ignoreWhitespace: false };
const javaImportLineRegex = "^[[:space:]]*import([[:space:]]+static)?[[:space:]]+[^;]+;[[:space:]]*$";

export class GitService {
  private constructor(
    public readonly worktree: string,
    public readonly repoRoot: string,
    public readonly commonGitDir: string,
    private readonly git: SimpleGit,
  ) {}

  static async create(worktree: string): Promise<GitService> {
    const absolute = path.resolve(worktree);
    try {
      const stat = await fs.stat(absolute);
      if (!stat.isDirectory()) {
        throw new Error(`Codex worktree is not a directory: ${absolute}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error(`Codex worktree no longer exists: ${absolute}`);
      }
      throw error;
    }
    const discoveryGit = simpleGit({ baseDir: absolute });
    const repoRoot = (await discoveryGit.raw(["rev-parse", "--show-toplevel"])).trim();
    const commonGitDir = (await discoveryGit.raw(["rev-parse", "--git-common-dir"])).trim();
    const git = simpleGit({ baseDir: repoRoot });
    return new GitService(repoRoot, repoRoot, commonGitDir, git);
  }

  async branch(): Promise<string> {
    const branch = (await this.git.raw(["branch", "--show-current"])).trim();
    return branch || (await this.git.raw(["rev-parse", "--short", "HEAD"])).trim();
  }

  async head(): Promise<string> {
    return (await this.git.raw(["rev-parse", "HEAD"])).trim();
  }

  async defaultBase(): Promise<string | null> {
    const detectedDefaultBranch = await this.defaultBranchRef();
    if (detectedDefaultBranch) return detectedDefaultBranch;

    try {
      return (await this.git.raw(["rev-parse", "HEAD^"])).trim();
    } catch {
      return null;
    }
  }

  async commits(baseRef: string | null): Promise<CommitSummary[]> {
    const args = baseRef
      ? ["rev-list", "--reverse", `${baseRef}..HEAD`]
      : ["rev-list", "--reverse", "--max-count=50", "HEAD"];
    const shas = await this.stopAtAuthorBoundary((await this.git.raw(args)).split("\n").filter(Boolean));
    const commits = await Promise.all(shas.map((sha) => this.commit(sha)));
    if (await this.hasWorkingTreeChanges()) commits.push(await this.worktreeCommit());
    return commits;
  }

  async hasReviewableChanges(baseRef: string | null): Promise<boolean> {
    const args = baseRef
      ? ["rev-list", "--max-count=1", `${baseRef}..HEAD`]
      : ["rev-list", "--max-count=1", "HEAD"];
    try {
      if ((await this.git.raw(args)).trim()) return true;
    } catch (error) {
      if (baseRef) throw error;
    }
    return this.hasWorkingTreeChanges();
  }

  async commit(sha: string): Promise<CommitSummary> {
    if (sha === WORKTREE_CHANGE_SHA) return this.worktreeCommit();

    const raw = await this.git.raw(["show", "-s", "--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%s", sha]);
    const [fullSha, parents, authorName, authorEmail, timestamp, subject] = raw.trim().split("\0");
    return {
      sha: fullSha,
      parents: parents ? parents.split(/\s+/) : [],
      authorName,
      authorEmail,
      timestamp: Number(timestamp),
      subject,
      patchId: await this.patchId(fullSha),
      reviewed: false,
      commentCount: 0,
    };
  }

  async commitSubject(sha: string): Promise<string> {
    if (sha === WORKTREE_CHANGE_SHA) return "Working tree changes";
    return (await this.git.raw(["show", "-s", "--format=%s", sha])).trim();
  }

  async patchId(sha: string): Promise<string> {
    if (sha === WORKTREE_CHANGE_SHA) return this.worktreePatchId();

    const patch = await this.git.raw(["show", "--pretty=format:", "--patch", "--find-renames", sha]);
    if (!patch.trim()) return "";
    const result = spawnSync("git", ["patch-id", "--stable"], {
      cwd: this.worktree,
      input: patch,
      encoding: "utf8",
    });
    if (result.status !== 0) {
      throw new Error(result.stderr || "git patch-id failed");
    }
    return result.stdout.trim().split(/\s+/)[0] ?? "";
  }

  async changedFiles(sha: string): Promise<ChangedFile[]> {
    if (sha === WORKTREE_CHANGE_SHA) return this.worktreeChangedFiles();

    const statuses = (await this.git.raw(["diff-tree", "--root", "--no-commit-id", "--name-status", "-r", "-M", sha]))
      .split("\n")
      .filter(Boolean);
    const stats = (await this.git.raw(["diff-tree", "--root", "--no-commit-id", "--numstat", "-r", "-M", sha]))
      .split("\n")
      .filter(Boolean);
    const statByPath = new Map<string, { additions: number; deletions: number }>();
    for (const line of stats) {
      const parts = line.split("\t");
      const filePath = parts.at(-1);
      if (!filePath) continue;
      statByPath.set(filePath, {
        additions: parts[0] === "-" ? 0 : Number(parts[0]),
        deletions: parts[1] === "-" ? 0 : Number(parts[1]),
      });
    }
    return statuses.map((line) => {
      const parts = line.split("\t");
      const status = parts[0] ?? "";
      const filePath = parts.at(-1) ?? "";
      const oldPath = status.startsWith("R") && parts.length === 3 ? parts[1] : null;
      const stat = statByPath.get(filePath) ?? { additions: 0, deletions: 0 };
      return { path: filePath, oldPath, status, ...stat, reviewed: false, commentCount: 0 };
    });
  }

  async diffFileContents(sha: string, filePath: string | null): Promise<DiffFileContents[]> {
    if (sha === WORKTREE_CHANGE_SHA) return this.worktreeDiffFileContents(filePath);

    const [files, parent] = await Promise.all([
      this.changedFiles(sha),
      this.firstParent(sha),
    ]);
    const filteredFiles = filePath
      ? files.filter((file) => file.path === filePath || file.oldPath === filePath)
      : files;

    return Promise.all(filteredFiles.map(async (file) => {
      const oldPath = file.oldPath ?? file.path;
      const [oldContents, newContents] = await Promise.all([
        parent && !file.status.startsWith("A") ? this.fileContentsAt(parent, oldPath) : Promise.resolve(""),
        !file.status.startsWith("D") ? this.fileContentsAt(sha, file.path) : Promise.resolve(""),
      ]);
      return {
        path: file.path,
        oldPath: file.oldPath,
        oldContents,
        newContents,
      };
    }));
  }

  async diff(sha: string, filePath: string | null, options: DiffOptions = defaultDiffOptions): Promise<string> {
    const diffOptions = normalizeDiffOptions(options);
    if (diffOptions.hideJavaImports && !filePath) {
      const files = await this.changedFiles(sha);
      const javaPaths = files.filter(isJavaChangedFile).map((file) => file.path);
      const otherPaths = files.filter((file) => !isJavaChangedFile(file)).map((file) => file.path);
      const patches = [
        await this.trackedDiff(sha, otherPaths, diffOptions, false),
        await this.trackedDiff(sha, javaPaths, diffOptions, true),
      ];
      if (sha === WORKTREE_CHANGE_SHA) patches.push(...await this.untrackedFilePatches(null));
      return patches.filter((patch) => patch.trim()).join("\n");
    }

    const hideJavaImports = diffOptions.hideJavaImports && filePath !== null && isJavaPath(filePath);
    const patches = [await this.trackedDiff(sha, filePath ? [filePath] : null, diffOptions, hideJavaImports)];
    if (sha === WORKTREE_CHANGE_SHA) patches.push(...await this.untrackedFilePatches(filePath));
    return patches.filter((patch) => patch.trim()).join("\n");
  }

  private async trackedDiff(sha: string, filePaths: string[] | null, options: DiffOptions, hideJavaImports: boolean): Promise<string> {
    if (filePaths && filePaths.length === 0) return "";
    if (sha === WORKTREE_CHANGE_SHA) {
      const args = ["diff", "--patch", "--find-renames"];
      if (options.ignoreWhitespace) args.push("--ignore-all-space");
      if (hideJavaImports) args.push(`--ignore-matching-lines=${javaImportLineRegex}`);
      args.push("HEAD");
      if (filePaths) args.push("--", ...filePaths);
      return this.git.raw(args);
    }

    const args = ["show", "--format=", "--find-renames", "--patch"];
    if (options.ignoreWhitespace) args.push("--ignore-all-space");
    if (hideJavaImports) args.push(`--ignore-matching-lines=${javaImportLineRegex}`);
    args.push(sha);
    if (filePaths) args.push("--", ...filePaths);
    return this.git.raw(args);
  }

  private async firstParent(sha: string): Promise<string | null> {
    const raw = (await this.git.raw(["rev-list", "--parents", "-n", "1", sha])).trim();
    return raw.split(/\s+/)[1] ?? null;
  }

  private async fileContentsAt(ref: string, filePath: string): Promise<string> {
    try {
      return await this.git.raw(["show", `${ref}:${filePath}`]);
    } catch {
      return "";
    }
  }

  private async defaultBranchRef(): Promise<string | null> {
    const currentBranch = await this.branch();
    const symbolicRefs = ["refs/remotes/upstream/HEAD", "refs/remotes/origin/HEAD"];
    for (const ref of symbolicRefs) {
      try {
        const target = (await this.git.raw(["symbolic-ref", "--quiet", "--short", ref])).trim();
        if (target && await this.refExists(target)) return target;
      } catch {
        // Try explicit branch names below.
      }
    }

    const candidates = [
      "upstream/main",
      "origin/main",
      "main",
      "upstream/master",
      "origin/master",
      "master",
    ];
    for (const candidate of candidates) {
      if (candidate === currentBranch) continue;
      if (await this.refExists(candidate)) return candidate;
    }
    return null;
  }

  private async refExists(ref: string): Promise<boolean> {
    try {
      await this.git.raw(["cat-file", "-e", `${ref}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }

  private async stopAtAuthorBoundary(oldestFirstShas: string[]): Promise<string[]> {
    if (oldestFirstShas.length <= 1) return oldestFirstShas;
    const headAuthorEmail = await this.authorEmail(oldestFirstShas[oldestFirstShas.length - 1]);
    const newestFirstSameAuthor: string[] = [];
    for (const sha of [...oldestFirstShas].reverse()) {
      if (await this.authorEmail(sha) !== headAuthorEmail) break;
      newestFirstSameAuthor.push(sha);
    }
    return newestFirstSameAuthor.reverse();
  }

  private async authorEmail(ref: string): Promise<string> {
    return (await this.git.raw(["show", "-s", "--format=%ae", ref])).trim();
  }

  private async hasWorkingTreeChanges(): Promise<boolean> {
    return (await this.git.raw(["status", "--porcelain=v1", "--untracked-files=all"])).trim().length > 0;
  }

  private async worktreeCommit(): Promise<CommitSummary> {
    const [authorName, authorEmail, patchId] = await Promise.all([
      this.git.raw(["config", "user.name"]).then((value) => value.trim()).catch(() => ""),
      this.git.raw(["config", "user.email"]).then((value) => value.trim()).catch(() => ""),
      this.worktreePatchId(),
    ]);
    return {
      sha: WORKTREE_CHANGE_SHA,
      parents: [await this.head()],
      authorName,
      authorEmail,
      timestamp: Math.floor(Date.now() / 1000),
      subject: "Working tree changes",
      patchId,
      reviewed: false,
      commentCount: 0,
    };
  }

  private async worktreePatchId(): Promise<string> {
    const patch = [
      await this.git.raw(["diff", "--patch", "--find-renames", "HEAD"]),
      ...await this.untrackedFilePatches(null),
    ].filter((entry) => entry.trim()).join("\n");
    if (!patch.trim()) return "";
    const result = spawnSync("git", ["patch-id", "--stable"], {
      cwd: this.worktree,
      input: patch,
      encoding: "utf8",
    });
    if (result.status !== 0) {
      throw new Error(result.stderr || "git patch-id failed");
    }
    return result.stdout.trim().split(/\s+/)[0] ?? "";
  }

  private async worktreeChangedFiles(): Promise<ChangedFile[]> {
    const statuses = (await this.git.raw(["diff", "--name-status", "-M", "HEAD"]))
      .split("\n")
      .filter(Boolean);
    const stats = (await this.git.raw(["diff", "--numstat", "-M", "HEAD"]))
      .split("\n")
      .filter(Boolean);
    const statByPath = new Map<string, { additions: number; deletions: number }>();
    for (const line of stats) {
      const parts = line.split("\t");
      const filePath = parts.at(-1);
      if (!filePath) continue;
      statByPath.set(filePath, {
        additions: parts[0] === "-" ? 0 : Number(parts[0]),
        deletions: parts[1] === "-" ? 0 : Number(parts[1]),
      });
    }
    const trackedFiles = statuses.map((line) => {
      const parts = line.split("\t");
      const status = parts[0] ?? "";
      const filePath = parts.at(-1) ?? "";
      const oldPath = status.startsWith("R") && parts.length === 3 ? parts[1] : null;
      const stat = statByPath.get(filePath) ?? { additions: 0, deletions: 0 };
      return { path: filePath, oldPath, status, ...stat, reviewed: false, commentCount: 0 };
    });
    const trackedPaths = new Set(trackedFiles.map((file) => file.path));
    const untrackedFiles = await Promise.all((await this.untrackedFiles())
      .filter((filePath) => !trackedPaths.has(filePath))
      .map(async (filePath) => ({
        path: filePath,
        oldPath: null,
        status: "A",
        additions: await this.lineCount(filePath),
        deletions: 0,
        reviewed: false,
        commentCount: 0,
      })));
    return [...trackedFiles, ...untrackedFiles];
  }

  private async worktreeDiffFileContents(filePath: string | null): Promise<DiffFileContents[]> {
    const files = await this.worktreeChangedFiles();
    const filteredFiles = filePath
      ? files.filter((file) => file.path === filePath || file.oldPath === filePath)
      : files;

    return Promise.all(filteredFiles.map(async (file) => {
      const oldPath = file.oldPath ?? file.path;
      const [oldContents, newContents] = await Promise.all([
        !file.status.startsWith("A") ? this.fileContentsAt("HEAD", oldPath) : Promise.resolve(""),
        !file.status.startsWith("D") ? this.worktreeFileContents(file.path) : Promise.resolve(""),
      ]);
      return {
        path: file.path,
        oldPath: file.oldPath,
        oldContents,
        newContents,
      };
    }));
  }

  private async worktreeFileContents(filePath: string): Promise<string> {
    try {
      return await fs.readFile(path.join(this.repoRoot, filePath), "utf8");
    } catch {
      return "";
    }
  }

  private async untrackedFiles(): Promise<string[]> {
    return (await this.git.raw(["ls-files", "--others", "--exclude-standard", "-z"]))
      .split("\0")
      .filter(Boolean);
  }

  private async untrackedFilePatches(filePath: string | null): Promise<string[]> {
    const files = (await this.untrackedFiles()).filter((candidate) => !filePath || candidate === filePath);
    return Promise.all(files.map((candidate) => this.untrackedFilePatch(candidate)));
  }

  private async untrackedFilePatch(filePath: string): Promise<string> {
    const contents = await this.worktreeFileContents(filePath);
    const lines = contents.split("\n");
    const hasTrailingNewline = contents.endsWith("\n");
    const patchLines = [
      `diff --git a/${filePath} b/${filePath}`,
      "new file mode 100644",
      "index 0000000..0000000",
      "--- /dev/null",
      `+++ b/${filePath}`,
      `@@ -0,0 +1,${contents.length === 0 ? 0 : hasTrailingNewline ? lines.length - 1 : lines.length} @@`,
    ];
    const contentLines = hasTrailingNewline ? lines.slice(0, -1) : lines;
    patchLines.push(...contentLines.map((line) => `+${line}`));
    if (contents.length > 0 && !hasTrailingNewline) patchLines.push("\\ No newline at end of file");
    return patchLines.join("\n");
  }

  private async lineCount(filePath: string): Promise<number> {
    const contents = await this.worktreeFileContents(filePath);
    if (!contents) return 0;
    return contents.endsWith("\n") ? contents.split("\n").length - 1 : contents.split("\n").length;
  }
}

function normalizeDiffOptions(options: Partial<DiffOptions> | undefined): DiffOptions {
  return {
    hideJavaImports: options?.hideJavaImports ?? defaultDiffOptions.hideJavaImports,
    ignoreWhitespace: options?.ignoreWhitespace ?? defaultDiffOptions.ignoreWhitespace,
  };
}

function isJavaChangedFile(file: ChangedFile): boolean {
  return isJavaPath(file.path) || (file.oldPath ? isJavaPath(file.oldPath) : false);
}

function isJavaPath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(".java");
}
