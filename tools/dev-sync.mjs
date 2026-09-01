#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

const HOME = os.homedir();
const CLAUDE_DIR = path.join(HOME, ".claude");

const SECRET_PATTERNS = [
  { name: "Claude OAuth トークン", re: /sk-ant-(oat|api)\w*-/ },
  { name: "秘密鍵", re: /-----BEGIN (RSA |OPENSSH |EC |PGP )?PRIVATE KEY-----/ },
  { name: "AWS アクセスキー", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "GitHub トークン", re: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
];
const SECRET_FILENAMES = [/(^|\/)\.env($|\.)/, /(^|\/)\.credentials\.json$/, /(^|\/)id_(rsa|ed25519)$/];

function git(args, cwd, { capture = false } = {}) {
  return execFileSync("git", args, {
    cwd, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit", encoding: "utf8",
  });
}
function tryGit(args, cwd) {
  try { return { ok: true, out: git(args, cwd, { capture: true }).trim() }; }
  catch (e) { return { ok: false, out: String(e.stderr || e.message).trim() }; }
}
function fail(msg) { console.error(`\n[中止] ${msg}\n`); process.exit(1); }

function repoRoot(dir) {
  const r = tryGit(["rev-parse", "--show-toplevel"], dir);
  return r.ok ? path.resolve(r.out) : null;
}
function assertSafeRepo(dir, label) {
  const root = repoRoot(dir);
  if (!root) return null;
  if (root === path.resolve(HOME)) {
    fail(`${label}: リポジトリのルートがホームディレクトリ (${HOME}) です。\n` +
      `       ホーム全体が Git 管理下に入っています。~/.git を確認してください。`);
  }
  return root;
}

function pullRepo(dir, label) {
  const root = assertSafeRepo(dir, label);
  if (!root) { console.log(`\n=== ${label}: Gitリポジトリではありません（スキップ） ===`); return; }
  console.log(`\n=== ${label}: pull (${root}) ===`);
  try { git(["pull", "--rebase", "--autostash"], root); }
  catch {
    const st = tryGit(["status", "--short", "--branch"], root);
    console.error(st.out);
    fail(`${label} の pull に失敗しました。以降の同期を中止します。\n` +
      `       git rebase --abort / git stash list を確認してください。`);
  }
}

function scanForSecrets(root) {
  const hits = [];
  const files = tryGit(["status", "--porcelain", "-z"], root);
  if (!files.ok) return hits;
  const entries = files.out.split("\0").filter(Boolean).map((l) => l.slice(3)).filter(Boolean);
  for (const rel of entries) {
    for (const re of SECRET_FILENAMES) {
      if (re.test(rel)) hits.push(`${rel}（ファイル名が秘密情報のパターンに一致）`);
    }
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.statSync(abs); } catch { continue; }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
    let text;
    try { text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    for (const { name, re } of SECRET_PATTERNS) {
      if (re.test(text)) hits.push(`${rel}（${name} らしき文字列を検出）`);
    }
  }
  return [...new Set(hits)];
}

async function confirm(question) {
  const rl = createInterface({ input: stdin, output: stdout });
  const answer = (await rl.question(`${question} [y/N]: `)).trim().toLowerCase();
  rl.close();
  return answer === "y" || answer === "yes";
}

async function saveRepo(dir, label, message, autoYes) {
  const root = assertSafeRepo(dir, label);
  if (!root) return;
  const status = tryGit(["status", "--porcelain"], root);
  if (!status.ok) return;
  if (!status.out) { console.log(`\n=== ${label}: 変更なし ===`); return; }

  console.log(`\n=== ${label}: 変更内容 (${root}) ===`);
  git(["status", "--short"], root);
  const stat = tryGit(["diff", "--stat", "HEAD"], root);
  if (stat.ok && stat.out) console.log(stat.out);

  const secrets = scanForSecrets(root);
  if (secrets.length) {
    console.error(`\n!!! 秘密情報の可能性があるファイルが含まれています:`);
    for (const s of secrets) console.error(`    - ${s}`);
    fail(`${label}: push を中止しました。.gitignore を修正してください。`);
  }

  if (!autoYes && !(await confirm(`${label}: 上記をコミットして GitHub へ push しますか？`))) {
    console.log(`=== ${label}: スキップしました ===`); return;
  }

  git(["add", "-A"], root);
  git(["commit", "-m", message], root);
  try { git(["push"], root); }
  catch {
    fail(`${label}: push に失敗しました（コミットは済んでいます）。\n` +
      `       リモート設定と認証を確認して、手動で git push してください。`);
  }
}

const [, , cmd, ...rest] = process.argv;
const autoYes = rest.includes("--yes");
const words = rest.filter((w) => w !== "--yes");
const projectDir = process.cwd();

if (path.resolve(projectDir) === path.resolve(HOME)) {
  fail("ホームディレクトリで実行されています。プロジェクトフォルダへ移動してください。");
}

if (cmd === "start") {
  pullRepo(CLAUDE_DIR, "~/.claude");
  pullRepo(projectDir, "project");
} else if (cmd === "save") {
  const message = words.join(" ") || `session update ${new Date().toISOString()}`;
  await saveRepo(CLAUDE_DIR, "~/.claude", message, autoYes);
  await saveRepo(projectDir, "project", message, autoYes);
} else {
  console.log("usage: node dev-sync.mjs start|save [message] [--yes]");
  process.exit(2);
}
