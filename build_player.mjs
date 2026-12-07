#!/usr/bin/env node
// 把 alphaTab、樂譜字型、音源、所有樂譜檔,全部塞進一份 output/score_player.html。
// 為什麼要塞成一份:開一個網址就能用,不會發生「少帶了旁邊某個檔」的問題。

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const at = path.join(root, "node_modules", "@coderline", "alphatab", "dist");

const paths = {
  template: path.join(root, "web", "player.html"),
  css: path.join(root, "web", "player.css"),
  icons: path.join(root, "web", "icons.js"),
  app: path.join(root, "web", "player.js"),
  editor: path.join(root, "web", "editor.js"),
  editorScore: path.join(root, "web", "editor_score.js"),
  saxfingering: path.join(root, "web", "saxfingering.js"),
  theory: path.join(root, "web", "theory.js"),
  fretboard: path.join(root, "web", "fretboard.js"),
  keydetect: path.join(root, "web", "keydetect.js"),
  retune: path.join(root, "web", "retune.js"),
  songlist: path.join(root, "web", "songlist.js"),
  folders: path.join(root, "web", "folders.js"),
  alphatab: path.join(at, "alphaTab.min.js"),
  font: path.join(at, "font", "Bravura.woff2"),
  // sf3 比 sf2 小了 37%(977KB vs 1.35MB),聽起來一樣,所以用 sf3。
  soundfont: path.join(at, "soundfont", "sonivox.sf3"),
  scores: path.join(root, "scores"),
  generated: path.join(root, "output"),
  output: path.join(root, "output", "score_player.html"),
};

for (const [name, filePath] of Object.entries(paths)) {
  if (["output", "scores", "generated"].includes(name)) continue;
  if (!fs.existsSync(filePath)) throw new Error(`少了打包要用的檔案:${filePath}`);
}

// 播放器裡有哪些曲子:output/ 裡由產生器產出的 MusicXML 排在前面,再加上 scores/ 底下所有樂譜檔。
// 兩個資料夾都可以不存在;alphaTab 讀得懂 Guitar Pro 3~7 與 MusicXML,所以不必先轉檔。
const READABLE = new Set([".gp", ".gp3", ".gp4", ".gp5", ".gpx", ".musicxml", ".xml", ".mxl"]);
const listScores = (dir, exts) => (fs.existsSync(dir)
  ? fs.readdirSync(dir).sort()
    .filter((name) => exts.has(path.extname(name).toLowerCase()))
    .map((name) => path.join(dir, name))
  : []);
const songFiles = [
  ...listScores(paths.generated, new Set([".musicxml"])),
  ...listScores(paths.scores, READABLE),
];
if (!songFiles.length) throw new Error("scores/ 裡一份樂譜都沒有");

