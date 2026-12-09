#!/usr/bin/env node
// 用真的 Chrome 操作播放器,逐項驗。 rc=0 不代表好看,截圖要用眼睛看過。
//
// 為什麼要起一個臨時的網頁伺服器:
//   alphaTab 的合成器住在背景執行緒,而瀏覽器不讓 file:// 的網頁開背景執行緒。
//   用 file:// 測等於只測得到「看得見」,測不到「聽得到」。
//   這個伺服器只綁 127.0.0.1、用系統隨機給的埠、測完就關,不是交付用的。

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const root = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(root, "output", "score_player.html");
const shots = {
  main: path.join(root, "tmp", "player-main.png"),
  tabOnly: path.join(root, "tmp", "player-tab-only.png"),
  firstSong: path.join(root, "tmp", "player-first-song.png"),
  looping: path.join(root, "tmp", "player-loop.png"),
  cursor: path.join(root, "tmp", "player-cursor.png"),
  dark: path.join(root, "tmp", "player-dark.png"),
  editor: path.join(root, "tmp", "player-editor.png"),
  fretboard: path.join(root, "tmp", "player-fretboard.png"),
  sax: path.join(root, "tmp", "player-sax.png"),
  fretboardFret: path.join(root, "tmp", "player-fretboard-fret.png"),
  theory: path.join(root, "tmp", "player-theory.png"),
  newScore: path.join(root, "tmp", "player-new-score.png"),
  circle: path.join(root, "tmp", "player-circle.png"),
  saxOnGuitar: path.join(root, "tmp", "player-sax-on-guitar.png"),
  myGuitar: path.join(root, "tmp", "player-my-guitar.png"),
  myGuitarDialog: path.join(root, "tmp", "player-my-guitar-dialog.png"),
  circleScales: path.join(root, "tmp", "player-circle-scales.png"),
  songs: path.join(root, "tmp", "player-songs.png"),
};
if (!fs.existsSync(htmlPath)) throw new Error(`找不到播放器:${htmlPath}。先跑 npm run build`);
fs.mkdirSync(path.join(root, "tmp"), { recursive: true });

