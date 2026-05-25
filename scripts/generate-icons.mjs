import { readFile, writeFile } from "node:fs/promises";
import { mkdir, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceSvg = path.join(root, "assets", "icon.svg");
const buildDir = path.join(root, "build");
const iconsetDir = path.join(buildDir, "icon.iconset");
const iconPng = path.join(buildDir, "icon.png");
const iconIcns = path.join(buildDir, "icon.icns");

const iconSizes = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
];

await rm(buildDir, { force: true, recursive: true });
await mkdir(iconsetDir, { recursive: true });
await renderSourceIcon();

for (const [filename, size] of iconSizes) {
  await run("sips", ["-z", String(size), String(size), iconPng, "--out", path.join(iconsetDir, filename)]);
}

await run("iconutil", ["-c", "icns", iconsetDir, "-o", iconIcns]);

async function renderSourceIcon() {
  const svg = await readFile(sourceSvg);
  const renderer = new Resvg(svg, {
    background: "transparent",
    fitTo: { mode: "width", value: 1024 },
  });
  await writeFile(iconPng, renderer.render().asPng());
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} exited with status ${code}`));
    });
  });
}