// 每一首是哪天放進來的(曲目清單的「最新加入」照這個排):git 第一次出現的那天;
// 還沒 commit、或沒有 git 歷史(例如只抓了最新一版)時,用檔案日期。
const addedOn = (file) => {
  try {
    const out = execFileSync("git", ["log", "--follow", "--diff-filter=A", "--format=%cs", "--", file],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop();
    if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return out;
  } catch { /* 沒有 git:用檔案日期 */ }
  return fs.statSync(file).mtime.toISOString().slice(0, 10);
};

// 曲目清單上寫譜裡的歌名與歌手(不是檔名),用 alphaTab 自己讀檔案。
// 讀不到,或兩份譜歌名歌手一模一樣(同一首的不同份),就用檔名分辨。檔名尾端的括號版本標記一律保留。
const alphaTab = await import(pathToFileURL(path.join(at, "alphaTab.mjs")).href).catch(() => null);
const fromFileName = (file) => path.basename(file, path.extname(file)).replace(/_/g, " ");
const readInfo = (file) => {
  try {
    const settings = new alphaTab.Settings();
    settings.importer.encoding = /\.(gp3|gp4|gp5)$/i.test(file) ? "windows-1252" : "utf-8";
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(fs.readFileSync(file)), settings);
    const clean = (text) => String(text ?? "").trim().replace(/^['"「『](.*)['"」』]$/, "$1").trim();
    const title = clean(score.title);
    return title ? { title, artist: clean(score.artist) } : null;
  } catch {
    return null;
  }
};
const infos = songFiles.map((file) => readInfo(file));
const library = songFiles.map((file, i) => {
  const info = infos[i];
  const twin = info && infos.some((other, j) => j !== i && other && other.title === info.title && other.artist === info.artist);
  let { title, artist } = info && !twin ? info : { title: fromFileName(file), artist: "" };
  const tag = /\([^)]+\)$/.exec(fromFileName(file))?.[0];
  if (tag && !title.includes(tag)) title += ` ${tag}`;
  return { file: path.basename(file), title, artist, added: addedOn(file), data: fs.readFileSync(file).toString("base64") };
});

const escapeScript = (value) => value.replaceAll("</script", "<\\/script");
const assets = {
  font: fs.readFileSync(paths.font).toString("base64"),
  soundfont: fs.readFileSync(paths.soundfont).toString("base64"),
};

const replacements = {
  "/*__PLAYER_CSS__*/": fs.readFileSync(paths.css, "utf8"),
  "/*__ALPHATAB_JS__*/": escapeScript(fs.readFileSync(paths.alphatab, "utf8")),
  "/*__ASSETS__*/": escapeScript(
    `window.AT_ASSETS=${JSON.stringify(assets)};window.SCORE_LIBRARY=${JSON.stringify(library)};`,
  ),
  // 圖示要排在播放器前面 —— 播放器一開始就會用 icon() 換播放鍵的圖
  "/*__ICONS_JS__*/": escapeScript(fs.readFileSync(paths.icons, "utf8")),
  "/*__PLAYER_JS__*/": escapeScript(fs.readFileSync(paths.app, "utf8")),
  "/*__EDITOR_JS__*/": escapeScript(fs.readFileSync(paths.editor, "utf8")),
  "/*__EDITOR_SCORE_JS__*/": escapeScript(fs.readFileSync(paths.editorScore, "utf8")),
  // 薩克斯風要排在指板前面 —— 指板會去呼叫 window.scoreSaxFingering。
  "/*__SAXFINGERING_JS__*/": escapeScript(fs.readFileSync(paths.saxfingering, "utf8")),
  "/*__THEORY_JS__*/": escapeScript(fs.readFileSync(paths.theory, "utf8")),
  "/*__FRETBOARD_JS__*/": escapeScript(fs.readFileSync(paths.fretboard, "utf8")),
  "/*__KEYDETECT_JS__*/": escapeScript(fs.readFileSync(paths.keydetect, "utf8")),
  // 我的吉他要排在編輯器後面 —— 它改譜走編輯器的排隊與重畫
  "/*__RETUNE_JS__*/": escapeScript(fs.readFileSync(paths.retune, "utf8")),
  // 我的資料夾要排在曲目清單前面 —— 曲目清單一開始就會去問它記了哪些資料夾
  "/*__FOLDERS_JS__*/": escapeScript(fs.readFileSync(paths.folders, "utf8")),
  // 曲目清單要排在最後 —— 打開播放器先開哪一首由它決定(等全部載完才開始)
  "/*__SONGLIST_JS__*/": escapeScript(fs.readFileSync(paths.songlist, "utf8")),
};

let html = fs.readFileSync(paths.template, "utf8");
for (const [marker, value] of Object.entries(replacements)) {
  if (!html.includes(marker)) throw new Error(`樣板裡少了這個記號:${marker}`);
  html = html.replace(marker, () => value);
}

fs.mkdirSync(path.dirname(paths.output), { recursive: true });
fs.writeFileSync(paths.output, html);

const megabytes = (fs.statSync(paths.output).size / 1024 / 1024).toFixed(1);
console.log(`${paths.output}  (${library.length} 首 / ${megabytes} MB)`);
for (const song of library) console.log(`  · ${song.file}`);
