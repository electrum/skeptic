import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const releaseDir = path.resolve("release");
const appPath = findPackagedApp(releaseDir);

if (!appPath) {
  console.error("Could not find a packaged Skeptic.app under release/.");
  process.exit(1);
}

const child = spawn("open", ["-n", "-W", appPath], { stdio: "inherit" });
child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});

function findPackagedApp(root) {
  if (!isDirectory(root)) return null;

  const apps = readdirSync(root)
    .map((entry) => path.join(root, entry, "Skeptic.app"))
    .filter(isRunnableApp)
    .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);

  return apps[0] ?? null;
}

function isRunnableApp(appPath) {
  return isDirectory(appPath) && existsSync(path.join(appPath, "Contents/MacOS/Skeptic"));
}

function isDirectory(filePath) {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}
