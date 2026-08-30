#!/usr/bin/env node
// ~/.claude/tools/dev-sync.mjs
import { execSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const CLAUDE_DIR = path.join(os.homedir(), ".claude");

function run(cmd, cwd) { execSync(cmd, { cwd, stdio: "inherit" }); }

function isGitRepo(dir) {
  try { execSync("git rev-parse --is-inside-work-tree", { cwd: dir, stdio: "ignore" }); return true; }
  catch { return false; }
}

function pullRepo(dir, label) {
  if (!isGitRepo(dir)) return;
  console.log(`\n=== ${label}: pull ===`);
  run("git pull --rebase --autostash", dir);
}

function saveRepo(dir, label, message) {
  if (!isGitRepo(dir)) return;
  const status = execSync("git status --porcelain", { cwd: dir }).toString().trim();
  if (!status) { console.log(`\n=== ${label}: 変更なし ===`); return; }
  console.log(`\n=== ${label}: save ===`);
  run("git add -A", dir);
  run(`git commit -m "${message}"`, dir);
  run("git push", dir);
}

const [, , cmd, ...rest] = process.argv;
const projectDir = process.cwd();

if (cmd === "start") {
  pullRepo(CLAUDE_DIR, "~/.claude");
  pullRepo(projectDir, "project");
} else if (cmd === "save") {
  const message = rest.join(" ") || `session update ${new Date().toISOString()}`;
  saveRepo(CLAUDE_DIR, "~/.claude", message);
  saveRepo(projectDir, "project", message);
} else {
  console.log("usage: node dev-sync.mjs  [message]");
}