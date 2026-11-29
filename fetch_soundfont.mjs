#!/usr/bin/env node
// 下載「高音質」音源(GeneralUser GS 2.0.3,作者授權可自由使用與散布,全文在 soundfonts/GeneralUser-GS_License.txt)到 soundfonts/。
// 這個檔 32MB,不進 git:本機與 GitHub 打包網頁時各自跑一次這支,網頁用的是自己放的那一份(作者要求不要直接連他的檔)。
// 已經有、而且檢查碼對,就不重下。來源釘在作者 GitHub 的某一個版本,檔案被換掉時檢查碼會擋下。
// 為什麼換掉 MuseScore General(2026-11-24):那份有立體聲錄音,alphaTab 讀不了,碰到鋼琴的歌播到一半會整首沒聲音。
//   node fetch_soundfont.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/97049183643d5fc5a9322a69c5b09efb667c6c3a/GeneralUser-GS.sf2";
const SHA256 = "9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe";   // 2.0.3 版,2026-02-23,32,319,396 bytes
const target = path.join(root, "soundfonts", "GeneralUser-GS.sf2");

const digest = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

if (fs.existsSync(target) && digest(fs.readFileSync(target)) === SHA256) {
  console.log(`已經有了:${target}`);
  process.exit(0);
}
console.log(`下載 ${SOURCE}`);
const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`下載失敗:HTTP ${response.status}`);
const data = Buffer.from(await response.arrayBuffer());
if (digest(data) !== SHA256) throw new Error("檢查碼不對,檔案可能被換過,不使用");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, data);
console.log(`完成:${target}(${data.length} bytes)`);
