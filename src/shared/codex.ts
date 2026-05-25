export function codexThreadProjectName(cwd: string | null | undefined, fallbackProject?: string | null): string {
  const project = fallbackProject?.trim();
  if (project) return project;

  const basename = pathBasename(cwd);
  return basename || "Codex";
}

export function isCodexChatCwd(cwd: string | null | undefined): boolean {
  if (!cwd) return false;

  const parts = cwd.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts.some((part, index) => (
    part === "Documents"
    && parts[index + 1] === "Codex"
    && /^\d{4}-\d{2}-\d{2}$/.test(parts[index + 2] ?? "")
    && Boolean(parts[index + 3])
  ));
}

function pathBasename(cwd: string | null | undefined): string {
  const compact = cwd?.replaceAll("\\", "/").replace(/\/+$/, "").trim();
  if (!compact) return "";
  return compact.slice(compact.lastIndexOf("/") + 1);
}