const html = fs.readFileSync(htmlPath);
// 只給測試用的公版譜:鋼琴版快樂頌(沒有弦的軌、MusicXML、譜庫與資料夾的假檔都用它),不打包進播放器
const PIANO = path.join(root, "test_scores", "Ode_to_Joy_Piano.musicxml");
const scoreFile = (name) => [path.join(root, "scores", name), path.join(root, "test_scores", name)].find((f) => fs.existsSync(f));
const guitarStore = { list: [], posts: 0 };
// 假裝成有譜庫的網站:幾首假的歌,檔案都是公版的快樂頌(公開版也跑得了)。
// serveRecent 平常關著:前面的檢查會一直換歌,最近打開一記下來,之後每開一頁都會先開那首,預設曲目就不是第一首了。
const libraryStore = {
  serveRecent: false, recent: [], posts: 0,
  songs: [
    { title: "測試歌甲", artist: "測試歌手", group: "zh", files: [
      { name: "甲.musicxml", dir: "測試", url: "/_tool/test/Ode_to_Joy_Piano.musicxml", enc: "", added: "2099-01-02" },
      { name: "甲-第二份.musicxml", dir: "測試/第二份", url: "/_tool/test/v2/Ode_to_Joy_Piano.musicxml", enc: "windows-1252", added: "2001-01-01" },
    ] },
    { title: "Test Song B", artist: "", group: "en", files: [
      { name: "b.musicxml", dir: "", url: "/_tool/test/b/Ode_to_Joy_Piano.musicxml", enc: "", added: "2001-01-02" },
    ] },
    { title: "讀不到的歌", artist: "", group: "ja", files: [
      { name: "missing.gp5", dir: "", url: "/_tool/test/missing.gp5", enc: "", added: "" },
    ] },
  ],
};
const server = http.createServer((request, response) => {
  if (request.url.startsWith("/player")) {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  } else if (request.url.startsWith("/scores/")) {
    // 給「網址帶譜進來」(?src=)測試用:只送 scores/ 底下的檔,取檔名那一段,不讓 ../ 跳出去
    const file = scoreFile(path.basename(decodeURIComponent(request.url.slice(8))));
    if (file) response.writeHead(200).end(fs.readFileSync(file));
    else response.writeHead(404).end();
  } else if (request.url.startsWith("/soundfonts/")) {
    // 高音質音源:專案 soundfonts/ 底下有才送(公開版沒帶這個 40MB 的檔,測試會改測「網站上沒有」那條路)
    const file = path.join(root, "soundfonts", path.basename(decodeURIComponent(request.url.slice(12))));
    if (fs.existsSync(file)) {
      response.writeHead(200, { "content-length": fs.statSync(file).size });
      fs.createReadStream(file).pipe(response);
    } else response.writeHead(404).end();
  } else if (request.url.startsWith("/_tool/test/")) {
    // 譜庫的檔:只取檔名那一段,送 scores/ 底下同名的檔
    const file = scoreFile(path.basename(decodeURIComponent(request.url)));
    if (file) response.writeHead(200).end(fs.readFileSync(file));
    else response.writeHead(404).end();
  } else if (request.url === "/api/score_library") {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      ok: true, songs: libraryStore.songs, generated: "2099-01-02 06:00",
      recent: libraryStore.serveRecent ? libraryStore.recent : [],
    }));
  } else if (request.url === "/api/score_inbox" && request.method === "POST") {
    // 假裝成搬好一首:清單多一首「我下載的譜」,回網站會講的那句話
    libraryStore.inboxPosts = (libraryStore.inboxPosts ?? 0) + 1;
    if (!libraryStore.songs.some((s) => s.group === "dl")) {
      libraryStore.songs.push({ title: "剛下載的歌", artist: "下載歌手", group: "dl", files: [
        { name: "剛下載的歌.musicxml", dir: "我下載的譜", url: "/_tool/test/dl/Ode_to_Joy_Piano.musicxml", enc: "", added: "2099-01-03" },
      ] });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ok: true, state: "done", moved: [{ name: "剛下載的歌.musicxml", saved_as: "剛下載的歌.musicxml" }],
        already: [], waiting: [], errors: [], msg: "收進 1 首:剛下載的歌" }));
    } else {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        ok: false, state: "unreachable", moved: [], already: [], waiting: [], errors: [], msg: "連不到放下載的電腦,這次沒搬" }));
    }
  } else if (request.url === "/api/score_recent" && request.method === "POST") {
    let body = "";
    request.on("data", (c) => { body += c; });
    request.on("end", () => {
      const { key } = JSON.parse(body);
      libraryStore.posts += 1;
      libraryStore.recent = [key, ...libraryStore.recent.filter((k) => k !== key)].slice(0, 10);
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, recent: libraryStore.recent }));
    });
  } else if (request.url === "/api/score_guitars") {
    // 假裝成存得了設定的網站:「我的吉他」清單存在伺服器上。存的內容放記憶體,測完就沒了
    if (request.method === "POST") {
      let body = "";
      request.on("data", (c) => { body += c; });
      request.on("end", () => {
        guitarStore.posts += 1;
        guitarStore.list = JSON.parse(body).guitars;
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      });
    } else response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, guitars: guitarStore.list }));
  } else if (request.url === "/favicon.ico") {
    response.writeHead(204).end();  // 瀏覽器一定會要,不回它就會在主控台留一條假的錯誤
  } else {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/player`;

const browser = await chromium.launch({
  headless: true,
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
// 播放器預設會自己換成高音質音源(背景下載 32MB)。其他檢查用不到,先記成「標準」:省時間,也不會半路換音源。
// 測預設行為的那一段用 rawNewContext。
const keepStandard = () => {
  try { if (!localStorage.getItem("scorePlayerSoundfontAll")) localStorage.setItem("scorePlayerSoundfontAll", "standard"); } catch { /* 沒關係 */ }
};
const rawNewContext = browser.newContext.bind(browser);
const rawNewPage = browser.newPage.bind(browser);
browser.newContext = async (...args) => {
  const ctx = await rawNewContext(...args);
  await ctx.addInitScript(keepStandard);
  return ctx;
};
browser.newPage = async (...args) => {
  const pg = await rawNewPage(...args);
  await pg.addInitScript(keepStandard);
  return pg;
};

const problems = [];
const check = (label, condition, detail = "") => {
  if (condition) console.log(`check: ${label}`);
  else problems.push(`${label}${detail ? ` — ${detail}` : ""}`);
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const consoleErrors = [];
  // 連同第一層呼叫位置一起記,不然只有一句訊息查不到是哪裡丟的
  page.on("pageerror", (error) => consoleErrors.push(`${error.message} @ ${(error.stack ?? "").split("\n").slice(1, 3).map((l) => l.trim()).join(" < ")}`));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" && !text.includes("favicon")) consoleErrors.push(text);
  });

  const snapshot = () => page.evaluate(() => window.scorePlayer.getSnapshot());
  // 換歌:按左上角的曲目按鈕,在清單「播放器內建」那一組點第 index 首
  const pickSong = async (pg, index) => {
    await pg.click("#song-button");
    await pg.click(`#song-list [data-group='builtin'] .song-pick[data-index='${index}']`);
  };
  const builtinTitles = (pg) => pg.$$eval("#song-list [data-group='builtin'] .song-pick .song-title", (els) => els.map((e) => e.textContent));
  // 找內建的某一首:比對歌名或檔名(清單上寫譜裡的歌名,測試設定寫的多半是檔名)。
  // 順序跟內建清單一樣,找到的位置就是 pickSong 的 index
  const builtinLabels = (pg) => pg.evaluate(() => library.map((x) => `${x.title} ${x.file.replace(/\.[^.]+$/, "").replace(/_/g, " ")}`));
  const settle = async (ms = 400) => page.waitForTimeout(ms);
  // 只等 data-app-ready 不夠:切歌或切音軌會排版兩次,中間有一瞬間譜是空的。
  //    要等到「旗標是好的、而且畫面上真的有譜」才算排完。
  const rendered = async () => {
    await page.waitForFunction(
      () => document.querySelector(".app").dataset.appReady === "true"
        && document.querySelectorAll("#alphatab svg").length > 0,
      null, { timeout: 60000 },
    );
    await page.waitForTimeout(250);
  };

  // 切顯示方式,等這一次真的排完。排版在背景丟錯時 renderFinished 永遠不來,畫面會停在「正在排譜」,
  //    所以等不到就算失敗,不能只看按鈕亮了沒有。
  const switchStave = async (stave) => {
    const before = (await snapshot()).renders;
    const errorsBefore = consoleErrors.length;
    await page.click(`[data-stave='${stave}']`);
    const done = await page.waitForFunction((n) => window.scorePlayer.getSnapshot().renders > n, before, { timeout: 15000 })
      .then(() => true, () => false);
    await settle(350);   // 「正在排譜」是 300 毫秒後才蓋上來的,等過這個時間再看
    const after = await snapshot();
    return { done, overlay: after.overlay, staves: after.staves, shown: after.shownTracks,
             errors: consoleErrors.slice(errorsBefore) };
  };

  await page.goto(base, { waitUntil: "load" });
  await rendered();
  let snap = await snapshot();
  check("預設樂譜排出來了", snap.ready);
  const snap0Title = snap.title;   // 「?src= 不開」時要退回的就是這首

  // 指定曲目的檢查:測試用的 Guitar Pro 曲目與它的預期值寫在 scores/expected.json。
  // 有版權的曲目不隨公開版散布;沒有這份檔時,只跑不依賴特定曲目的檢查。
  const expectedPath = path.join(root, "scores", "expected.json");
  const expected = fs.existsSync(expectedPath) ? JSON.parse(fs.readFileSync(expectedPath, "utf8")) : {};
  const gp = expected.guitarPro ?? null;
  const songs = await builtinLabels(page);

  songSpecific: {
    if (!gp) {
      console.log("skip: scores/expected.json 沒有 Guitar Pro 測試曲目,略過指定曲目的檢查");
      break songSpecific;
    }
    // 曲目:切到 Guitar Pro 檔(直接讀,沒有先轉檔)
    const gpIndex = songs.findIndex((label) => label.includes(gp.label));
    check("曲目清單有 Guitar Pro 檔", gpIndex >= 0, songs.join(" / "));
    await pickSong(page, gpIndex);
    await page.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
    await rendered();
    snap = await snapshot();
    check(`Guitar Pro 檔直接讀進來(${snap.trackCount} 軌 / ${snap.barCount} 小節)`,
      snap.trackCount === gp.tracks && snap.barCount === gp.bars, JSON.stringify(snap.trackNames));
    check(`預設只看第一軌(${gp.tracks} 軌疊在一起會擠到一行只剩兩小節)`,
      snap.shownTracks.length === 1, JSON.stringify(snap.shownTracks));
    check("歌名與作者從檔案裡讀到", snap.title === gp.title && snap.artist === gp.artist,
      `${snap.title} / ${snap.artist}`);

    // 譜面:五線譜與六線譜要疊在一起(Guitar Pro 的預設)
    const staffLines = await page.locator("#alphatab svg").count();
    check("譜面畫出來了", staffLines > 0, `svg=${staffLines}`);
    await page.screenshot({ path: shots.main });

    // 播放器:要真的能出聲(音源有沒有載進去)
    await page.waitForFunction(() => window.scorePlayer.getSnapshot().playerReady, null, { timeout: 40000 });
    check("音源載好了,播得出聲音", (await snapshot()).playerReady);

    // 音軌清單:靜音、獨奏、只看一軌
    check("左邊列出 8 軌", await page.locator(".track").count() === 8);
    // gp5 的文字是 Windows-1252 存的,用 UTF-8 讀會把「Percusión」變成「Percusi◆n」。
    // 那種壞法不會報錯,只會靜靜地顯示錯字 —— 所以要驗。
    check("音軌名的西文字母沒變成亂碼",
      snap.trackNames.includes(gp.trackName), snap.trackNames.join(" / "));
    await page.locator(".track").nth(2).locator(".chip").first().click();
    await page.locator(".track").nth(5).locator(".chip").nth(1).click();
    snap = await snapshot();
    check("靜音與獨奏各自生效", snap.muted.includes(2) && snap.soloed.includes(5), JSON.stringify(snap));
    await page.locator(".track").nth(2).locator(".chip").first().click();
    await page.locator(".track").nth(5).locator(".chip").nth(1).click();

    await page.locator(".track").nth(2).locator(".track-name").click();
    await rendered();
    snap = await snapshot();
    check("點軌名只看那一軌", snap.shownTracks.length === 1 && snap.shownTracks[0] === 2, JSON.stringify(snap.shownTracks));
    await page.click("#track-all");
    await rendered();
    check("按全部顯示會把 8 軌一起排出來", (await snapshot()).shownTracks.length === 8);
    await page.locator(".track").first().locator(".track-name").click();
    await rendered();
    check("再點一軌會回到只看那一軌", (await snapshot()).shownTracks.length === 1);

    // 顯示方式:三種都要能切,而且要真的排得出來
    {
      const fileFlags = await page.evaluate(() => {
        const st = window.at.score.tracks[0].staves[0];
        return { std: st.showStandardNotation, tab: st.showTablature };
      });
      let r = await switchStave("Tab");
      check("吉他軌切到只看 TAB 譜:排得完、只剩 TAB 譜",
        r.done && r.overlay === null && r.errors.length === 0 && r.staves[0][0].std === false && r.staves[0][0].tab === true,
        JSON.stringify(r));
      await page.screenshot({ path: shots.tabOnly });
      // 存檔要存檔案本來的樣子,不把「現在只看 TAB」寫進檔案
      const saved = await page.evaluate(() => {
        const bytes = withFileStaves(() => new alphaTab.exporter.Gp7Exporter().export(window.at.score, window.at.settings));
        const back = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
        const st = back.tracks[0].staves[0];
        const now = window.at.score.tracks[0].staves[0];
        return { std: st.showStandardNotation, tab: st.showTablature, nowStd: now.showStandardNotation };
      });
      check(`只看 TAB 譜時存檔,檔案裡還是原本的譜表設定(五線譜 ${fileFlags.std}、TAB ${fileFlags.tab})`,
        saved.std === fileFlags.std && saved.tab === fileFlags.tab && saved.nowStd === false, JSON.stringify(saved));
      // 8 軌一起看:裡面有打擊軌,沒有 TAB 譜,不能讓整份排不出來
      await page.click("#track-all");
      await page.waitForFunction(() => window.scorePlayer.getSnapshot().shownTracks.length === 8);
      r = await switchStave("Score");
      check("8 軌一起切到只看五線譜:排得完、每一軌都只有五線譜",
        r.done && r.overlay === null && r.errors.length === 0 && r.staves.every((t) => t.every((x) => x.std && !x.tab)),
        JSON.stringify(r));
      r = await switchStave("Tab");
      check("8 軌一起切到只看 TAB 譜:排得完、打擊軌照舊畫五線譜",
        r.done && r.overlay === null && r.errors.length === 0
          && r.staves.every((t) => t.every((x) => x.std !== x.tab)),
        JSON.stringify(r));
      await page.locator(".track").first().locator(".track-name").click();
      await rendered();
      r = await switchStave("ScoreTab");
      check("切回五線譜＋TAB 譜:回到檔案本來的設定",
        r.done && r.errors.length === 0 && r.staves[0][0].std === fileFlags.std && r.staves[0][0].tab === fileFlags.tab,
        JSON.stringify(r));
    }

    // 跳小節
    await page.evaluate(() => window.scorePlayer.seekToBar(40));
    await settle();
    snap = await snapshot();
    check(`跳到第 40 小節(現在第 ${snap.bar} 小節)`, Math.abs(snap.bar - 40) <= 1, JSON.stringify(snap.bar));
    await page.click("#next-bar");
    await settle();
    const afterNext = (await snapshot()).bar;
    await page.click("#prev-bar");
    await settle();
    const afterPrev = (await snapshot()).bar;
    check("上一小節／下一小節會動", afterNext > snap.bar && afterPrev < afterNext, `${snap.bar}→${afterNext}→${afterPrev}`);

    // 練習用的開關
    // 速度直接打每分鐘幾拍:打原速的一半
    const half = await page.evaluate(() => Math.round(Number(document.querySelector("#speed-label").textContent.replace(/\D/g, "")) / 2));
    await page.fill("#speed-bpm", String(half));
    await page.press("#speed-bpm", "Enter");
    await settle(200);
    const sp = await snapshot();
    check(`速度直接打每分鐘幾拍(打 ${half},變成原速的 ${Math.round(sp.speed * 100)}%)`, Math.abs(sp.speed - 0.5) < 0.02, JSON.stringify(sp.speed));
    const beforeUp = (await snapshot()).speed;
    await page.click("#speed-up");
    const afterUp = await page.evaluate(() => Number(document.querySelector("#speed-bpm").value));
    await page.click("#speed-down");
    await page.click("#speed-down");
    const afterDown = await page.evaluate(() => Number(document.querySelector("#speed-bpm").value));
    check(`速度的 ＋ − 一次 1 拍(${half} → 按＋ ${afterUp} → 按兩次− ${afterDown})`, afterUp === half + 1 && afterDown === half - 1 && (await snapshot()).speed < beforeUp, `${afterUp} ${afterDown}`);
    await page.evaluate(() => window.scorePlayer.setSpeed(0.5));
    await page.click("#metronome");
    await page.click("#countin");
    snap = await snapshot();
    check("節拍器與預備拍打得開", snap.metronome && snap.countIn, JSON.stringify(snap));
    await page.click("#loop");
    check("循環打得開", (await snapshot()).looping);
    await page.screenshot({ path: shots.looping });
    await page.click("#loop");

    // ── 在譜上拖一段來循環 ──
    await page.evaluate(() => window.scorePlayer.seekToBar(14));
    await settle(800);
    const dragPoints = await page.evaluate(() => {
      // 拖曳要跨過好幾個拍。同一個和弦的幾根弦是同一個拍,拖那個等於沒拖。
      const rows = new Map();
      for (const node of document.querySelectorAll("#alphatab svg text")) {
        if (!/^\s*\d+\s*$/.test(node.textContent ?? "")) continue;
        const box = node.getBoundingClientRect();
        if (box.width === 0 || box.top < 200 || box.bottom > window.innerHeight - 200) continue;
        const row = Math.round(box.top / 40);
        if (!rows.has(row)) rows.set(row, []);
        rows.get(row).push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      }
      let best = [];
      for (const list of rows.values()) if (list.length > best.length) best = list;
      best.sort((a, b) => a.x - b.x);
      return best.length >= 2 ? [best[0], best.at(-1)] : null;
    });
    if (dragPoints) {
      await page.mouse.move(dragPoints[0].x, dragPoints[0].y);
      await page.mouse.down();
      for (let step = 1; step <= 8; step += 1) {
        await page.mouse.move(
          dragPoints[0].x + ((dragPoints[1].x - dragPoints[0].x) * step) / 8,
          dragPoints[0].y + ((dragPoints[1].y - dragPoints[0].y) * step) / 8,
        );
        await page.waitForTimeout(50);
      }
      await page.mouse.up();
      await settle(700);
      snap = await snapshot();
      check("在譜上拖得出一段選取範圍", snap.range && snap.range.endTick > snap.range.startTick, JSON.stringify(snap.range));
      // 選取框沒有顏色的話,拖曳時看起來會像沒有反應
      const selection = await page.evaluate(() => {
        const inner = document.querySelector(".at-selection div");
        if (!inner) return null;
        const box = inner.getBoundingClientRect();
        return { background: getComputedStyle(inner).backgroundColor, width: Math.round(box.width), height: Math.round(box.height) };
      });
      check("選取的那一段看得見(有底色)",
        selection && selection.width > 50 && selection.height > 10 && !/rgba?\(0, 0, 0, 0\)|transparent/.test(selection.background),
        JSON.stringify(selection));

      await page.click("#loop");
      await settle(600);
      snap = await snapshot();
      check("開循環會直接跳到那一段的開頭",
        snap.looping && snap.tick >= snap.range.startTick && snap.tick < snap.range.endTick,
        JSON.stringify({ tick: snap.tick, range: snap.range }));
      await page.click("#loop");
      await page.evaluate(() => { window.at.playbackRange = null; });
    } else {
      problems.push("譜面上找不到可以拖曳的兩個點");
    }
    await page.click("#metronome");
    await page.click("#countin");
    await page.evaluate(() => window.scorePlayer.setSpeed(1));

    // 真的播一段,確認時間軸在走
    await page.evaluate(() => window.scorePlayer.seekToBar(1));
    await page.click("#play");
    await page.waitForTimeout(2200);
    snap = await snapshot();
    check(`按下去真的在播(第 ${snap.bar} 小節 / ${Math.round(snap.time)} 毫秒)`, snap.playing && snap.time > 500, JSON.stringify(snap));
    await page.click("#play");
    await settle();
    check("再按一次會暫停", !(await snapshot()).playing);
    await page.click("#stop");
    await settle();
    check("停止會回到開頭", (await snapshot()).time < 200);

    // 點譜面任一處要能跳位置(alphaTab 的滑鼠互動)。
    // 不要點固定座標然後斷言「跳到第幾小節」—— 畫面捲到哪裡會影響點到誰,
    //    那種測試會今天過、明天不過。改成比較「點之前 vs 點之後」。
    await page.evaluate(() => window.scorePlayer.seekToBar(1));
    await settle(600);
    const before = (await snapshot()).bar;
    // 不要猜座標點下去 —— 點到小節之間的空白就什麼都不會發生,測試會時好時壞。
    //    改成挑一個「六線譜上真的印著格位數字」的位置點。
    const target = await page.evaluate(() => {
      // 取「畫面上最後一個」格位數字 —— 取第一個的話會點到第 1 小節,
      // 而測試前才剛跳到第 1 小節,點了等於沒動,測試會誤判成壞掉。
      let last = null;
      for (const node of document.querySelectorAll("#alphatab svg text")) {
        if (!/^\s*\d+\s*$/.test(node.textContent ?? "")) continue;
        const box = node.getBoundingClientRect();
        if (box.width > 0 && box.top > 120 && box.bottom < window.innerHeight - 120) {
          last = { x: box.x + box.width / 2, y: box.y + box.height / 2, label: node.textContent.trim() };
        }
      }
      return last;
    });
    if (target) {
      await page.mouse.click(target.x, target.y);
      await settle(600);
      const after = (await snapshot()).bar;
      check(`點譜上的格位「${target.label}」會跳過去(第 ${before} → 第 ${after} 小節)`, after !== before, `${before} → ${after}`);
    } else {
      problems.push("譜面上找不到格位數字,沒辦法測點擊");
    }

    // 播放游標:要看得到一條線,而且是設定的顏色
    await page.evaluate(() => window.scorePlayer.seekToBar(14));
    await page.click("#play");
    // 不要固定等幾毫秒 —— 標記要等音符真的響起來才會出現,等太短會抓到空的。
    await page.waitForFunction(() => document.querySelectorAll(".at-highlight").length > 0, null, { timeout: 15000 })
      .catch(() => {});
    const cursor = await page.evaluate(() => {
      const beat = document.querySelector(".at-cursor-beat");
      const bar = document.querySelector(".at-cursor-bar");
      if (!beat) return null;
      const style = getComputedStyle(beat);
      const box = beat.getBoundingClientRect();
      return {
        color: style.backgroundColor,
        width: box.width,
        visible: box.width > 0 && box.height > 0,
        hasBar: Boolean(bar),
        highlighted: document.querySelectorAll(".at-highlight").length,
      };
    });
    await page.screenshot({ path: shots.cursor });
    await page.click("#play");
    check("播放時有一條紅色的游標線",
      cursor?.visible && cursor.color === "rgb(224, 49, 49)" && cursor.width >= 2,
      JSON.stringify(cursor));
    check("現在這一小節有底色、正在響的音符有標起來",
      cursor?.hasBar && cursor.highlighted > 0, JSON.stringify(cursor));

    // 音色:換樂器要真的改到那一軌的 MIDI 樂器編號,而且改完還播得動
    const beforePrograms = (await snapshot()).programs.slice();
    await page.click("#mixer-button");
    await page.waitForSelector("#mixer[open]");
    check("音色面板每一軌一列", await page.locator(".mixer-row").count() === 8);
    await page.selectOption(".mixer-row select[data-track='2']", "24");
    await rendered();
    snap = await snapshot();
    check(`換樂器改到了那一軌(${beforePrograms[2]} → ${snap.programs[2]})`,
      snap.programs[2] === 24 && snap.programs[0] === beforePrograms[0],
      JSON.stringify(snap.programs));
    // 而且真的會發出新樂器的聲音:產一次 MIDI,看那一軌開頭最後生效的樂器編號
    // (11-24 才抓到:只改資料、不改第一小節的換樂器記號,MIDI 裡新編號會被原本的蓋回去)
    const midiPrograms = await page.evaluate((ti) => {
      const track = state.api.score.tracks[ti];
      const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile());
      const seen = [];
      const orig = handler.addProgramChange.bind(handler);
      handler.addProgramChange = (t, tick, ch, prog) => {
        if (ch === track.playbackInfo.primaryChannel && tick <= 0) seen.push(prog);
        orig(t, tick, ch, prog);
      };
      new alphaTab.midi.MidiFileGenerator(state.api.score, state.api.settings, handler).generate();
      return seen;
    }, 2);
    check(`換樂器後 MIDI 開頭生效的是新樂器(${midiPrograms.join(" → ")})`, midiPrograms.at(-1) === 24, JSON.stringify(midiPrograms));
    // 音量與聲道在左邊音軌清單(跟 M S 一起);畫面寬時音色視窗裡那份藏起來,只換樂器
    const levelLayout = await page.evaluate(() => ({
      listVolumes: [...document.querySelectorAll(".track input[data-volume]")].filter((el) => el.getBoundingClientRect().width > 0).length,
      listPans: [...document.querySelectorAll(".track input[data-pan]")].filter((el) => el.getBoundingClientRect().width > 0).length,
      mixerShown: [...document.querySelectorAll(".mixer-row .mix-levels")].some((el) => el.getBoundingClientRect().height > 0),
    }));
    check(`音量、聲道在左邊音軌清單每一軌底下(${levelLayout.listVolumes} 條音量、${levelLayout.listPans} 條聲道),音色視窗不重複出現`,
      levelLayout.listVolumes === 8 && levelLayout.listPans === 8 && !levelLayout.mixerShown, JSON.stringify(levelLayout));
    await page.evaluate(() => document.querySelector("#mixer").close());
    await page.locator(".track input[data-volume='3']").fill("4");
    await page.dispatchEvent(".track input[data-volume='3']", "input");
    const synced = await page.evaluate(() => ({
      list: document.querySelector(".track [data-volume-value='3']").textContent,
      mixer: document.querySelector(".mixer-row [data-volume-value='3']").textContent,
      snap: window.scorePlayer.getSnapshot().volumes[3],
    }));
    check(`左邊清單調音量,數字與音色視窗那份一起變(${synced.list} / ${synced.mixer})`,
      synced.list === "25%" && synced.mixer === "25%" && synced.snap === 4, JSON.stringify(synced));
    await page.click("#mixer-button");
    await page.waitForSelector("#mixer[open]");
    const optionCount = await page.locator(".mixer-row select[data-track='2'] option").count();
    const groupCount = await page.locator(".mixer-row select[data-track='2'] optgroup").count();
    check(`音色清單有 General MIDI 全部 128 種樂器(${groupCount} 組 ${optionCount} 種)`, optionCount === 128 && groupCount === 16);
    // 左右聲道:拉到最左,重新產生的 MIDI 裡那一軌的聲道位置(控制器 10)要跟著變
    const pan = await page.evaluate(() => new Promise((resolve) => {
      const track = window.at.score.tracks[0];
      const channel = track.playbackInfo.primaryChannel;
      const handler = (midi) => {
        window.at.midiLoad.off(handler);
        const events = midi.events ?? midi.tracks?.flatMap((t) => t.events) ?? [];
        const pans = events.filter((e) => e.controller === 10 && e.channel === channel).map((e) => e.value);
        resolve({ pans, balance: track.playbackInfo.balance });
      };
      window.at.midiLoad.on(handler);
      const slider = document.querySelector(".track input[data-pan='0']");
      slider.value = "0";
      slider.dispatchEvent(new Event("change"));
      setTimeout(() => resolve({ timeout: true }), 10000);
    }));
    check(`左右聲道拉到最左,MIDI 跟著改(balance ${pan.balance},聲道位置 ${pan.pans?.join(",")})`,
      pan.balance === 0 && pan.pans?.length > 0 && pan.pans.every((v) => v === 0), JSON.stringify(pan));
    // 音量與聲道旁邊要寫數字;拉的時候數字跟著變,滑桿的長度不能因為字數不同而跳動
    const readouts = await page.evaluate(() => {
      const value = (sel) => document.querySelector(sel)?.textContent.trim();
      const pan1 = document.querySelector(".track input[data-pan='1']");
      const before = { text: value(".track [data-pan-value='1']"), width: Math.round(pan1.getBoundingClientRect().width) };
      pan1.value = "12";
      pan1.dispatchEvent(new Event("input"));
      const right = { text: value(".track [data-pan-value='1']"), width: Math.round(pan1.getBoundingClientRect().width) };
      pan1.value = "0";
      pan1.dispatchEvent(new Event("input"));
      const left = value(".track [data-pan-value='1']");
      pan1.value = String(window.at.score.tracks[1].playbackInfo.balance);
      pan1.dispatchEvent(new Event("input"));
      return { volume3: value(".track [data-volume-value='3']"), before, right, left };
    });
    check(`音量與聲道旁邊寫數字(音量 ${readouts.volume3}、聲道 ${readouts.before.text} → ${readouts.right.text} → ${readouts.left})`,
      readouts.volume3 === "25%" && readouts.right.text === "右 50%" && readouts.left === "左 100%"
        && readouts.before.width === readouts.right.width, JSON.stringify(readouts));
    await page.evaluate(() => document.querySelector("#mixer").close());
    await page.click("#play");
    await page.waitForTimeout(1500);
    check("換完樂器還播得動", (await snapshot()).playing);
    await page.click("#play");

    // 外觀:游標顏色與譜面配色
    // 外觀在「設定」裡
    await page.evaluate(() => window.scorePlayer.openSettings("look"));
    await page.waitForSelector("#mixer[open]");
    check("游標顏色有得挑", await page.locator(".swatch").count() >= 4);
    await page.click('.swatch[data-color="#1971c2"]');
    await page.click('[data-theme="dark"]');
    snap = await snapshot();
    const themed = await page.evaluate(() => ({
      cursor: getComputedStyle(document.documentElement).getPropertyValue("--cursor").trim(),
      theme: document.querySelector("#alphatab").dataset.theme,
    }));
    check("換游標顏色與深色配色都有效", snap.cursorColor === "#1971c2" && themed.theme === "dark" && themed.cursor === "#1971c2",
      JSON.stringify({ ...snap && { cursorColor: snap.cursorColor }, ...themed }));
    await page.screenshot({ path: shots.dark });
    await page.click("#look-reset");
    await page.evaluate(() => document.querySelector("#mixer").close());
    check("還原預設會回到紅色白紙", (await snapshot()).cursorColor === "#e03131");

    // ── 移調、列印 ──
    await page.selectOption("#transpose", "2");
    await settle(600);
    check("移調設得動", (await snapshot()).transpose === 2, JSON.stringify((await snapshot()).transpose));
    await page.click("#play");
    await settle(1200);
    check("移調之後還播得動", (await snapshot()).playing);
    await page.click("#play");
    await page.selectOption("#transpose", "0");
    await settle(400);
    check("移調回得了原調", (await snapshot()).transpose === 0);

    // alphaTab 內建的 print():會另開一個乾淨的排版視窗,不是把整個介面印出來
    const printPopup = page.context().waitForEvent("page", { timeout: 10000 }).catch(() => null);
    await page.click("#print-button");
    const opened = await printPopup;
    check("列印開得出視窗", Boolean(opened));
    if (opened) {
      await opened.waitForTimeout(1500);
      check("列印視窗裡真的有譜", (await opened.locator("svg").count()) > 0);
      await opened.close();
    }

    // ── 調性:這首歌聽起來是什麼調 ──
    const key = await page.evaluate(() => window.scoreKey.getSnapshot());
    check(`調性徽章有顯示(${key.badge})`, key.visible && key.badge.length > 2, JSON.stringify(key.badge));
    check(`算出來的調跟譜上標的一致(譜上 ${key.written} / 聽起來 ${key.heard?.name})`,
      key.written === key.heard?.name, JSON.stringify({ written: key.written, heard: key.heard?.name }));
    check(`把握程度夠(相關 ${key.heard?.score.toFixed(2)},跟第二名差 ${key.heard?.gap.toFixed(2)})`,
      key.heard?.score > 0.7 && key.heard?.gap > 0.05, JSON.stringify(key.heard));
    // 滑鼠停在調性徽章上的說明要是白話,不寫相關係數、演算法名稱
    const keyTip = await page.getAttribute("#key-badge", "title");
    check(`調性徽章的說明是白話(${(keyTip ?? "").split("\n")[0]})`,
      keyTip?.startsWith("這首歌的調：E 大調") && keyTip.includes("跟譜上寫的調號一樣") && !/相關|Krumhansl|\//.test(keyTip), keyTip);
    // 點一下調性徽章,底下就講這個調是怎麼來的(滑鼠停著等說明,很多人不知道,手機上也停不了)
    await page.click("#key-badge");
    const keyPop = (await page.evaluate(() => window.scoreKey.getSnapshot())).popup;
    await page.click("#song-meta");
    const keyPopGone = (await page.evaluate(() => window.scoreKey.getSnapshot())).popup === null;
    check("點調性徽章跳出說明,點別的地方收起來", (keyPop ?? "").startsWith("這首歌的調：E 大調") && keyPopGone, String(keyPop));

    // ── 指板圖:播到哪就亮哪幾格 ──
    await page.click("#fretboard-button");
    await settle(500);
    let fb = await page.evaluate(() => window.scoreFretboard.getSnapshot());
    check(`指板打得開(${fb.strings} 弦)`, fb.on && fb.strings === 6, JSON.stringify(fb));
    check(`指板預設是吉他、點上寫音名(現在 ${fb.view} / ${fb.label})`, fb.view === "guitar" && fb.label === "name",
      JSON.stringify({ view: fb.view, label: fb.label }));

    await page.evaluate(() => window.scorePlayer.seekToBar(14));
    await page.click("#play");
    // 不要等固定秒數 —— 要等到真的有音在響
    await page.waitForFunction(() => window.scoreFretboard.getSnapshot().active.length > 0, null, { timeout: 20000 })
      .catch(() => {});
    fb = await page.evaluate(() => window.scoreFretboard.getSnapshot());
    await page.click("#play");
    check(`播放時指板會亮(${fb.active.map((a) => `${a.string}弦${a.fret}格`).join("+") || "沒亮"})`,
      fb.active.length > 0 && fb.dots > 0, JSON.stringify(fb));
    // 暫停之後手型要留著,人是停在那裡看著練的
    check("暫停後指板還留著最後的手型",
      (await page.evaluate(() => window.scoreFretboard.getSnapshot())).active.length > 0,
      JSON.stringify((await page.evaluate(() => window.scoreFretboard.getSnapshot())).active));
    check("亮的位置在合理範圍內",
      fb.active.every((a) => a.string >= 1 && a.string <= 6 && a.fret >= 0 && a.fret <= 24),
      JSON.stringify(fb.active));
    // 「在合理範圍內」驗不出指板上下顛倒(alphaTab 的第 1 弦是最低音那條,跟吉他手的叫法相反)。
    //    要驗的是:點畫在哪一條,那一條的空弦音 + 格數,就等於這個音真正的音高。
    check(`指板的點畫在正確的弦上(${fb.rows.map((r) => `空弦 ${r.open} + ${r.fret} 格 = ${r.pitch}`).join("、") || "沒有點"})`,
      fb.rows.length > 0 && fb.rows.every((r) => r.open + r.fret === r.pitch), JSON.stringify(fb.rows));
    // 點上寫的音名要等於那個音真正的音高(空弦不寫字,所以只比按下去的那幾個)
    {
      const SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
      const want = fb.rows.filter((r) => r.fret > 0).map((r) => SHARP[r.pitch % 12]).sort();
      check(`指板點上寫的是音名,而且是對的(寫 ${[...fb.labels].sort().join(" ") || "沒有"} / 應該 ${want.join(" ") || "沒有"})`,
        want.length > 0 && [...fb.labels].sort().join() === want.join(), JSON.stringify({ labels: fb.labels, want }));
      await page.click('[data-fb-label="fret"]');
      const asFret = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      const wantFret = asFret.rows.filter((r) => r.fret > 0).map((r) => String(r.fret)).sort();
      check(`切成數字,點上改寫第幾格(寫 ${[...asFret.labels].sort().join(" ")})`,
        asFret.label === "fret" && [...asFret.labels].sort().join() === wantFret.join(), JSON.stringify(asFret.labels));
      await page.screenshot({ path: shots.fretboardFret });
      await page.click('[data-fb-label="name"]');
      const saved = await page.evaluate(() => localStorage.getItem("scorePlayerFretboardMode"));
      check(`吉他/薩克斯風、數字/音名的選擇會記住(${saved})`, saved === JSON.stringify({ view: "guitar", label: "name", scale: true, scaleKind: "key", barNotes: false }), saved);
    }

    // ── 樂理:調號、音階、這一小節會彈到的音 ──
    {
      // 預設只亮正在響的(深紅),這一小節其他的音(淡紅)要按「整小節」才標(兩種紅一起亮看起來亂)
      const defaults = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      check(`指板預設只亮正在響的音,不標整小節(淡紅 ${defaults.previewDots} 個)`, defaults.barNotes === false && defaults.previewDots === 0, JSON.stringify({ barNotes: defaults.barNotes, preview: defaults.previewDots }));
      await page.evaluate(() => window.scoreFretboard.setBarNotes(true));   // 「整小節」在設定 → 指板
      const t = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      check(`指板上方寫出調號升哪幾個音(${t.keyText})`,
        t.keyText.includes("E 大調") && t.keyText.includes("F♯ C♯ G♯ D♯"), t.keyText);
      // 音階點:每一個都要是 E 大調的音,主音描邊的只能是 E
      const E_MAJOR = new Set([4, 6, 8, 9, 11, 1, 3]);
      const wrong = t.scaleDots.filter((d) => !E_MAJOR.has(d.pitch % 12) || d.root !== (d.pitch % 12 === 4));
      check(`音階點全部是 E 大調的音,主音是 E(${t.scaleMarks} 個點,${t.scaleDots.filter((d) => d.root).length} 個主音)`,
        t.scaleMarks > 20 && t.scaleMarks === t.scaleDots.length && wrong.length === 0, JSON.stringify(wrong.slice(0, 3)));
      // 淡紅 + 深紅 = 這一小節所有的音(位置一個不多一個不少)
      const bar = await page.evaluate(() => {
        const snap = window.scoreFretboard.getSnapshot();
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        const want = new Set();
        for (const staff of track.staves) for (const voice of staff.bars[snap.barIndex].voices) {
          for (const beat of voice.beats) for (const n of beat.notes) {
            if (!n.isDead && n.string > 0 && n.fret <= snap.frets) want.add(`${snap.strings - n.string}:${n.fret}`);
          }
        }
        const got = new Set([...snap.preview.map((p) => `${p.row}:${p.fret}`),
          ...snap.active.map((a) => `${snap.strings - a.string}:${a.fret}`)]);
        return { bar: snap.barIndex + 1, want: [...want].sort(), got: [...got].sort(), preview: snap.preview.length, previewDots: snap.previewDots };
      });
      check(`淡紅點 + 深紅點 = 第 ${bar.bar} 小節所有的音(${bar.want.length} 個位置,淡紅 ${bar.preview} 個)`,
        bar.preview > 0 && bar.previewDots === bar.preview && bar.want.join() === bar.got.join(), JSON.stringify(bar));
      const SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
      const pv = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      const wantLabels = pv.preview.filter((p) => p.fret > 0).map((p) => SHARP[p.pitch % 12]).sort();
      check(`淡紅點上也寫音名,而且是對的(${[...pv.previewLabels].sort().join(" ")})`,
        [...pv.previewLabels].sort().join() === wantLabels.join(), JSON.stringify({ got: pv.previewLabels, wantLabels }));
      // 音階可以關
      await page.click("#fretboard-scale");
      const off = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      await page.click("#fretboard-scale");
      const on = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      check(`音階關得掉也開得回來(關 ${off.scaleMarks} 個點 → 開 ${on.scaleMarks} 個)`, off.scaleMarks === 0 && on.scaleMarks > 0);
      await page.screenshot({ path: shots.theory });
      // 停著的時候跳到別的小節:淡紅換成那一小節,紅色亮游標指著的那一拍(不是清空)
      await page.evaluate(() => window.scorePlayer.seekToBar(22));
      await page.waitForFunction(() => window.scoreFretboard.getSnapshot().barIndex === 21, null, { timeout: 5000 }).catch(() => {});
      await settle(300);
      const moved = await page.evaluate(() => {
        const f = window.scoreFretboard.getSnapshot();
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        const tick = window.scorePlayer.getSnapshot().tick;
        const want = [];
        for (const v of track.staves[0].bars[21].voices) {
          const b = v.beats.find((x) => tick >= x.absolutePlaybackStart && tick < x.absolutePlaybackStart + x.playbackDuration);
          for (const n of b?.notes ?? []) if (!n.isDead && n.string > 0) want.push(`${n.string}:${n.fret}`);
        }
        return { bar: f.barIndex, preview: f.preview.length, active: f.active.map((a) => `${a.string}:${a.fret}`).sort(), want: want.sort() };
      });
      check(`停著時跳到第 22 小節,指板亮游標指著的那一拍(${moved.active.join(" ") || "沒有"}),淡紅換成那一小節`,
        moved.bar === 21 && moved.preview > 0 && moved.active.join() === moved.want.join(), JSON.stringify(moved));

      // 五度圈
      await page.click("#circle-button");
      let cof = await page.evaluate(() => window.scoreTheory.getSnapshot());
      check(`五度圈打得開,標出這首歌的調(${cof.slots} 格,現在 ${cof.current.fifths}${cof.current.minor === "1" ? " 小調" : " 大調"})`,
        cof.open && cof.slots === 24 && cof.current.fifths === "4" && cof.current.minor === "0" && cof.info.includes("F♯ C♯ G♯ D♯"),
        JSON.stringify(cof));
      await page.locator('#circle-chart .cof-slot[data-fifths="-1"][data-minor="0"]').click({ force: true });
      cof = await page.evaluate(() => window.scoreTheory.getSnapshot());
      check(`五度圈點 F 大調,下面改講 F 大調(${cof.info.slice(0, 30)})`,
        cof.info.includes("F 大調") && cof.info.includes("B♭") && cof.info.includes("D 小調"), cof.info);
      await page.screenshot({ path: shots.circle });
      await page.evaluate(() => document.querySelector("#circle").close());
    }

    // 調號推算(純函式):拼法要照字母走,C♯ 大調的第三音是 E♯ 不是 F
    {
      const k = await page.evaluate(() => {
        const t = window.scoreTheory;
        const pick = (f, m) => { const i = t.keyInfo(f, m); return { name: i.name, acc: i.accidentals.join(" "), scale: i.scaleNames.join(" "), rel: i.relative }; };
        return { G: pick(1), F: pick(-1), Eb: pick(-3), Cs: pick(7), Gb: pick(-6), Dm: pick(-1, true), Fsm: pick(3, true), C: pick(0) };
      });
      const ok = k.G.acc === "F♯" && k.G.scale === "G A B C D E F♯"
        && k.F.acc === "B♭" && k.F.scale === "F G A B♭ C D E"
        && k.Eb.name === "E♭ 大調" && k.Eb.acc === "B♭ E♭ A♭"
        && k.Cs.scale === "C♯ D♯ E♯ F♯ G♯ A♯ B♯"
        && k.Gb.scale === "G♭ A♭ B♭ C♭ D♭ E♭ F"
        && k.Dm.name === "D 小調" && k.Dm.rel === "F 大調" && k.Dm.scale === "D E F G A B♭ C"
        && k.Fsm.name === "F♯ 小調" && k.Fsm.acc === "F♯ C♯ G♯"
        && k.C.acc === "" && k.C.scale === "C D E F G A B";
      check("調號推算對(G 大調升 F♯、F 大調降 B♭、C♯ 大調拼 E♯ B♯、D 小調的關係大調是 F)", ok, JSON.stringify(k));

      // 級數、和弦名、七個和弦、其他音階(純函式)
      const t2 = await page.evaluate(() => {
        const t = window.scoreTheory;
        const E = t.keyInfo(4), Am = t.keyInfo(0, true), F = t.keyInfo(-1), C = t.keyInfo(0);
        return {
          deg: [t.degreeName(4, E), t.degreeName(8, E), t.degreeName(7, E), t.degreeName(9, Am), t.degreeName(0, Am), t.degreeName(10, F)].join(" "),
          // 小調從自己的主音算:E 小調 E G B C D;D 小調的導音 C♯ 是 7(照字母拼會變成 ♭1);E 調的 A♯ 寫 ♭5
          minor: [4, 7, 11, 0, 2].map((pc) => t.degreeName(pc, t.keyInfo(1, true))).join(" "),
          odd: [t.degreeName(1, t.keyInfo(-1, true)), t.degreeName(10, E)].join(" "),
          chords: [
            t.chordName([40, 47, 52, 56, 59, 64], E), t.chordName([45, 52, 57, 60, 64], C), t.chordName([43, 47, 50, 53], C),
            t.chordName([52, 55, 60], C), t.chordName([40, 47], E), t.chordName([48, 52, 58], C), t.chordName([60], C),
          ].map(String).join(" "),
          diatonic: t.diatonicChords(E).map((c) => `${c.roman}:${c.name}`).join(" "),
          penta: t.scaleOf(E, "pentatonic").join(","), blues: t.scaleOf(E, "blues").join(","),
          // 多的三種:畫出來要跟大小調不一樣,音名照音樂上的寫法(改過的那個音從原本的音名升降)
          more: [[0, false], [0, true], [-4, true], [1, true]].map(([f, m]) => ["harmonic", "dorian", "mixolydian", "blues"]
            .map((k) => t.scaleText(t.keyInfo(f, m), k).split("：")[1].split("。")[0]).join(" | ")),
          kinds: Object.keys(t.SCALE_KINDS).join(","),
        };
      });
      check(`級數從主音算 1(E 大調 E G♯ G、A 小調 A C、F 大調 B♭ → ${t2.deg};E 小調 E G B C D → ${t2.minor};D 小調 C♯、E 調 A♯ → ${t2.odd})`,
        t2.deg === "1 3 ♭3 1 ♭3 4" && t2.minor === "1 ♭3 5 ♭6 ♭7" && t2.odd === "7 ♭5", JSON.stringify(t2));
      check(`和弦名認得出來(${t2.chords})`, t2.chords === "E Am G7 C/E E5 C7 null", t2.chords);
      check(`E 大調的七個和弦(${t2.diatonic})`,
        t2.diatonic === "I:E ii:F♯m iii:G♯m IV:A V:B vi:C♯m vii°:D♯dim", t2.diatonic);
      check(`五聲與藍調音階(${t2.penta} / ${t2.blues})`, t2.penta === "4,6,8,11,1" && t2.blues === "4,7,9,10,11,2", JSON.stringify(t2));
      check(`多的三種音階蓋在對的主音上、音名寫對(C 大調 ${t2.more[0]})`, t2.kinds === "key,pentatonic,blues,harmonic,dorian,mixolydian"
        && t2.more[0] === "A B C D E F G♯ | A B C D E F♯ G | C D E F G A B♭ | C E♭ F G♭ G B♭"
        && t2.more[1] === "A B C D E F G♯ | A B C D E F♯ G | C D E F G A B♭ | A C D E♭ E G"
        && t2.more[2] === "F G A♭ B♭ C D♭ E | F G A♭ B♭ C D E♭ | A♭ B♭ C D♭ E♭ F G♭ | F A♭ B♭ C♭ C E♭"
        && t2.more[3] === "E F♯ G A B C D♯ | E F♯ G A B C♯ D | G A B C D E F | E G A B♭ B D", t2.more.join(" / "));

      // 畫面:切級數,點上的字跟著變;唱名、簡譜兩顆已經拿掉;五度圈裡切五聲音階
      await page.click('[data-fb-label="degree"]');
      const deg = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      await page.click('[data-fb-label="name"]');
      const labelButtons = await page.$$eval("[data-fb-label]", (b) => b.map((x) => x.textContent.trim()));
      check(`指板切級數:E 大調的音階點只寫 1~7(${deg.scaleLabels.slice(0, 7).join(" ")})`,
        deg.label === "degree" && deg.scaleLabels.length > 20 && deg.scaleLabels.every((x) => /^[1-7]$/.test(x))
          && new Set(deg.scaleLabels).size === 7, JSON.stringify(deg.scaleLabels.slice(0, 9)));
      check(`點上寫什麼只剩三種(${labelButtons.join(" / ")})`, labelButtons.join("/") === "數字/音名/級數", labelButtons.join("/"));
      await page.click("#circle-button");
      const cofText = await page.textContent("#circle-info");
      check("五度圈裡列出這個調的七個和弦", cofText.includes("七個和弦") && cofText.includes("F♯m") && cofText.includes("D♯dim"), cofText.slice(0, 80));
      await page.click('[data-scale-kind="pentatonic"]');
      await page.evaluate(() => document.querySelector("#circle").close());
      const penta = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      const P = new Set([4, 6, 8, 11, 1]);
      check(`五度圈切五聲音階,指板的灰點只剩五聲(${penta.scaleDots.length} 個)`,
        penta.scaleKind === "pentatonic" && penta.scaleDots.length > 10 && penta.scaleDots.every((d) => P.has(d.pitch % 12)), JSON.stringify(penta.scaleDots.slice(0, 3)));
      // 和聲小調:E 大調歌曲蓋在關係小調 C♯ 上,升高的第七個音 B♯(=C)要亮,原本的 B 不亮
      await page.click("#circle-button");
      await page.click('[data-scale-kind="harmonic"]');
      const harmonicNote = await page.textContent("#scale-kind-note");
      const kindButtons = await page.$$eval("[data-scale-kind]", (b) => b.map((x) => x.textContent.trim()));
      await page.screenshot({ path: shots.circleScales });
      await page.evaluate(() => document.querySelector("#circle").close());
      const harm = await page.evaluate(() => window.scoreFretboard.getSnapshot());
      const H = new Set([1, 3, 4, 6, 8, 9, 0]);
      check(`五度圈切和聲小調:指板灰點是 C♯ 和聲小調,下面寫明是哪幾個音(${harmonicNote})`,
        harm.scaleKind === "harmonic" && harm.scaleDots.length > 10 && harm.scaleDots.every((d) => H.has(d.pitch % 12))
          && harm.scaleDots.some((d) => d.pitch % 12 === 0) && !harm.scaleDots.some((d) => d.pitch % 12 === 11)
          && harmonicNote.startsWith("C♯ 和聲小調：C♯ D♯ E F♯ G♯ A B♯。"), JSON.stringify(harm.scaleDots.slice(0, 3)));
      check(`音階有六種可以選(${kindButtons.join(" / ")})`, kindButtons.length === 6, kindButtons.join("/"));
      const savedKind = await page.evaluate(() => JSON.parse(localStorage.getItem("scorePlayerFretboardMode")).scaleKind);
      check(`選的音階會記住(${savedKind})`, savedKind === "harmonic", savedKind);
      await page.evaluate(() => window.scoreFretboard.setScaleKind("key"));
    }
    await page.screenshot({ path: shots.fretboard });

    // 換到貝斯,指板要跟著變成四條弦
    const bassIndex = (await page.locator(".track .track-name").allTextContents()).findIndex((n) => n.includes("Bass"));
    await page.locator(".track").nth(bassIndex).locator(".track-name").click();
    await rendered();
    await settle(400);
    check("換到貝斯指板變成 4 弦", (await page.evaluate(() => window.scoreFretboard.getSnapshot())).strings === 4,
      JSON.stringify((await page.evaluate(() => window.scoreFretboard.getSnapshot())).strings));
    // 指板打開時,提示不能蓋在指板上(左邊是弦名與空弦的位置)。
    // 切軌的提示只講第一次(11-24 起),這裡自己叫一則來量位置
    await page.evaluate(() => hint("測試提示的位置"));
    const overlap = await page.evaluate(() => {
      const tip = document.querySelector("#hint").getBoundingClientRect();
      const board = document.querySelector("#fretboard-wrap").getBoundingClientRect();
      return { tipBottom: Math.round(tip.bottom), boardTop: Math.round(board.top), shown: document.querySelector("#hint").classList.contains("is-on") };
    });
    check(`提示訊息浮在指板上面,不會蓋住它(提示底 ${overlap.tipBottom} ≤ 指板頂 ${overlap.boardTop})`,
      overlap.shown && overlap.tipBottom <= overlap.boardTop, JSON.stringify(overlap));
    // 調性是整首歌的,換看哪一軌都不應該跟著變。
    const keyOnBass = await page.evaluate(() => window.scoreKey.getSnapshot());
    check(`換看別的軌,調性不會跟著變(${key.badge} → ${keyOnBass.badge})`,
      keyOnBass.badge === key.badge, JSON.stringify({ before: key.badge, after: keyOnBass.badge }));

    // 打擊軌沒有指板,要明確說明,而不是畫一塊空白
    const percIndex = (await page.locator(".track .track-name").allTextContents()).findIndex((n) => n.includes("Percusi"));
    await page.locator(".track").nth(percIndex).locator(".track-name").click();
    await rendered();
    await settle(400);
    const fbText = (await page.textContent("#fretboard")) ?? "";
    check("打擊軌會明講沒有指板", fbText.includes("沒有指板"), fbText.trim().slice(0, 30));
    // 打擊軌就算切到薩克斯風,也不能畫按鍵圖
    await page.evaluate(() => window.scoreFretboard.setView("sax"));   // 選單先收起來了,功能還在
    const percSax = (await page.textContent("#fretboard")) ?? "";
    check("打擊軌切到薩克斯風也明講沒有指板", percSax.includes("沒有指板"), percSax.trim().slice(0, 30));
    await page.evaluate(() => window.scoreFretboard.setView("guitar"));

    // 獨奏常常爬到 15 格以上。指板要跟著拉長,不然那一段整個看不到。
    const leadIndex = (await page.locator(".track .track-name").allTextContents()).findIndex((n) => /lead|solo/i.test(n));
    if (leadIndex >= 0) {
      await page.locator(".track").nth(leadIndex).locator(".track-name").click();
      await rendered();
      await settle(400);
      const reach = await page.evaluate(() => {
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        let highest = 0;
        for (const staff of track.staves) for (const bar of staff.bars) for (const voice of bar.voices) {
          for (const beat of voice.beats) for (const note of beat.notes) highest = Math.max(highest, note.fret);
        }
        return { highest, frets: window.scoreFretboard.getSnapshot().frets };
      });
      check(`指板拉長到這一軌最高的把位(最高第 ${reach.highest} 格,指板畫到第 ${reach.frets} 格)`,
        reach.frets >= Math.min(24, reach.highest), JSON.stringify(reach));

      // 悶音(譜上的 x)沒有音高,指板要畫 ×,不能畫成空弦的圈
      const muted = await page.evaluate(() => {
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        for (const staff of track.staves) for (const bar of staff.bars) for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            const dead = beat.notes.filter((n) => n.isDead && n.fret === 0);
            if (dead.length) {
              window.scoreFretboard.update([beat]);
              const snap = window.scoreFretboard.getSnapshot();
              return { found: true, dead: dead.length, deadMarks: snap.deadMarks, openMarks: snap.openMarks,
                openNotes: beat.notes.filter((n) => !n.isDead && n.fret === 0).length };
            }
          }
        }
        return { found: false };
      });
      if (muted.found) {
        check(`悶音畫成 ×,不會畫成空弦(悶音 ${muted.dead} 個 → × ${muted.deadMarks} 個,空弦圈 ${muted.openMarks} 個)`,
          muted.deadMarks === muted.dead && muted.openMarks === muted.openNotes, JSON.stringify(muted));
      }
    }

    // 切回吉他,關掉指板
    await page.locator(".track").nth(2).locator(".track-name").click();
    await rendered();
    // 和弦名:主吉他第 2 小節第一個和弦(B 弦 9、G 弦 9、D 弦 9、A 弦 11 = G♯ E B G♯,低音 G♯)
    const chord = await page.evaluate(() => {
      const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
      for (const bar of track.staves[0].bars) for (const v of bar.voices) for (const be of v.beats) {
        if (be.notes.filter((n) => !n.isDead).length >= 3) {
          window.scoreFretboard.update([be]);
          const snap = window.scoreFretboard.getSnapshot();
          return { bar: bar.index + 1, chord: snap.chord, text: snap.chordText };
        }
      }
      return null;
    });
    check(`指板上方寫出正在彈的和弦(第 ${chord?.bar} 小節:${chord?.text})`, chord?.text === "E/G♯", JSON.stringify(chord));
    // 吉他軌切到薩克斯風:實際音高 + 9 個半音 = 中音薩克斯風譜上的音(Yamaha 手冊音色表 Eb (-9))
    await page.evaluate(() => window.scoreFretboard.setView("sax"));   // 選單先收起來了,功能還在
    const convert = await page.evaluate(() => {
      const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
      for (const staff of track.staves) for (const bar of staff.bars) for (const voice of bar.voices) {
        for (const beat of voice.beats) {
          const notes = beat.notes.filter((n) => !n.isDead);
          if (notes.length !== 1) continue;
          const concert = notes[0].calculateRealValue(false, false);
          const written = concert + 9;
          if (written < 60 || written > 84) continue;
          window.scoreFretboard.update([beat]);
          return { concert, written, sax: window.scoreSaxFingering.getSnapshot(), snap: window.scoreFretboard.getSnapshot() };
        }
      }
      return null;
    });
    if (convert) {
      const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
      const wantName = `${NAMES[convert.written % 12]}${Math.floor(convert.written / 12) - 1}`;
      check(`吉他軌切到薩克斯風,換算成中音薩克斯風譜上的音(實際 ${convert.concert} → 譜上 ${convert.sax.pitch},應該 ${wantName})`,
        convert.snap.sax && convert.sax.pitch === wantName && convert.sax.pressed > 0
          && (convert.sax.info ?? "").includes("照中音薩克斯風換算"),
        JSON.stringify(convert));
      const hiddenLabels = await page.evaluate(() => document.querySelector("#fretboard-label-group").hidden);
      check("薩克斯風按鍵圖時,數字/音名那組會藏起來", hiddenLabels);
    } else {
      check("吉他軌找得到可以換算成薩克斯風的單音", false, "沒找到");
    }
    await page.evaluate(() => window.scoreFretboard.setView("guitar"));
    await page.click("#fretboard-button");
    check("指板關得掉", !(await page.evaluate(() => window.scoreFretboard.getSnapshot())).on);

    // ── 速度訓練器:每重複一輪自動加快,到原速停 ──
    await page.evaluate(() => {
      const bars = window.at.score.masterBars;
      const range = new alphaTab.synth.PlaybackRange();
      range.startTick = bars[13].start;
      range.endTick = bars[15].start;   // 兩小節,繞一輪很快
      window.at.playbackRange = range;
      window.at.tickPosition = range.startTick;
    });
    await page.click("#loop");
    await page.evaluate(() => window.scorePlayer.setSpeed(0.9));
    // 自動加速在設定 → 練習
    await page.evaluate(() => window.scorePlayer.openSettings("practice"));
    await page.click("#trainer");
    await page.evaluate(() => document.querySelector("#mixer").close());
    await settle(300);
    check("自動加速打得開(在設定 → 練習)", (await snapshot()).trainer);

    await page.click("#play");
    // 不要等固定秒數 —— 繞一輪要多久跟速度有關,寫死會今天過明天不過。
    await page.waitForFunction(() => window.scorePlayer.getSnapshot().trainerRound >= 1, null, { timeout: 30000 })
      .catch(() => {});
    snap = await snapshot();
    check(`播完一輪速度自己加上去(90% → ${Math.round(snap.speed * 100)}%)`,
      snap.speed > 0.9 && snap.trainerRound >= 1, JSON.stringify({ speed: snap.speed, round: snap.trainerRound }));

    // 再繞一輪就會到 100%,然後自己關掉
    await page.waitForFunction(() => {
      const s = window.scorePlayer.getSnapshot();
      return !s.trainer && Math.round(s.speed * 100) === 100;
    }, null, { timeout: 40000 }).catch(() => {});
    snap = await snapshot();
    check("回到原速就自己關掉漸快", !snap.trainer && Math.round(snap.speed * 100) === 100, JSON.stringify(snap.trainer));
    check("加速的過程沒有把循環弄斷", snap.looping, JSON.stringify(snap.looping));
    await page.click("#play");
    await page.click("#loop");
    await page.evaluate(() => { window.at.playbackRange = null; });

    // ── 編輯樂譜 ──
    await page.click("#edit-button");
    await settle(500);
    let ed = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check("進得了編輯模式", ed.on && await page.locator("#edit-bar").isVisible());

    check("選得到音符", await page.evaluate(() => window.scoreEditor.selectFirstNote()));
    await settle(700);
    ed = await page.evaluate(() => window.scoreEditor.getSnapshot());
    const original = { string: ed.string, fret: ed.fret };
    check(`選到第 ${ed.string} 弦第 ${ed.fret} 格`, ed.hasNote && Number.isFinite(ed.fret), JSON.stringify(ed));

    await page.evaluate(() => window.scoreEditor.typeFret("7"));
    await settle(700);
    ed = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check(`按數字改得動格位(${original.fret} → ${ed.fret})`, ed.fret === 7 && ed.dirty, JSON.stringify(ed));

    await page.evaluate(() => window.scoreEditor.undoLast());
    await settle(700);
    ed = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check(`收得回上一步(回到 ${ed.fret} 格)`, ed.fret === original.fret && ed.undoDepth === 0, JSON.stringify(ed));

    await page.evaluate(() => window.scoreEditor.setDuration(8));
    await settle(700);
    check("改得動音長", (await page.evaluate(() => window.scoreEditor.getSnapshot())).duration === 8);

    await page.evaluate(() => window.scoreEditor.deleteSelected());
    await settle(700);
    check("刪得掉音符", !(await page.evaluate(() => window.scoreEditor.getSnapshot())).hasNote);
    await page.evaluate(() => window.scoreEditor.undoLast());
    await settle(700);
    check("刪掉的音收得回來", (await page.evaluate(() => window.scoreEditor.getSnapshot())).hasNote);

    // 不要固定往同一個方向移 —— 選到的如果剛好是最外側那條弦,移不動,測試會誤判成壞掉。
    const toward = original.string >= 3 ? -1 : 1;
    await page.evaluate((step) => window.scoreEditor.moveString(step), toward);
    await settle(500);
    const moved = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check(`上下鍵換得動弦(第 ${original.string} → 第 ${moved.string} 弦)`, moved.string !== original.string, JSON.stringify(moved.string));

    // 方向要對:往上鍵 = 六線譜上面那條 = 音比較高的弦
    let upFrom = await page.evaluate(() => window.scoreEditor.getSnapshot());
    if (upFrom.stringForPeople === 1) {      // 已經在最細那條,先往下一條才有地方往上
      await page.keyboard.press("ArrowDown");
      await settle(400);
      upFrom = await page.evaluate(() => window.scoreEditor.getSnapshot());
    }
    await page.keyboard.press("ArrowUp");
    await settle(400);
    const upTo = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check(`往上鍵換到音比較高的那條弦(空弦 ${upFrom.stringOpen} → ${upTo.stringOpen})`,
      upTo.stringOpen > upFrom.stringOpen, JSON.stringify({ upFrom, upTo }));
    // 弦號照吉他手的叫法:音越高的弦號碼越小,最細那條是第 1 弦
    check(`弦號照吉他手的叫法(第 ${upFrom.stringForPeople} 弦 → 第 ${upTo.stringForPeople} 弦,狀態列寫「${upTo.status.split(" · ")[1] ?? ""}」)`,
      upTo.stringForPeople === upFrom.stringForPeople - 1 && upTo.status.includes(`第 ${upTo.stringForPeople} 弦`),
      upTo.status);
    await page.screenshot({ path: shots.editor });

    // 加一拍 / 刪一拍
    const beatsBefore = (await page.evaluate(() => window.scoreEditor.getSnapshot())).beatsInBar;
    await page.click("#beat-add");
    await settle(700);
    const afterAdd = (await page.evaluate(() => window.scoreEditor.getSnapshot())).beatsInBar;
    check(`加得了一拍(${beatsBefore} → ${afterAdd})`, afterAdd === beatsBefore + 1);
    await page.evaluate(() => window.scoreEditor.undoLast());
    await settle(700);
    await page.click("#beat-delete");
    await settle(700);
    const afterDelete = (await page.evaluate(() => window.scoreEditor.getSnapshot())).beatsInBar;
    check(`刪得了一拍(${beatsBefore} → ${afterDelete})`, afterDelete === beatsBefore - 1);
    await page.evaluate(() => window.scoreEditor.undoLast());
    await settle(700);
    check("加減拍都收得回來",
      (await page.evaluate(() => window.scoreEditor.getSnapshot())).beatsInBar === beatsBefore);

    // ── 編輯第三輪:重做、技巧、節奏、小節、樂譜層級 ──
    {
      // 編輯的鍵盤與按鈕會排隊等排譜結束才做,所以每按一次就等它做完再看結果
      const idle = () => page.evaluate(() => window.scoreEditor.idle());
      const press = async (key) => { await page.keyboard.press(key); await idle(); };
      const tap = async (selector) => { await page.click(selector); await idle(); };
      const ed0 = await page.evaluate(() => window.scoreEditor.getSnapshot());
      const startDepth = ed0.undoDepth;
      const keys = ed0.keys;
      check(`編輯的字母鍵沒有重複(${keys.join(" ")})`, new Set(keys).size === keys.length && keys.length >= 13, keys.join(","));

      // 重做
      await page.evaluate(() => window.scoreEditor.selectFirstNote());
      const f0 = (await page.evaluate(() => window.scoreEditor.getSnapshot())).fret;
      const target = f0 === 5 ? "6" : "5";
      await page.evaluate((v) => window.scoreEditor.typeFret(v), target);
      await press("Meta+z");
      const afterUndo = (await page.evaluate(() => window.scoreEditor.getSnapshot())).fret;
      await press("Meta+Shift+z");
      const afterRedo = await page.evaluate(() => window.scoreEditor.getSnapshot());
      check(`收回之後重做得回來(${f0} → ${target} → 收回 ${afterUndo} → 重做 ${afterRedo.fret})`,
        afterUndo === f0 && afterRedo.fret === Number(target), JSON.stringify({ f0, afterUndo, redo: afterRedo.fret }));
      await page.evaluate(() => window.scoreEditor.setDuration(16));
      check("做了新的改動,重做的紀錄就清掉", (await page.evaluate(() => window.scoreEditor.getSnapshot())).redoDepth === 0);

      // 技巧:按字母鍵加上,再按一次拿掉
      await page.click('[data-edit-tab="tech"]');
      check("編輯列切到「技巧」頁", await page.locator('[data-edit-page="tech"]').isVisible() && !(await page.locator('[data-edit-page="note"]').isVisible()));
      const techs = {};
      for (const [key, id] of [["h", "hammer"], ["s", "slide"], ["v", "vibrato"], ["p", "palmMute"], ["x", "dead"], ["l", "letRing"]]) {
        await press(key);
        const on = (await page.evaluate(() => window.scoreEditor.getSnapshot())).tech?.[id];
        await press(key);
        const off = (await page.evaluate(() => window.scoreEditor.getSnapshot())).tech?.[id];
        techs[id] = on === true && off === false;
      }
      check(`技巧按一次加上、再按一次拿掉(${Object.entries(techs).map(([k, v]) => `${k}${v ? "✓" : "✗"}`).join(" ")})`,
        Object.values(techs).every(Boolean), JSON.stringify(techs));
      await tap('[data-tech="hammer"]');
      const btnOn = await page.evaluate(() => document.querySelector('[data-tech="hammer"]').classList.contains("is-on"));
      await tap('[data-tech="hammer"]');
      check("技巧按鈕會跟著亮", btnOn);
      const bends = [];
      for (let i = 0; i < 3; i += 1) { await press("b"); bends.push((await page.evaluate(() => window.scoreEditor.getSnapshot())).tech?.bend); }
      check(`推弦 B 依序是全音 → 半音 → 拿掉(${bends.join(" → ")})`, bends.join() === "4,2,0", bends.join());
      // 連結線:找一個前一拍同一條弦也有音的音
      const tie = await page.evaluate(() => {
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        for (const bar of track.staves[0].bars) for (const v of bar.voices) for (const be of v.beats) {
          for (const n of be.notes) {
            if (!n.isTieDestination && be.previousBeat?.notes.some((p) => p.string === n.string)) {
              window.scoreEditor.select(n);
              window.scoreEditor.toggleTechnique("tie");
              const on = window.scoreEditor.getSnapshot().tech.tie;
              window.scoreEditor.undoLast();
              return { on, off: window.scoreEditor.getSnapshot().tech?.tie };
            }
          }
        }
        return null;
      });
      check("連結線接得上前一拍同一條弦的音,也收得回來", tie?.on === true && tie?.off === false, JSON.stringify(tie));

      // 節奏:附點、三連音、休止符、音長加減
      await page.click('[data-edit-tab="note"]');
      await page.evaluate(() => window.scoreEditor.selectFirstNote());
      const d0 = (await page.evaluate(() => window.scoreEditor.getSnapshot())).duration;
      await press(".");
      await press("Shift+3");
      const rhythm = await page.evaluate(() => window.scoreEditor.getSnapshot());
      await press("-");
      const shorter = (await page.evaluate(() => window.scoreEditor.getSnapshot())).duration;
      await press("r");
      const rested = await page.evaluate(() => window.scoreEditor.getSnapshot());
      for (let i = 0; i < 4; i += 1) await press("Meta+z");
      const back = await page.evaluate(() => window.scoreEditor.getSnapshot());
      check(`附點、三連音、音長短一級、休止符都做得到,也收得回來(附點 ${rhythm.dots}、三連音 ${rhythm.triplet}、${d0} → ${shorter} 分、休止符 ${rested.rest})`,
        rhythm.dots === 1 && rhythm.triplet && shorter === d0 * 2 && rested.rest && back.dots === 0 && !back.triplet && !back.rest && back.duration === d0,
        JSON.stringify({ rhythm: [rhythm.dots, rhythm.triplet], shorter, rest: rested.rest, back: [back.dots, back.triplet, back.rest, back.duration] }));

      // Shift + ↑:選到的音升半音
      await page.evaluate(() => window.scoreEditor.selectFirstNote());
      const s0 = (await page.evaluate(() => window.scoreEditor.getSnapshot())).fret;
      await press("Shift+ArrowUp");
      const s1 = (await page.evaluate(() => window.scoreEditor.getSnapshot())).fret;
      await press("Meta+z");
      check(`Shift + ↑ 把選到的音升半音(${s0} → ${s1} 格)`, s1 === s0 + 1);

      // 小節:插入、刪除、複製、貼上。這些會排隊等排譜結束,所以每一步都等它做完(idle)
      const bars = async () => { await idle(); return page.evaluate(() => window.at.score.masterBars.length); };
      const n0 = await bars();
      await page.click('[data-edit-tab="bar"]');
      await page.click('[data-bar-edit="insert-after"]');
      const n1 = await bars();
      await page.click("#edit-undo");
      const n2 = await bars();
      await page.click("#edit-redo");
      const n3 = await bars();
      await page.click("#edit-undo");
      check(`插入小節、收回、重做(${n0} → ${n1} → ${n2} → ${n3})`, n1 === n0 + 1 && n2 === n0 && n3 === n0 + 1);
      await page.click('[data-bar-edit="delete"]');
      const n4 = await bars();
      await page.click("#edit-undo");
      check(`刪小節也收得回來(${n0} → ${n4} → ${await bars()})`, n4 === n0 - 1 && (await bars()) === n0);
      // 連續兩次重畫還沒排完,就按刪小節:要等兩次都排完才刪。
      //    以前只要「任何一次」排譜開始就當成我們要的那次開始了,第一次排完就放行,
      //    第二次排完的位置對回已經少一小節的譜,背景排譜丟錯(畫面上點音符會點錯)。
      {
        const errorsBefore = consoleErrors.length;
        for (let i = 0; i < 4; i += 1) {
          await page.evaluate(() => {
            window.scoreEditor.selectFirstNote();
            window.scoreEditor.typeFret("5");
            window.scoreEditor.typeFret("7");
          });
          await page.click('[data-bar-edit="delete"]');
          await idle();
          await page.click("#edit-undo");
          await idle();
          await page.click("#edit-undo");
          await idle();
          await page.click("#edit-undo");
          await idle();
        }
        await settle(300);
        check(`連續重畫中按刪小節,等排完才刪、背景排譜不丟錯(4 次)`, consoleErrors.length === errorsBefore,
          consoleErrors.slice(errorsBefore).join(" | ").slice(0, 300));
        check(`而且小節數回到原本(${await bars()})`, (await bars()) === n0);
      }
      const sigOf = (i) => page.evaluate((bar) => {
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        return track.staves[0].bars[bar].voices[0].beats.map((b) => `${b.duration}:${b.notes.map((n) => `${n.string}/${n.fret}`).join("+")}`).join(" ");
      }, i);
      const src = await page.evaluate(() => {
        const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        const i = track.staves[0].bars.findIndex((b) => b.voices[0].beats.some((be) => be.notes.length));
        window.scoreEditor.selectBeat(track.staves[0].bars[i].voices[0].beats[0]);
        window.scoreEditorScore.copyBars();
        window.scoreEditor.selectBeat(track.staves[0].bars[i + 2].voices[0].beats[0]);
        return i;
      });
      const dst = src + 2;
      const beforePaste = await sigOf(dst);
      await press("Meta+v");
      const pasted = await sigOf(dst);
      await page.click("#edit-undo");
      await idle();
      const paste = { src, dst, ok: pasted === await sigOf(src), restored: (await sigOf(dst)) === beforePaste };
      check(`複製第 ${paste.src + 1} 小節貼到第 ${paste.dst + 1} 小節,內容一樣,也收得回來`, paste.ok && paste.restored, JSON.stringify(paste));
      const n = await page.evaluate(() => window.at.score.masterBars.length);
      await page.evaluate(() => {
        const score = window.at.score;
        const track = score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        const range = new alphaTab.synth.PlaybackRange();
        range.startTick = score.masterBars[0].start;
        range.endTick = score.masterBars[2].start;
        window.at.playbackRange = range;
        window.scoreEditorScore.copyBars();
        window.at.playbackRange = null;
        window.scoreEditor.selectBeat(track.staves[0].bars[score.masterBars.length - 1].voices[0].beats[0]);
        window.scoreEditorScore.pasteBars();
      });
      await idle();
      const grownInfo = await page.evaluate(() => {
        const score = window.at.score;
        return { grown: score.masterBars.length, otherTracksOk: score.tracks.every((t) => t.staves.every((st) => st.bars.length === score.masterBars.length)) };
      });
      await page.click("#edit-undo");
      const extend = { n, ...grownInfo, back: await bars() };
      check(`貼在最後一小節,不夠的小節自動補,每一軌都跟著補(${extend.n} → ${extend.grown} → 收回 ${extend.back})`,
        extend.grown === extend.n + 1 && extend.back === extend.n && extend.otherTracksOk, JSON.stringify(extend));

      // 樂譜層級:速度、拍號、調號、歌詞、和弦名、新增音軌
      const scoreLevel = await page.evaluate(() => {
        const score = window.at.score;
        const track = score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
        const beat = track.staves[0].bars[4].voices[0].beats.find((b) => b.notes.length) ?? track.staves[0].bars[4].voices[0].beats[0];
        window.scoreEditor.selectBeat(beat);
        const E = window.scoreEditorScore;
        E.setTempo(90);
        E.setTimeSignature(3, 4);
        E.setKeySignature(-1, false);
        E.setLyric("啊");
        E.setChordName("Am7");
        return { trackIndex: track.index, beatIndex: beat.index, tracksBefore: score.tracks.length };
      });
      await page.click('[data-edit-tab="score"]');
      await page.selectOption("#edit-new-track", "bass");
      await page.click('[data-score-edit="add-track"]');
      await idle();
      Object.assign(scoreLevel, await page.evaluate((prev) => {
        const score = window.at.score;
        const track = score.tracks[prev.trackIndex];
        const beat = track.staves[0].bars[4].voices[0].beats[prev.beatIndex];
        const tracksBefore = prev.tracksBefore;
        const added = score.tracks.at(-1);
        return {
          tempo: score.masterBars[4].tempoAutomations[0]?.value,
          ts: `${score.masterBars[4].timeSignatureNumerator}/${score.masterBars[4].timeSignatureDenominator}`,
          tsBefore: `${score.masterBars[3].timeSignatureNumerator}/${score.masterBars[3].timeSignatureDenominator}`,
          key: track.staves[0].bars[4].keySignature,
          lyric: beat.lyrics?.[0], chord: beat.chord?.name,
          tracks: [tracksBefore, score.tracks.length], newStrings: added.staves[0].stringTuning.tunings.length,
          newBars: added.staves[0].bars.length, masterBars: score.masterBars.length,
          shown: [...window.scorePlayer.getSnapshot().shownTracks][0] === added.index,
        };
      }, scoreLevel));
      check(`第 5 小節起改速度 90、拍號 3/4、調號降 B、寫歌詞與和弦名(${JSON.stringify(scoreLevel).slice(0, 120)})`,
        scoreLevel.tempo === 90 && scoreLevel.ts === "3/4" && scoreLevel.tsBefore !== "3/4" && scoreLevel.key === -1
          && scoreLevel.lyric === "啊" && scoreLevel.chord === "Am7", JSON.stringify(scoreLevel));
      check(`新增一軌貝斯(4 弦、${scoreLevel.newBars} 小節,畫面切到它)`,
        scoreLevel.tracks[1] === scoreLevel.tracks[0] + 1 && scoreLevel.newStrings === 4 && scoreLevel.newBars === scoreLevel.masterBars && scoreLevel.shown,
        JSON.stringify(scoreLevel));
      await rendered();

      // 新的東西存成 .gp 之後讀得回來
      const roundtrip = await page.evaluate((lyricAt) => {
        const score = window.at.score;
        const track = score.tracks[0];
        let note = null;
        for (const bar of track.staves[0].bars) for (const v of bar.voices) for (const be of v.beats) if (!note && be.notes.length && be.voice.bar.index > 5) note = be.notes[0];
        window.scoreEditor.select(note);
        window.scoreEditor.toggleTechnique("hammer");
        window.scoreEditor.toggleTechnique("bend");
        window.scoreEditor.toggleTechnique("vibrato");
        window.scoreEditor.toggleDot();
        window.scoreEditor.toggleTriplet();
        const where = { bar: note.beat.voice.bar.index, beat: note.beat.index, string: note.string };
        const bytes = new alphaTab.exporter.Gp7Exporter().export(score, window.at.settings);
        // 存出來的 .gp 是 UTF-8;重新開檔時播放器也是用 UTF-8 讀(encodingFor)。這裡照做,不沿用 gp5 的 windows-1252
        const settings = new alphaTab.Settings();
        settings.importer.encoding = "utf-8";
        const back = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
        const b2 = back.tracks[0].staves[0].bars[where.bar].voices[0].beats[where.beat];
        const n2 = b2?.notes.find((n) => n.string === where.string);
        const lyricBeat = back.tracks[lyricAt.track].staves[0].bars[4].voices[0].beats[lyricAt.beat];
        return {
          hammer: n2?.isHammerPullOrigin, bend: n2?.bendPoints?.length > 0, vibrato: n2?.vibrato > 0,
          dots: b2?.dots, triplet: b2?.tupletNumerator, tempo: back.masterBars[4].tempoAutomations[0]?.value,
          ts: `${back.masterBars[4].timeSignatureNumerator}/${back.masterBars[4].timeSignatureDenominator}`,
          key: back.tracks[0].staves[0].bars[4].keySignature, lyric: lyricBeat.lyrics?.[0], chord: lyricBeat.chord?.name,
          tracks: back.tracks.length, bass: back.tracks.at(-1).staves[0].stringTuning.tunings.length,
        };
      }, { track: scoreLevel.trackIndex, beat: scoreLevel.beatIndex });
      check(`技巧、附點、三連音、速度、拍號、調號、歌詞、和弦名、新音軌存檔後都讀得回來(${JSON.stringify(roundtrip)})`,
        roundtrip.hammer && roundtrip.bend && roundtrip.vibrato && roundtrip.dots === 1 && roundtrip.triplet === 3
          && roundtrip.tempo === 90 && roundtrip.ts === "3/4" && roundtrip.key === -1 && roundtrip.lyric === "啊"
          && roundtrip.chord === "Am7" && roundtrip.tracks === scoreLevel.tracks[1] && roundtrip.bass === 4, JSON.stringify(roundtrip));

      // 全部收回,回到這一段開始前的樣子(後面的測試要用原本的譜)
      for (let guard = 0; guard < 60; guard += 1) {
        const depth = (await page.evaluate(() => window.scoreEditor.getSnapshot())).undoDepth;
        if (depth <= startDepth) break;
        await page.evaluate(() => window.scoreEditor.undoLast());
        await idle();
      }
      const restored = await page.evaluate(() => {
        const score = window.at.score;
        return { tracks: score.tracks.length, bars: score.masterBars.length, tempo: score.masterBars[4].tempoAutomations[0]?.value ?? null, ts: score.masterBars[4].timeSignatureNumerator };
      });
      check(`一路收回到改之前(${restored.tracks} 軌、${restored.bars} 小節)`,
        restored.tracks === gp.tracks && restored.bars === gp.bars && restored.tempo !== 90 && restored.ts !== 3, JSON.stringify(restored));
      await rendered();
      await page.click('[data-edit-tab="note"]');
    }

    // 最重要的一項:改完存出來的檔案,自己要讀得回來,而且改動要還在。
    //    這一項壞掉的話,他改了半天全部白改,而且不會有任何錯誤訊息。
    await page.evaluate(() => window.scoreEditor.selectFirstNote());
    await settle(500);
    await page.evaluate(() => { window.scoreEditor.typeFret("1"); window.scoreEditor.typeFret("3"); });
    await settle(800);
    const edited = await page.evaluate(() => window.scoreEditor.getSnapshot());
    const exported = await page.evaluate(() => {
      const bytes = new alphaTab.exporter.Gp7Exporter().export(window.at.score, window.at.settings);
      let out = ""; for (const b of bytes) out += String.fromCharCode(b);
      return btoa(out);
    });
    const savedPath = path.join(root, "tmp", "edited-roundtrip.gp");
    fs.writeFileSync(savedPath, Buffer.from(exported, "base64"));
    check(`存得出 .gp 檔(${fs.statSync(savedPath).size} bytes)`, fs.statSync(savedPath).size > 10000);
    // Guitar Pro 5 的鼓軌沒有鼓組清單,alphaTab 直接存會把小鼓存成邦哥鼓。播放器存檔要先補上清單。
    const drums = await page.evaluate(() => {
      const sound = (score) => {
        const t = score.tracks.find((x) => x.isPercussion);
        if (!t) return "";
        const list = t.percussionArticulations;
        const out = [];
        for (const bar of t.staves[0].bars) for (const v of bar.voices) for (const b of v.beats) for (const n of b.notes) {
          out.push(n.percussionArticulation < list.length ? list[n.percussionArticulation].outputMidiNumber : n.percussionArticulation);
        }
        return out.join(",");
      };
      const before = sound(window.at.score);
      const back = alphaTab.importer.ScoreLoader.loadScoreFromBytes(window.scoreEditor.exportGp(), window.at.settings);
      const after = sound(back);
      return { n: before ? before.split(",").length : 0, same: before === after,
        listAfter: window.at.score.tracks.find((x) => x.isPercussion)?.percussionArticulations.length, head: [before.slice(0, 30), after.slice(0, 30)] };
    });
    check(`有鼓的 Guitar Pro 5 譜存成 .gp 再讀回來,鼓還是同一種鼓(${drums.n} 個音),存完軌上清單放回原樣`,
      drums.n > 0 && drums.same && drums.listAfter === 0, JSON.stringify(drums));

    await page.setInputFiles("#score-file", savedPath);
    await page.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 }).catch(() => {});
    await rendered();
    snap = await snapshot();
    check(`存出來的檔自己讀得回來(${snap.trackCount} 軌 / ${snap.barCount} 小節)`,
      snap.trackCount === gp.tracks && snap.barCount === gp.bars && snap.title === gp.title, JSON.stringify(snap.title));
    const kept = await page.evaluate((wanted) => {
      // 不要只找某一軌,改的是「當時顯示中的那一軌」
      for (const track of window.at.score.tracks) {
        for (const staff of track.staves) for (const bar of staff.bars) for (const voice of bar.voices) for (const beat of voice.beats) {
          for (const note of beat.notes) {
            if (note.string === wanted.string && note.fret === wanted.fret) return { found: true, track: track.name };
          }
        }
      }
      return { found: false };
    }, { string: edited.string, fret: edited.fret });
    check(`改動有存進檔案(第 ${edited.string} 弦 ${edited.fret} 格,在「${kept.track ?? "?"}」)`, kept.found, JSON.stringify(kept));

    // 改了譜沒存就換歌,改動會直接消失,所以換歌前要先詢問。
    await page.click("#edit-button");
    await page.evaluate(() => window.scoreEditor.selectFirstNote());
    await settle(600);
    const dirtyFret = (await page.evaluate(() => window.scoreEditor.getSnapshot())).fret;
    await page.evaluate((v) => window.scoreEditor.typeFret(v), dirtyFret === 3 ? "7" : "3");
    await settle(800);
    check("改完會標成「尚未存檔」", (await page.evaluate(() => window.scoreEditor.getSnapshot())).dirty);
    let askedMessage = null;
    page.once("dialog", async (dialog) => { askedMessage = dialog.message(); await dialog.dismiss(); });
    await pickSong(page, 0);
    await settle(1200);
    check("換歌之前會先問", Boolean(askedMessage) && askedMessage.includes("還沒存"), String(askedMessage).slice(0, 30));
    // 不要寫死編號:scores/ 多一份譜,清單順序就會改變。
    check("按取消之後曲目沒有被換掉", (await snapshot()).songIndex === gpIndex, JSON.stringify((await snapshot()).songIndex));
    check("按取消之後改動還在", (await page.evaluate(() => window.scoreEditor.getSnapshot())).dirty);
    // 這次讓它換過去
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await page.click("#edit-button");

    // 換回第一首,確認曲目切換兩邊都通
    await pickSong(page, 0);
    await page.waitForFunction(() => window.scorePlayer.getSnapshot().songIndex === 0, null, { timeout: 60000 });
    await rendered();
    await page.screenshot({ path: shots.firstSong });
    check("切回第一首也正常", (await snapshot()).ready);
    // 鋼琴沒有調弦資料,一度被誤判成打擊樂器。這裡驗它標對了。
    const firstTrackKind = await page.locator(".track .track-sub").first().textContent();
    check("鋼琴不會被標成打擊樂器", firstTrackKind?.trim() !== "打擊", firstTrackKind ?? "");

    // 鋼琴這種沒有弦的音軌:上下鍵改的是音高,不是換弦
    await page.click("#edit-button");
    await page.evaluate(() => window.scoreEditor.selectFirstNote());
    await settle(700);
    let piano = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check(`鋼琴軌認得出來沒有格位(MIDI ${piano.midi})`,
      piano.stringed === false && Number.isFinite(piano.midi),
      JSON.stringify({ stringed: piano.stringed, midi: piano.midi }));
    const midiBefore = piano.midi;
    await page.evaluate(() => window.scoreEditor.transposeNote(1));
    await settle(700);
    piano = await page.evaluate(() => window.scoreEditor.getSnapshot());
    check(`鋼琴軌改得動音高(${midiBefore} → ${piano.midi})`, piano.midi === midiBefore + 1, JSON.stringify(piano.midi));
    await page.evaluate(() => window.scoreEditor.undoLast());
    await settle(700);
    check("改音高收得回來", (await page.evaluate(() => window.scoreEditor.getSnapshot())).midi === midiBefore);
    await page.click("#edit-button");

    // 「開啟檔案」要能直接吃 .gp5(不必先轉檔)
    await page.setInputFiles("#score-file", path.join(root, "scores", gp.file));
    await page.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
    await rendered();
    snap = await snapshot();
    check("開啟檔案直接吃 .gp5", snap.trackCount === gp.tracks && snap.title === gp.title, `${snap.title} / ${snap.trackCount} 軌`);
    check("從檔案開的也不會有亂碼", snap.trackNames.includes(gp.trackName), snap.trackNames.join(" / "));

    // 網址帶譜進來(?src=):別的網頁點一下就用播放器開那份譜
    const linked = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    linked.on("pageerror", (error) => consoleErrors.push(`[?src] ${error.message}`));
    await linked.goto(`${base}?src=/scores/${encodeURIComponent(gp.file)}`, { waitUntil: "load" });
    await linked.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
    const viaAddress = await linked.evaluate(() => window.scorePlayer.getSnapshot());
    check("網址帶 ?src= 直接開那份 .gp5", viaAddress.trackCount === gp.tracks && viaAddress.title === gp.title,
      `${viaAddress.title} / ${viaAddress.trackCount} 軌`);
    // &enc= 指定編碼:只收白名單裡的;亂填的照檔名猜,譜一樣要開得出來
    for (const enc of ["big5", "not-a-codec"]) {
      await linked.goto(`${base}?src=/scores/${encodeURIComponent(gp.file)}&enc=${enc}`, { waitUntil: "load" });
      await linked.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
      const withEnc = await linked.evaluate(() => window.scorePlayer.getSnapshot());
      check(`網址帶 &enc=${enc} 也開得出來`, withEnc.trackCount === gp.tracks, `${withEnc.title} / ${withEnc.trackCount} 軌`);
    }
    // 別的網站的網址不開,退回預設曲目,畫面上講原因
    await linked.goto(`${base}?src=${encodeURIComponent("https://example.com/x.gp5")}`, { waitUntil: "load" });
    await linked.waitForFunction(() => document.querySelector(".app").dataset.appReady === "true", null, { timeout: 60000 });
    const refused = await linked.evaluate(() => ({ title: window.scorePlayer.getSnapshot().title,
      hint: (document.querySelector("#hint")?.textContent ?? "").includes("不在同一個網站上") }));
    check("別的網站的 ?src= 不開、退回預設曲目、有講原因", refused.hint && refused.title === snap0Title,
      JSON.stringify(refused));
    await linked.close();
  }

  // 右上角:外觀、列印只放圖示(滑鼠停著有說明),「開啟檔案」在曲目清單裡;調性徽章跟歌名按鈕上下置中對齊
  const topbar = await page.evaluate(() => {
    const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    const badge = document.querySelector("#key-badge");
    return {
      iconOnly: ["#print-button", "#help-button"].every((id) => !document.querySelector(id).textContent.trim() && document.querySelector(id).getAttribute("aria-label")),
      settingsHas: ["#trainer", "#fretboard-bar-notes", "#cursor-colors", "#mixer-rows", "#guitar-editor"].every((id) => document.querySelector(`#mixer ${id}`)),
      noLookButton: !document.querySelector("#look-button") && !document.querySelector(".transport #trainer"),
      openInList: Boolean(document.querySelector('#songs label[for="score-file"]')) && !document.querySelector('.topbar label[for="score-file"]'),
      badgeOffset: badge.hidden ? 0 : Math.abs(mid(badge) - mid(document.querySelector("#song-button"))),
    };
  });
  check(`右上角精簡:列印與說明只放圖示、音色外觀指板練習我的吉他收在設定、開啟檔案在曲目清單、調性徽章對齊(偏 ${topbar.badgeOffset.toFixed(1)}px)`,
    topbar.iconOnly && topbar.settingsHas && topbar.noLookButton && topbar.openInList && topbar.badgeOffset <= 1, JSON.stringify(topbar));

  // 底部控制列:練習開關收在同一個框、速度的 − 數字 ＋ 收在同一個框、播放鍵用沉一點的藍;我的吉他不寫存在哪台電腦
  {
    const bar = await page.evaluate(() => ({
      group: [...document.querySelectorAll(".transport .practice-group > .toggle:not([hidden])")].map((b) => b.id),
      stepper: [...document.querySelectorAll(".transport .speed-stepper > *")].map((x) => x.id),
      play: getComputedStyle(document.querySelector("#play")).backgroundColor,
      onBg: (() => { const b = document.querySelector("#metronome"); const was = b.classList.contains("is-on"); b.classList.add("is-on"); const c = getComputedStyle(b).backgroundColor; if (!was) b.classList.remove("is-on"); return c; })(),
      macMini: /存在/.test(document.querySelector('[data-settings-page="guitars"]').textContent),
      fits: document.querySelector(".transport").scrollWidth <= document.querySelector(".transport").clientWidth,
    }));
    check(`底部控制列:練習開關一組(${bar.group.join("、")})、速度 − 數字 ＋ 一組、播放鍵沉藍 ${bar.play}、開著的開關淡淡亮起來 ${bar.onBg}、我的吉他不寫存在哪台電腦`,
      bar.group.join() === "loop,metronome,countin,fretboard-button" && bar.stepper.join() === "speed-down,speed-bpm,speed-up"
        && bar.play === "rgb(90, 121, 176)" && bar.onBg === "rgba(90, 121, 176, 0.26)" && !bar.macMini && bar.fits, JSON.stringify(bar));
  }

  // 設定:分頁順序(我的吉他緊接在音色後面)、主畫面沒有吉他選單、外觀多了譜的大小與一行幾小節、預備拍可以設幾小節
  {
    const tabs = await page.$$eval("[data-settings-tab]", (els) => els.map((e) => e.dataset.settingsTab));
    const noGuitarSelect = await page.evaluate(() => !document.querySelector(".topbar select#guitar-select") && Boolean(document.querySelector("#mixer #guitar-choices")));
    check(`設定的分頁:音色、我的吉他、外觀、指板、練習(${tabs.join("、")});主畫面沒有吉他選單`,
      tabs.join() === "sound,guitars,look,fretboard,practice" && noGuitarSelect, JSON.stringify({ tabs, noGuitarSelect }));
    const before = (await snapshot()).renders;
    await page.evaluate(() => window.scorePlayer.openSettings("look"));
    await page.click('[data-zoom="0.8"]');
    await page.click('[data-bars-per-row="4"]');
    await page.waitForFunction((n) => window.scorePlayer.getSnapshot().renders > n, before, { timeout: 15000 }).catch(() => {});
    const looked = await snapshot();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("scorePlayerLook") ?? "{}"));
    await page.click("#look-reset");
    await page.waitForTimeout(800);
    const reset = await snapshot();
    check(`外觀:譜的大小、一行幾小節改得動也記得住,還原預設回 100%、自動(${looked.zoom} / ${looked.barsPerRow} → ${reset.zoom} / ${reset.barsPerRow})`,
      looked.zoom === 0.8 && looked.barsPerRow === 4 && saved.zoom === 0.8 && saved.barsPerRow === 4 && reset.zoom === 1 && reset.barsPerRow === -1,
      JSON.stringify({ looked: [looked.zoom, looked.barsPerRow], saved, reset: [reset.zoom, reset.barsPerRow] }));
    await page.click('[data-settings-tab="practice"]');
    const countRow = await page.evaluate(() => !document.querySelector("[data-countin-setting]").hidden);
    await page.click('[data-countin-bars="2"]');
    const ci2 = (await snapshot()).countInBars;
    await page.click('[data-countin-bars="1"]');
    await page.evaluate(() => document.querySelector("#mixer").close());
    check(`預備拍可以設 1 或 2 小節(alphaTab 那一段改得到:${countRow},設 2 之後 ${ci2})`, countRow && ci2 === 2 && (await snapshot()).countInBars === 1, JSON.stringify({ countRow, ci2 }));
    // 指板的調:譜上沒寫調號、聽起來是別的調,寫聽出來的調,不寫「C 大調」
    const keyCase = await page.evaluate(async () => {
      for (const song of library) {
        await window.scoreSongs.openKey(`b:${song.file}`);
        await new Promise((r) => setTimeout(r, 1500));
        const score = state.api.score;
        const bar = score.tracks[0].staves[0].bars[0];
        const heard = window.scoreKey.detectKey(score);
        if ((bar.keySignature ?? 0) === 0 && bar.keySignatureType !== 1 && heard && !(heard.root === 0 && !heard.minor) && !(heard.root === 9 && heard.minor)) {
          document.querySelector("#fretboard-button").click();
          await new Promise((r) => setTimeout(r, 400));
          const text = document.querySelector("#fretboard-key").textContent;
          document.querySelector("#fretboard-button").click();
          return { song: song.file, heard: heard.name, text };
        }
      }
      return null;
    });
    if (keyCase) {
      check(`譜上沒寫調號時,指板寫聽出來的調(${keyCase.song}:${keyCase.text})`, keyCase.text.startsWith(keyCase.heard) && !keyCase.text.includes("沒有升降"), JSON.stringify(keyCase));
    } else console.log("skip: 內建的譜都有寫調號,沒有可以測「聽出來的調」的");
    await pickSong(page, 0);
    await rendered();
  }

  // 說明視窗:四個分頁都要切得動(v1.0 的操作全部寫在裡面)
  check("右上角的說明按鈕(問號圖示)滑鼠停著寫「說明」", (await page.getAttribute("#help-button", "aria-label")) === "說明" && (await page.getAttribute("#help-button", "data-tip")) === "說明");
  await page.click("#help-button");
  await page.waitForSelector("#guide[open]");
  check("說明有四個分頁", await page.locator("[data-guide]").count() === 4);
  // 四個分頁內容長短不一,視窗與分頁按鈕的位置不能跟著跳
  {
    const spots = [];
    for (const tab of ["play", "view", "edit", "keys", "play"]) {
      await page.click(`[data-guide="${tab}"]`);
      await settle(80);
      spots.push(await page.evaluate(() => {
        const d = document.querySelector("#guide").getBoundingClientRect();
        const t = document.querySelector("[data-guide]").getBoundingClientRect();
        return `${Math.round(d.top)},${Math.round(d.height)},${Math.round(d.width)},${Math.round(t.top)}`;
      }));
    }
    check(`說明視窗切分頁時位置與大小不變(${spots[0]})`, new Set(spots).size === 1, spots.join(" / "));
  }
  await page.click('[data-guide="edit"]');
  await settle(200);
  const guidePage = await page.evaluate(() => {
    const shown = [...document.querySelectorAll(".guide-page")].filter((p) => !p.hidden);
    return { count: shown.length, page: shown[0]?.dataset.page ?? null };
  });
  check("切分頁只會顯示那一頁", guidePage.count === 1 && guidePage.page === "edit", JSON.stringify(guidePage));
  check("說明視窗有右上角的關閉叉叉", await page.locator("#guide .dlg-close").count() === 1);
  // 說明視窗是寬的(像電腦螢幕),分頁直排在左邊
  const guideBox = await page.evaluate(() => {
    const d = document.querySelector("#guide").getBoundingClientRect();
    const tabs = [...document.querySelectorAll("[data-guide]")].map((t) => t.getBoundingClientRect());
    return { w: Math.round(d.width), h: Math.round(d.height), vertical: tabs.every((t, i) => i === 0 || (Math.abs(t.left - tabs[0].left) < 2 && t.top > tabs[i - 1].top)) };
  });
  check(`說明視窗是寬的、分頁直排在左邊(${guideBox.w}×${guideBox.h})`, guideBox.w > guideBox.h && guideBox.vertical, JSON.stringify(guideBox));
  await page.evaluate(() => document.querySelector("#guide").close());

  // ── 空白鍵:整個畫面都是播放／暫停,只有打字的欄位例外 ──
  {
    await page.waitForFunction(() => window.scorePlayer.getSnapshot().playerReady, null, { timeout: 40000 });
    const playingNow = () => page.evaluate(() => window.scorePlayer.getSnapshot().playing);
    const waitPlaying = (want) => page.waitForFunction((w) => window.scorePlayer.getSnapshot().playing === w, want, { timeout: 6000 })
      .then(() => true, () => false);
    const spaceCase = async (label, prepare, cleanup = async () => {}) => {
      if (await playingNow()) { await page.evaluate(() => window.at.pause()); await waitPlaying(false); }
      await prepare();
      const metronomeBefore = (await snapshot()).metronome;
      await page.keyboard.press("Space");
      const started = await waitPlaying(true);
      // 等聲音真的開始走才按暫停:狀態變成「播放中」時,輸出可能還沒開始,
      // 這時馬上暫停,alphaTab 會在主控台丟「stop without start」(用小音源時比較容易碰到)
      const t0 = (await snapshot()).time;
      await page.waitForFunction((t) => window.scorePlayer.getSnapshot().time > t, t0, { timeout: 4000 }).catch(() => {});
      await page.keyboard.press("Space");
      const stopped = await waitPlaying(false);
      const metronomeSame = (await snapshot()).metronome === metronomeBefore;
      await cleanup();
      check(`空白鍵在「${label}」之後也能播放、再按一次暫停`, started && stopped && metronomeSame,
        JSON.stringify({ started, stopped, metronomeSame }));
    };
    await spaceCase("按過速度的 −", () => page.focus("#speed-down"));
    await spaceCase("按過曲目按鈕", () => page.focus("#song-button"));
    await spaceCase("按過節拍器按鈕", () => page.click("#metronome"), () => page.click("#metronome"));
    await spaceCase("開著說明視窗", () => page.click("#help-button"), () => page.evaluate(() => document.querySelector("#guide").close()));
    // 打字的欄位:空白鍵是打一個空白,不能開始播放
    const typed = await page.evaluate(() => {
      const box = document.createElement("input");
      box.type = "text";
      box.id = "space-test";
      document.body.append(box);
      box.focus();
      return true;
    });
    await page.keyboard.press("Space");
    await settle(600);
    const typing = await page.evaluate(() => {
      const box = document.querySelector("#space-test");
      const value = box.value;
      box.remove();
      return { value, playing: window.scorePlayer.getSnapshot().playing };
    });
    check("在打字的欄位按空白鍵是打空白,不會開始播放", typed && typing.value === " " && !typing.playing, JSON.stringify(typing));
  }

  // ── 節拍器的聲音 ──
  // 只把節拍器的聲音算出來(每一軌音量 0)比較:關掉是靜音、選不同聲音算出來的波形不一樣、同一個聲音每次一樣。
  {
    const m0 = await snapshot();
    check("節拍器可以換聲音(合成器的那兩段改得到)", m0.metronomeSoundAvailable === true, JSON.stringify({ ok: m0.metronomeSoundAvailable }));
    const optionCount = await page.locator("#metronome-sound option").count();
    check(`節拍器聲音選單有 ${optionCount} 種`, optionCount === 9);
    const level = (key, volume = 1) => page.evaluate(({ key, volume }) => {
      window.scorePlayer.setMetronomeSound(key);
      const x = window.scorePlayer.renderMetronome(3, volume);
      let sum = 0, print = 0, n = 0;
      for (const v of x) { sum += v * v; if (v !== 0 && n < 4000) { print += v * ((n % 7) + 1); n += 1; } }
      return { rms: Math.sqrt(sum / Math.max(1, x.length)), print: Math.round(print * 1000) };
    }, { key, volume });
    const silent = await level(33, 0);
    const click = await level(33);
    const block = await level(76);
    const clickAgain = await level(33);
    check(`節拍器關掉時是靜音,開了才有聲音(${silent.rms.toFixed(4)} → ${click.rms.toFixed(4)})`,
      silent.rms < 0.0005 && click.rms > 0.003, JSON.stringify({ silent, click }));
    check(`換成木魚,聲音真的不一樣(${click.print} vs ${block.print}),換回來又一樣`,
      block.rms > 0.003 && block.print !== click.print && clickAgain.print === click.print, JSON.stringify({ click, block, clickAgain }));
    // 從音色視窗選:選單換、記在瀏覽器、試聽不出錯
    const errorsBefore = consoleErrors.length;
    await page.click("#mixer-button");
    await page.selectOption("#metronome-sound", "56");
    await page.click("#metronome-preview");
    await settle(800);
    const chosen = await page.evaluate(() => ({ key: window.scorePlayer.getSnapshot().metronomeSound, saved: localStorage.getItem("scorePlayerMetronomeSound") }));
    check(`音色視窗選牛鈴:馬上換、記在瀏覽器、試聽沒有出錯(${chosen.key})`,
      chosen.key === 56 && chosen.saved === "56" && consoleErrors.length === errorsBefore, JSON.stringify({ chosen, errors: consoleErrors.slice(errorsBefore) }));
    await page.selectOption("#metronome-sound", "33");
    await page.evaluate(() => document.querySelector("#mixer").close());
  }

  // ── 薩克斯風按鍵圖 ──
  // 這張表是從 Yamaha 原廠 PDF 量出來的。表錯了不會有任何錯誤訊息,
  //    使用者會照著錯的按鍵練習,所以這裡用人工核對過的 9 個音再驗一次。
  const chart = await page.evaluate(() => {
    const L1 = 6, L2 = 4, L3 = 5, R1 = 3, R2 = 2, R3 = 1, OCT = 24, LOWC = 7;
    // 來源:姊妹專案 saxophone_score_making 的指法表,已用實際樂器逐音核對
    const want = {
      60: [L1, L2, L3, R1, R2, R3, LOWC], 62: [L1, L2, L3, R1, R2, R3],
      64: [L1, L2, L3, R1, R2], 65: [L1, L2, L3, R1], 67: [L1, L2, L3],
      69: [L1, L2], 71: [L1], 72: [L2], 74: [OCT, L1, L2, L3, R1, R2, R3],
    };
    const key = (a) => [...a].sort((x, y) => x - y).join(",");
    const bad = Object.entries(want)
      .filter(([midi, keys]) => key(window.scoreSaxFingering.chart.fingerings[midi]?.[0] ?? []) !== key(keys))
      .map(([midi]) => midi);
    return { bad, range: window.scoreSaxFingering.range,
             notes: Object.keys(window.scoreSaxFingering.chart.fingerings).length };
  });
  check(`指法表跟人工核對過的 9 個音相符(表上 ${chart.notes} 個音,${chart.range[0]}~${chart.range[1]})`,
    chart.bad.length === 0 && chart.notes === 34, JSON.stringify(chart.bad));

  // 公版範例曲:吉他版快樂頌(三軌吉他)。鋼琴版只留給測試,不打包進播放器。
  const guitarDemo = songs.findIndex((label) => /ode to joy.*guitar/i.test(label));
  check("內建曲目有吉他版快樂頌,沒有鋼琴版", guitarDemo >= 0 && !songs.some((label) => /ode to joy.*demo/i.test(label)), songs.join(" / "));
  // 沒有弦的軌:用「開啟檔案」開鋼琴版
  await page.setInputFiles("#score-file", PIANO);
  await page.waitForFunction(() => window.at?.score?.tracks?.[0]?.playbackInfo?.program === 0
    && window.at.score.tracks.length === 1 && window.scorePlayer.getSnapshot().ready, null, { timeout: 60000 });
  await rendered();
  const demoMeta = await page.evaluate(() => ({
    title: window.at.score.title,
    program: window.at.score.tracks[0]?.playbackInfo?.program ?? -1,
    tempo: window.at.score.tempo,
  }));
  check(`開啟檔案開鋼琴版快樂頌:鋼琴音色(program=${demoMeta.program},標題 ${demoMeta.title})`,
    demoMeta.program === 0 && /ode\s*to\s*joy/i.test(demoMeta.title),
    `${JSON.stringify(demoMeta)} 字碼 ${[...demoMeta.title].map((c) => c.charCodeAt(0).toString(16)).join(" ")}`);

  // 速度可大幅加速(不再卡在原速 150%,引擎上限 8 倍:88 BPM 可加速到 300+ BPM)
  await page.evaluate(() => window.scorePlayer.setSpeedBpm(300));
  await page.click("#speed-up");
  const fastBpm = await page.evaluate(() => ({
    value: Number(document.querySelector("#speed-bpm").value),
    max: Number(document.querySelector("#speed-bpm").max),
    ratio: window.scorePlayer.getSnapshot().speed,
  }));
  check(`速度可突破 150% 持續加速(原速 88 → 設 300 再按＋得 ${fastBpm.value},上限 ${fastBpm.max})`,
    fastBpm.value === 301 && fastBpm.max >= 700 && fastBpm.ratio > 3, JSON.stringify(fastBpm));
  await page.evaluate(() => window.scorePlayer.setSpeed(1));
  // 沒有弦的軌(薩克斯風、鋼琴)按「只看 TAB 譜」:以前整份排不出來,停在「正在排譜」
  {
    const r = await switchStave("Tab");
    check("沒有弦的軌按只看 TAB 譜:排得完、照舊畫五線譜、不卡在正在排譜",
      r.done && r.overlay === null && r.errors.length === 0 && r.staves[0][0].std === true,
      JSON.stringify(r));
    const hintText = (await page.textContent("#hint")) ?? "";
    check("而且會講明這一軌沒有 TAB 譜", hintText.includes("沒有 TAB 譜"), hintText);
    const back = await switchStave("ScoreTab");
    check("再切回五線譜＋TAB 譜也正常", back.done && back.errors.length === 0, JSON.stringify(back));
  }
  await page.click("#fretboard-button");
  // 下面要量淡紅點:「整小節」預設關,這裡打開(沒有指定曲目時前面那段不會跑,這裡自己開)
  await page.evaluate(() => window.scoreFretboard.setBarNotes(true));
  await settle(500);
  // 預設是吉他:薩克斯風軌沒有格位,畫的是這個音在吉他上的每一個位置
  {
    const firstBeat = await page.evaluate(() => {
      const track = window.at.score.tracks[[...window.scorePlayer.getSnapshot().shownTracks][0]];
      const beat = track.staves[0].bars[0].voices[0].beats.find((b) => b.notes.length);
      window.scoreFretboard.update([beat]);
      return window.scoreFretboard.getSnapshot();
    });
    check(`鋼琴軌預設也是吉他指板(${firstBeat.view},${firstBeat.positions.length} 個位置)`,
      firstBeat.view === "guitar" && !firstBeat.sax && firstBeat.fromPitch && firstBeat.positions.length > 0,
      JSON.stringify(firstBeat));
    check(`吉他上的每個位置都是同一個音(${firstBeat.positions.map((p) => `空弦 ${p.open} + ${p.fret} 格`).join("、")} = ${firstBeat.concert})`,
      firstBeat.positions.every((p) => p.open + p.fret === firstBeat.concert), JSON.stringify(firstBeat.positions));
    check(`沒有六線譜的軌,指板上方會講明(${firstBeat.caption})`, firstBeat.caption.includes("每一個位置"), firstBeat.caption);
    check(`快樂頌的調號是 G 大調、升 F♯(${firstBeat.keyText})`, firstBeat.keyText.includes("G 大調") && firstBeat.keyText.includes("升 F♯"), firstBeat.keyText);
    check(`沒有六線譜的軌也有淡紅點(這一小節 ${firstBeat.preview.length} 個位置)`,
      firstBeat.preview.length > 0 && firstBeat.preview.every((p) => [64, 59, 55, 50, 45, 40][p.row] + p.fret === p.pitch),
      JSON.stringify(firstBeat.preview));
    await page.screenshot({ path: shots.saxOnGuitar });
    await page.evaluate(() => window.scoreFretboard.update([]));   // 清掉,後面「播放時按鍵圖會亮」才是真的等到播放
  }
  await page.evaluate(() => window.scoreFretboard.setView("sax"));   // 選單先收起來了,功能還在
  check("切到薩克斯風,照樣能畫按鍵圖",
    (await page.evaluate(() => window.scoreFretboard.getSnapshot())).sax,
    JSON.stringify(await page.evaluate(() => window.scoreFretboard.getSnapshot())));

  await page.evaluate(() => window.scorePlayer.seekToBar(0));
  await page.click("#play");
  // 不要等固定秒數 —— 等到真的有鍵亮起來
  await page.waitForFunction(() => window.scoreSaxFingering.getSnapshot().pressed > 0, null, { timeout: 20000 })
    .catch(() => {});
  const sax = await page.evaluate(() => window.scoreSaxFingering.getSnapshot());
  // 播放鍵在播放中要換成暫停的圖示,名字也跟著換(螢幕報讀與滑鼠提示都讀這個)
  const playingLabel = await page.getAttribute("#play", "aria-label");
  const playingIcon = await page.evaluate(() => document.querySelector("#play svg")?.outerHTML.length ?? 0);
  await page.click("#play");
  check(`播放時按鍵圖會亮(${sax.pitch} / ${sax.pressed} 顆鍵)`,
    sax.pressed > 0 && Boolean(sax.pitch), JSON.stringify(sax));
  await page.waitForFunction(() => document.querySelector("#play").getAttribute("aria-label") === "播放", null, { timeout: 5000 })
    .catch(() => {});
  check(`播放鍵會在播放與暫停之間換圖示(播放中顯示「${playingLabel}」,停下來顯示「${await page.getAttribute("#play", "aria-label")}」)`,
    playingLabel === "暫停" && (await page.getAttribute("#play", "aria-label")) === "播放" && playingIcon > 0,
    JSON.stringify({ playingLabel, playingIcon }));
  // 暫停之後手型要留著,理由跟指板圖那條一樣
  check("暫停後按鍵圖還留著",
    (await page.evaluate(() => window.scoreSaxFingering.getSnapshot())).pressed > 0);
  await page.screenshot({ path: shots.sax });

  // 超出原廠指法表的音要明確說明,不要畫一張空白的圖
  const outside = await page.evaluate(() => {
    window.scoreSaxFingering.drawSaxFingering(40);
    return document.querySelector("#fretboard").textContent ?? "";
  });
  check("音超出原廠指法表會明講", outside.includes("不在原廠指法表裡"), outside.trim().slice(0, 40));
  await page.evaluate(() => window.scoreFretboard.setView("guitar"));
  await page.click("#fretboard-button");

  // ── 高音質音源 ──
  // 用另一個瀏覽器分頁群組測:IndexedDB 是乾淨的,而且「網站上沒有」那條路的 404 不會算進主頁的錯誤。
  {
    const hasFile = fs.existsSync(path.join(root, "soundfonts", "GeneralUser-GS.sf2"));
    // 測預設行為:用沒有先記成「標準」的分頁群組(其他檢查都先記成標準,見 keepStandard)
    const ctx = await rawNewContext({ viewport: { width: 1440, height: 950 } });
    const sfPage = await ctx.newPage();
    const sfErrs = [];
    sfPage.on("pageerror", (e) => sfErrs.push(e.message));
    const ready = async () => {
      await sfPage.goto(base);
      await sfPage.waitForFunction(() => window.scorePlayer?.getSnapshot && window.at?.isReadyForPlayback, null, { timeout: 60000 });
    };
    const sfSnapOf = () => sfPage.evaluate(() => window.scorePlayer.getSnapshot());
    // 之前的版本按過的「高音質」(舊的鍵名)不沿用:大家都從原本的聲音開始
    await sfPage.addInitScript(() => { try { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("scorePlayerSoundfont", "hq"); sessionStorage.setItem("seeded", "1"); } } catch { /* 沒關係 */ } });
    let downloads = 0;
    sfPage.on("request", (r) => { if (r.url().includes("/soundfonts/")) downloads += 1; });
    await ready();
    if (hasFile) {
      // 預設:標準音源(原本的聲音),不下載高音質
      await sfPage.waitForTimeout(2000);
      let sfSnap = await sfSnapOf();
      check(`沒選過音源時用標準的,不下載高音質;舊版存的高音質不沿用(下載 ${downloads} 次)`, sfSnap.soundfont === "standard" && downloads === 0, `${sfSnap.soundfont} / ${downloads}`);
      // 殘響預設關:原音直接送喇叭
      await sfPage.click("#play");
      await sfPage.waitForTimeout(1200);
      let rv = await sfSnapOf();
      await sfPage.click("#play");
      check(`殘響預設關,原音直接送喇叭(${rv.reverb})`, rv.reverbRouted > 0 && rv.reverb === "off" && rv.reverbWet.every((w) => w === 0) && rv.reverbDirect.every((d) => d === 1),
        JSON.stringify({ reverb: rv.reverb, wet: rv.reverbWet, direct: rv.reverbDirect }));
      // 自己按高音質:下載、只記這一首
      await sfPage.click("#mixer-button");
      await sfPage.click('[data-soundfont="hq"]');
      await sfPage.waitForFunction(() => window.scorePlayer.getSnapshot().soundfont === "hq", null, { timeout: 60000 }).catch(() => {});
      await sfPage.evaluate(() => document.querySelector("#mixer").close());
      sfSnap = await sfSnapOf();
      const savedChoice = await sfPage.evaluate(() => ({ all: localStorage.getItem("scorePlayerSoundfontAll"), song: JSON.parse(localStorage.getItem("scorePlayerSoundfontSongs") ?? "{}") }));
      check(`按高音質換得過去,只記這一首(${sfSnap.soundfontStatus})`, sfSnap.soundfont === "hq" && savedChoice.all === null && savedChoice.song[sfSnap.songKey] === "hq",
        JSON.stringify(savedChoice));
      // 高音質碰到有鋼琴的歌不能半路沒聲音(舊的 MuseScore General 有立體聲錄音,alphaTab 讀不了,算出來全是 NaN)
      const scan = await sfPage.evaluate(() => {
        const midi = new alphaTab.midi.MidiFile();
        new alphaTab.midi.MidiFileGenerator(state.api.score, state.api.settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi)).generate();
        const options = new alphaTab.synth.AudioExportOptions();
        options.useSyncPoints = false;
        options.soundFonts = [sf.hqData];
        const exporter = alphaTab.synth.AlphaSynth.prototype.exportAudio.call({}, options, midi, [], new Map());
        let nan = 0;
        let sound = 0;
        let total = 0;
        for (let k = 0; k < 40; k += 1) {
          const chunk = exporter.render(500);
          if (!chunk) break;
          for (const v of chunk.samples) {
            total += 1;
            if (Number.isNaN(v)) nan += 1;
            else if (Math.abs(v) > 1e-4) sound += 1;
          }
        }
        return { title: state.api.score.title, nan, sound, total };
      });
      check(`高音質音源播有鋼琴的〈${scan.title}〉不會半路沒聲音(前 20 秒 ${scan.total} 個取樣,壞掉 ${scan.nan} 個)`,
        scan.nan === 0 && scan.sound > 0 && scan.total > 0, JSON.stringify(scan));
      // 重新整理:同一首照記的用高音質,不能再下載一次,要從這台電腦存的那份拿
      downloads = 0;
      await ready();
      await sfPage.waitForFunction(() => window.scorePlayer.getSnapshot().soundfont === "hq", null, { timeout: 60000 }).catch(() => {});
      sfSnap = await sfSnapOf();
      check(`重新整理後直接用存好的高音質音源,沒有再下載(下載 ${downloads} 次)`, sfSnap.soundfont === "hq" && downloads === 0, sfSnap.soundfontStatus);
      await sfPage.click("#play");
      await sfPage.waitForTimeout(1500);
      check("高音質音源播得動", (await sfSnapOf()).playing);
      // 殘響開了:原音改走殘響加限幅器那條路;再關掉回到原音直送
      await sfPage.evaluate(() => window.scorePlayer.setReverb("room"));
      rv = await sfSnapOf();
      const onOk = rv.reverb === "room" && rv.reverbWet.every((w) => w > 0.1 && w < 0.2) && rv.reverbDirect.every((d) => d === 0);
      await sfPage.evaluate(() => window.scorePlayer.setReverb("off"));
      rv = await sfSnapOf();
      check(`殘響開得了也關得回原音(開 ${onOk},關 ${rv.reverbDirect.join("、")})`, onOk && rv.reverb === "off" && rv.reverbWet.every((w) => w === 0) && rv.reverbDirect.every((d) => d === 1),
        JSON.stringify(rv));
      await sfPage.click("#play");
      // 高音質音源的節拍器「鼓棒互敲」:舊的 MuseScore General 那兩個錄音是立體聲,合成出來是壞資料;換成 GeneralUser GS 之後要有聲音
      const sticks = await sfPage.evaluate(() => {
        const before = window.scorePlayer.getSnapshot().metronomeSound;
        window.scorePlayer.setMetronomeSound(31);
        const x = window.scorePlayer.renderMetronome(3, 1);
        window.scorePlayer.setMetronomeSound(before);
        let nan = 0;
        let peak = 0;
        for (const v of x) { if (Number.isNaN(v)) nan += 1; else peak = Math.max(peak, Math.abs(v)); }
        return { nan, peak: Math.round(peak * 1000) / 1000 };
      });
      check(`高音質音源的節拍器「鼓棒互敲」有聲音、沒有壞資料(峰值 ${sticks.peak})`, sticks.nan === 0 && sticks.peak > 0.05, JSON.stringify(sticks));
      // 音源只記那一首:換到別首照預設(標準),換回來又是那一首選的高音質
      const sfKey0 = (await sfSnapOf()).songKey;
      await pickSong(sfPage, 1);
      await sfPage.waitForFunction((k) => window.scorePlayer.getSnapshot().songKey !== k && window.scorePlayer.getSnapshot().soundfont === "standard", sfKey0, { timeout: 30000 }).catch(() => {});
      const other = await sfSnapOf();
      await pickSong(sfPage, 0);
      await sfPage.waitForFunction((k) => window.scorePlayer.getSnapshot().songKey === k && window.scorePlayer.getSnapshot().soundfont === "hq", sfKey0, { timeout: 30000 }).catch(() => {});
      const back = await sfSnapOf();
      check(`音色視窗選的音源只記那一首(別首 ${other.soundfont}、換回來 ${back.soundfont})`,
        other.soundfont === "standard" && back.soundfont === "hq", JSON.stringify({ other: other.soundfont, back: back.soundfont }));
      await sfPage.click("#mixer-button");
      await sfPage.click('[data-soundfont="standard"]');
      await sfPage.waitForFunction(() => window.scorePlayer.getSnapshot().soundfont === "standard", null, { timeout: 20000 }).catch(() => {});
      await sfPage.evaluate(() => document.querySelector("#mixer").close());
      await ready();
      await sfPage.waitForTimeout(1500);
      check("那一首改回標準,重新整理後也是標準", (await sfSnapOf()).soundfont === "standard");
    } else {
      console.log("(這裡沒有 soundfonts/GeneralUser-GS.sf2,只測「網站上沒有」那條路)");
    }
    // 網站上沒有那個檔:自動換的時候安靜地留在標準;自己按高音質才講明
    await sfPage.route("**/soundfonts/**", (route) => route.fulfill({ status: 404, body: "" }));
    await sfPage.evaluate(() => { indexedDB.deleteDatabase("scorePlayer"); localStorage.removeItem("scorePlayerSoundfontAll"); });
    await ready();
    await sfPage.waitForTimeout(1500);
    const quiet = await sfSnapOf();
    check(`網站上沒有高音質音源:打開時安靜地用標準的(${quiet.soundfontStatus})`, quiet.soundfont === "standard" && !/沒有放|失敗/.test(quiet.soundfontStatus),
      quiet.soundfontStatus);
    await sfPage.click("#mixer-button");
    await sfPage.click('[data-soundfont="hq"]');
    await sfPage.waitForFunction(() => /沒有放/.test(window.scorePlayer.getSnapshot().soundfontStatus), null, { timeout: 20000 }).catch(() => {});
    const missing = await sfSnapOf();
    check(`網站上沒有高音質音源時,自己按高音質會講明、留在標準音源(${missing.soundfontStatus})`,
      missing.soundfont === "standard" && missing.soundfontStatus.includes("沒有放"), missing.soundfontStatus);
    check("音源這一段沒有 JS 錯誤", sfErrs.length === 0, sfErrs.join(" | "));
    await ctx.close();
  }

  // ── 實際操作稽核修的幾件(2026-11-24):跳位置畫面跟過去、速度讀數、兩位數格數一次收回、音色還原不丟改動、窄畫面換軌 ──
  if (gp) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    const ap = await ctx.newPage();
    const aErrs = [];
    ap.on("pageerror", (e) => aErrs.push(e.message));
    const asnap = () => ap.evaluate(() => window.scorePlayer.getSnapshot());
    const esnap = () => ap.evaluate(() => window.scoreEditor.getSnapshot());
    const settled = async () => {
      await ap.waitForFunction(() => document.querySelector(".app").dataset.appReady === "true" && document.querySelectorAll("#alphatab svg").length > 0, null, { timeout: 60000 });
      await ap.waitForTimeout(300);
    };
    await ap.goto(base);
    await settled();
    await pickSong(ap, (await builtinLabels(ap)).findIndex((t) => t.includes(gp.label)));
    await ap.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
    await settled();

    const cursorShown = () => ap.evaluate(() => {
      const area = document.querySelector("#alphatab").getBoundingClientRect();
      const c = document.querySelector("#alphatab .at-cursor-beat")?.getBoundingClientRect();
      return Boolean(c && c.height && c.top >= area.top - 2 && c.bottom <= area.bottom + 2);
    });
    await ap.evaluate(() => window.scorePlayer.seekToBar(60));
    await ap.waitForTimeout(700);
    const at60 = await cursorShown();
    await ap.click("#to-start");
    await ap.waitForTimeout(700);
    const atStart = await cursorShown();
    const top0 = await ap.evaluate(() => document.querySelector("#alphatab").scrollTop);
    check(`跳到第 60 小節、再按回開頭,畫面都馬上跟過去(回開頭後捲動位置 ${Math.round(top0)})`, at60 && atStart && top0 < 400,
      JSON.stringify({ at60, atStart, top0 }));

    const tempoBar = await ap.evaluate(() => {
      const s = state.api.score;
      for (const mb of s.masterBars) for (const a of mb.tempoAutomations ?? []) if (Math.round(a.value) !== Math.round(s.tempo)) return { bar: mb.index + 1, value: Math.round(a.value) };
      return null;
    });
    if (tempoBar) {
      await ap.evaluate((b) => window.scorePlayer.seekToBar(b), tempoBar.bar);
      await ap.waitForTimeout(600);
      const text = await ap.textContent("#tempo-readout");
      check(`速度讀數寫這一小節的速度(第 ${tempoBar.bar} 小節是 ${tempoBar.value}:${text.trim()})`, text.includes(`= ${tempoBar.value}`), text);
      await ap.evaluate(() => window.scorePlayer.seekToBar(1));
    }

    await ap.click("#edit-button");
    await ap.evaluate(() => window.scoreEditor.selectFirstNote());
    await ap.waitForTimeout(500);
    const fret0 = (await esnap()).fret;
    const digits = fret0 === 12 ? ["1", "3"] : ["1", "2"];
    for (const d of digits) {
      await ap.evaluate((x) => window.scoreEditor.typeFret(x), d);
      await ap.waitForTimeout(250);
    }
    const typed = (await esnap()).fret;
    await ap.evaluate(() => window.scoreEditor.undoLast());
    await ap.waitForTimeout(600);
    const undone = (await esnap()).fret;
    check(`打兩位數格數(${fret0} → ${typed}),收回一次就回到 ${fret0}`, typed === Number(digits.join("")) && undone === fret0, `${typed} → ${undone}`);

    await ap.evaluate((x) => window.scoreEditor.typeFret(x), fret0 === 5 ? "7" : "5");
    await ap.waitForTimeout(600);
    const editedFret = (await esnap()).fret;
    const prog0 = (await asnap()).programs.slice();
    await ap.click("#mixer-button");
    await ap.selectOption(".mixer-row select[data-track='2']", "24");
    await settled();
    await ap.click("#mixer-reset");
    await ap.waitForTimeout(900);
    const afterReset = await asnap();
    const edAfter = await esnap();
    check("音色還原:樂器回原本,沒存的改動還在,譜沒有被換掉",
      JSON.stringify(afterReset.programs) === JSON.stringify(prog0) && edAfter.dirty && edAfter.fret === editedFret && afterReset.title === gp.title,
      JSON.stringify({ programs: afterReset.programs, prog0, dirty: edAfter.dirty, fret: edAfter.fret, editedFret, title: afterReset.title }));

    await ap.setViewportSize({ width: 820, height: 1000 });
    await ap.waitForTimeout(800);
    const pick = await ap.evaluate(() => {
      const p = document.querySelector("#track-pick");
      return { shown: Boolean(p && p.getBoundingClientRect().width > 0), options: p?.options.length ?? 0 };
    });
    await ap.selectOption("#track-pick", "2");
    await settled();
    check(`窄畫面頂部有音軌選單(${pick.options} 個選項),選了就換看那一軌`,
      pick.shown && pick.options === gp.tracks + 1 && JSON.stringify((await asnap()).shownTracks) === "[2]", JSON.stringify(pick));
    check("稽核修的這幾件沒有 JS 錯誤", aErrs.length === 0, aErrs.join(" | "));
    await ctx.close();
  }

  // ── 稽核剩下的幾件(v1.6.0):改了要重產 MIDI、加一軌後游標跟過去、同時看幾軌、每首記得看哪幾軌、
  //    歌名作者、Esc 取消選取、內建清單寫歌名、弦名、字寬表 ──
  if (gp) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    const vp = await ctx.newPage();
    const vErrs = [];
    vp.on("pageerror", (e) => vErrs.push(e.message));
    const vsnap = () => vp.evaluate(() => window.scorePlayer.getSnapshot());
    const settled = async () => {
      await vp.waitForFunction(() => document.querySelector(".app").dataset.appReady === "true" && document.querySelectorAll("#alphatab svg").length > 0, null, { timeout: 60000 });
      await vp.waitForTimeout(400);
    };
    await vp.goto(base);
    await settled();
    const labels = await builtinLabels(vp);
    const bfAt = labels.findIndex((t) => t.includes(gp.label));
    const listed = await vp.evaluate((i) => library[i].title, bfAt);
    check(`內建清單寫譜裡的歌名(檔名 ${gp.file} → ${listed})`, listed === gp.title, listed);
    await pickSong(vp, bfAt);
    await vp.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
    await settled();
    // 歌名旁邊那一行不再重複寫歌手
    const meta = await vp.textContent("#song-meta");
    check(`歌名旁邊那一行寫幾軌幾小節,不重複寫歌手(${meta})`, meta.includes(`${gp.tracks} 軌`) && !meta.includes(gp.artist), meta);
    // 字寬表:送去排譜之前換成重量過的(中文那一格是一整個字寬)
    const fonts = await vp.evaluate(() => [...fontTables.values()].filter(Boolean).map((t) => [t.characterWidths.at(-1), t.characterWidths[33]]));
    check(`排譜用重量過的字寬表(${fonts.length} 種字型,中文字寬 ${fonts.map((f) => f[0]).join("、")})`, fonts.length > 0 && fonts.every(([cjk, a]) => cjk >= 9 && cjk > a), JSON.stringify(fonts));

    // 左邊音軌清單的小燈:現在這一小節有音的軌亮綠燈,沒有音的是灰燈;整張不變暗,譜面不變色
    const ledCase = await vp.evaluate(() => {
      const score = state.api.score;
      const has = (t, i) => t.staves.some((st) => st.bars[i]?.voices.some((v) => v.beats.some((b) => b.notes.length > 0)));
      // 找一個小節:第一軌沒有音、另外有一軌有音;再找第一軌有音的小節
      const quiet = score.masterBars.findIndex((mb, i) => !has(score.tracks[0], i) && score.tracks.some((t) => has(t, i)));
      const loud = score.masterBars.findIndex((mb, i) => has(score.tracks[0], i));
      return { quiet, loud, playingThere: quiet >= 0 ? score.tracks.filter((t) => has(t, quiet)).map((t) => t.index) : [] };
    });
    if (ledCase.quiet >= 0 && ledCase.loud >= 0) {
      const look = () => vp.evaluate(() => {
        const item = document.querySelector('.track[data-index="0"]');
        const led = getComputedStyle(item.querySelector(".track-led")).backgroundColor;
        return { sounding: window.scorePlayer.getSnapshot().soundingTracks, led, nameOpacity: getComputedStyle(item.querySelector(".track-name")).opacity,
          leds: document.querySelectorAll(".track .track-led").length, tracks: document.querySelectorAll(".track").length };
      });
      await vp.evaluate((b) => window.scorePlayer.seekToBar(b + 1), ledCase.quiet);
      await vp.waitForTimeout(500);
      const atQuiet = await look();
      await vp.evaluate((b) => window.scorePlayer.seekToBar(b + 1), ledCase.loud);
      await vp.waitForTimeout(500);
      const atLoud = await look();
      await vp.click("#play");
      await vp.waitForTimeout(1200);
      const playing = await look();
      await vp.click("#play");
      const scoreColor = await vp.evaluate(() => getComputedStyle(document.querySelector(".at-cursor-bar")).backgroundColor);
      check(`音軌名字前的小燈:這一小節有音亮綠燈、沒有音是灰燈,整張不變暗(第 ${ledCase.quiet + 1} 小節亮 ${JSON.stringify(atQuiet.sounding)}、第 ${ledCase.loud + 1} 小節亮 ${JSON.stringify(atLoud.sounding)})`,
        atQuiet.leds === atQuiet.tracks && !atQuiet.sounding.includes(0) && ledCase.playingThere.every((i) => atQuiet.sounding.includes(i))
          && atLoud.sounding.includes(0) && atQuiet.led !== atLoud.led && atQuiet.nameOpacity === "1"
          && playing.sounding.length > 0 && /255, 214, 102/.test(scoreColor),
        JSON.stringify({ ledCase, atQuiet, atLoud, playing: playing.sounding, scoreColor }));
    } else {
      check("測試曲找得到第一軌沒有音、別軌有音的小節", false, JSON.stringify(ledCase));
    }

    // 同時看幾軌:按住 Command 點軌名加進來;換別首再換回來,記得是那幾軌
    await vp.click('.track[data-index="2"] .track-name', { modifiers: ["Meta"] });
    await settled();
    const multi = (await vsnap()).shownTracks;
    const names = await vp.evaluate(() => [...document.querySelectorAll("#alphatab svg text")].map((t) => t.textContent));
    check(`按住 Command 點軌名,同時看兩軌,每一行寫軌名(${JSON.stringify(multi)})`,
      JSON.stringify(multi) === "[0,2]" && names.some((t) => t.includes((gp.trackNames ?? [])[2] ?? "Main")), JSON.stringify(multi));
    await pickSong(vp, labels.findIndex((t) => /ode to joy/i.test(t)));
    await vp.waitForFunction((t) => window.scorePlayer.getSnapshot().title !== t, gp.title, { timeout: 30000 });
    await settled();
    await pickSong(vp, bfAt);
    await vp.waitForFunction((n) => window.scorePlayer.getSnapshot().trackCount === n, gp.tracks, { timeout: 60000 });
    await settled();
    check("換一首再換回來,還是上次看的那兩軌", JSON.stringify((await vsnap()).shownTracks) === "[0,2]", JSON.stringify((await vsnap()).shownTracks));
    await vp.click('.track[data-index="2"] .track-name');
    await settled();

    // 換樂器、改格位都要重產 MIDI(同一份譜再排一次不會自己產,播出來還是舊的音)
    const reloads = async (work) => {
      await vp.evaluate(() => { window.__midiLoads = 0; const f = state.api.loadMidiForScore.bind(state.api); state.api.loadMidiForScore = () => { window.__midiLoads += 1; return f(); }; });
      await work();
      return vp.evaluate(() => window.__midiLoads);
    };
    const byInstrument = await reloads(async () => {
      await vp.click("#mixer-button");
      await vp.selectOption(".mixer-row select[data-track='2']", "26");
      await vp.waitForTimeout(400);
      await vp.evaluate(() => document.querySelector("#mixer").close());
    });
    await vp.evaluate(() => window.scorePlayer.seekToBar(6));
    await vp.waitForTimeout(500);
    await vp.click("#edit-button");
    const byEdit = await reloads(async () => {
      await vp.evaluate(() => window.scoreEditor.selectFirstNote());
      await vp.waitForTimeout(300);
      await vp.evaluate(() => window.scoreEditor.typeFret("5"));
      await vp.waitForTimeout(600);
    });
    check(`換樂器、改格位之後重產 MIDI,播出來是改過的音(換樂器 ${byInstrument} 次、改格位 ${byEdit} 次)`, byInstrument >= 1 && byEdit >= 1,
      JSON.stringify({ byInstrument, byEdit }));

    // 加一軌之後,黃底與紅線在新那一軌的這一小節上(以前卡在舊排版的位置)
    await vp.evaluate(() => window.scorePlayer.seekToBar(6));
    await vp.waitForTimeout(500);
    await vp.click('[data-edit-tab="score"]');
    await vp.selectOption("#edit-new-track", "bass");
    await vp.click('[data-score-edit="add-track"]');
    await settled();
    await vp.waitForTimeout(600);
    const cur = await vp.evaluate(() => {
      const bar = document.querySelector(".at-cursor-bar").getBoundingClientRect();
      const surf = document.querySelector(".at-surface").getBoundingClientRect();
      const area = document.querySelector("#alphatab").getBoundingClientRect();
      const mb = state.api.boundsLookup.findMasterBarByIndex(window.scorePlayer.getSnapshot().bar - 1)?.visualBounds;
      return { dx: Math.round(bar.left - surf.left - (mb?.x ?? -999)), dy: Math.round(bar.top - surf.top - (mb?.y ?? -999)),
        inView: bar.top >= area.top - 2 && bar.bottom <= area.bottom + 2, shown: window.scorePlayer.getSnapshot().shownTracks };
    });
    check(`加一軌之後,現在這一小節的底色在新那一軌的這一小節上,而且在畫面裡(差 ${cur.dx}, ${cur.dy})`,
      Math.abs(cur.dx) <= 3 && Math.abs(cur.dy) <= 3 && cur.inView, JSON.stringify(cur));

    // 歌名、作者:樂譜頁改,左上角跟著換,收回得回來
    await vp.fill("#edit-title", "測試歌名");
    await vp.fill("#edit-artist", "測試作者");
    await vp.click('[data-score-edit="info"]');
    await vp.waitForTimeout(500);
    const renamed = await vsnap();
    await vp.keyboard.press("Meta+z");
    await vp.waitForTimeout(800);
    const undone = await vsnap();
    check(`樂譜頁改得了歌名作者,左上角跟著換,收回得回來(${renamed.songLabel} → ${undone.songLabel})`,
      renamed.title === "測試歌名" && renamed.artist === "測試作者" && renamed.songLabel.includes("測試歌名") && undone.title === gp.title,
      JSON.stringify({ renamed: renamed.songLabel, undone: undone.title }));
    await vp.click("#edit-button");

    // Esc 取消在譜上選的那一段
    await vp.evaluate(() => {
      const bars = window.at.score.masterBars;
      const range = new alphaTab.synth.PlaybackRange();
      range.startTick = bars[3].start;
      range.endTick = bars[5].start;
      window.at.playbackRange = range;
    });
    await vp.waitForTimeout(200);
    await vp.evaluate(() => document.activeElement?.blur());
    await vp.keyboard.press("Escape");
    await vp.waitForTimeout(300);
    check("按 Esc 取消在譜上選的那一段", (await vsnap()).range === null && await vp.evaluate(() => document.querySelector("#clear-range").hidden), JSON.stringify((await vsnap()).range));

    // 取消選取之後再重畫(換顯示方式):已經取消的藍色選取不能被畫回來(alphaTab 只擦畫面、沒清記著的起點終點)
    const visibleSelection = () => vp.evaluate(() => [...document.querySelectorAll(".at-selection div")].some((d) => d.getBoundingClientRect().width > 0));
    await vp.evaluate(() => {
      const bars = window.at.tracks[0].staves[0].bars;   // 畫面上看得到的那一軌
      window.at.highlightPlaybackRange(bars[3].voices[0].beats[0], bars[4].voices[0].beats.at(-1));
      window.at.applyPlaybackRangeFromHighlight();
    });
    await vp.waitForTimeout(200);
    const hadSelection = await visibleSelection();
    await vp.evaluate(() => document.activeElement?.blur());
    await vp.keyboard.press("Escape");
    await vp.waitForTimeout(300);
    const rendersBefore = (await vsnap()).renders;
    await vp.evaluate(() => window.scorePlayer.setStave("Tab"));
    await vp.waitForFunction((n) => window.scorePlayer.getSnapshot().renders > n, rendersBefore, { timeout: 20000 });
    await vp.waitForTimeout(500);
    const staleSelection = await visibleSelection();
    await vp.evaluate(() => window.scorePlayer.setStave("ScoreTab"));
    await vp.waitForTimeout(800);
    check(`取消選取後換顯示方式,藍色選取不會又畫回來(選的時候有 ${hadSelection},重畫後還有 ${staleSelection})`, hadSelection && !staleSelection);
    await vp.evaluate(() => {
      const bars = window.at.tracks[0].staves[0].bars;   // 畫面上看得到的那一軌
      window.at.highlightPlaybackRange(bars[2].voices[0].beats[0], bars[3].voices[0].beats.at(-1));
      window.at.applyPlaybackRangeFromHighlight();
    });
    await vp.waitForTimeout(300);
    const reselect = { range: (await vsnap()).range, shown: await visibleSelection() };
    check(`取消之後再選一段還選得起來(${JSON.stringify(reselect)})`, reselect.range && reselect.shown, JSON.stringify(reselect));
    await vp.evaluate(() => document.activeElement?.blur());
    await vp.keyboard.press("Escape");
    await vp.waitForTimeout(300);

    // 弦名:最細那條小寫(Drop D 是 e B G D A D,不是 E B G d A D)
    const strNames = await vp.evaluate(() => [[64, 59, 55, 50, 45, 38], [64, 59, 55, 50, 45, 40], [43, 38, 33, 28]]
      .map((t) => t.map((m) => fretNoteName(m, t)).join(" ")));
    check(`指板弦名照吉他手的寫法(${strNames.join(" / ")})`, strNames[0] === "e B G D A D" && strNames[1] === "e B G D A E" && strNames[2] === "G D A E", strNames.join(" / "));
    check("稽核剩下的幾件沒有 JS 錯誤", vErrs.length === 0, vErrs.join(" | "));
    await ctx.close();
  }

  // ── 新的空白譜:從零開始寫 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    const np = await ctx.newPage();
    const errs = [];
    np.on("pageerror", (e) => errs.push(`${e.message} @ ${(e.stack ?? "").split("\n").slice(1, 4).map((l) => l.trim()).join(" < ")}`));
    await np.goto(base);
    await np.waitForFunction(() => window.scorePlayer?.getSnapshot && window.at?.score, null, { timeout: 60000 });
    await np.click("#edit-button");
    await np.click('[data-edit-tab="score"]');
    await np.click('[data-score-edit="new-score"]');
    await np.waitForFunction(() => window.at.score.title === "新的譜", null, { timeout: 30000 }).catch(() => {});
    await np.waitForTimeout(800);
    const blank = await np.evaluate(() => ({
      title: window.at.score.title, tracks: window.at.score.tracks.length, bars: window.at.score.masterBars.length,
      strings: window.at.score.tracks[0].staves[0].stringTuning.tunings.length, tempo: window.at.score.tempo,
    }));
    check(`開得了新的空白譜(${blank.tracks} 軌吉他、${blank.bars} 小節、${blank.strings} 弦、速度 ${blank.tempo})`,
      blank.title === "新的譜" && blank.tracks === 1 && blank.bars === 8 && blank.strings === 6 && blank.tempo === 120, JSON.stringify(blank));
    // 點第一個休止符,按 3:最低那條弦第 3 格;歌詞打「一」按 Enter
    await np.evaluate(() => window.scoreEditor.selectBeat(window.at.score.tracks[0].staves[0].bars[0].voices[0].beats[0]));
    await np.keyboard.press("3");
    await np.evaluate(() => window.scoreEditor.idle());
    await np.fill("#edit-lyric", "一");
    await np.press("#edit-lyric", "Enter");
    await np.evaluate(() => window.scoreEditor.idle());
    const wrote = await np.evaluate(() => {
      const beat = window.at.score.tracks[0].staves[0].bars[0].voices[0].beats[0];
      return { notes: beat.notes.map((n) => `${n.string}/${n.fret}`), lyric: beat.lyrics?.[0] ?? null,
        options: document.querySelectorAll("#edit-key option").length };
    });
    check(`空白譜填得進音、打得了歌詞(${wrote.notes.join(" ")}、歌詞「${wrote.lyric}」)`,
      wrote.notes.join() === "1/3" && wrote.lyric === "一", JSON.stringify(wrote));
    check(`調號選單有 30 個調(${wrote.options})`, wrote.options === 30);
    // 改音長:全音符改四分,後面自動補休止符把小節填滿;再加一拍,狀態列一直寫「這一小節多了 1 拍」
    await np.evaluate(() => window.scoreEditor.selectBeat(window.at.score.tracks[0].staves[0].bars[0].voices[0].beats[0]));
    await np.evaluate(() => window.scoreEditor.setDuration(4));
    await np.evaluate(() => window.scoreEditor.idle());
    await np.waitForTimeout(400);
    const filled = await np.evaluate(() => {
      const v = window.at.score.tracks[0].staves[0].bars[0].voices[0];
      return { durations: v.beats.map((b) => b.duration), status: document.querySelector("#edit-status").textContent };
    });
    check(`全音符改四分,後面自動補休止符(${filled.durations.join("、")})`,
      filled.durations.join() === "4,2,4" && !filled.status.includes("多了") && !filled.status.includes("少了"), JSON.stringify(filled));
    await np.click('[data-edit-tab="note"]');
    await np.click("#beat-add");
    await np.evaluate(() => window.scoreEditor.idle());
    await np.waitForTimeout(400);
    const overStatus = await np.textContent("#edit-status");
    check(`小節長度不對時,狀態列一直講(${overStatus.trim()})`, overStatus.includes("多了"), overStatus);
    await np.evaluate(() => window.scoreEditor.undoLast());
    await np.evaluate(() => window.scoreEditor.undoLast());
    await np.evaluate(() => window.scoreEditor.idle());
    await np.waitForTimeout(400);
    const back = await np.evaluate(() => window.at.score.tracks[0].staves[0].bars[0].voices[0].beats.map((b) => b.duration));
    check(`收回兩次:回到一個全音符(${back.join("、")})`, back.join() === "1", JSON.stringify(back));
    await np.click('[data-edit-tab="score"]');
    // 加一軌鋼琴
    await np.selectOption("#edit-new-track", "piano");
    await np.click('[data-score-edit="add-track"]');
    await np.evaluate(() => window.scoreEditor.idle());
    const piano = await np.evaluate(() => {
      const t = window.at.score.tracks.at(-1);
      return { tracks: window.at.score.tracks.length, name: t.name, stringed: t.staves[0].isStringed, listed: document.querySelectorAll(".track").length };
    });
    check(`空白譜加一軌鋼琴,左邊清單跟著多一軌(${piano.tracks} 軌、清單 ${piano.listed} 列)`,
      piano.tracks === 2 && !piano.stringed && piano.listed === 2, JSON.stringify(piano));
    await np.waitForTimeout(1200);
    await np.screenshot({ path: shots.newScore });
    check(`新的空白譜這一段瀏覽器沒有噴錯(${errs.length} 個)`, errs.length === 0, errs.join(" | "));
    // 舊版存的「簡譜」「唱名」:再打開要自動換成級數,不能留在一個已經不存在的選項上
    await np.evaluate(() => localStorage.setItem("scorePlayerFretboardMode", JSON.stringify({ view: "guitar", label: "jianpu", scale: true, scaleKind: "key" })));
    const mp = await ctx.newPage();
    await mp.goto(base);
    await mp.waitForFunction(() => window.scoreFretboard?.getSnapshot && window.at?.score, null, { timeout: 60000 });
    await mp.click("#fretboard-button");
    await mp.waitForTimeout(300);
    const migrated = await mp.evaluate(() => ({
      label: window.scoreFretboard.getSnapshot().label,
      on: document.querySelector("[data-fb-label].is-on")?.textContent.trim() ?? null,
    }));
    check(`舊版選了簡譜的,打開自動換成級數(${migrated.label}、亮的是「${migrated.on}」)`,
      migrated.label === "degree" && migrated.on === "級數", JSON.stringify(migrated));
    await ctx.close();
  }

  // 按鈕的圖示全部是同一套線條圖示(web/icons.js)。表情符號每台電腦畫得不一樣,彩色的也跟介面不搭。
  // 用 Extended_Pictographic 判斷,不會誤抓樂譜用的升記號、降記號、音符符號。
  const emojiOnButtons = await page.evaluate(() => [...document.querySelectorAll("button, label.btn, .key-badge, .guide-btn")]
    .filter((el) => /\p{Extended_Pictographic}/u.test(el.textContent))
    .map((el) => el.textContent.trim().slice(0, 12)));
  check(`按鈕上沒有表情符號(有的:${emojiOnButtons.join("、") || "沒有"})`, emojiOnButtons.length === 0, JSON.stringify(emojiOnButtons));
  const iconCount = await page.evaluate(() => document.querySelectorAll("[data-icon] > svg.ic").length);
  check(`按鈕的圖示都畫出來了(${iconCount} 個)`, iconCount >= 20, String(iconCount));

  // 按鈕上的字不能被拆成兩行(視窗窄一點時,「編輯」曾經被拆成「編/輯」)。
  // 常見的筆電視窗寬度各量一次:字要整條在同一行,頂部列也不能被撐出畫面。
  for (const width of [1000, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await settle(400);
    const top = await page.evaluate(() => {
      const split = [];
      for (const el of document.querySelectorAll(".topbar button, .topbar label.btn, .topbar .key-badge, .transport button")) {
        if (!el.getClientRects().length) continue;
        // 只量字。按鈕前面的圖示也是一個方塊,跟字的高度不一樣,算進去會誤判成換行。
        const lines = new Set();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) if (r.width > 1) lines.add(Math.round(r.top));
        }
        if (lines.size > 1) split.push(el.textContent.trim());
      }
      const bar = document.querySelector(".topbar");
      return { split, overflow: bar.scrollWidth > bar.clientWidth + 1 };
    });
    check(`視窗寬 ${width} 時按鈕的字都在同一行(被拆開的:${top.split.join("、") || "沒有"})`,
      top.split.length === 0 && !top.overflow, JSON.stringify(top));
  }
  // ── 我的吉他:換調弦、移調夾、轉調 ──
  // 測試譜用 alphaTab 的文字譜當場產,公版、自己寫的音,⛔ 不用收藏裡有版權的譜。
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
    const gp = await ctx.newPage();
    const errs = [];
    gp.on("pageerror", (e) => errs.push(`${e.message} @ ${(e.stack ?? "").split("\n").slice(1, 3).join(" < ")}`));
    gp.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errs.push(m.text()); });
    const renders = () => gp.evaluate(() => window.scorePlayer.getSnapshot().renders);
    const waitRender = async (before) => {
      await gp.waitForFunction((n) => window.scorePlayer.getSnapshot().renders > n, before, { timeout: 30000 }).catch(() => {});
      await gp.evaluate(() => window.scoreEditor.idle());
      await gp.waitForTimeout(250);
    };
    const act = async (fn, arg) => { const n = await renders(); await gp.evaluate(fn, arg); await waitRender(n); };
    const loadTex = (lines) => act((t) => state.api.tex(t), lines.join("\n"));
    const rt = () => gp.evaluate(() => window.scoreRetune.getSnapshot());
    // 第一軌每個音:[alphaTab 弦號, 格, 實際音高, 記號]
    const notesNow = () => gp.evaluate(() => state.api.score.tracks[0].staves[0].bars.flatMap((b) => b.voices[0].beats.flatMap(
      (be) => be.notes.map((n) => [n.string, n.fret, n.calculateRealValue(false, false), window.scoreRetune.marksOf(n)]))));
    const STD = "\\tuning (E4 B3 G3 D3 A2 E2)";
    const piece = (title, tuning, program, body, extra = []) => [`\\title "${title}"`, ".", '\\track "Gtr"', "\\staff {score tabs}", tuning, `\\instrument ${program}`, ...extra, body];

    await gp.goto(base);
    await gp.waitForFunction(() => document.querySelector(".app").dataset.appReady === "true" && window.scoreRetune, null, { timeout: 60000 });
    await gp.waitForTimeout(500);
    const start = await rt();
    const ui0 = await gp.evaluate(() => ({ guitar: document.querySelector('#guitar-choices input:checked')?.value ?? null, capo: document.querySelector("#capo-select").value,
      transpose: document.querySelector("#transpose").value, bar: document.querySelector("#retune-bar").hidden }));
    check(`打開時是原譜:吉他「原譜」、移調「原調」、移調夾「自動」,上面那一行不出現(${JSON.stringify(ui0)})`,
      ui0.guitar === "" && ui0.capo === "auto" && ui0.transpose === "0" && ui0.bar && start.applied === null, JSON.stringify({ ui0, start }));
    check(`「我的吉他」清單向伺服器拿(${start.server ? "伺服器" : "瀏覽器"}),沒設過時有一把「一般調弦」`, start.server && start.guitars.length === 1
      && start.guitars[0].tuning.join() === "64,59,55,50,45,40" && start.guitars[0].name === "一般調弦", JSON.stringify(start));

    // Drop D 譜 → 標準調弦的吉他
    await loadTex(piece("DropD", "\\tuning (E4 B3 G3 D3 A2 D2)", 29, "0.6 1.6 2.6 5.6 | (0.6 0.5 0.4) (5.6 5.5 5.4) 3.1 0.3"));
    const dropD = await notesNow();
    // 設定 → 我的吉他:點那一把的卡片
    await act(() => { const r = document.querySelector('#guitar-choices input[value="g1"]'); r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); });
    const onStd = await notesNow();
    const snapD = await rt();
    const samePitch = onStd.every((n, i) => n[2] === dropD[i][2]);
    const reds = onStd.filter((n) => n[3] === "red").map((n) => n[2]);
    const string6 = dropD.every((d, i) => d[0] !== 1 || onStd[i][3] === "red" || (onStd[i][0] === 1 && onStd[i][1] === d[1] - 2));
    const others = dropD.every((d, i) => d[0] === 1 || (onStd[i][0] === d[0] && onStd[i][1] === d[1]));
    check(`Drop D 譜換到標準調弦:音高全部一樣、最低的 D 與 D♯ 標紅(${reds.join(",")})、第 6 弦其他音少 2 格、第 1~5 弦不動`,
      samePitch && reds.length === 3 && reds.every((p) => p < 40) && string6 && others, JSON.stringify({ dropD, onStd }));
    check(`上面那一行寫有幾個音彈不到,並建議怎麼調弦(${snapD.bar})`,
      /3 個音彈不到/.test(snapD.bar) && /調低成 D/.test(snapD.suggestion), JSON.stringify(snapD));
    // 指板打開、停在有紅色音符的第 1 小節:負的格數不能畫到琴枕外面,也不能噴錯
    const errsBeforeBoard = errs.length;
    await gp.click("#fretboard-button");
    await gp.waitForTimeout(600);
    const board = await gp.evaluate(() => ({ on: window.scoreFretboard.getSnapshot().on, dots: document.querySelectorAll("#fretboard .fret-dot").length }));
    check(`彈不到的音(負的格數)不會讓指板壞掉(指板${board.on ? "開著" : "沒開"}、${board.dots} 個點)`, board.on && errs.length === errsBeforeBoard, JSON.stringify(board));
    await gp.click("#fretboard-button");
    await gp.screenshot({ path: shots.myGuitar });
    await act(() => document.querySelector("#retune-reset").click());
    const backD = await notesNow();
    check("按「還原成原譜」弦、格、音高跟原譜一模一樣,上面那一行收起來",
      JSON.stringify(backD) === JSON.stringify(dropD) && (await rt()).applied === null && (await gp.evaluate(() => document.querySelector("#retune-bar").hidden)),
      JSON.stringify({ dropD, backD }));

    // 自己設吉他:存到伺服器,清單跟著變
    const postsBefore = guitarStore.posts;
    await gp.evaluate(() => window.scoreRetune.saveGuitars([
      { id: "g1", name: "我的吉他", kind: "electric", tuning: [64, 59, 55, 50, 45, 40] },
      { id: "g2", name: "降半音", kind: "electric", tuning: [63, 58, 54, 49, 44, 39] },
      { id: "g3", name: "七弦", kind: "electric", tuning: [64, 59, 55, 50, 45, 40, 35] },
      { id: "g4", name: "DADGAD", kind: "acoustic", tuning: [62, 57, 55, 50, 45, 38] }]));
    check(`存吉他會送到伺服器(多送 ${guitarStore.posts - postsBefore} 次,伺服器上 ${guitarStore.list.length} 把)`,
      guitarStore.posts === postsBefore + 1 && guitarStore.list.length === 4);

    // 標準譜 → 全部降半音的吉他:弦不變、每個音多 1 格
    await loadTex(piece("Std", STD, 29, "0.6 3.6 2.5 (0.4 2.3 3.2) 5.1 | 12.1 7.2 0.1"));
    const std = await notesNow();
    await act(() => window.scoreRetune.setGuitar("g2"));
    const half = await notesNow();
    check("標準譜換到全部降半音的吉他:弦不變,每個音多 1 格", half.every((n, i) => n[0] === std[i][0] && n[1] === std[i][1] + 1 && n[2] === std[i][2]),
      JSON.stringify({ std, half }));

    // Drop C 譜(換歌時吉他沿用)→ 七弦:全部彈得到
    await loadTex(piece("DropC", "\\tuning (D4 A3 F3 C3 G2 C2)", 29, "0.6 2.6 (0.6 0.5 0.4) 3.6 | 5.6 7.6 0.1 3.1"));
    await act(() => window.scoreRetune.setGuitar("g3"));
    const seven = await notesNow();
    const sevenSnap = await rt();
    check(`Drop C 譜換到七弦:全部彈得到,沒有紅色(${sevenSnap.bar})`,
      seven.every((n) => n[3] === null && n[1] >= 0) && sevenSnap.marks.red === 0 && /全部彈得到/.test(sevenSnap.bar), JSON.stringify({ seven, sevenSnap }));

    // 轉調 +2,電吉他:同一條弦多 2 格;調號 E 大調 → F♯ 大調;和弦名跟著移
    await act(() => window.scoreRetune.setGuitar(""));
    await loadTex(piece("KeyE", STD, 29, '0.6{ch "E"} 2.5{ch "Am7"} 3.1{h} 5.1 | (0.6 2.5 2.4) 7.3{ch "B/F#"} 9.3', ["\\ks E"]));
    const keyE = await notesNow();
    await gp.selectOption("#transpose", "2");
    await waitRender(await renders());
    await gp.evaluate(() => window.scoreEditor.idle());
    const up2 = await notesNow();
    const up2Info = await gp.evaluate(() => ({ key: state.api.score.tracks[0].staves[0].bars[0].keySignature,
      chords: [...state.api.score.tracks[0].staves[0].chords.values()].map((c) => c.name), capo: state.api.score.tracks[0].staves[0].capo }));
    check(`電吉他升 2 個半音:同一條弦多 2 格、調號 E → F♯(${up2Info.key} 個升記號)、和弦 ${up2Info.chords.join(" ")}`,
      up2.every((n, i) => n[0] === keyE[i][0] && n[1] === keyE[i][1] + 2 && n[2] === keyE[i][2] + 2)
      && up2Info.key === 6 && up2Info.chords.join() === "F#,Bm7,C#/G#" && up2Info.capo === 0, JSON.stringify({ keyE, up2, up2Info }));
    await gp.click("#play");
    await gp.waitForTimeout(900);
    check("轉調後播得動", await gp.evaluate(() => window.scorePlayer.getSnapshot().playing));
    await gp.click("#play");

    // 轉調 +3,木吉他:自動夾第 3 格,格數跟原譜一樣
    await gp.selectOption("#transpose", "0");
    await waitRender(await renders());
    await loadTex(piece("KeyEac", STD, 25, '0.6{ch "E"} 2.5{ch "Am7"} 3.1{h} 5.1 | (0.6 2.5 2.4) 7.3 9.3', ["\\ks E"]));
    const ac = await notesNow();
    await act(() => window.scoreRetune.setSemitones(3));
    const ac3 = await notesNow();
    const capoText = await gp.evaluate(() => document.querySelector("#alphatab").textContent.includes("Capo"));
    const ac3Snap = await rt();
    check(`木吉他升 3 個半音:自動夾第 3 格、格數跟原譜一樣、譜上寫 Capo(${ac3Snap.bar})`,
      ac3.every((n, i) => n[0] === ac[i][0] && n[1] === ac[i][1] && n[2] === ac[i][2] + 3) && capoText && ac3Snap.capos.join() === "3",
      JSON.stringify({ ac, ac3, capoText, ac3Snap }));
    await act(() => { const s = document.querySelector("#capo-select"); s.value = "0"; s.dispatchEvent(new Event("change")); });
    const ac3n = await notesNow();
    check("移調夾改成「不夾」:改成整個往上搬 3 格", ac3n.every((n, i) => n[0] === ac[i][0] && n[1] === ac[i][1] + 3), JSON.stringify(ac3n));
    await act(() => window.scoreRetune.reset());
    check("還原後移調、移調夾都回預設", JSON.stringify(await notesNow()) === JSON.stringify(ac)
      && (await gp.evaluate(() => [document.querySelector("#transpose").value, document.querySelector("#capo-select").value].join())) === "0,auto");

    // 換算後的譜上改一格再存:檔名帶吉他名,存出來讀得回來而且是換算後的調弦
    await loadTex(piece("Save", STD, 29, "0.6 3.6 2.5 5.4 | 3.1 5.1 7.1 8.1"));
    await act(() => window.scoreRetune.setGuitar("g3"));
    await gp.evaluate(() => { window.scoreEditor.setEditMode(true); window.scoreEditor.selectFirstNote(); });
    await gp.evaluate(() => window.scoreEditor.typeFret(5));
    await gp.waitForTimeout(900);
    await gp.evaluate(() => window.scoreEditor.idle());
    const download = gp.waitForEvent("download", { timeout: 10000 }).catch(() => null);
    await gp.click("#edit-save");
    const file = await download;
    const saved = file ? await fs.promises.readFile(await file.path()) : null;
    const reread = saved ? await gp.evaluate((bytes) => {
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes));
      const staff = score.tracks[0].staves[0];
      return { strings: staff.stringTuning.tunings.length, first: [staff.bars[0].voices[0].beats[0].notes[0].string, staff.bars[0].voices[0].beats[0].notes[0].fret] };
    }, [...saved]) : null;
    check(`換算後改過的譜存得出來:檔名「${file?.suggestedFilename()}」、讀回來是 ${reread?.strings} 弦、改的那格還在`,
      file && /\(七弦\)\.gp$/.test(file.suggestedFilename()) && reread?.strings === 7 && reread.first[1] === 5, JSON.stringify(reread));
    // 改過還沒存就切換:先問
    await gp.evaluate(() => window.scoreEditor.typeFret(6));
    await gp.waitForTimeout(700);
    let asked = "";
    gp.once("dialog", (d) => { asked = d.message(); d.dismiss(); });
    await gp.evaluate(() => window.scoreRetune.setGuitar("g1"));
    await gp.waitForTimeout(500);
    check("換算後改過還沒存就切換吉他,先問一聲;按取消就不換", /換算後的譜上改過/.test(asked) && (await rt()).guitarId === "g3", asked);
    gp.once("dialog", (d) => d.accept());
    await act(() => window.scoreRetune.reset());
    await gp.evaluate(() => window.scoreEditor.setEditMode(false));
    await gp.waitForTimeout(400);

    // 指定的測試曲整首換到 DADGAD:3 秒內、同一拍沒有兩個音在同一條弦、還原後跟原譜一模一樣
    const bfIndex = (await builtinLabels(gp)).findIndex((t) => /butter/i.test(t));
    if (bfIndex >= 0) {
      gp.once("dialog", (d) => d.accept());
      const n = await renders();
      await pickSong(gp, bfIndex);
      await gp.waitForFunction((k) => window.scorePlayer.getSnapshot().renders > k && document.querySelector(".app").dataset.appReady === "true", n, { timeout: 60000 });
      await gp.waitForTimeout(600);
      const dump = () => gp.evaluate(() => JSON.stringify(state.api.score.tracks.map((t) => [t.staves[0].stringTuning.tunings.join(), t.staves[0].capo,
        t.staves[0].bars.map((b) => [b.keySignature, b.voices.map((v) => v.beats.map((be) => be.notes.map((x) => [x.string, x.fret, x.octave, x.tone, x.harmonicType, x.slideOutType, x.isHammerPullOrigin]))) ])]))); 
      const bfOrig = await dump();
      await act(() => window.scoreRetune.setGuitar("g4"));
      const bf = await rt();
      const clash = await gp.evaluate(() => {
        let bad = 0;
        for (const t of state.api.score.tracks) for (const st of t.staves) for (const b of st.bars) {
          if (st.isPercussion || !st.stringTuning.tunings.length) continue;
          const slots = new Map();
          for (const v of b.voices) for (const be of v.beats) if (!be.graceType) { if (!slots.has(be.playbackStart)) slots.set(be.playbackStart, []); slots.get(be.playbackStart).push(...be.notes); }
          for (const ns of slots.values()) if (new Set(ns.map((x) => x.string)).size !== ns.length) bad += 1;
        }
        return bad;
      });
      check(`測試曲整首換到 DADGAD 花 ${bf.lastMs} 毫秒(要 3 秒內),同一拍兩個音擠同一條弦的有 ${clash} 處`, bf.lastMs !== null && bf.lastMs < 3000 && clash === 0, JSON.stringify(bf));
      await act(() => { window.scoreRetune.setGuitar(""); return window.scoreRetune.setSemitones(-2); });
      const bfDown = await rt();
      check(`測試曲降 2 個半音:貝斯也有彈不到的時候,建議講明只管吉他軌(${bfDown.suggestion})`,
        (bfDown.unplayable.Bass ?? 0) > 0 && /^吉他軌/.test(bfDown.suggestion), JSON.stringify(bfDown.unplayable));
      await act(() => window.scoreRetune.reset());
      check("測試曲換吉他、轉調再還原,每一軌每個音跟原譜一模一樣", (await dump()) === bfOrig);
    }

    // 設定 → 我的吉他:上面選用哪一把,下面一塊直接新增或修改(不再另開視窗)
    await gp.evaluate(() => window.scorePlayer.openSettings("guitars"));
    const editorUi = await gp.evaluate(() => ({
      inline: Boolean(document.querySelector('#mixer [data-settings-page="guitars"] #guitar-editor #guitar-list .guitar-card')),
      noDialog: !document.querySelector("dialog#guitars"),
      saveDisabled: document.querySelector("#guitars-save").disabled,
      dirtyHidden: document.querySelector("#guitars-dirty").hidden,
      cancelGone: !document.querySelector("#guitars-cancel").getClientRects().length,
      below: document.querySelector("#guitar-editor").getBoundingClientRect().top > document.querySelector("#guitar-choices").getBoundingClientRect().bottom,
      // 兩塊分得開:中間至少拉開 24px,下面那塊底色跟上面的卡片不一樣
      gap: document.querySelector("#guitar-editor").getBoundingClientRect().top - document.querySelector("#guitar-choices").getBoundingClientRect().bottom,
      tint: getComputedStyle(document.querySelector("#guitar-editor")).backgroundColor !== getComputedStyle(document.querySelector("#guitar-choices .guitar-choice")).backgroundColor
        && getComputedStyle(document.querySelector("#guitar-editor")).backgroundColor !== getComputedStyle(document.querySelector("#mixer")).backgroundColor,
    }));
    check(`我的吉他:新增或修改直接排在選吉他的下面,兩塊拉開 ${Math.round(editorUi.gap)}px、底色不同,沒改之前「存好」按不下去(${JSON.stringify(editorUi)})`,
      editorUi.inline && editorUi.noDialog && editorUi.saveDisabled && editorUi.dirtyHidden && editorUi.cancelGone && editorUi.below && editorUi.gap >= 24 && editorUi.tint, JSON.stringify(editorUi));
    // 改了再取消,回到存好的樣子
    await gp.fill("#guitar-list .guitar-card:first-child .guitar-name", "改一下");
    const dirtyShown = await gp.evaluate(() => !document.querySelector("#guitars-dirty").hidden && !document.querySelector("#guitars-save").disabled);
    await gp.click("#guitars-cancel");
    const cancelled = await gp.evaluate(() => document.querySelector("#guitar-list .guitar-card:first-child .guitar-name").value);
    check(`改了會寫「改了還沒存」,按取消修改回到原本(${cancelled})`, dirtyShown && cancelled !== "改一下" && guitarStore.list.length === 4, cancelled);
    await gp.click("#guitar-add");
    await gp.selectOption("#guitar-list .guitar-card:last-child select[data-field='preset']", { label: "七弦 Drop A(A E A D G B E)" });
    const strip = await gp.$$eval("#guitar-list .guitar-card:last-child .guitar-strings label", (ls) => ls.map((l) => `${l.querySelector("span").textContent}=${l.querySelector("select").selectedOptions[0].textContent}`));
    check(`七弦的弦從最粗排到最細(${strip.join(" ")})`, strip.length === 7 && strip[0] === "第 7 弦・最粗=A1" && strip[6] === "第 1 弦・最細=E4", strip.join(" "));
    await gp.selectOption("#guitar-list .guitar-card:last-child select[data-field='preset']", { label: "Drop D(D A D G B E)" });
    await gp.evaluate(() => document.querySelector("#guitar-editor").scrollIntoView());
    await gp.screenshot({ path: shots.myGuitarDialog });
    await gp.click("#guitars-save");
    await gp.waitForTimeout(500);
    const options = await gp.locator("#guitar-choices .guitar-choice-name").allTextContents();
    const afterSave = await gp.evaluate(() => ({ disabled: document.querySelector("#guitars-save").disabled, cards: document.querySelectorAll("#guitar-list .guitar-card").length }));
    check(`存好之後下面的清單跟上面一樣、存好又按不下去(${JSON.stringify(afterSave)})`, afterSave.disabled && afterSave.cards === 5, JSON.stringify(afterSave));
    await gp.evaluate(() => document.querySelector("#mixer").close());
    check(`新增的吉他出現在設定 → 我的吉他(${options.join("、")}),也送到伺服器`, options.length === 6 && options[0] === "原譜" && guitarStore.list.length === 5
      && guitarStore.list[4].tuning.join() === "64,59,55,50,45,38", JSON.stringify(guitarStore.list.at(-1)));
    check("我的吉他這一段瀏覽器沒有噴錯", errs.length === 0, errs.slice(0, 3).join(" | "));
    await ctx.close();
  }

  // 沒有存設定入口的網站(公開版):吉他記在瀏覽器
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const lp = await ctx.newPage();
    await lp.route("**/api/score_guitars", (route) => route.fulfill({ status: 404, body: "" }));
    await lp.goto(base);
    await lp.waitForFunction(() => window.scoreRetune && document.querySelector(".app").dataset.appReady === "true", null, { timeout: 60000 });
    await lp.waitForTimeout(400);
    await lp.evaluate(() => window.scoreRetune.saveGuitars([{ id: "g1", name: "七弦", kind: "electric", tuning: [64, 59, 55, 50, 45, 40, 35] }]));
    await lp.reload();
    await lp.waitForFunction(() => window.scoreRetune && document.querySelector(".app").dataset.appReady === "true", null, { timeout: 60000 });
    await lp.waitForTimeout(400);
    const local = await lp.evaluate(() => window.scoreRetune.getSnapshot());
    check(`沒有伺服器時吉他記在瀏覽器,重新整理還在(${local.guitars.map((g) => g.name).join("、")})`,
      !local.server && local.guitars.length === 1 && local.guitars[0].name === "七弦", JSON.stringify(local));
    await ctx.close();
  }

  // ── 曲目清單與我的譜庫(2026-11-23):分組、搜尋、好幾份、編碼、最新加入、最近打開、上次那首、讀不到、沒有譜庫入口 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const sp = await ctx.newPage();
    const errs = [];
    sp.on("pageerror", (e) => errs.push(e.message));
    libraryStore.recent = [];
    libraryStore.posts = 0;
    libraryStore.serveRecent = true;
    const ss = () => sp.evaluate(() => window.scorePlayer.getSnapshot());
    const waitKey = (key) => sp.waitForFunction((k) => {
      const s = window.scorePlayer.getSnapshot();
      return s.songKey === k && s.ready && document.querySelectorAll("#alphatab svg").length > 0;
    }, key, { timeout: 60000 });
    const keyA1 = "n:/_tool/test/Ode_to_Joy_Piano.musicxml";
    const keyA2 = "n:/_tool/test/v2/Ode_to_Joy_Piano.musicxml";

    await sp.goto(base);
    await sp.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("b:"), null, { timeout: 60000 });
    const first = await ss();
    check("沒開過任何譜時,打開播放器是第一首", first.songIndex === 0 && first.songKey === `b:${await sp.evaluate(() => library[0].file)}`, JSON.stringify(first.songKey));

    await sp.click("#song-button");
    // 按鈕上的箭頭往下,清單就要從按鈕往下展開:貼在按鈕正下方、不蓋暗畫面
    const drop = await sp.evaluate(() => {
      const b = document.querySelector("#song-button").getBoundingClientRect();
      const d = document.querySelector("#songs");
      const r = d.getBoundingClientRect();
      return { gap: Math.round(r.top - b.bottom), left: Math.round(r.left - b.left), modal: d.matches(":modal"),
        expanded: document.querySelector("#song-button").getAttribute("aria-expanded") };
    });
    check("曲目清單從歌名按鈕正下方往下展開,不蓋暗畫面", drop.gap >= 0 && drop.gap <= 12 && Math.abs(drop.left) <= 2 && !drop.modal && drop.expanded === "true", JSON.stringify(drop));
    // 清單要蓋在譜面上面:譜面的游標與小節底色(alphaTab 的游標層)不能透過來
    const onTop = await sp.evaluate(() => {
      // 游標層平常點不到(pointer-events:none),量之前先讓它點得到,才看得出誰蓋在誰上面
      const probe = document.createElement("style");
      probe.textContent = ".at-cursors, .at-cursors * { pointer-events: auto !important; }";
      document.head.append(probe);
      const r = document.querySelector("#song-list").getBoundingClientRect();
      const hits = [];
      for (let y = r.top + 20; y < r.bottom - 10; y += 40) {
        for (let x = r.left + 20; x < r.right - 10; x += 60) hits.push(document.querySelector("#songs").contains(document.elementFromPoint(x, y)));
      }
      probe.remove();
      return hits.every(Boolean);
    });
    check("曲目清單蓋在譜面與游標上面", onTop);
    // 點左邊音軌欄的標題列(什麼都不會發生的地方)。⛔ 不要點 #song-meta:歌名長的時候它會被擠到 0 寬
    await sp.click(".tracks-head", { position: { x: 8, y: 8 } });
    const closedByOutside = !(await sp.evaluate(() => document.querySelector("#songs").open));
    await sp.click("#song-button");
    await sp.click("#song-button");
    const closedByButton = !(await sp.evaluate(() => document.querySelector("#songs").open));
    check("點清單外面、再按一次歌名都會收起清單", closedByOutside && closedByButton, JSON.stringify({ closedByOutside, closedByButton }));
    await sp.click("#song-button");
    const groups = await sp.$$eval("#song-list .song-group", (els) => els.map((e) => e.dataset.group));
    check(`清單分組:內建與譜庫的中文、日文、英文(${groups.join("、")})`,
      ["newest", "builtin", "zh", "ja", "en"].every((g) => groups.includes(g)) && groups.indexOf("builtin") < groups.indexOf("zh"), groups.join());
    const titles = await builtinTitles(sp);
    check(`內建的每一首都在清單上,順序照原本(${titles.length} 首)`,
      titles.length === first.songCount && titles.join("|") === (await sp.evaluate(() => library.map((x) => x.title).join("|"))));
    const dates = await sp.$$eval("#song-list [data-group='newest'] .song-date", (els) => els.map((e) => e.textContent));
    check(`最新加入照日期新到舊、最多 5 首,內建與譜庫混排(${dates.join("、")})`,
      dates.length > 0 && dates.length <= 5 && dates[0] === "2099-01-02" && dates.every((d, i) => i === 0 || dates[i - 1] >= d), dates.join());
    const where = await sp.textContent("#song-where");
    check("清單上寫譜庫幾首", where.includes("譜庫 3 首"), where);

    // 搜尋:歌手、搜不到、Enter 開第一首
    await sp.fill("#song-search", "測試歌手");
    const hits = await sp.$$eval("#song-list .song-pick .song-title", (els) => els.map((e) => e.textContent));
    check("打歌手的名字,只剩他的歌", hits.length === 1 && hits[0] === "測試歌甲", hits.join());
    await sp.fill("#song-search", "zzz沒有這首");
    check("搜不到寫「沒找到」", (await sp.locator("#song-list .song-empty").count()) === 1);
    await sp.fill("#song-search", "測試歌甲");
    const badge = (await sp.locator("#song-list .song-versions").first().textContent()).trim();
    check("有兩份的旁邊寫「2 份」", badge === "2 份", badge);
    // 中文輸入法選字途中:上下鍵是換候選字、Enter 是確定那個字,不能拿去換歌或關清單;
    // 打到一半的注音也不拿去篩清單(選完字才篩)。Chrome 選字時 isComposing 是 true,Safari 有時只給 keyCode 229,兩種都要認
    const ime = await sp.evaluate(() => {
      const box = document.querySelector("#song-search");
      box.focus();
      box.value = "";
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
      const rowsBefore = document.querySelectorAll("#song-list .song-pick").length;
      const keyBefore = window.scorePlayer.getSnapshot().songKey;
      const press = (key, extra) => {
        const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
        if (extra.safari) Object.defineProperty(ev, "keyCode", { get: () => 229 });
        box.dispatchEvent(ev);
      };
      box.value = "ㄘ";
      box.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "ㄘ" }));
      const rowsWhileTyping = document.querySelectorAll("#song-list .song-pick").length;
      press("ArrowDown", { isComposing: true });
      press("ArrowDown", { safari: true });
      const focusStays = document.activeElement === box;
      press("Enter", { isComposing: true });
      press("Enter", { safari: true });
      press("Escape", { isComposing: true });
      const stillOpen = document.querySelector("#songs").open;
      box.value = "測試";
      box.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "測試" }));
      const rowsAfter = document.querySelectorAll("#song-list .song-pick").length;
      return { rowsBefore, rowsWhileTyping, focusStays, stillOpen, sameSong: window.scorePlayer.getSnapshot().songKey === keyBefore, rowsAfter };
    });
    check(`中文選字途中按上下鍵、Enter、Esc 不會跳走,打到一半的注音不篩清單(${JSON.stringify(ime)})`,
      ime.rowsWhileTyping === ime.rowsBefore && ime.focusStays && ime.stillOpen && ime.sameSong && ime.rowsAfter < ime.rowsBefore, JSON.stringify(ime));
    await sp.fill("#song-search", "測試歌甲");
    await sp.press("#song-search", "Enter");
    await waitKey(keyA1);
    check("按 Enter 開第一首的第一份", (await ss()).songKey === keyA1);
    await sp.waitForTimeout(300);
    check("開過的記進最近打開,送到伺服器", libraryStore.recent[0] === keyA1 && libraryStore.posts >= 1, JSON.stringify(libraryStore.recent));

    // 展開兩份、開第二份;清單帶的編碼照用
    await sp.click("#song-button");
    await sp.fill("#song-search", "測試歌甲");
    await sp.click("#song-list .song-versions");
    await sp.locator("#song-list .song-file").nth(1).click();
    await waitKey(keyA2);
    const second = await ss();
    check("展開「2 份」點第二份,開的是第二份", second.songKey === keyA2, second.songKey);
    check("清單寫的編碼照用(windows-1252)", second.importEncoding === "windows-1252", second.importEncoding);

    await sp.click("#song-button");
    const recent = await sp.$$eval("#song-list [data-group='recent'] .song-pick", (els) => els.map((e) => e.dataset.open));
    check("最近打開:剛開的排第一、不重複", recent[0] === keyA2 && recent[1] === keyA1 && new Set(recent).size === recent.length, recent.join());
    const current = await sp.$$eval("#song-list .is-current", (els) => els.length);
    check("正在開的那首在清單上有標出來", current >= 1);
    await sp.screenshot({ path: shots.songs });
    await sp.keyboard.press("Escape");
    check("按 Esc 收起清單", !(await sp.evaluate(() => document.querySelector("#songs").open)));

    // 點到讀不到的譜:歌名與譜都留在原本那首,底下講原因(不把錯誤印在譜上)
    const beforeMissing = await ss();
    await sp.click("#song-button");
    await sp.fill("#song-search", "讀不到的歌");
    await sp.click("#song-list .song-pick");
    await sp.waitForTimeout(800);
    const afterMissing = await ss();
    const missingHint = await sp.textContent("#hint");
    check("點到讀不到的譜:歌名與譜留在原本那首,底下講原因",
      afterMissing.songKey === beforeMissing.songKey && afterMissing.songLabel === beforeMissing.songLabel && afterMissing.overlay === null && missingHint.includes("讀不到"),
      `${afterMissing.songLabel} / ${afterMissing.overlay} / ${missingHint}`);

    // 重新打開播放器,先開上次那首
    await sp.reload();
    await waitKey(keyA2);
    check("重新打開播放器,先開上次開的那首", (await ss()).songKey === keyA2);

    // 上次那首讀不到:開第一首,講原因
    libraryStore.recent = ["n:/_tool/test/missing.gp5"];
    await sp.reload();
    await sp.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("b:"), null, { timeout: 60000 });
    const fallback = await ss();
    const hintText = await sp.textContent("#hint");
    check("上次那首讀不到:改開第一首,畫面講原因", fallback.songIndex === 0 && hintText.includes("讀不到") && hintText.includes("404"), hintText);

    // 從樂譜收藏頁點進來(?src=)的譜庫檔,一樣記進最近打開
    libraryStore.recent = [];
    await sp.goto(`${base}?src=${encodeURIComponent("/_tool/test/v2/Ode_to_Joy_Piano.musicxml")}`);
    await waitKey(keyA2);
    await sp.waitForTimeout(300);
    check("?src= 開的譜庫檔記進最近打開", libraryStore.recent[0] === keyA2, JSON.stringify(libraryStore.recent));

    // 收進譜庫:有譜庫的網站才有這顆;按了清單馬上多一組「我下載的譜」;第二次網站說沒搬,用警告色講出來
    await sp.click("#song-button");
    check("有譜庫:看得到「收進譜庫」", await sp.isVisible("#inbox-pull"));
    await sp.click("#inbox-pull");
    await sp.waitForSelector("#song-list [data-group='dl']", { timeout: 10000 });
    const dlNote = await sp.textContent("#inbox-note");
    const dlRows = await sp.$$eval("#song-list [data-group='dl'] .song-pick", (els) => els.map((e) => e.textContent));
    check("按「收進譜庫」:顯示網站回的那句話,清單多一組我下載的譜",
      dlNote.includes("收進 1 首") && dlRows.some((t) => t.includes("剛下載的歌")) && libraryStore.inboxPosts === 1,
      `${dlNote} / ${dlRows.join("、")}`);
    await sp.screenshot({ path: path.join(root, "tmp/player-inbox.png") });
    await sp.click("#inbox-pull");
    await sp.waitForFunction(() => document.querySelector("#inbox-note")?.textContent.includes("沒搬"), null, { timeout: 10000 });
    check("網站說沒搬:用警告色講出來,按鈕可以再按",
      await sp.$eval("#inbox-note", (el) => el.classList.contains("is-warn")) && !(await sp.$eval("#inbox-pull", (b) => b.disabled)));
    libraryStore.songs = libraryStore.songs.filter((s) => s.group !== "dl");
    await sp.keyboard.press("Escape");
    check("曲目清單沒有 JS 錯誤", errs.length === 0, errs.join(" | "));
    libraryStore.serveRecent = false;

    // 網站沒有譜庫入口(公開網頁那種):只有內建,最近打開記在瀏覽器
    const np = await ctx.newPage();
    const npErrs = [];
    np.on("pageerror", (e) => npErrs.push(e.message));
    await np.route("**/api/score_library", (route) => route.fulfill({ status: 404, body: "" }));
    await np.goto(base);
    await np.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("b:"), null, { timeout: 60000 });
    await np.click("#song-button");
    const npGroups = await np.$$eval("#song-list .song-group", (els) => els.map((e) => e.dataset.group));
    check(`沒有譜庫入口:清單只有內建(${npGroups.join("、")})`,
      npGroups.includes("builtin") && !npGroups.some((g) => ["zh", "ja", "en", "x", "new"].includes(g)), npGroups.join());
    const postsBefore = libraryStore.posts;
    const rendersBefore = (await np.evaluate(() => window.scorePlayer.getSnapshot())).renders;
    await np.click("#song-list [data-group='builtin'] .song-pick[data-index='0']");
    await np.waitForFunction((n) => window.scorePlayer.getSnapshot().renders > n, rendersBefore, { timeout: 60000 });
    const stored = await np.evaluate(() => localStorage.getItem("scorePlayerRecent"));
    check("沒有譜庫入口:最近打開記在瀏覽器,不送到伺服器",
      (stored ?? "").includes("b:") && libraryStore.posts === postsBefore, `${stored} / ${libraryStore.posts - postsBefore}`);
    // 看畫面上有沒有,不是看 hidden 屬性:.btn 自己設了 display,hidden 屬性會被蓋掉(12-09 線上版就這樣露出來)
    check("沒有譜庫入口:畫面上看不到「收進譜庫」", !(await np.isVisible("#inbox-pull")));
    check("沒有譜庫入口:沒有 JS 錯誤", npErrs.length === 0, npErrs.join(" | "));
    await ctx.close();
  }

  // ── 我的資料夾(2026-11-24):使用者自己選的資料夾列進曲目清單 ──
  // 能記住資料夾的瀏覽器(Chrome、Edge):選資料夾的視窗沒辦法自動按,換成瀏覽器自己的私有資料夾。
  // 它是真的資料夾,存得進瀏覽器、重新整理後還在,跟使用者選的走同一條路。
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const fp = await ctx.newPage();
    const errs = [];
    fp.on("pageerror", (e) => errs.push(e.message));
    libraryStore.recent = [];
    libraryStore.serveRecent = true;
    await fp.addInitScript(() => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("我的譜", { create: true });
    });
    const fsnap = () => fp.evaluate(() => window.scorePlayer.getSnapshot());
    const folderGroups = (pg) => pg.$$eval("#song-list [data-group^='folder:']", (els) => els.length);
    await fp.goto(base);
    await fp.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("b:"), null, { timeout: 60000 });
    await fp.evaluate(async () => {
      const bytes = await (await fetch("/scores/Ode_to_Joy_Piano.musicxml")).arrayBuffer();
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("我的譜", { create: true });
      const put = async (d, name, data) => {
        const w = await (await d.getFileHandle(name, { create: true })).createWritable();
        await w.write(data);
        await w.close();
      };
      await put(dir, "練習曲_甲.musicxml", bytes);
      await put(await dir.getDirectoryHandle("子資料夾", { create: true }), "練習曲 乙.musicxml", bytes);
      await put(dir, "說明.txt", new TextEncoder().encode("不是譜"));
    });
    await fp.click("#song-button");
    await fp.click("#folder-add");
    await fp.waitForSelector("#song-list [data-group^='folder:'] .song-pick", { timeout: 15000 });
    const fTitles = await fp.$$eval("#song-list [data-group^='folder:'] .song-pick .song-title", (els) => els.map((e) => e.textContent));
    const fLabel = await fp.textContent("#song-list [data-group^='folder:'] summary");
    check(`加入資料夾:清單多一組「我的譜」,只列讀得了的譜(${fTitles.join("、")})`,
      fLabel.includes("我的譜") && fTitles.length === 2 && fTitles.includes("練習曲 甲") && fTitles.includes("練習曲 乙"), `${fLabel} / ${fTitles}`);
    await fp.locator("#song-list [data-group^='folder:'] .song-pick", { hasText: "練習曲 乙" }).click();
    await fp.waitForFunction(() => {
      const s = window.scorePlayer.getSnapshot();
      return s.songKey?.startsWith("f:") && s.ready && document.querySelectorAll("#alphatab svg").length > 0;
    }, null, { timeout: 60000 });
    const fKey = (await fsnap()).songKey;
    await fp.waitForTimeout(300);
    check("資料夾裡的譜開得起來,記進最近打開", fKey.endsWith("/子資料夾/練習曲 乙.musicxml") && libraryStore.recent[0] === fKey,
      `${fKey} / ${libraryStore.recent[0]}`);
    await fp.reload();
    await fp.waitForFunction((k) => { const s = window.scorePlayer.getSnapshot(); return s.songKey === k && s.ready; }, fKey, { timeout: 60000 });
    check("重新整理後資料夾還在,先開上次那首", (await fsnap()).songKey === fKey);
    await fp.click("#song-button");
    await fp.click("#folder-add");
    await fp.waitForTimeout(600);
    check("同一個資料夾再加一次,不會多一組", (await folderGroups(fp)) === 1, String(await folderGroups(fp)));
    await fp.click("#song-list [data-act='remove']");
    await fp.waitForTimeout(400);
    const kept = await fp.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("我的譜");
      let n = 0;
      for await (const name of dir.keys()) if (name) n += 1;
      return n;
    });
    check("拿掉資料夾:清單沒有那一組,資料夾裡的檔案一個都沒動", (await folderGroups(fp)) === 0 && kept === 3, `${kept}`);
    await fp.keyboard.press("Escape");
    check("我的資料夾(記得住的瀏覽器)沒有 JS 錯誤", errs.length === 0, errs.join(" | "));

    // 記不住資料夾的瀏覽器(Safari、Firefox 沒有選資料夾視窗):改用可以選資料夾的檔案框,只在這次有效
    const fixture = path.join(root, "tmp", "folder-fixture", "我的譜B");
    fs.mkdirSync(path.join(fixture, "子資料夾"), { recursive: true });
    fs.copyFileSync(PIANO, path.join(fixture, "練習曲 丙.musicxml"));
    fs.copyFileSync(PIANO, path.join(fixture, "子資料夾", "練習曲 丁.musicxml"));
    const bp = await ctx.newPage();
    const bErrs = [];
    bp.on("pageerror", (e) => bErrs.push(e.message));
    await bp.addInitScript(() => { Object.defineProperty(window, "showDirectoryPicker", { value: undefined, configurable: true }); });
    libraryStore.recent = [];
    await bp.goto(base);
    await bp.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("b:"), null, { timeout: 60000 });
    await bp.click("#song-button");
    await bp.setInputFiles("#folder-input", fixture);
    await bp.waitForSelector("#song-list [data-group^='folder:'] .song-pick", { timeout: 15000 });
    const bTitles = await bp.$$eval("#song-list [data-group^='folder:'] .song-pick .song-title", (els) => els.map((e) => e.textContent));
    check(`記不住資料夾的瀏覽器:用檔案框選資料夾也列得出來(${bTitles.join("、")})`,
      bTitles.length === 2 && bTitles.includes("練習曲 丙") && bTitles.includes("練習曲 丁"), bTitles.join());
    await bp.locator("#song-list [data-group^='folder:'] .song-pick", { hasText: "練習曲 丙" }).click();
    await bp.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("f:") && window.scorePlayer.getSnapshot().ready, null, { timeout: 60000 });
    await bp.waitForTimeout(300);
    await bp.reload();
    await bp.waitForFunction(() => window.scorePlayer.getSnapshot().songKey?.startsWith("b:"), null, { timeout: 60000 });
    await bp.click("#song-button");
    const repick = await bp.$$eval("#song-list [data-group^='folder:'] [data-act='allow']", (els) => els.map((e) => e.textContent));
    const bHint = await bp.textContent("#hint");
    check("記不住資料夾的瀏覽器:重新整理後提示重選,先開第一首並講原因",
      repick.includes("重新選") && bHint.includes("資料夾"), `${repick} / ${bHint}`);
    check("我的資料夾(記不住的瀏覽器)沒有 JS 錯誤", bErrs.length === 0, bErrs.join(" | "));
    libraryStore.serveRecent = false;
    await ctx.close();
  }

  // ── 音軌欄拖寬拖窄:拖曳途中譜面不重排,放開才排一次;記得住;點兩下回原本寬度 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    const rp = await ctx.newPage();
    const errs = [];
    rp.on("pageerror", (e) => errs.push(e.message));
    const ready = async () => {
      await rp.waitForFunction(() => document.querySelector(".app").dataset.appReady === "true"
        && document.querySelectorAll("#alphatab svg").length > 0, null, { timeout: 60000 });
      await rp.waitForTimeout(500);
    };
    const info = () => rp.evaluate(() => {
      const s = window.scorePlayer.getSnapshot();
      const handle = document.querySelector("#tracks-resizer").getBoundingClientRect();
      const stage = document.querySelector(".stage").getBoundingClientRect();
      const surface = document.querySelector("#alphatab");
      return { width: s.tracksWidth, renders: s.renders, bar: s.bar,
               x: handle.left + handle.width / 2, y: handle.top + handle.height / 2,
               stage: Math.round(stage.width), surface: Math.round(surface.getBoundingClientRect().width), pinned: surface.style.width,
               saved: localStorage.getItem("scorePlayerTracksWidth"),
               overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
    });
    // 從那條線的中間拖 dx,一次 10px、每步停一下,像人手在拖
    const drag = async (dx) => {
      const from = await info();
      await rp.mouse.move(from.x, from.y);
      await rp.mouse.down();
      const steps = Math.max(1, Math.round(Math.abs(dx) / 10));
      for (let i = 1; i <= steps; i += 1) {
        await rp.mouse.move(from.x + (dx * i) / steps, from.y);
        await rp.waitForTimeout(25);
      }
      const during = await info();
      await rp.mouse.up();
      await rp.waitForFunction((n) => window.scorePlayer.getSnapshot().renders > n, from.renders, { timeout: 15000 }).catch(() => {});
      await rp.waitForTimeout(600);
      return { from, during, after: await info() };
    };

    await rp.goto(base);
    await ready();
    const first = await info();
    check(`音軌欄預設 232px(實際 ${first.width}px)`, first.width === 232, JSON.stringify(first));

    const wide = await drag(120);
    check(`拖音軌欄右邊那條線,寬度跟著變(232 → 拖曳中 ${wide.during.width} → 放開 ${wide.after.width})`,
      wide.during.width === 352 && wide.after.width === 352, JSON.stringify({ during: wide.during, after: wide.after }));
    const extra = wide.after.renders - wide.during.renders;
    check(`拖曳途中譜面不重排,放開才排(途中 ${wide.during.renders - wide.from.renders} 次,放開後 ${extra} 次)`,
      wide.during.renders === wide.from.renders && extra >= 1 && extra <= 2, JSON.stringify({ from: wide.from.renders, during: wide.during.renders, after: wide.after.renders }));
    check(`放開後譜面換成新的寬度(譜面 ${wide.after.surface}px、空間 ${wide.after.stage}px),沒有橫向捲軸`,
      wide.after.pinned === "" && Math.abs(wide.after.surface - wide.after.stage) <= 1 && !wide.after.overflow, JSON.stringify(wide.after));

    await rp.reload();
    await ready();
    const again = await info();
    check(`重新整理後音軌欄還是 ${again.width}px`, again.width === 352 && again.saved === "352", JSON.stringify(again));

    const tooWide = (await drag(1000)).after;
    const tooNarrow = (await drag(-500)).after;
    check(`拖到底有上下限(最寬 ${tooWide.width}px、最窄 ${tooNarrow.width}px),譜面永遠留一半以上`,
      tooWide.width === 560 && tooNarrow.width === 200 && !tooWide.overflow, JSON.stringify({ tooWide, tooNarrow }));

    // 鍵盤:焦點在那條線上,左右鍵調寬窄,不會跟著換小節
    await rp.focus("#tracks-resizer");
    const beforeKeys = await info();
    await rp.keyboard.press("ArrowRight");
    await rp.keyboard.press("ArrowRight");
    await rp.waitForTimeout(900);
    const byKeys = await info();
    check(`焦點在那條線上按兩次右鍵,寬 ${beforeKeys.width} → ${byKeys.width}px,小節不動(${beforeKeys.bar} → ${byKeys.bar})`,
      byKeys.width === beforeKeys.width + 32 && byKeys.bar === beforeKeys.bar && byKeys.pinned === "", JSON.stringify({ beforeKeys, byKeys }));

    await rp.dblclick("#tracks-resizer");
    await rp.waitForTimeout(600);
    const reset = await info();
    check(`點兩下那條線回到原本寬度(${reset.width}px),記住的寬度清掉`, reset.width === 232 && reset.saved === null, JSON.stringify(reset));
    check("拖音軌欄寬窄時瀏覽器沒有噴錯", errs.length === 0, errs.slice(0, 3).join(" | "));
    await ctx.close();
  }

  // 手機上頁面不能左右捲,排不下的按鈕要換行,不然永遠按不到(「開啟檔案」曾經整顆在畫面外)。
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(400);
  const unreachable = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    return [...document.querySelectorAll(".topbar button, .topbar label.btn, .transport button, .practice button, .edit-bar button")]
      .filter((el) => el.getClientRects().length)
      .map((el) => [el, el.getBoundingClientRect()])
      .filter(([, r]) => r.left < 0 || r.right > vw + 1)
      .map(([el, r]) => `${el.textContent.trim() || el.getAttribute("aria-label") || el.id}@${Math.round(r.left)}~${Math.round(r.right)}/${vw}`);
  });
  check(`手機寬度每顆按鈕都按得到(超出畫面的:${unreachable.join("、") || "沒有"})`, unreachable.length === 0);
  // 手機寬度左邊音軌清單藏起來,音量、聲道要在音色視窗裡調得到
  await page.click("#mixer-button");
  await page.waitForSelector("#mixer[open]");
  const phoneLevels = await page.evaluate(() => ({
    rows: document.querySelectorAll(".mixer-row").length,
    shown: [...document.querySelectorAll(".mixer-row input[data-volume], .mixer-row input[data-pan]")].filter((el) => el.getBoundingClientRect().width > 0).length,
  }));
  check(`手機寬度音色視窗裡有音量與聲道(${phoneLevels.shown} 條,${phoneLevels.rows} 軌)`,
    phoneLevels.rows > 0 && phoneLevels.shown === phoneLevels.rows * 2, JSON.stringify(phoneLevels));
  await page.evaluate(() => document.querySelector("#mixer").close());
  await page.setViewportSize({ width: 1440, height: 950 });
  await settle(400);

  // ── 11-29 程式稽核修掉的幾件:每一件都是「不會報錯、只是安靜地不對」 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    await ctx.addInitScript(() => {
      // 記下送給背景合成器的音量、靜音、重設,合成器在另一條執行緒,畫面上看不到
      window.__synth = [];
      const raw = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (msg, ...rest) {
        if (msg && typeof msg.cmd === "string" && /setChannelVolume|setChannelMute|resetChannelStates/.test(msg.cmd)) {
          window.__synth.push({ cmd: msg.cmd.replace("alphaSynth.", ""), channel: msg.channel, value: msg.volume ?? msg.mute });
        }
        return raw.call(this, msg, ...rest);
      };
      if (sessionStorage.getItem("__seeded")) return;
      sessionStorage.setItem("__seeded", "1");
      // 舊版存過的紫色游標;記住的「看哪幾軌」比這份譜的軌數還多(檔案換過、軌變少)
      localStorage.setItem("scorePlayerLook", JSON.stringify({ cursorColor: "#9c36b5" }));
      localStorage.setItem("scorePlayerTrackView", JSON.stringify({ "n:/_tool/test/Ode_to_Joy_Piano.musicxml": { indices: [1], names: ["x"] } }));
    });
    const ap = await ctx.newPage();
    const aErrs = [];
    ap.on("pageerror", (e) => aErrs.push(e.message));
    await ap.goto(base);
    await ap.waitForFunction(() => window.scorePlayer?.getSnapshot().ready, null, { timeout: 60000 });
    // 只有一軌的鋼琴版(譜庫的假檔),記的卻是第 2 軌:alphaTab 排版出錯,要忘掉那筆重開
    await ap.waitForFunction(() => window.scoreSongs.getState().server, null, { timeout: 30000 });
    await ap.evaluate(() => window.scoreSongs.openKey("n:/_tool/test/Ode_to_Joy_Piano.musicxml"));
    await ap.waitForFunction(() => window.scorePlayer.getSnapshot().songKey === "n:/_tool/test/Ode_to_Joy_Piano.musicxml" && window.scorePlayer.getSnapshot().ready, null, { timeout: 30000 })
      .catch(() => {});
    const opened = await ap.evaluate(() => ({ s: window.scorePlayer.getSnapshot(), view: JSON.parse(localStorage.getItem("scorePlayerTrackView") ?? "{}") }));
    check(`記住的「看哪幾軌」對不上這份譜:照樣打得開,那筆記錄丟掉(${opened.s.songKey}、${opened.s.overlay ?? "沒有錯誤"})`,
      opened.s.songKey === "n:/_tool/test/Ode_to_Joy_Piano.musicxml" && !opened.s.overlay && !opened.view["n:/_tool/test/Ode_to_Joy_Piano.musicxml"],
      JSON.stringify({ view: opened.view, shown: opened.s.shownTracks }));
    check(`舊版存的紫色游標不沿用(${opened.s.cursorColor})`, opened.s.cursorColor === "#e03131", opened.s.cursorColor);
    await ap.waitForFunction(() => window.scorePlayer.getSnapshot().playerReady, null, { timeout: 30000 });
    await ap.waitForTimeout(500);

    // 調過的音量:換聲道會重新產生聲音,產完不能被 alphaTab 設回預設
    await ap.evaluate(() => { const el = document.querySelector('.track input[data-volume="0"]'); el.value = "4"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await ap.waitForTimeout(300);
    await ap.evaluate(() => { window.__synth.length = 0; const el = document.querySelector('.track input[data-pan="0"]'); el.value = "4"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
    await ap.waitForTimeout(2500);
    const vol = await ap.evaluate(() => {
      const ch = window.at.score.tracks[0].playbackInfo.primaryChannel;
      return { last: window.__synth.filter((m) => m.cmd === "setChannelVolume" && m.channel === ch).at(-1)?.value ?? null, slider: document.querySelector('.track input[data-volume="0"]').value };
    });
    check(`調過的音量在改聲道之後還在(合成器最後收到 ${vol.last},滑桿 ${vol.slider})`, vol.last !== null && Math.abs(vol.last - 4 / 16) < 0.01 && vol.slider === "4", JSON.stringify(vol));

    // 換歌:上一首按的靜音要清掉,不然新的一首同一個聲道沒聲音
    await ap.evaluate(() => document.querySelector('.track [data-mute], .track .chip').click());
    await ap.waitForTimeout(300);
    const mutedBefore = await ap.evaluate(() => window.scorePlayer.getSnapshot().muted.length);
    await ap.evaluate(() => { window.__synth.length = 0; window.at.tex("\\title Next\n.\n:4 0.1 2.1 3.1 5.1 | 7.1 5.1 3.1 2.1"); });
    await ap.waitForFunction(() => window.scorePlayer.getSnapshot().title === "Next", null, { timeout: 20000 });
    await ap.waitForTimeout(800);
    const reset = await ap.evaluate(() => ({ cmds: window.__synth.map((m) => m.cmd), muted: window.scorePlayer.getSnapshot().muted }));
    check(`換一首時上一首的靜音、獨奏一起清掉(按了 ${mutedBefore} 軌靜音,換歌後送出重設:${reset.cmds.includes("resetChannelStates")})`,
      mutedBefore === 1 && reset.cmds.includes("resetChannelStates") && reset.muted.length === 0, JSON.stringify(reset));

    // 整份譜沒寫調號:轉調之後指板的調要跟著聽出來的調走,跟上方調性一樣
    await ap.evaluate(() => window.at.tex("\\title NoKey\n.\n:4 2.5 0.4 4.4 4.3 | 2.5 0.4 4.4 2.3 | 0.4 2.3 4.4 2.5 | 2.5 4.4 0.4 2.5"));
    await ap.waitForFunction(() => window.scorePlayer.getSnapshot().title === "NoKey", null, { timeout: 20000 });
    await ap.waitForTimeout(800);
    if (!(await ap.evaluate(() => window.scoreFretboard.getSnapshot().on))) await ap.click("#fretboard-button");
    await ap.waitForTimeout(400);
    await ap.evaluate(() => window.scoreRetune.setSemitones(2));
    await ap.waitForTimeout(2500);
    const keys = await ap.evaluate(() => ({ fret: document.querySelector("#fretboard-key b")?.textContent ?? "", badge: document.querySelector("#key-badge")?.textContent.trim() ?? "" }));
    check(`沒寫調號的譜轉調 +2:指板的調(${keys.fret})跟上方調性(${keys.badge})一樣`, keys.fret.length > 0 && keys.badge.replace(/\s/g, "").includes(keys.fret.replace(/\s/g, "")), JSON.stringify(keys));
    await ap.evaluate(() => window.scoreRetune.reset());

    // 指板分層重繪:同調弦換小節時只更新 .fret-notes 圖層,保留原本的 SVG 與 .fret-neck 節點
    const fbBefore = await ap.evaluate(() => {
      window.__fbSvg = document.querySelector("#fretboard svg.fret-svg");
      window.__fbNeck = window.__fbSvg?.querySelector(".fret-neck") ?? null;
      return Boolean(window.__fbSvg && window.__fbNeck);
    });
    await ap.click("#next-bar");
    await ap.waitForTimeout(300);
    const fbAfter = await ap.evaluate(() => {
      const svg = document.querySelector("#fretboard svg.fret-svg");
      const neck = svg?.querySelector(".fret-neck") ?? null;
      const dots = [...(svg?.querySelectorAll(".fret-notes circle") ?? [])];
      const svgNs = dots.every((el) => el.namespaceURI === "http://www.w3.org/2000/svg" && el.getBoundingClientRect().width > 0);
      return { sameSvg: svg === window.__fbSvg, sameNeck: neck === window.__fbNeck, dots: dots.length, svgNs };
    });
    check("指板換拍時重用靜態琴頸 SVG 圖層,音符點正常繪製",
      fbBefore && fbAfter.sameSvg && fbAfter.sameNeck && fbAfter.dots > 0 && fbAfter.svgNs, JSON.stringify({ fbBefore, fbAfter }));

    // 外部樂譜音軌名與自訂吉他名含 HTML 字元時必須跳脫,不可執行或注入標籤
    const xssMixer = await ap.evaluate(() => {
      const track = window.at.score.tracks[0];
      const origTrack = track.name;
      track.name = 'Lead <img src=x onerror="window.__xssHit=1">';
      document.querySelector("#mixer-button").click();
      const mixerImgs = document.querySelectorAll("#mixer-rows img").length;
      const mixerText = document.querySelector("#mixer-rows .name")?.textContent ?? "";
      document.querySelector("#mixer").close();
      track.name = origTrack;
      return { hit: Boolean(window.__xssHit), mixerImgs, mixerText };
    });
    const origGuitars = await ap.evaluate(() => window.scoreRetune.getSnapshot().guitars);
    const savedXss = await ap.evaluate((list) =>
      window.scoreRetune.saveGuitars([...list, { id: "gxsstest", name: "<b>DropD</b><img/>", kind: "electric", tuning: [64, 59, 55, 50, 45, 38] }]), origGuitars);
    await ap.evaluate(() => window.scoreRetune.setGuitar("gxsstest"));
    await ap.waitForFunction(() => window.scoreRetune.getSnapshot().applied && (document.querySelector("#retune-text")?.textContent ?? "").includes("DropD"), null, { timeout: 10000 });
    const xssBar = await ap.evaluate(() => ({
      barImgs: document.querySelectorAll("#retune-text img").length,
      barBolds: [...document.querySelectorAll("#retune-text b")].filter((el) => el.textContent === "DropD").length,
      barText: document.querySelector("#retune-text")?.textContent ?? "",
    }));
    await ap.evaluate(async (list) => { window.scoreRetune.reset(); await window.scoreRetune.saveGuitars(list); }, origGuitars);
    check("音軌名與吉他名含特殊 HTML 字元時正確跳脫,不注入標籤",
      !xssMixer.hit && xssMixer.mixerImgs === 0 && xssMixer.mixerText.includes("<img")
      && savedXss.ok && xssBar.barImgs === 0 && xssBar.barBolds === 0 && xssBar.barText.includes("<b>DropD</b><img/>"),
      JSON.stringify({ xssMixer, savedXss, xssBar }));

    check("稽核修正這一段沒有 JS 錯誤", aErrs.length === 0, aErrs.slice(0, 3).join(" | "));
    await ctx.close();
  }

  // 版面不能爆出去
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check("版面沒有橫向溢出", !overflow);
  check("瀏覽器沒有噴錯", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.close();
}

if (problems.length) {
  console.error("\n❌ 沒過的項目:");
  for (const line of problems) console.error(`   ${line}`);
  process.exit(1);
}
// 指定曲目的檢查被略過時,那幾張截圖不會產生;只列出真的有的,不要印出不存在的檔。
const taken = Object.values(shots).filter((file) => fs.existsSync(file));
console.log(`\n✅ 全部通過。截圖:\n  ${taken.join("\n  ")}`);
