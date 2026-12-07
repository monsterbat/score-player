// 互動樂譜播放器 —— 譜面與播放全部交給 alphaTab(它讀 Guitar Pro 檔,畫出來就是 Guitar Pro 的樣子)。
// 這支檔案只做兩件事:把 alphaTab 接起來,以及把它的功能接到畫面上的按鈕。

const one = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]);

const ui = {
  app: one(".app"),
  songButton: one("#song-button"), songLabel: one("#song-label"), songMeta: one("#song-meta"),
  trackList: one("#track-list"), trackAll: one("#track-all"),
  surface: one("#alphatab"), overlay: one("#overlay"),
  play: one("#play"), stop: one("#stop"), toStart: one("#to-start"),
  prevBar: one("#prev-bar"), nextBar: one("#next-bar"),
  bar: one("#bar-readout"), time: one("#time-readout"), tempo: one("#tempo-readout"),
  loop: one("#loop"), metronome: one("#metronome"), countin: one("#countin"),
  speedBpm: one("#speed-bpm"), speedLabel: one("#speed-label"), progress: one("#progress"),
  file: one("#score-file"), help: one("#help-button"), guide: one("#guide"),
  hint: one("#hint"),
  mixerButton: one("#mixer-button"), mixer: one("#mixer"), mixerRows: one("#mixer-rows"),
  mixerReset: one("#mixer-reset"),
  lookReset: one("#look-reset"),
  cursorColors: one("#cursor-colors"),
  editButton: one("#edit-button"), editBar: one("#edit-bar"), editStatus: one("#edit-status"),
  editSave: one("#edit-save"), editUndo: one("#edit-undo"), editDelete: one("#edit-delete"),
  trainer: one("#trainer"), trainerRound: one("#trainer-round"),
  fretboardButton: one("#fretboard-button"), fretboardWrap: one("#fretboard-wrap"),
  fretboard: one("#fretboard"),
  keyBadge: one("#key-badge"),
  beatAdd: one("#beat-add"), beatDelete: one("#beat-delete"),
  printButton: one("#print-button"), transpose: one("#transpose"),
};

const state = {
  api: null, songIndex: 0, songKey: null, pendingKey: null, shownTracks: new Set(), muted: new Set(), soloed: new Set(),
  ready: false, playing: false, tick: 0, time: 0, endTime: 1, bar: 1, barCount: 1,
  stave: "ScoreTab", seeking: false, canPlay: true, lastClickBar: null,
  instruments: new Map(), theme: "paper", cursorColor: "#e03131", zoom: 1, barsPerRow: -1, follow: true,
  trainer: false, trainerRound: 0, trainerFrom: 100, transpose: 0,
  renders: 0,   // 排完幾次譜(測試用來等「這一次真的排完了」)
  trackVolumes: new Map(),   // 使用者調過的音量(0~16),沒調過的照譜上的
};

// 雙擊 HTML 檔用的是 file:// ,而瀏覽器不讓 file:// 底下的網頁開背景執行緒。
// alphaTab 的合成器就住在背景執行緒裡 —— 所以譜看得到,但按播放不會有聲音。
// 不要讓它安靜地沒反應,要在畫面上講清楚原因。
const IS_FILE = location.protocol === "file:";

// 滑桿左邊已拉的那段塗主色(player.css 用 --fill)。值不管是手拉的還是程式改的(進度條一直在動)都要重算,
// 所以攔 value 的設定;程式一次塞進一整排滑桿(音軌清單、音色視窗)時,由下面的觀察者補算。
function paintRange(el) {
  const min = Number(el.min) || 0;
  const max = Number(el.max) || 100;
  const value = Number(el.value);
  el.style.setProperty("--fill", `${max > min ? ((value - min) / (max - min)) * 100 : 0}%`);
}
{
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  Object.defineProperty(HTMLInputElement.prototype, "value", {
    ...desc,
    set(v) { desc.set.call(this, v); if (this.type === "range") paintRange(this); },
  });
  document.addEventListener("input", (event) => { if (event.target?.type === "range") paintRange(event.target); }, true);
  const paintAll = (root) => root.querySelectorAll?.('input[type="range"]').forEach(paintRange);
  paintAll(document);
  new MutationObserver((records) => {
    for (const r of records) for (const node of r.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches('input[type="range"]')) paintRange(node);
      else paintAll(node);
    }
  }).observe(document.body, { childList: true, subtree: true });
}

function hint(message, warn = false) {
  ui.hint.textContent = message;
  ui.hint.classList.toggle("is-warn", warn);
  // 浮在底下那排面板(控制列、編輯列、指板圖)的正上方。
  // 寫死一個高度的話,指板打開時會蓋住指板左邊,那裡正是弦名與空弦的位置。
  const tops = [...document.querySelectorAll(".transport, #edit-bar, #fretboard-wrap")]
    .filter((el) => !el.hidden && el.getClientRects().length > 0)
    .map((el) => el.getBoundingClientRect().top);
  if (tops.length) ui.hint.style.bottom = `${Math.round(window.innerHeight - Math.min(...tops) + 10)}px`;
  // 左右:貼在譜面那一塊的左下角(不蓋左邊音軌清單的 M、S 與音量),寬度跟著譜面
  const stage = one(".stage")?.getBoundingClientRect();
  if (stage?.width) {
    ui.hint.style.left = `${Math.round(stage.left + 16)}px`;
    ui.hint.style.maxWidth = `${Math.round(Math.max(220, Math.min(480, stage.width - 32)))}px`;
  }
  ui.hint.classList.add("is-on");
  clearTimeout(hint.timer);
  hint.timer = setTimeout(() => ui.hint.classList.remove("is-on"), 3200);
}

function clock(milliseconds) {
  const total = Math.max(0, Math.round(milliseconds / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const library = Array.isArray(window.SCORE_LIBRARY) ? window.SCORE_LIBRARY : [];
const bytesOf = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

// ── 節拍器的聲音 ────────────────────────────────────────────────
// alphaTab 的節拍器固定敲打擊音色的第 33 號(Metronome Click),寫在合成器的常數裡,沒有設定可以改。
// 合成器跑在背景執行緒,載的就是這頁裡的 alphaTab 原始碼,所以在交給它之前改兩個地方:
//   ① 那個常數所在的類別交出來(static 區塊),背景執行緒收到訊息就改「敲第幾號」
//   ② 載音源時,下面這幾種聲音都載進來(合成器原本只載譜上用得到的打擊樂器,沒載的敲下去沒聲音)
// 要改的那兩段找不到(alphaTab 改版)就不動原始碼,選單藏起來,節拍器照舊。
// 號碼是 General MIDI 打擊樂器的標準編號;內建與高音質兩份音源都有這幾個(逐一查過)。
const METRONOME_SOUNDS = [
  [33, "喀嗒聲"], [34, "節拍器鈴"], [76, "木魚（高）"], [77, "木魚（低）"], [31, "鼓棒互敲"],
  [37, "鼓邊"], [75, "響棒"], [56, "牛鈴"], [42, "腳踏鈸"],
];
const metronome = { key: 33, ok: false, workers: new Set() };
try {
  const saved = Number(localStorage.getItem("scorePlayerMetronomeSound"));
  if (METRONOME_SOUNDS.some(([k]) => k === saved)) metronome.key = saved;
} catch { /* 讀不到就用預設的喀嗒聲 */ }

// ── 預備拍幾小節 ──
// alphaTab 的預備拍固定數一小節(產預備拍的迴圈跑「一小節幾拍」次)。交給背景執行緒前改成「幾拍 × 幾小節」,
// 第幾拍照小節裡的位置算(每小節第一拍照樣是重音)。找不到那一段(alphaTab 改版)就不改,設定裡的選項藏起來。
const countIn = { bars: 1, ok: false };
try {
  const saved = Number(localStorage.getItem("scorePlayerCountInBars"));
  if (saved === 1 || saved === 2) countIn.bars = saved;
} catch { /* 讀不到就一小節 */ }
function patchCountIn(source) {
  // 迴圈裡宣告的變數名字可能跟「一小節幾拍」同名(壓縮過的程式常這樣),所以先在迴圈開頭另存一份 __cn
  const loop = /(generateCountInMidi\(\)\{[^]*?for\(let (\w+)=0)(;\2<)(\w+)(;\2\+\+\)\{const \w+=\w+\.newMetronomeEvent\(\w+\.synthData\.length,\w+,)\2(,)/;
  if (!loop.test(source)) return source;
  countIn.ok = true;
  return source.replace(loop, (m, head, i, cmp, n, mid, tail) => `${head},__cn=${n}${cmp}__cn*(globalThis.__scoreCountInBars||1)${mid}${i}%__cn${tail}`)
    + `\n;if(typeof WorkerGlobalScope!=="undefined")self.addEventListener("message",e=>{const d=e.data;`
    + `if(d&&d.cmd==="scorePlayer.countInBars")globalThis.__scoreCountInBars=d.bars});\n`;
}
function setCountInBars(bars) {
  if (!countIn.ok || (bars !== 1 && bars !== 2)) return false;
  countIn.bars = bars;
  for (const worker of metronome.workers) worker.postMessage({ cmd: "scorePlayer.countInBars", bars });
  for (const b of all("[data-countin-bars]")) b.classList.toggle("is-on", Number(b.dataset.countinBars) === bars);
  try { localStorage.setItem("scorePlayerCountInBars", String(bars)); } catch { /* 存不了就算了 */ }
  return true;
}

function patchMetronome(source) {
  const constant = "static MetronomeKey=33;";
  const loadKeys = /this\.percussionKeys\.add\((\w+)\.MetronomeKey\)/g;
  if (source.split(constant).length !== 2 || (source.match(loadKeys) ?? []).length !== 1) return source;
  metronome.ok = true;
  const keys = METRONOME_SOUNDS.map(([k]) => k).join(",");
  return source
    .replace(constant, `${constant}static{globalThis.__scoreSynthConstants=this}`)
    .replace(loadKeys, (m) => `(${m},[${keys}].forEach(k=>this.percussionKeys.add(k)))`)
    + `\n;if(typeof WorkerGlobalScope!=="undefined")self.addEventListener("message",e=>{const d=e.data;`
    + `if(d&&d.cmd==="scorePlayer.metronomeKey"&&globalThis.__scoreSynthConstants)globalThis.__scoreSynthConstants.MetronomeKey=d.key});\n`;
}

// 記下每一個背景執行緒,換聲音時才知道要通知誰。剛開出來的那一刻就先告訴它現在選的聲音
// (alphaTab 匯出聲音時會另外開一個,也要知道)。
if (!IS_FILE && window.Worker) {
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      metronome.workers.add(this);
      if (metronome.ok) this.postMessage({ cmd: "scorePlayer.metronomeKey", key: metronome.key });
      if (countIn.ok) this.postMessage({ cmd: "scorePlayer.countInBars", bars: countIn.bars });
    }
    postMessage(message, ...rest) {
      if (message?.cmd === "alphaTab.renderScore" && message.fontSizes instanceof Map) {
        message = { ...message, fontSizes: betterFontSizes(message.fontSizes) };
      }
      return super.postMessage(message, ...rest);
    }
  };
}

// ── 文字量寬度 ──────────────────────────────────────────────────
// 排譜在背景執行緒,那裡量不了字,alphaTab 先在這頁用 11px 量好每個字母的寬高,做成表送過去。
// 那張表有三個毛病,字會疊在一起:
//   ① 寬度存成整數時無條件捨去,粗體再用「乘 1.1」估 → 「Moderate」壓到後面的四分音符
//   ② 高度量的是字本身的墨水範圍,不是一行的高度 → 版權那幾行字上下疊在一起
//   ③ 只有 0~254 號字元,中文一律當成最後一個拉丁字母的寬度(大約半個字) → 中文的軌名、歌詞會壓到旁邊
// 送出去之前換成這裡重量的表:寬度取「一般、粗體換算回來」兩者的大值再進位,高度用一行的高度,
// 表尾多放一格中文字的寬度(alphaTab 查表時 254 號以後的字都查最後一格)。
const fontTables = new Map();
function betterFontTable(family) {
  if (fontTables.has(family)) return fontTables.get(family);
  let table = null;
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    const measure = (text, weight) => { ctx.font = `${weight} 11px ${family}`; return ctx.measureText(text); };
    const line = measure("Hg中", "normal");
    const lineHeight = Math.ceil((line.fontBoundingBoxAscent ?? 9) + (line.fontBoundingBoxDescent ?? 3)) || 13;
    // alphaTab 算寬度:表上的值 × 1.07,粗體或斜體再 × 1.1
    const entry = (text) => Math.min(255, Math.ceil(Math.max(measure(text, "normal").width / 1.07, measure(text, "bold").width / 1.177)));
    const widths = [];
    for (let code = 32; code < 255; code += 1) widths.push(entry(String.fromCharCode(code)));
    widths.push(entry("中"));
    table = { characterWidths: new Uint8Array(widths), characterHeights: new Uint8Array(widths.length).fill(Math.min(255, lineHeight)) };
  } catch { /* 量不了就用 alphaTab 自己的表 */ }
  fontTables.set(family, table);
  return table;
}
function betterFontSizes(sizes) {
  const out = new Map(sizes);
  for (const family of sizes.keys()) {
    const table = betterFontTable(family);
    if (table) out.set(family, table);
  }
  return out;
}

// ── 殘響 ────────────────────────────────────────────────────────
// alphaTab 的合成器不做殘響:音源裡寫的殘響量它不理,聲音很乾,像在棉被裡彈。
// 它把聲音交給瀏覽器播放時,是把自己的節點接到喇叭(destination)。這裡在「接到喇叭」那一步插一段:
// 原音照舊送出去,另外分一份經過殘響(ConvolverNode,用衰減的雜訊當房間聲)再送出去。
// 只攔 alphaTab 播放用的那兩種節點,試聽節拍器等其他聲音照舊。
// 開了殘響,最後再過一個限幅器(殘響加上去容易超過喇叭的上限,硬切會「啪啪」爆音)。
// 預設關:不加任何效果才是原本的聲音,要殘響自己開。關的時候原音直接送喇叭,跟沒有這一段一模一樣。
const REVERB_LEVELS = [["off", "關", 0], ["room", "小", 0.14], ["hall", "中", 0.24], ["big", "大", 0.38]];
const reverb = { level: "off", buses: new Map(), routed: 0 };
try {
  const saved = localStorage.getItem("scorePlayerReverb");
  if (REVERB_LEVELS.some(([k]) => k === saved)) reverb.level = saved;
} catch { /* 讀不到就用預設 */ }
const reverbWet = () => REVERB_LEVELS.find(([k]) => k === reverb.level)?.[2] ?? 0;

// 房間聲:左右各一段 2 秒、越來越小的雜訊(左右不一樣,聽起來才有空間感)
function roomImpulse(ctx, seconds = 2, decay = 3.2) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    const pre = Math.floor(ctx.sampleRate * 0.012);   // 12 毫秒後才開始反射
    for (let i = pre; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
  }
  return buffer;
}

function reverbBus(ctx) {
  if (reverb.buses.has(ctx)) return reverb.buses.get(ctx).input;
  const input = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const tone = ctx.createBiquadFilter();   // 殘響的高音收掉一些,聽起來比較溫暖,不會沙沙的
  tone.type = "lowpass";
  tone.frequency.value = 5500;
  const room = ctx.createConvolver();
  room.buffer = roomImpulse(ctx);
  const trim = ctx.createGain();
  trim.gain.value = 0.85;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.2;
  // 兩條路:關殘響時走 direct(原音直接到喇叭);開了走 dry + 殘響 → 限幅器
  const direct = ctx.createGain();
  NATIVE_CONNECT.call(input, direct);
  NATIVE_CONNECT.call(direct, ctx.destination);
  NATIVE_CONNECT.call(room, tone);
  NATIVE_CONNECT.call(tone, wet);
  NATIVE_CONNECT.call(dry, trim);
  NATIVE_CONNECT.call(wet, trim);
  NATIVE_CONNECT.call(trim, limiter);
  NATIVE_CONNECT.call(limiter, ctx.destination);
  const bus = { input, wet, dry, room, direct, linked: false };
  reverb.buses.set(ctx, bus);
  applyReverb(bus);
  return input;
}

// 關的時候連殘響那條路都不接,不在背景空算(手機比較省電)
function applyReverb(bus) {
  const on = reverbWet() > 0;
  if (on && !bus.linked) { NATIVE_CONNECT.call(bus.input, bus.dry); NATIVE_CONNECT.call(bus.input, bus.room); }
  if (!on && bus.linked) { bus.input.disconnect(bus.dry); bus.input.disconnect(bus.room); }
  bus.linked = on;
  bus.direct.gain.value = on ? 0 : 1;
  bus.wet.gain.value = reverbWet();
}

function setReverb(level) {
  if (!REVERB_LEVELS.some(([k]) => k === level)) return false;
  reverb.level = level;
  for (const bus of reverb.buses.values()) applyReverb(bus);
  for (const b of all("[data-reverb]")) b.classList.toggle("is-on", b.dataset.reverb === level);
  try { localStorage.setItem("scorePlayerReverb", level); } catch { /* 存不了就算了 */ }
  return true;
}

const NATIVE_CONNECT = AudioNode.prototype.connect;
if (typeof AudioNode !== "undefined") {
  const isSynthOutput = (node) => (typeof AudioWorkletNode !== "undefined" && node instanceof AudioWorkletNode)
    || (typeof ScriptProcessorNode !== "undefined" && node instanceof ScriptProcessorNode);
  AudioNode.prototype.connect = function connect(target, ...rest) {
    if (target instanceof AudioDestinationNode && isSynthOutput(this)) {
      try {
        const bus = reverbBus(this.context);
        reverb.routed += 1;
        return NATIVE_CONNECT.call(this, bus, ...rest);
      } catch { /* 做不出殘響就照原本直接接喇叭 */ }
    }
    return NATIVE_CONNECT.call(this, target, ...rest);
  };
}

// ── 啟動 alphaTab ────────────────────────────────────────────────
function createApi() {
  const source = patchCountIn(patchMetronome(document.getElementById("alphatab-src").textContent));
  (0, eval)(source);

  // 合成器在背景執行緒裡跑,它需要知道「去哪裡載 alphaTab」。
  // 這頁是單一檔案、旁邊沒有 .js 可以指,所以把原始碼包成一個網址給它。
  const scriptFile = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));

  const settings = {
    core: {
      scriptFile,
      useWorkers: !IS_FILE,
      // 記下每個音符畫在哪裡。編輯要靠它才點得到音符;不開的話 noteMouseDown 永遠不觸發。
      includeNoteBounds: true,
      smuflFontSources: new Map([
        [alphaTab.FontFileFormat.Woff2, `data:font/woff2;base64,${window.AT_ASSETS.font}`],
      ]),
    },
    // 譜表種類不靠整份譜一起套的 staveProfile,改成每一軌自己決定(見 applyStave)。
    // 譜的大小、一行幾小節照外觀設定(restoreLook 在建 alphaTab 之前就讀好了)
    display: { staveProfile: alphaTab.StaveProfile.Default, scale: state.zoom, barsPerRow: state.barsPerRow },
    // 軌名:只看一軌時不印(左側清單已經標明是哪一軌);疊好幾軌時每一行都印,才分得出哪行是哪軌。
    // 由每份譜的 stylesheet 決定(見 applyTrackNames),這裡不關掉。
    player: {
      // enablePlayer 在 1.6 之後已經作廢,要用 playerMode。
      playerMode: IS_FILE ? "disabled" : "enabledAutomatic",
      // 官方文件:JavaScript 版「player.soundFont 必須設成音源檔的網址」。
      // 事後才呼叫 loadSoundFont 會直接回 false,而且不報錯 —— 游標照跑,只是沒有聲音。
      soundFont: IS_FILE ? null : `data:application/octet-stream;base64,${window.AT_ASSETS.soundfont}`,
      enableCursor: true,
      enableAnimatedBeatCursor: true,
      // 正在響的那幾個音符也要跟著變色,不然只有一條線在跑,看不出彈到哪一個音
      enableElementHighlighting: true,
      enableUserInteraction: true,
      // 不用 alphaTab 的自動捲動。實測 scrollOffsetY 會捲過頭 ——
      // 播到第 23 小節時游標跑到可視區上方外 234 像素,人就看不到自己彈到哪了。
      // 改成下面的 followCursor() 自己跟,規則講得死。
      scrollMode: "off",
    },
  };

  const api = new alphaTab.AlphaTabApi(ui.surface, settings);
  state.api = api;
  window.at = api;

  api.error.on((error) => {
    // 換音源途中的錯(音源檔壞掉):交給 applySoundfont 處理,不是這份譜讀不了
    if (sf.loading) { sf.loading(false); return; }
    // 記住的「看哪幾軌」對不上這份譜(檔案換過、軌數變少)時 alphaTab 排版會出錯:忘掉那筆,改看第一軌再開一次
    const retry = state.lastLoad;
    state.lastLoad = null;
    if (retry?.indices && retry.key) {
      forgetTrackView(retry.key);
      state.loadingTracks = null;
      api.load(retry.buffer);
      return;
    }
    ui.overlay.hidden = false;
    ui.overlay.textContent = `讀不了這份譜：${error?.message ?? error}`;
  });

  api.scoreLoaded.on((score) => {
    applyStave(score);  // 排版前先把每一軌要畫哪幾種譜表定好
    applyTrackNames(score);
    state.barCount = score.masterBars.length;
    const newSong = state.loadedScore !== score;
    state.loadedScore = score;
    // 換了一首:畫面回到最上面(不然沿用上一首捲到的位置,第 1 小節在畫面外)
    if (newSong) {
      ui.surface.scrollTop = 0;
      // 換了一首:上一首按過的靜音、獨奏還留在合成器裡(同一個聲道就會沒聲音),全部清掉。
      // 同一首重畫(轉調、換吉他、換看哪幾軌)不清:合成器那邊也還靜音著,畫面要照實顯示
      state.muted.clear();
      state.soloed.clear();
      state.api.player?.resetChannelStates?.();
    }
    if (!newSong) renderTrackList(score);
    // 這份譜剛打開時的樂器與聲道,「音色還原」放回這個(編輯、換樂器都還是同一個 score 物件)
    if (state.origScore !== score) {
      state.origScore = score;
      state.origSound = score.tracks.map((t) => ({ program: t.playbackInfo.program, balance: t.playbackInfo.balance }));
    }
    // 曲目按鈕上本來寫檔名。檔案裡有真正的歌名,讀到就換掉。
    if (score.title) ui.songLabel.textContent = score.artist ? `${score.title} — ${score.artist}` : score.title;
    // 這一次是從曲目清單開的,記進「最近打開」。之後同一首重畫(換音色等)不再記。
    if (state.pendingKey) {
      state.songKey = state.pendingKey;
      state.pendingKey = null;
      window.scoreSongs?.remember(state.songKey);
    }
    if (newSong) syncSoundfont();   // 這首歌自己記的音源(見 wantedSoundfont)
    // 看哪幾軌:這首歌上次看的那幾軌(載入時就叫 alphaTab 排那幾軌,見 loadData);
    // 沒看過就看第一軌,跟 Guitar Pro 一樣。(一度改成預設全部疊起來,一行只塞得下 2 小節,比原本更難讀。)
    if (newSong) {
      const first = score.tracks[0]?.index ?? 0;
      const wanted = state.loadingTracks;
      state.loadingTracks = null;
      const valid = Boolean(wanted?.indices.length) && wanted.indices.every((i, n) => score.tracks[i]?.name === wanted.names[n]);
      state.shownTracks = new Set(valid ? wanted.indices : [first]);
      renderTrackList(score);
      // 記的那幾軌對不上(檔案換過、軌名改了):alphaTab 已經照記的編號在排,改回第一軌
      if (wanted && !valid) {
        globalThis.markRendering?.();
        state.api.renderTracks([score.tracks[first]]);
      }
    }
    showSongMeta(score);
  });

  // 「正在排譜」只在真的要等的時候才出來。切換音軌通常幾十毫秒就排好,
  // 一律蓋上去的話,畫面會整片閃一下黑。等超過 300 毫秒還沒排完才顯示。
  let renderingTimer = null;
  api.renderStarted.on(() => {
    clearTimeout(renderingTimer);
    renderingTimer = setTimeout(() => { ui.overlay.hidden = false; ui.overlay.textContent = "正在排譜…"; }, 300);
  });
  // 換看哪幾軌、加一軌之後,排版整個換了:排完時現在那一拍不在畫面上就捲過去
  api.postRenderFinished.on(() => {
    if (!state.followAfterRender) return;
    state.followAfterRender = false;
    requestAnimationFrame(() => { followAt = 0; followCursor(); });
  });
  api.renderFinished.on(() => {
    state.lastLoad = null;   // 排得出來:記住的「看哪幾軌」沒問題,不用重開
    state.renders += 1;
    clearTimeout(renderingTimer);
    ui.overlay.hidden = true;
    ui.app.dataset.appReady = "true";
    updateTempo();
  });

  // alphaTab 每次載入聲音,會在這個事件之後把畫面上那幾軌的音量設回「檔案音量 ÷ 16」(其他軌不動)。
  // 記下是哪幾軌,等它設完(queueMicrotask)再把使用者調過的音量套回去
  api.playerReady.on(() => {
    state.ready = true;
    state.midiShown = new Set((api.tracks ?? []).map((t) => t.index));
    restoreSoundfont();
    queueMicrotask(reapplyTrackVolumes);
  });
  api.midiLoaded.on(() => reapplyTrackVolumes());

  // 實測過:開循環的時候每繞回去一次也會觸發這個事件,不是只有整首播完才觸發。
  api.playerFinished.on(() => stepUpSpeed());

  // 左邊音軌清單:這一小節沒有音的軌變暗(見 paintIdleTracks)。播放中用正在響的那一拍所在的小節
  api.playedBeatChanged.on((beat) => {
    const index = beat?.voice?.bar?.masterBar?.index;
    if (Number.isInteger(index)) paintIdleTracks(index);
  });

  api.playerStateChanged.on((args) => {
    state.playing = args.state === 1;
    ui.play.innerHTML = icon(state.playing ? "pause" : "play");
    ui.play.setAttribute("aria-label", state.playing ? "暫停" : "播放");
  });

  api.playerPositionChanged.on((args) => {
    state.tick = args.currentTick;
    state.time = args.currentTime;
    state.endTime = Math.max(1, args.endTime);
    updateReadout();
    if (state.followPending) {
      // 跳過去之後:alphaTab 是在同一個事件裡才把游標移過去,馬上量會量到舊位置。等它移完再捲,兩次保險
      state.followPending = false;
      setTimeout(() => followCursor(true), 60);
      setTimeout(() => followCursor(true), 260);
    } else followCursor();
  });

  // 點譜面就跳到那裡;按住拖過一段就是「選這幾小節」。
  // alphaTab 內建的拖曳選取會自己處理範圍,這裡只補「單擊 = 跳過去」那一半。
  let pressedBeat = null;
  api.beatMouseDown.on((beat) => { pressedBeat = beat; });
  api.beatMouseUp.on((beat) => {
    const sameBeat = pressedBeat && beat && beat === pressedBeat;
    if (sameBeat) {
      state.api.tickPosition = beat.absolutePlaybackStart;
      state.lastClickBar = barAtTick(beat.absolutePlaybackStart);
    }
    pressedBeat = null;
  });

  api.playbackRangeChanged.on((args) => {
    const range = args.playbackRange;
    showRange(Boolean(range));
    if (!range) {
      ui.loop.classList.remove("is-on");
      return;
    }
    const from = barAtTick(range.startTick);
    const to = barAtTick(range.endTick);
    if (state.api.isLooping) {
      jumpIntoRange(range);
      hint(`改成重複第 ${from} 到 ${to} 小節`);
    } else {
      hint(`已選第 ${from} 到 ${to} 小節，按「循環」重複練這一段。不要了按 Esc`);
    }
  });

  return api;
}

// 歌名旁邊那一行:幾軌、幾小節。歌手已經寫在歌名按鈕上,不再寫一次;專輯放在滑鼠停著時的說明
function showSongMeta(score) {
  ui.songMeta.textContent = `${score.tracks.length} 軌 · ${score.masterBars.length} 小節`;
  ui.songMeta.title = [score.title, score.artist, score.album, score.subTitle].filter(Boolean).join(" · ");
}
window.scoreShowSongMeta = showSongMeta;

// ── 左邊音軌清單:這一小節沒有音的軌變暗 ──
// 每一軌名字前面一顆小燈:現在這一小節這一軌有音就亮綠燈,沒有音(休息、前奏還沒進來)就是灰燈。
// 整張不變暗:變暗看起來像被關掉、靜音了,其實只是這幾小節沒有音。
// 播放中看正在響的那一拍在哪一小節(有反覆記號時播放刻度跟小節對不上,拍不會錯);停著看播放位置在哪一小節。
// 譜面不變色(只動左邊清單)。
const soundCache = { score: null, renders: -1, map: [] };
function soundingBars() {
  const score = state.api?.score;
  if (!score) return [];
  if (soundCache.score === score && soundCache.renders === state.renders) return soundCache.map;
  soundCache.map = score.tracks.map((t) => score.masterBars.map((mb, i) => t.staves.some((st) =>
    st.bars[i]?.voices.some((v) => v.beats.some((b) => b.notes.length > 0)))));
  Object.assign(soundCache, { score, renders: state.renders });
  return soundCache.map;
}
function paintIdleTracks(barIndex = state.idleBar) {
  state.idleBar = barIndex;
  const map = soundingBars();
  for (const item of all(".track")) {
    const bars = map[Number(item.dataset.index)];
    const sounding = Boolean(bars) && Number.isInteger(barIndex) && Boolean(bars[barIndex]);
    item.classList.toggle("is-sounding", sounding);
    const led = item.querySelector(".track-led");
    if (led) led.title = sounding ? "這一小節有音" : "這一小節沒有音";
  }
}

// ── 小節與位置 ──────────────────────────────────────────────────
function masterBars() {
  return state.api?.score?.masterBars ?? [];
}

function barAtTick(tick) {
  const bars = masterBars();
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    if (tick >= bars[index].start) return index + 1;
  }
  return 1;
}

function seekToBar(number) {
  const bars = masterBars();
  const target = bars[Math.max(0, Math.min(bars.length - 1, number - 1))];
  if (!target) return;
  state.followPending = true;   // 跳過去之後畫面要跟著帶過去(位置事件來了才捲,見 playerPositionChanged)
  state.api.tickPosition = target.start;
}

// 讓正在彈的那一行留在畫面上方,不要讓游標跑出去。
// 只在游標真的跑掉時才捲,不然每一拍都動會看得很暈。
const FOLLOW_TOP = 0.22;      // 捲完之後游標停在可視區上方 22% 的位置
const FOLLOW_BOTTOM = 0.62;   // 游標低於 62% 就該捲了
let followAt = 0;

function followCursor(force = false) {
  if (!force && !state.follow && state.playing) return;   // 外觀設成「播放時畫面不動」
  const now = performance.now();
  if (!force && now - followAt < 250) return;   // 讀座標會觸發重排,不要每一拍都算
  followAt = now;

  const cursor = ui.surface.querySelector(".at-cursor-beat");
  if (!cursor) return;
  const area = ui.surface.getBoundingClientRect();
  const box = cursor.getBoundingClientRect();
  if (!box.height) return;

  const y = box.top - area.top;
  const tooHigh = y < 0;
  const tooLow = y > area.height * FOLLOW_BOTTOM;
  if (!force && !tooHigh && !tooLow) return;

  const target = area.height * FOLLOW_TOP;
  const top = Math.max(0, ui.surface.scrollTop + (y - target));
  ui.surface.scrollTo({ top, behavior: force ? "auto" : "smooth" });
}

function updateReadout() {
  state.bar = barAtTick(state.tick);
  if (!state.playing && state.bar - 1 !== state.idleBar) paintIdleTracks(state.bar - 1);
  ui.bar.textContent = `${state.bar} / ${state.barCount}`;
  ui.time.textContent = `${clock(state.time)} / ${clock(state.endTime)}`;
  if (!state.seeking) ui.progress.value = String(Math.round((state.time / state.endTime) * 1000));
  updateTempo();
}

// 顯示「現在實際上是幾拍」:原譜速度乘上使用者拉的百分比。
// 慢速練習時要顯示的是 82,不是 165。
// 這一小節的速度:譜上最後一個寫在這一小節(含)之前的速度記號。整首只寫一次的譜就是開頭那個
function tempoAtBar(bar) {
  const score = state.api?.score;
  if (!score) return 0;
  const key = `${bar}:${state.renders}`;
  if (tempoAtBar.key === key) return tempoAtBar.value;
  let tempo = score.tempo;
  const bars = score.masterBars;
  for (let i = 0; i < Math.min(bar, bars.length); i += 1) {
    for (const a of bars[i].tempoAutomations ?? []) tempo = a.value;
  }
  tempoAtBar.key = key;
  tempoAtBar.value = Math.round(tempo);
  return tempoAtBar.value;
}

function updateTempo() {
  if (ui.speedBpm && document.activeElement !== ui.speedBpm && state.api) paintSpeed();
  const base = tempoAtBar(state.bar);
  const speed = state.api?.playbackSpeed ?? 1;
  const now = Math.round(base * speed);
  ui.tempo.textContent = speed === 1 ? `♩ = ${base}` : `♩ = ${now}（原曲 ${base}）`;
}

// ── 音軌清單:Guitar Pro 的左側面板 ──────────────────────────────
function renderTrackList(score) {
  ui.trackList.innerHTML = "";
  const pick = one("#track-pick");
  if (pick) {
    pick.innerHTML = score.tracks.map((t) => `<option value="${t.index}">${escapeHtml(t.name || `音軌 ${t.index + 1}`)}</option>`).join("")
      + (score.tracks.length > 1 ? '<option value="all">全部顯示</option>' : "");
    pick.hidden = score.tracks.length < 2;
  }
  for (const track of score.tracks) {
    const item = document.createElement("li");
    item.className = "track";
    item.dataset.index = String(track.index);

    // 不要用「有沒有調弦資料」判斷是不是打擊樂器 —— 鋼琴也沒有調弦,
    //    會被誤判成打擊(例如鋼琴軌)。
    const staff = track.staves?.[0];
    const strings = staff?.stringTuning?.tunings?.length ?? 0;
    const group = GM_GROUPS[Math.floor((track.playbackInfo?.program ?? 0) / 8)]?.[0] ?? "其他";
    const kind = staff?.isPercussion ? "打擊" : strings ? `${strings} 弦` : group;
    // 左邊色帶:吉他、貝斯、鼓、鍵盤與其他各一色(4、5 弦當貝斯)
    item.classList.add(staff?.isPercussion ? "kind-drums" : strings >= 6 ? "kind-guitar" : strings ? "kind-bass" : "kind-keys");
    const program = track.playbackInfo?.program;
    const sound = staff?.isPercussion ? "鼓組" : GM_GROUPS[Math.floor(program / 8)]?.[1][program % 8] ?? "";

    const name = document.createElement("div");
    name.className = "track-name";
    name.textContent = track.name || `音軌 ${track.index + 1}`;
    const led = document.createElement("span");   // 這一小節有音:綠燈;沒有音:灰燈(paintIdleTracks)
    led.className = "track-led";
    name.prepend(led);
    const sub = document.createElement("span");
    sub.className = "track-sub";
    sub.textContent = sound ? `${kind} · ${sound}` : kind;
    name.appendChild(sub);

    const mute = document.createElement("button");
    mute.className = "chip";
    mute.type = "button";
    mute.textContent = "M";
    mute.title = "靜音這一軌";

    const solo = document.createElement("button");
    solo.className = "chip";
    solo.type = "button";
    solo.textContent = "S";
    solo.title = "只聽這一軌";

    const levels = document.createElement("div");
    levels.className = "track-levels";
    levels.innerHTML = levelsHtml(track);
    item.append(name, mute, solo, levels);
    bindLevels(levels);
    ui.trackList.appendChild(item);

    // 點軌名 = 只看這一軌的譜(Guitar Pro 的 focus 模式);按住 Command/Ctrl/Shift 點 = 加看這一軌
    name.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) toggleShown(track);
      else showOnly(track);
    });
    mute.addEventListener("click", (event) => { event.stopPropagation(); toggleMute(track); });
    solo.addEventListener("click", (event) => { event.stopPropagation(); toggleSolo(track); });
  }
  paintTrackList();
  paintIdleTracks();
}

function paintTrackList() {
  // 窄畫面(左邊清單藏起來)時,頂部的音軌選單跟著顯示現在看的是哪一軌
  const pick = one("#track-pick");
  if (pick) pick.value = state.shownTracks.size === 1 ? String([...state.shownTracks][0]) : "all";
  for (const el of all("[data-mute]")) el.classList.toggle("is-mute", state.muted.has(Number(el.dataset.mute)));
  for (const el of all("[data-solo]")) el.classList.toggle("is-solo", state.soloed.has(Number(el.dataset.solo)));
  for (const item of all(".track")) {
    const index = Number(item.dataset.index);
    item.classList.toggle("is-shown", state.shownTracks.has(index));
    item.classList.toggle("is-muted", state.muted.has(index));
    item.querySelector(".chip:nth-of-type(1)")?.classList.toggle("is-mute", state.muted.has(index));
    item.querySelector(".chip:nth-of-type(2)")?.classList.toggle("is-solo", state.soloed.has(index));
  }
}

// 同時看好幾軌:按住 Command(Windows 是 Ctrl)或 Shift 再點軌名
const MOD_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "Command" : "Ctrl";

// 同一個提示只講第一次(記在瀏覽器)。每點一次就跳一次,看久了很煩
function firstTime(id) {
  try {
    const seen = JSON.parse(localStorage.getItem("scorePlayerSeenHints") ?? "[]");
    if (Array.isArray(seen) && seen.includes(id)) return false;
    localStorage.setItem("scorePlayerSeenHints", JSON.stringify([...(Array.isArray(seen) ? seen : []), id].slice(-50)));
  } catch { /* 存不了就每次都講 */ }
  return true;
}

function renderShown() {
  const tracks = state.api.score.tracks.filter((track) => state.shownTracks.has(track.index));
  globalThis.markRendering?.();  // 編輯器的排隊:這次排完之前,不做會動到小節數的編輯
  state.followAfterRender = true;
  state.api.renderTracks(tracks);
  paintTrackList();
  rememberTrackView();
}

function showOnly(track) {
  state.shownTracks = new Set([track.index]);
  renderShown();
  if (firstTime("showOnly")) hint(`只顯示「${track.name}」的譜。按住 ${MOD_KEY} 再點別軌，可以同時看好幾軌`);
}

// 加看一軌,或從同時看的幾軌裡拿掉一軌(至少留一軌)
function toggleShown(track) {
  const next = new Set(state.shownTracks);
  if (!next.has(track.index)) next.add(track.index);
  else if (next.size > 1) next.delete(track.index);
  else return;
  state.shownTracks = next;
  renderShown();
  hint(next.size > 1 ? `同時看 ${next.size} 軌，每一行左邊寫軌名` : `只顯示「${track.name}」的譜`);
}

function showAll() {
  const tracks = state.api.score.tracks;
  state.shownTracks = new Set(tracks.map((track) => track.index));
  renderShown();
  if (tracks.length > 3) hint(`${tracks.length} 軌疊在一起，一行只放得下兩三個小節。只想看其中幾軌，按住 ${MOD_KEY} 點軌名`);
}

// ── 軌名 ──
// 只看一軌時不印(左側清單已經標明是哪一軌);疊好幾軌時每一行都印,第一行寫全名、之後寫短名,橫著寫。
// 這是「怎麼看」,不是譜的內容:存檔時寫回檔案本來的設定(withFileStaves)。
const TRACK_NAME_KEYS = ["singleTrackTrackNamePolicy", "multiTrackTrackNamePolicy", "firstSystemTrackNameMode",
  "otherSystemsTrackNameMode", "firstSystemTrackNameOrientation", "otherSystemsTrackNameOrientation"];
const fileTrackNames = new WeakMap();
function applyTrackNames(score) {
  const sheet = score?.stylesheet;
  if (!sheet) return;
  if (!fileTrackNames.has(score)) fileTrackNames.set(score, Object.fromEntries(TRACK_NAME_KEYS.map((k) => [k, sheet[k]])));
  sheet.singleTrackTrackNamePolicy = alphaTab.model.TrackNamePolicy.Hidden;
  sheet.multiTrackTrackNamePolicy = alphaTab.model.TrackNamePolicy.AllSystems;
  sheet.firstSystemTrackNameMode = alphaTab.model.TrackNameMode.FullName;
  sheet.otherSystemsTrackNameMode = alphaTab.model.TrackNameMode.ShortName;
  sheet.firstSystemTrackNameOrientation = alphaTab.model.TrackNameOrientation.Horizontal;
  sheet.otherSystemsTrackNameOrientation = alphaTab.model.TrackNameOrientation.Horizontal;
}

// 窄畫面的音軌選單:選一軌就只看那一軌,選「全部顯示」就全部
one("#track-pick")?.addEventListener("change", (event) => {
  const value = event.target.value;
  if (value === "all") showAll();
  else if (state.api?.score?.tracks[Number(value)]) showOnly(state.api.score.tracks[Number(value)]);
});

function toggleMute(track) {
  const on = !state.muted.has(track.index);
  if (on) state.muted.add(track.index); else state.muted.delete(track.index);
  state.api.changeTrackMute([track], on);
  paintTrackList();
}

function toggleSolo(track) {
  const on = !state.soloed.has(track.index);
  if (on) state.soloed.add(track.index); else state.soloed.delete(track.index);
  state.api.changeTrackSolo([track], on);
  paintTrackList();
}

// ── 音軌欄的寬度:拖左欄右邊那條線調寬窄 ──────────────────────────
// 拖曳途中先把譜面的寬度釘住,只動左欄;放開才讓譜面照新寬度重排一次。
// 不釘的話,alphaTab 每看到一次寬度變化就重排整份譜,拖一下要排幾十次。
const TRACKS_WIDTH = { base: 232, min: 200, max: 560, step: 16, key: "scorePlayerTracksWidth" };
const tracksPanel = one(".tracks");
const tracksResizer = one("#tracks-resizer");

// 上限跟著視窗走:最多 560px,也不超過視窗的 45%(跟 CSS 的 clamp 同一個數字)
function tracksWidthLimit() {
  return Math.max(TRACKS_WIDTH.min, Math.min(TRACKS_WIDTH.max, Math.floor(window.innerWidth * 0.45)));
}
function tracksWidth() { return Math.round(tracksPanel.getBoundingClientRect().width); }

function setTracksWidth(px, { save = true } = {}) {
  const width = Math.round(Math.max(TRACKS_WIDTH.min, Math.min(tracksWidthLimit(), px)));
  one(".body").style.setProperty("--tracks-width", `${width}px`);
  tracksResizer.setAttribute("aria-valuenow", String(width));
  tracksResizer.setAttribute("aria-valuemin", String(TRACKS_WIDTH.min));
  tracksResizer.setAttribute("aria-valuemax", String(tracksWidthLimit()));
  if (save) {
    try {
      if (width === TRACKS_WIDTH.base) localStorage.removeItem(TRACKS_WIDTH.key);
      else localStorage.setItem(TRACKS_WIDTH.key, String(width));
    } catch { /* 存不了就算了,這次照樣能用 */ }
  }
  return width;
}

// 釘住或放開譜面的寬度。放開時寬度真的變了,alphaTab 自己會重排一次
function holdScoreWidth(on) {
  ui.surface.style.width = on ? `${ui.surface.getBoundingClientRect().width}px` : "";
}

tracksResizer.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  tracksResizer.setPointerCapture(event.pointerId);
  const startX = event.clientX;
  const startWidth = tracksWidth();
  holdScoreWidth(true);
  document.body.classList.add("is-resizing");
  const move = (e) => setTracksWidth(startWidth + e.clientX - startX, { save: false });
  const end = () => {
    tracksResizer.removeEventListener("pointermove", move);
    tracksResizer.removeEventListener("pointerup", end);
    tracksResizer.removeEventListener("pointercancel", end);
    document.body.classList.remove("is-resizing");
    setTracksWidth(tracksWidth());
    holdScoreWidth(false);
  };
  tracksResizer.addEventListener("pointermove", move);
  tracksResizer.addEventListener("pointerup", end);
  tracksResizer.addEventListener("pointercancel", end);
});

tracksResizer.addEventListener("dblclick", () => setTracksWidth(TRACKS_WIDTH.base));

// 鍵盤:焦點在那條線上時左右鍵調寬窄。按住不放會連發,停手 300 毫秒後才重排譜
let tracksKeyTimer = null;
tracksResizer.addEventListener("keydown", (event) => {
  const now = tracksWidth();
  const target = { ArrowLeft: now - TRACKS_WIDTH.step, ArrowRight: now + TRACKS_WIDTH.step,
                   Home: TRACKS_WIDTH.min, End: tracksWidthLimit() }[event.key];
  if (target === undefined) return;
  // 不讓左右鍵再傳到外層去換小節
  event.preventDefault();
  event.stopPropagation();
  if (!tracksKeyTimer) holdScoreWidth(true);
  clearTimeout(tracksKeyTimer);
  setTracksWidth(target);
  tracksKeyTimer = setTimeout(() => { tracksKeyTimer = null; holdScoreWidth(false); }, 300);
});

// 上次調過的寬度
(() => {
  let saved = NaN;
  try { saved = Number(localStorage.getItem(TRACKS_WIDTH.key)); } catch { /* 讀不到就用原本寬度 */ }
  setTracksWidth(saved > 0 ? saved : TRACKS_WIDTH.base, { save: false });
})();

// 開著的按鈕(is-on)同步寫 aria-pressed:讀螢幕的軟體才知道一排按鈕裡哪一顆是選中的
{
  const PRESSABLE = ".seg, .toggle";
  const syncPressed = (el) => el.setAttribute("aria-pressed", el.classList.contains("is-on") ? "true" : "false");
  for (const el of all(PRESSABLE)) syncPressed(el);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes" && r.target.matches?.(PRESSABLE)) syncPressed(r.target);
      for (const node of r.addedNodes ?? []) {
        if (node.nodeType !== 1) continue;
        if (node.matches(PRESSABLE)) syncPressed(node);
        for (const el of node.querySelectorAll(PRESSABLE)) syncPressed(el);
      }
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}

// ── 載入曲目 ────────────────────────────────────────────────────
// 曲目清單(按左上角的歌名跳出來)在 songlist.js。這裡只管「把一首譜載進來」。

// gp3/gp4/gp5 是 2007 年以前的格式,裡面的文字是用 Windows-1252 存的,不是 UTF-8。
// 用 UTF-8 去讀,「Percusión」會變成「Percusi◆n」—— 不會報錯,只是字壞掉。
// gpx(GP6)、gp(GP7)、MusicXML 則是 UTF-8。
function encodingFor(filename) {
  return /\.(gp3|gp4|gp5)$/i.test(filename) ? "windows-1252" : "utf-8";
}

function loadData(buffer, filename, encoding = null) {
  loadSeq += 1;   // 開檔案、空白譜也算新的一首:還在讀的網路譜讀完就不換過去
  state.api.settings.importer.encoding = encoding ?? encodingFor(filename);
  state.api.updateSettings();
  // 這首上次看的是哪幾軌:載入時就叫 alphaTab 排那幾軌,不用先排第一軌再重排一次
  state.loadingTracks = trackViewFor(state.pendingKey);
  state.lastLoad = { buffer, key: state.pendingKey, indices: state.loadingTracks?.indices ?? null };
  state.api.load(buffer, state.loadingTracks?.indices);
}

// ── 每首歌看哪幾軌(記在這台電腦的瀏覽器)──────────────────────────
// key 跟「最近打開」同一套(b: 內建、n: 譜庫、f: 我的資料夾)。連軌名一起記:檔案換過、軌的順序變了就不套用。
const TRACK_VIEW = { key: "scorePlayerTrackView", max: 300 };
function trackViews() {
  try {
    const data = JSON.parse(localStorage.getItem(TRACK_VIEW.key) ?? "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
function trackViewFor(key) {
  const view = key ? trackViews()[key] : null;
  if (!view || !Array.isArray(view.indices) || !Array.isArray(view.names) || view.indices.length !== view.names.length) return null;
  if (!view.indices.every((i) => Number.isInteger(i) && i >= 0)) return null;
  return view;
}
function forgetTrackView(key) {
  const views = trackViews();
  if (!(key in views)) return;
  delete views[key];
  try { localStorage.setItem(TRACK_VIEW.key, JSON.stringify(views)); } catch { /* 沒關係 */ }
}
function rememberTrackView() {
  const score = state.api?.score;
  if (!state.songKey || !score) return;
  const indices = [...state.shownTracks].filter((i) => score.tracks[i]).sort((a, b) => a - b);
  const views = trackViews();
  delete views[state.songKey];   // 重新放到最後面 = 最近用的
  const first = score.tracks[0]?.index ?? 0;
  if (!(indices.length === 1 && indices[0] === first)) views[state.songKey] = { indices, names: indices.map((i) => score.tracks[i].name) };
  const keys = Object.keys(views);
  for (const old of keys.slice(0, Math.max(0, keys.length - TRACK_VIEW.max))) delete views[old];
  try { localStorage.setItem(TRACK_VIEW.key, JSON.stringify(views)); } catch { /* 存不了就算了,這次照樣能用 */ }
}

// 換歌:音色、音量、練習模式、移調都是跟著某一首譜的,換歌就回預設。
function resetForNewSong(label) {
  ui.songLabel.textContent = label;
  ui.overlay.hidden = false;
  ui.overlay.textContent = `正在載入《${label}》…`;
  ui.app.dataset.appReady = "false";
  state.instruments.clear();
  state.trackVolumes.clear();
  state.trainer = false;
  state.trainerRound = 0;
  paintTrainer();
  state.transpose = 0;
  ui.transpose.value = "0";
  ui.transpose.classList.remove("is-on");
}

// 每次開一首就加一。網路或資料夾的譜要等讀檔:等的途中又點了別首,讀完時號碼對不上就不換過去,
// 不然慢的那首會晚到、把後來點的那首蓋掉
let loadSeq = 0;

// 播放器裡內建的第 index 首
function loadSong(index) {
  const song = library[index];
  if (!song) return;
  state.songIndex = index;
  resetForNewSong(song.title);
  state.pendingKey = `b:${song.file}`;
  loadData(bytesOf(song.data).buffer, song.file);
}

// 同一個網站上的一份譜(曲目清單的「我的譜庫」)。讀不到回 false,畫面上寫原因。
// 先把檔案拿到手才換歌:讀不到時歌名與譜都留在原本那首,只在底下提示原因(不把錯誤印在譜上)
async function loadRemote({ key, url, name, enc, label }) {
  const seq = ++loadSeq;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`伺服器回 ${response.status}`);
    const buffer = await response.arrayBuffer();
    if (seq !== loadSeq) return { ok: true, stale: true };
    resetForNewSong(label || name);
    state.pendingKey = key;
    loadData(buffer, name, ENCODINGS.includes(enc) ? enc : null);
    return { ok: true };
  } catch (error) {
    hint(`《${label || name}》讀不到：${error?.message ?? error}`, true);
    return { ok: false, err: String(error?.message ?? error) };
  }
}

// 使用者電腦裡的一份譜(曲目清單「我的資料夾」,folders.js 負責找到檔案)。讀不到回 false,畫面上寫原因。
async function loadLocal({ key, getFile, label }) {
  const seq = ++loadSeq;
  try {
    const file = await getFile();
    const buffer = await file.arrayBuffer();
    if (seq !== loadSeq) return { ok: true, stale: true };
    resetForNewSong(label);
    state.pendingKey = key;
    loadData(buffer, file.name);
    return { ok: true };
  } catch (error) {
    hint(`《${label}》讀不到：${error?.message ?? error}`, true);
    return { ok: false, err: String(error?.message ?? error) };
  }
}

// ── 畫面上的按鈕接到 alphaTab ───────────────────────────────────

// editor.js 比這支晚載入,所以用的時候才去拿,不要在檔案開頭就抓。
function askBeforeLosingEdits(what) {
  return window.scoreEditorGuard?.confirmDiscardEdits(what) ?? true;
}
ui.trackAll.addEventListener("click", showAll);

ui.play.addEventListener("click", () => {
  state.toggledAt = performance.now();
  if (!state.canPlay) {
    hint("直接雙擊開的檔案不能播放。要用 http:// 開頭的網址開，才聽得到", true);
    return;
  }
  state.api.playPause();
});
ui.stop.addEventListener("click", () => { state.toggledAt = performance.now(); state.followPending = true; state.api.stop(); });
ui.toStart.addEventListener("click", () => seekToBar(1));
ui.prevBar.addEventListener("click", () => seekToBar(state.bar - 1));
ui.nextBar.addEventListener("click", () => seekToBar(state.bar + 1));

ui.loop.addEventListener("click", () => {
  const on = !state.api.isLooping;
  state.api.isLooping = on;
  ui.loop.classList.toggle("is-on", on);
  if (!on) return;

  const range = state.api.playbackRange;
  if (!range) {
    hint("整首會重複播。想只練一段，先在譜上按住拖曳選起來");
    return;
  }
  // 播放位置如果不在選取範圍裡,按播放會從原本的位置開始 ——
  // 人會以為循環壞了。所以開循環的當下就把位置移到那一段的開頭。
  jumpIntoRange(range);
  hint(`會重複第 ${barAtTick(range.startTick)} 到 ${barAtTick(range.endTick)} 小節`);
});

// 有選一段時:控制列出現「取消選取」;譜上「現在這一小節」改成框線,不跟藍色的選取疊成灰綠色
function showRange(on) {
  one("#clear-range").hidden = !on;
  ui.surface.classList.toggle("has-range", on);
}

// alphaTab 的 clearPlaybackRangeHighlight 只擦掉畫面,記著的起點終點沒清:下一次重畫(轉調、換軌、換顯示方式)
// 會把已經取消的藍色選取畫回來。把記著的起點終點改成同一拍(同一拍 alphaTab 不畫),重畫時就不會再出現
function forgetSelection() {
  state.api.clearPlaybackRangeHighlight?.();
  const beat = (state.api.tracks?.[0] ?? state.api.score?.tracks[0])?.staves[0]?.bars[0]?.voices[0]?.beats[0];
  if (beat) state.api.highlightPlaybackRange?.(beat, beat);
}

function clearRange() {
  if (!state.api?.playbackRange) return;
  if (state.api.isLooping) {
    state.api.isLooping = false;
    ui.loop.classList.remove("is-on");
  }
  state.api.playbackRange = null;
  forgetSelection();
  showRange(false);
  hint("取消選取了，播放會一路播下去");
}
one("#clear-range").addEventListener("click", clearRange);

function jumpIntoRange(range) {
  if (!range) return;
  if (state.tick < range.startTick || state.tick >= range.endTick) {
    state.api.tickPosition = range.startTick;
    requestAnimationFrame(() => followCursor(true));
  }
}

// ── 速度訓練器 ────────────────────────────────────────────────
// 練不熟的段落:框一段、開循環、把速度拉慢、開漸快。
// 每重複一輪自動加快 5%,回到原速就停下來。Guitar Pro 的 speed trainer 就是這個。
const TRAINER_STEP = 5;   // 每一輪加幾 %

function paintTrainer() {
  ui.trainer.classList.toggle("is-on", state.trainer);
  const showing = state.trainer && state.trainerRound > 0;
  ui.trainerRound.hidden = !showing;
  if (showing) ui.trainerRound.textContent = `第 ${state.trainerRound} 輪`;
}

function stepUpSpeed() {
  if (!state.trainer) return;
  const now = Math.round(state.api.playbackSpeed * 100);
  if (now >= 100) {
    state.trainer = false;
    state.trainerRound = 0;
    paintTrainer();
    hint("已經回到原速，自動加速關掉了");
    return;
  }
  const next = Math.min(100, now + TRAINER_STEP);
  state.trainerRound += 1;
  setSpeed(next / 100, { keepRound: true });
  paintTrainer();
}

// ── 速度:直接寫每分鐘幾拍 ──
// 練習時是定一個速度(例如 ♩ = 120),不是定百分比。原速用這一小節的速度記號;
// 譜中途換速度時,整首照同一個比例放慢加快。範圍原速的 25%~800%(引擎上限 8 倍)。
const SPEED_MIN = 0.25;
const SPEED_MAX = 8;
function baseTempo() { return tempoAtBar(state.bar) || state.api?.score?.tempo || 120; }
function paintSpeed() {
  const base = baseTempo();
  const speed = state.api?.playbackSpeed ?? 1;
  if (document.activeElement !== ui.speedBpm) ui.speedBpm.value = String(Math.round(base * speed));
  ui.speedBpm.min = String(Math.max(1, Math.round(base * SPEED_MIN)));
  ui.speedBpm.max = String(Math.round(base * SPEED_MAX));
  ui.speedLabel.textContent = `原速 ${Math.round(base)}`;
  ui.speedBpm.classList.toggle("is-slow", speed < 1);
}
function setSpeed(ratio, { keepRound = false } = {}) {
  const r = Math.max(SPEED_MIN, Math.min(SPEED_MAX, Number(ratio) || 1));
  state.api.playbackSpeed = r;
  updateTempo();
  paintSpeed();
  if (!keepRound) {
    state.trainerRound = 0;   // 手動調整速度時,輪數重新計算
    paintTrainer();
  }
}
function setSpeedBpm(bpm) {
  const value = Number(bpm);
  if (!Number.isFinite(value) || value <= 0) { paintSpeed(); return; }
  setSpeed(value / baseTempo());
}
ui.speedBpm.addEventListener("change", () => setSpeedBpm(ui.speedBpm.value));
ui.speedBpm.addEventListener("keydown", (event) => { if (event.key === "Enter") { setSpeedBpm(ui.speedBpm.value); ui.speedBpm.blur(); } });
one("#speed-down").addEventListener("click", () => setSpeedBpm(Math.round(baseTempo() * state.api.playbackSpeed) - 1));
one("#speed-up").addEventListener("click", () => setSpeedBpm(Math.round(baseTempo() * state.api.playbackSpeed) + 1));

ui.trainer.addEventListener("click", () => {
  state.trainer = !state.trainer;
  state.trainerRound = 0;
  if (state.trainer) {
    state.trainerFrom = Math.round((state.api.playbackSpeed ?? 1) * 100);
    if (state.trainerFrom >= 100) {
      hint("先把速度拉慢，自動加速才有東西可以加", true);
    } else if (!state.api.isLooping) {
      hint(`從 ${state.trainerFrom}% 開始，每播完一次加 ${TRAINER_STEP}%。配循環用最好`);
    } else {
      hint(`從 ${state.trainerFrom}% 開始，每重複一輪加 ${TRAINER_STEP}%，到原速停`);
    }
  }
  paintTrainer();
});

ui.metronome.addEventListener("click", () => {
  const on = state.api.metronomeVolume === 0;
  state.api.metronomeVolume = on ? 1 : 0;
  ui.metronome.classList.toggle("is-on", on);
});

ui.countin.addEventListener("click", () => {
  const on = state.api.countInVolume === 0;
  state.api.countInVolume = on ? 1 : 0;
  ui.countin.classList.toggle("is-on", on);
});


ui.progress.addEventListener("pointerdown", () => { state.seeking = true; });
ui.progress.addEventListener("change", () => {
  state.seeking = false;
  state.followPending = true;
  state.api.timePosition = (Number(ui.progress.value) / 1000) * state.endTime;
});

// ── 顯示方式:五線譜＋TAB 譜 / 只看 TAB 譜 / 只看五線譜 ──
// 不用 alphaTab 的 staveProfile:它整份譜一起套,某一軌套完一條譜表都不剩時
// (鋼琴、薩克斯風沒有 TAB 譜;檔案裡設成只畫 TAB 的軌沒有五線譜),排版會在背景丟錯,
// 畫面停在「正在排譜」。官方也建議改用每一軌 Staff 自己的開關,這裡照那樣做:
// 畫不出 TAB 譜的軌,在「只看 TAB 譜」時照舊畫五線譜,跟 Guitar Pro 一樣。
const fileStaves = new WeakMap();   // 檔案本來的設定,存檔時要還原成這個

function fileStaveFlags(staff) {
  if (!fileStaves.has(staff)) {
    fileStaves.set(staff, {
      std: staff.showStandardNotation, tab: staff.showTablature,
      slash: staff.showSlash, numbered: staff.showNumbered,
    });
  }
  return fileStaves.get(staff);
}

function canShowTab(staff) {
  return !staff.isPercussion && (staff.tuning?.length ?? 0) > 0;
}

function setStaveFlags(staff, flags) {
  staff.showStandardNotation = flags.std;
  staff.showTablature = flags.tab;
  staff.showSlash = flags.slash;
  staff.showNumbered = flags.numbered;
}

function applyStave(score = state.api?.score) {
  if (!score) return;
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      let flags = fileStaveFlags(staff);
      if (state.stave === "Tab" && canShowTab(staff)) flags = { std: false, tab: true, slash: false, numbered: false };
      else if (state.stave === "Score") flags = { std: true, tab: false, slash: false, numbered: false };
      // 一條都不畫的軌會讓排版丟錯:至少留五線譜
      const drawsSomething = flags.std || flags.slash || flags.numbered || (flags.tab && canShowTab(staff));
      if (!drawsSomething) flags = { ...flags, std: true };
      setStaveFlags(staff, flags);
    }
  }
}

// 存檔時寫回檔案本來的譜表設定,不把「現在用什麼方式看」存進檔案
function withFileStaves(work) {
  const score = state.api?.score;
  if (!score) return work();
  for (const track of score.tracks) for (const staff of track.staves) setStaveFlags(staff, fileStaveFlags(staff));
  const names = fileTrackNames.get(score);
  if (names) Object.assign(score.stylesheet, names);
  try {
    return work();
  } finally {
    applyStave(score);
    applyTrackNames(score);
  }
}

function setStave(stave) {
  if (!["ScoreTab", "Tab", "Score"].includes(stave)) return;
  state.stave = stave;
  all("[data-stave]").forEach((button) => button.classList.toggle("is-on", button.dataset.stave === stave));
  applyStave();
  globalThis.markRendering?.();  // 編輯器的排隊:這次排完之前,不做會動到小節數的編輯
  state.api.render();
  if (stave === "Tab") {
    const shown = [...state.shownTracks].map((i) => state.api.score?.tracks[i]).filter(Boolean);
    const noTab = shown.filter((track) => !track.staves.some(canShowTab));
    if (noTab.length) hint(`「${noTab.map((t) => t.name).join("、")}」不是弦樂器，沒有 TAB 譜，照舊顯示五線譜`);
  }
}

for (const button of all("[data-stave]")) {
  button.addEventListener("click", () => setStave(button.dataset.stave));
}

// ── 列印 / 存 PDF ──
// alphaTab 內建的 print():它會另開一個乾淨的排版視窗,不是把整個介面印出來。
ui.printButton.addEventListener("click", () => {
  try {
    state.api.print();
    hint("列印視窗開了。要存 PDF 的話，在印表機那邊選「儲存為 PDF」");
  } catch (error) {
    hint(`列印開不起來：${error?.message ?? error}`, true);
  }
});

// ── 移調 ──
// 改的是「播出來的聲音」,譜上的音符不動 —— 練唱降 key、或想聽別的調時用。
// 這不是改樂譜。要真的改譜請用編輯模式。
ui.transpose.addEventListener("click", () => {});
ui.transpose.addEventListener("change", () => {
  const semitones = Number(ui.transpose.value);
  // 有 retune.js 時,移調連譜一起改(調號、和弦名、TAB 都跟著變);下面只改聲音的舊做法留給沒有它的時候
  if (window.scoreRetune) {
    window.scoreRetune.setSemitones(semitones);
    hint(semitones === 0 ? "回到原調" : `轉調 ${semitones > 0 ? "＋" : ""}${semitones} 個半音，譜跟聲音一起變`);
    return;
  }
  // 正確的方法叫 changeTrackTranspositionPitch,跟 changeTrackVolume 同一組。
  // 一度寫成 applyTranspositionPitches —— 那是合成器內部的方法,不在這個物件上,
  // 呼叫下去是「不是一個函式」,而移調就靜靜地沒發生。
  state.api.changeTrackTranspositionPitch(state.api.score.tracks, semitones);
  state.transpose = semitones;
  ui.transpose.classList.toggle("is-on", semitones !== 0);
  hint(semitones === 0 ? "回到原調" : `播出來的聲音移調 ${semitones > 0 ? "＋" : ""}${semitones} 個半音（譜沒有變）`);
});

// 說明的分頁比視窗長、還沒捲到底時,底部淡出(player.css 的 has-more),看得出底下還有
function markGuideMore() {
  for (const page of all(".guide-page")) {
    page.classList.toggle("has-more", !page.hidden && page.scrollTop + page.clientHeight < page.scrollHeight - 4);
  }
}
ui.help.addEventListener("click", () => { ui.guide.showModal(); requestAnimationFrame(markGuideMore); });
for (const page of all(".guide-page")) page.addEventListener("scroll", markGuideMore, { passive: true });

// 說明視窗的四個分頁
for (const tab of all("[data-guide]")) {
  tab.addEventListener("click", () => {
    all("[data-guide]").forEach((other) => other.classList.toggle("is-on", other === tab));
    all(".guide-page").forEach((page) => { page.hidden = page.dataset.page !== tab.dataset.guide; });
    requestAnimationFrame(markGuideMore);
  });
}

// 每個對話框右上角補一顆叉叉
for (const dialog of all("dialog")) {
  const close = document.createElement("button");
  close.className = "dlg-close";
  close.type = "button";
  close.innerHTML = icon("close");
  close.setAttribute("aria-label", "關閉");
  close.addEventListener("click", () => dialog.close());
  dialog.prepend(close);
}

// ── 用網址帶一份譜進來:score_player.html?src=<同一個網站上的樂譜網址> ──
// 讓別的網頁做到「點一下就用播放器開這份譜」。只收同一個網站的網址:
// 別的網站的檔案瀏覽器本來就不給讀,也不讓網址把播放器導去抓外面的東西。
function sourceFromAddress() {
  const raw = new URLSearchParams(location.search).get("src");
  if (!raw) return null;
  try {
    const url = new URL(raw, location.href);
    if (IS_FILE || url.origin !== location.origin) {
      hint("網址帶的譜不在同一個網站上，沒有開。可以在曲目清單按「開啟檔案」自己選", true);
      return null;
    }
    return url;
  } catch {
    hint("網址帶的譜看不懂，沒有開", true);
    return null;
  }
}

// 中文的 gp3/gp4/gp5 多半是 Big5 或 GBK 存的,光看檔名猜不出來;
// 帶網址的那一方如果知道,可以用 &enc= 指定。只收這幾種,其他的照檔名猜。
const ENCODINGS = ["utf-8", "windows-1252", "big5", "gbk", "gb18030", "shift_jis"];

async function loadFromAddress(url) {
  const name = decodeURIComponent(url.pathname.split("/").pop() || "");
  const asked = (new URLSearchParams(location.search).get("enc") || "").toLowerCase();
  const encoding = ENCODINGS.includes(asked) ? asked : null;
  ui.overlay.hidden = false;
  ui.overlay.textContent = `正在讀 ${name}…`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`伺服器回 ${response.status}`);
    const buffer = await response.arrayBuffer();
    ui.songLabel.textContent = name;
    // 從樂譜收藏頁點進來的譜庫檔案,一樣記進「最近打開」
    state.pendingKey = url.pathname.startsWith("/_tool/") ? `n:${url.pathname}` : null;
    state.songKey = null;
    loadData(buffer, name, encoding);
    hint(`已載入 ${name}`);
  } catch (error) {
    ui.overlay.textContent = `讀不了這個檔案：${error?.message ?? error}`;
  }
}

ui.file.addEventListener("change", async () => {
  const file = ui.file.files?.[0];
  if (!file) return;
  window.scoreSongs?.close();   // 「開啟檔案」在曲目清單裡,選好檔案就把清單收起來
  if (!askBeforeLosingEdits("開別的檔案")) {
    ui.file.value = "";
    return;
  }
  ui.overlay.hidden = false;
  ui.overlay.textContent = `正在讀 ${file.name}…`;
  try {
    const buffer = await file.arrayBuffer();
    ui.songLabel.textContent = file.name;
    state.pendingKey = null;   // 電腦裡的檔案下次開不回來,不記進最近打開
    state.songKey = null;
    loadData(buffer, file.name);
    hint(`已載入 ${file.name}`);
  } catch (error) {
    ui.overlay.textContent = `讀不了這個檔案：${error?.message ?? error}`;
  } finally {
    ui.file.value = "";
  }
});

// 空白鍵 = 播放／暫停,整個畫面都一樣(Guitar Pro 的習慣)。只有正在打字的欄位例外。
// 拉過速度條、選過曲目、開著說明視窗時也要能按:焦點停在那些控制項上,
// 瀏覽器預設會拿空白鍵去打開選單或按下那顆按鈕,所以在最外層先攔下來。
function isTextEntry(el) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && !["range", "checkbox", "radio", "button", "submit", "color", "file"].includes(el.type);
}
window.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.metaKey || event.ctrlKey || event.altKey || isTextEntry(event.target)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) ui.play.click();
}, true);
// 按鈕是在放開空白鍵時才被「按下」,放開這一下也要攔,不然焦點所在的按鈕會跟著被按
window.addEventListener("keyup", (event) => {
  if (event.code === "Space" && !isTextEntry(event.target)) event.preventDefault();
}, true);

document.addEventListener("keydown", (event) => {
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  // 開著任何一個視窗(說明、設定、五度圈)或曲目清單時,← → 不去動背後的播放位置
  if (typing || document.querySelector("dialog:modal") || one("#songs")?.open) return;
  // Esc:取消在譜上選的那一段(編輯模式裡 Esc 先取消選到的音,由 editor.js 處理)
  if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]") && state.api?.playbackRange) {
    event.preventDefault();
    clearRange();
    return;
  }
  if (event.code === "ArrowLeft") { event.preventDefault(); ui.prevBar.click(); }
  if (event.code === "ArrowRight") { event.preventDefault(); ui.nextBar.click(); }
});

// ── 音色 ──────────────────────────────────────────────────────
// General MIDI 標準的 128 種樂器,照標準每 8 個一組。編號是標準的,不要自己改號碼;中文名是這裡自己翻的。
const GM_GROUPS = [
  ["鋼琴", ["平台鋼琴", "明亮鋼琴", "電子平台鋼琴", "酒吧鋼琴", "電鋼琴 1", "電鋼琴 2", "大鍵琴", "古鋼琴"]],
  ["敲擊旋律", ["鋼片琴", "鐘琴", "音樂盒", "顫音琴", "馬林巴", "木琴", "管鐘", "揚琴"]],
  ["風琴", ["拉桿風琴", "打擊風琴", "搖滾風琴", "教堂風琴", "簧風琴", "手風琴", "口琴", "探戈手風琴"]],
  ["吉他", ["尼龍弦木吉他", "鋼弦木吉他", "爵士電吉他", "乾淨電吉他", "悶音電吉他", "破音電吉他", "失真電吉他", "吉他泛音"]],
  ["貝斯", ["木貝斯", "指彈電貝斯", "撥片電貝斯", "無格貝斯", "擊勾貝斯 1", "擊勾貝斯 2", "合成貝斯 1", "合成貝斯 2"]],
  ["弦樂", ["小提琴", "中提琴", "大提琴", "低音提琴", "震音弦樂", "撥弦", "豎琴", "定音鼓"]],
  ["合奏", ["弦樂合奏", "慢起弦樂", "合成弦樂 1", "合成弦樂 2", "合唱「啊」", "人聲「喔」", "合成人聲", "管弦齊奏"]],
  ["銅管", ["小號", "長號", "低音號", "弱音小號", "法國號", "銅管合奏", "合成銅管 1", "合成銅管 2"]],
  ["簧管", ["高音薩克斯風", "中音薩克斯風", "次中音薩克斯風", "上低音薩克斯風", "雙簧管", "英國管", "低音管", "單簧管"]],
  ["吹管", ["短笛", "長笛", "直笛", "排笛", "吹瓶", "尺八", "口哨", "陶笛"]],
  ["合成主奏", ["方波", "鋸齒波", "汽笛風琴", "合成吹管", "合成撥弦", "合成人聲主奏", "五度主奏", "貝斯加主奏"]],
  ["合成襯底", ["新世紀", "溫暖", "複音合成", "合唱襯底", "弓弦", "金屬", "光環", "掃頻"]],
  ["合成效果", ["雨聲", "電影音軌", "水晶", "大氣", "明亮", "魅影", "回聲", "科幻"]],
  ["民族樂器", ["西塔琴", "斑鳩琴", "三味線", "日本箏", "卡林巴", "風笛", "古提琴", "嗩吶"]],
  ["打擊", ["叮噹鈴", "阿哥哥鈴", "鋼鼓", "木魚", "太鼓", "旋律通鼓", "合成鼓", "反向鈸"]],
  ["音效", ["吉他摩擦聲", "呼吸聲", "海浪", "鳥鳴", "電話鈴", "直升機", "掌聲", "槍聲"]],
];
const INSTRUMENTS = GM_GROUPS.map(([label, names], group) => [label, names.map((name, i) => [group * 8 + i, name])]);

function instrumentOptions(current) {
  const groups = INSTRUMENTS.map(([label, items]) => {
    const options = items
      .map(([program, name]) => `<option value="${program}"${program === current ? " selected" : ""}>${name}</option>`)
      .join("");
    return `<optgroup label="${label}">${options}</optgroup>`;
  }).join("");
  return groups;
}

// ── 每一軌的音量與左右聲道 ──────────────────────────────────────
// 放在左邊音軌清單,跟 M S 一起,邊看譜邊調。畫面太窄、左邊清單藏起來時,音色視窗裡也有一份(同一套函式,兩邊同步)。
// 音量:alphaTab 的 changeTrackVolume 是「乘上去的倍數」,不是直接設音量,
//    所以倍數 = 想要的音量 ÷ 譜上原本的音量,滑桿與數字才會是真的音量。
function trackVolume(track) {
  return state.trackVolumes.get(track.index) ?? track.playbackInfo.volume;
}
// 換算要跟 alphaTab 的預設同一把尺:畫面上那幾軌預設是「檔案音量 ÷ 16」,其他軌是 1。
// 不同一把尺的話,畫面上的軌把滑桿往下拉一格反而變大聲
function applyTrackVolume(track) {
  const base = track.playbackInfo.volume || 16;
  const scale = state.midiShown?.has(track.index) ? 16 : base;
  state.api.changeTrackVolume([track], trackVolume(track) / scale);
}
function setTrackVolume(index, value) {
  const track = state.api?.score?.tracks[index];
  if (!track) return;
  state.trackVolumes.set(index, Math.max(0, Math.min(16, value)));
  applyTrackVolume(track);
  syncLevels(index);
}
// 載入聲音之後每一軌都套一次:調過的用調過的,沒調過的等於 alphaTab 的預設。
// 沒畫在畫面上的軌 alphaTab 不會重設,不套的話會留著上一首同一個聲道的音量
function reapplyTrackVolumes() {
  for (const track of state.api?.score?.tracks ?? []) applyTrackVolume(track);
}

function levelsHtml(track) {
  const volume = trackVolume(track);
  const balance = track.playbackInfo.balance;
  return `
    <label class="mix-level" title="音量">音量<span class="mix-side"></span>
      <input type="range" min="0" max="16" value="${volume}" data-volume="${track.index}"><span class="mix-side"></span>
      <output class="mix-value" data-volume-value="${track.index}">${volumeText(volume)}</output></label>
    <label class="mix-level" title="左右聲道：拉到左邊只從左喇叭出來">聲道
      <span class="mix-side">左</span><input type="range" min="0" max="16" value="${balance}" data-pan="${track.index}"><span class="mix-side">右</span>
      <output class="mix-value" data-pan-value="${track.index}">${panText(balance)}</output></label>`;
}

// 同一軌在左邊清單與音色視窗各有一組,一邊動了另一邊跟著動
function syncLevels(index, pan = null) {
  const track = state.api?.score?.tracks[index];
  if (!track) return;
  const volume = trackVolume(track);
  const balance = pan ?? track.playbackInfo.balance;
  for (const el of all(`input[data-volume="${index}"]`)) el.value = String(volume);
  for (const el of all(`[data-volume-value="${index}"]`)) el.textContent = volumeText(volume);
  for (const el of all(`input[data-pan="${index}"]`)) el.value = String(balance);
  for (const el of all(`[data-pan-value="${index}"]`)) el.textContent = panText(balance);
}

function bindLevels(container) {
  for (const slider of container.querySelectorAll("input[data-volume]")) {
    slider.addEventListener("input", () => setTrackVolume(Number(slider.dataset.volume), Number(slider.value)));
  }
  for (const slider of container.querySelectorAll("input[data-pan]")) {
    // 拉的時候數字就跟著變;放開才重新產生 MIDI(那一步比較重)
    slider.addEventListener("input", () => syncLevels(Number(slider.dataset.pan), Number(slider.value)));
    slider.addEventListener("change", () => setBalance(Number(slider.dataset.pan), Number(slider.value)));
  }
}

// 音量與左右聲道的數字。alphaTab 兩個都是 0~16:音量 16 = 100%;聲道 8 是中間,0 最左、16 最右。
function volumeText(volume) {
  return `${Math.round((volume / 16) * 100)}%`;
}
function panText(balance) {
  if (balance === 8) return "中間";
  return `${balance < 8 ? "左" : "右"} ${Math.round((Math.abs(balance - 8) / 8) * 100)}%`;
}

function openMixer() {
  const score = state.api?.score;
  if (!score) return;
  // alphaTab 啟動時才知道節拍器能不能換聲音,所以打開視窗時才決定要不要顯示
  for (const el of all("[data-metronome-sound]")) el.hidden = !metronome.ok;
  for (const el of all("[data-countin-setting]")) el.hidden = !countIn.ok;
  one("#metronome-sound").value = String(metronome.key);
  ui.mixerRows.innerHTML = "";
  for (const track of score.tracks) {
    const info = track.playbackInfo;
    const percussion = track.staves?.[0]?.isPercussion ?? false;
    const row = document.createElement("div");
    row.className = `mixer-row${percussion ? " is-percussion" : ""}`;
    const safeName = escapeHtml(track.name);
    row.innerHTML = `
      <div class="name" title="${safeName}">${safeName}</div>
      <select data-track="${track.index}" ${percussion ? "disabled" : ""}>
        ${percussion ? '<option>打擊組(固定)</option>' : instrumentOptions(info.program)}
      </select>
      <div class="mix-levels"><div class="mixer-ms"><button class="chip" type="button" data-mute="${track.index}" title="靜音這一軌">M</button><button class="chip" type="button" data-solo="${track.index}" title="只聽這一軌">S</button></div>${levelsHtml(track)}</div>`;
    ui.mixerRows.appendChild(row);
  }

  for (const select of ui.mixerRows.querySelectorAll("select[data-track]")) {
    select.addEventListener("change", () => setInstrument(Number(select.dataset.track), Number(select.value)));
  }
  bindLevels(ui.mixerRows);
  for (const b of ui.mixerRows.querySelectorAll("[data-mute]")) b.addEventListener("click", () => toggleMute(score.tracks[Number(b.dataset.mute)]));
  for (const b of ui.mixerRows.querySelectorAll("[data-solo]")) b.addEventListener("click", () => toggleSolo(score.tracks[Number(b.dataset.solo)]));
  paintTrackList();
  showSoundfontStatus(sf.status || (sf.kind === "hq" ? "用高音質音源" : "用內建的標準音源。高音質的第一次要下載約 32MB"));
  if (!ui.mixer.open) ui.mixer.showModal();
}

// ── 設定視窗:音色、外觀、指板、練習、我的吉他(不常用的都收在這裡,畫面上只留常用的)──
function showSettingsTab(tab) {
  for (const b of all("[data-settings-tab]")) b.classList.toggle("is-on", b.dataset.settingsTab === tab);
  for (const page of all("[data-settings-page]")) page.hidden = page.dataset.settingsPage !== tab;
  if (tab === "guitars") window.scoreRetune?.showEditor?.();
}
function openSettings(tab = "sound") {
  showSettingsTab(tab);
  openMixer();   // 每一軌的樂器清單每次打開都照現在這首重畫
}
for (const b of all("[data-settings-tab]")) b.addEventListener("click", () => showSettingsTab(b.dataset.settingsTab));

// ⛔ 只改 playbackInfo.program 聲音不會變:alphaTab 載入時在每一軌第一小節補了一個「換樂器」記號,
//    產 MIDI 時它排在後面,把新編號蓋回原本的。第一小節的換樂器記號要一起改(後面小節本來就有的換樂器照舊)。
function setProgram(track, program) {
  track.playbackInfo.program = program;
  for (const staff of track.staves) {
    for (const voice of staff.bars[0]?.voices ?? []) {
      for (const beat of voice.beats) {
        for (const a of beat.automations) if (a.type === alphaTab.model.AutomationType.Instrument) a.value = program;
      }
    }
  }
}

// 譜的內容改了(換樂器、改聲道、編輯音符、加音軌)要重新產生 MIDI。
// ⛔ alphaTab 只在換一份新的譜時自己產;同一份譜再 renderScore 只會重畫,播出來的還是改之前的音。
// 產完,alphaTab「哪個時間點是哪一拍」的對照也換新,游標才找得到新加的音軌與拍子。
function reloadMidi() {
  if (!state.api?.score || !state.canPlay) return;
  // 載入新的 MIDI 時合成器會停下來;原本在播就接著播。
  // 但「播放中」這個狀態是背景執行緒回報的,會慢一拍:剛按暫停就馬上改東西(例如移調),
  // 這裡還以為在播,一接著播就變成自己又開始播。剛按過播放/暫停的 0.6 秒內不接著播。
  const wasPlaying = state.playing && performance.now() - (state.toggledAt ?? 0) > 600;
  const at = state.api.tickPosition;
  state.api.loadMidiForScore();
  state.api.tickPosition = at;
  if (wasPlaying) state.api.play();
}
window.scoreReloadMidi = reloadMidi;

// 換樂器 = 改那一軌的 MIDI 樂器編號,然後重新產生一次 MIDI(譜面不用重畫)。
function setInstrument(trackIndex, program) {
  const track = state.api.score.tracks[trackIndex];
  if (!track) return;
  setProgram(track, program);
  state.instruments.set(trackIndex, program);
  reloadMidi();
  renderTrackList(state.api.score);   // 左邊清單的樂器名跟著換
  hint(`「${track.name}」換成新的音色了`);
}

// 左右聲道:0 最左、8 中間、16 最右(Guitar Pro 與 alphaTab 的 balance 都是這個範圍)。
// 跟換樂器一樣,改了要重新產生 MIDI 才聽得到;只重產 MIDI 就好,不必重新排譜。
function setBalance(trackIndex, balance) {
  const track = state.api.score.tracks[trackIndex];
  if (!track) return;
  track.playbackInfo.balance = Math.max(0, Math.min(16, balance));
  reloadMidi();
  syncLevels(trackIndex);
  hint(`「${track.name}」聲道：${panText(track.playbackInfo.balance)}`);
}

// ── 音源:標準(內建 1MB)/ 高音質(GeneralUser GS 約 32MB)──────────
// 高音質的檔放在播放器旁邊的 soundfonts/,不塞進這份 HTML:塞進來每次打開都要多載 32MB。
// 預設用內建的標準音源(原本的聲音)。在音色視窗按「高音質」才下載,
// 下載完存進瀏覽器的 IndexedDB,下次打開直接從那裡拿,不再下載。選了只記那一首(見 wantedSoundfont)。
// 為什麼是 GeneralUser GS:內建那份錄音只有 11 kHz;原本的 MuseScore General 有立體聲錄音,
// alphaTab 讀不了,碰到鋼琴的歌播到一半整首沒聲音。GeneralUser GS 全是單聲道,量過 9 首都正常。
// 不用 Cache Storage:它只在 https 與 localhost 能用,家裡的 http://100.x 網址拿不到。
const HQ_SOUNDFONT = {
  url: "soundfonts/GeneralUser-GS.sf2",
  bytes: 32319396,
  cacheKey: "GeneralUser-GS-2.0.3",
  oldKeys: ["MuseScore_General-0.2"],   // 換掉的舊音源,存的時候順手清掉,不要一直佔著瀏覽器的空間
};
const sf = { kind: "standard", busy: false, hqData: null, status: "", loading: null };

function soundfontDb() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("scorePlayer", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("soundfonts");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
async function soundfontCache(mode, value) {
  const db = await soundfontDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("soundfonts", mode === "get" ? "readonly" : "readwrite");
    const store = tx.objectStore("soundfonts");
    if (mode !== "get") for (const old of HQ_SOUNDFONT.oldKeys) store.delete(old);
    const req = mode === "get" ? store.get(HQ_SOUNDFONT.cacheKey)
      : mode === "delete" ? store.delete(HQ_SOUNDFONT.cacheKey) : store.put(value, HQ_SOUNDFONT.cacheKey);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

function showSoundfontStatus(text) {
  sf.status = text;
  const el = document.querySelector("#soundfont-status");
  if (el) el.textContent = text;
  for (const b of all("[data-soundfont]")) b.classList.toggle("is-on", b.dataset.soundfont === sf.kind);
}

async function downloadHq() {
  const response = await fetch(HQ_SOUNDFONT.url);
  if (!response.ok) throw new Error(response.status === 404 ? "missing" : `HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || HQ_SOUNDFONT.bytes;
  const reader = response.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    showSoundfontStatus(`下載中 ${(got / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(0)} MB…`);
  }
  const data = new Uint8Array(got);
  let offset = 0;
  for (const c of chunks) { data.set(c, offset); offset += c.length; }
  return data;
}

// 載入成功、載入失敗(alphaTab 走 error 事件)、或 60 秒都沒消息,三種都要結束,不然「換音源」會一直卡在忙
function applySoundfont(data) {
  return new Promise((resolve) => {
    let timer = 0;
    const finish = (ok) => {
      clearTimeout(timer);
      state.api.soundFontLoaded.off(loaded);
      sf.loading = null;
      resolve(ok);
    };
    const loaded = () => finish(true);
    state.api.soundFontLoaded.on(loaded);
    sf.loading = finish;
    timer = setTimeout(() => finish(false), 60000);
    if (!state.api.loadSoundFont(data, false)) finish(false);
  });
}
// 真的是音源檔(SoundFont 2:開頭 RIFF、第 8 個字起 sfbk),而且大小說得過去
function isSoundfontFile(data) {
  if (!(data instanceof Uint8Array) || data.length < 1e6) return false;
  const tag = (from) => String.fromCharCode(...data.subarray(from, from + 4));
  return tag(0) === "RIFF" && tag(8) === "sfbk";
}

async function setSoundfont(kind, { fromCacheOnly = false, auto = false } = {}) {
  if (sf.busy) return false;
  if (IS_FILE) {
    showSoundfontStatus("直接雙擊開的檔案沒有聲音，也換不了音源。要用網址開");
    return false;
  }
  if (!state.ready) {
    showSoundfontStatus("播放器還在準備，等一下再選");
    return false;
  }
  sf.busy = true;
  const wasPlaying = state.playing;
  if (wasPlaying) state.api.pause();
  try {
    if (kind === "standard") {
      await applySoundfont(bytesOf(window.AT_ASSETS.soundfont));
      sf.kind = "standard";
      showSoundfontStatus("用內建的標準音源");
    } else {
      let data = sf.hqData;
      let fresh = false;
      if (!data) data = await soundfontCache("get").catch(() => null);
      if (data && !isSoundfontFile(data)) {   // 存到壞掉的檔:丟掉重新下載
        await soundfontCache("delete").catch(() => {});
        data = null;
      }
      if (!data && fromCacheOnly) {
        showSoundfontStatus("這台電腦還沒下載過高音質音源，先用標準的。要用就再按一次「高音質」");
        return false;
      }
      if (!data) {
        showSoundfontStatus("開始下載高音質音源（約 32MB，只有第一次要下載）…");
        data = await downloadHq();
        if (!isSoundfontFile(data)) throw new Error("下載到的不是音源檔");
        fresh = true;
      }
      sf.hqData = data;
      // 背景下載途中使用者可能已經按了播放:換音源前先停一下,換好再接著播
      const playingNow = state.playing && !wasPlaying;
      if (playingNow) state.api.pause();
      const ok = await applySoundfont(data);
      if (playingNow) state.api.play();
      if (!ok) { sf.hqData = null; throw new Error("load"); }
      // 載得進去才存:存不了(私密視窗)就算了,這次照樣能用
      if (fresh) await soundfontCache("put", data).catch(() => {});
      sf.kind = "hq";
      showSoundfontStatus("用高音質音源（GeneralUser GS）。已經存在這台電腦，下次打開不用再下載");
    }
    // 自動換的不記:使用者自己按過「標準」或「高音質」才記。有曲目 key 的記在這一首,其他歌照預設
    if (!auto) rememberSoundfont(sf.kind);
    if (wasPlaying) state.api.play();
    return true;
  } catch (error) {
    sf.kind = "standard";
    sf.failed = true;   // 高音質載不了:之後換歌不再自動試,免得一直重試
    if (auto) { showSoundfontStatus("用內建的標準音源"); return false; }   // 自動換不成功就安靜地留在標準的
    showSoundfontStatus(error?.message === "missing"
      ? "這個網站沒有放高音質音源檔，只能用標準的"
      : `高音質音源載入失敗（${error?.message ?? error}），先用標準的`);
    return false;
  } finally {
    sf.busy = false;
    showSoundfontStatus(sf.status);
    setTimeout(syncSoundfont, 0);   // 換的途中換了歌:照新的那首該用的再對一次
  }
}

// ── 每首歌各自的音源 ──
// 同一套音源不是每首都好聽(有的歌用標準的好聽、有的用高音質好聽),
// 所以在音色視窗選的只記這一首(key 同最近打開);「全部的歌都用這個」才改預設。沒選過的歌照預設(高音質)。
// 存的鍵名 v1.6.1 換新:之前的版本預設高音質,按過的選擇不沿用,大家都從原本的聲音(標準)開始
const SF_BY_SONG = "scorePlayerSoundfontSongs";
const SF_ALL = "scorePlayerSoundfontAll";
function soundfontBySong() {
  try {
    const data = JSON.parse(localStorage.getItem(SF_BY_SONG) ?? "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
// 預設:標準。按過「全部的歌都用現在這個」選高音質,才是高音質
function defaultSoundfont() {
  try { return localStorage.getItem(SF_ALL) === "hq" ? "hq" : "standard"; } catch { return "standard"; }
}
function wantedSoundfont() {
  if (IS_FILE) return "standard";
  const mine = state.songKey ? soundfontBySong()[state.songKey] : null;
  const want = mine === "standard" || mine === "hq" ? mine : defaultSoundfont();
  return want === "hq" && sf.failed ? "standard" : want;
}
function rememberSoundfont(kind) {
  try {
    if (!state.songKey) return;   // 沒有曲目代號的譜(開啟檔案、空白譜):只用這一次,不改全部歌的預設
    const map = soundfontBySong();
    delete map[state.songKey];
    if (kind !== defaultSoundfont()) map[state.songKey] = kind;   // 跟預設一樣就不用記
    const keys = Object.keys(map);
    for (const old of keys.slice(0, Math.max(0, keys.length - 300))) delete map[old];
    localStorage.setItem(SF_BY_SONG, JSON.stringify(map));
  } catch { /* 存不了就算了,這次照樣能用 */ }
}
// 「全部的歌都用這個」:改預設,清掉每首各自記的
function soundfontForAll(kind) {
  try {
    localStorage.setItem(SF_ALL, kind);
    localStorage.removeItem(SF_BY_SONG);
  } catch { /* 存不了就算了 */ }
  syncSoundfont();
  hint(kind === "hq" ? "全部的歌都用高音質音源" : "全部的歌都用標準音源");
}
function syncSoundfont() {
  if (!state.ready || sf.busy || IS_FILE) return;
  const want = wantedSoundfont();
  if (want !== sf.kind) setSoundfont(want, { auto: true });
}

for (const button of all("[data-soundfont]")) {
  button.addEventListener("click", async () => {
    if (await setSoundfont(button.dataset.soundfont) && state.songKey) {
      showSoundfontStatus(`${sf.status}。只記這一首，其他歌照預設`);
    }
  });
}
one("#soundfont-all")?.addEventListener("click", () => soundfontForAll(sf.kind));
for (const b of all("[data-countin-bars]")) {
  b.classList.toggle("is-on", Number(b.dataset.countinBars) === countIn.bars);
  b.addEventListener("click", () => setCountInBars(Number(b.dataset.countinBars)));
}
for (const button of all("[data-reverb]")) {
  button.classList.toggle("is-on", button.dataset.reverb === reverb.level);
  button.addEventListener("click", () => {
    setReverb(button.dataset.reverb);
    hint(reverb.level === "off" ? "殘響關掉了" : `殘響：${REVERB_LEVELS.find(([k]) => k === reverb.level)[1]}`);
  });
}

// ── 節拍器的聲音:選單與試聽(在音色視窗裡) ─────────────────────
const metronomeSelect = one("#metronome-sound");
metronomeSelect.innerHTML = METRONOME_SOUNDS
  .map(([key, name]) => `<option value="${key}">${name}${key === 33 ? "(預設)" : ""}</option>`).join("");
metronomeSelect.value = String(metronome.key);

function setMetronomeSound(key) {
  if (!metronome.ok || !METRONOME_SOUNDS.some(([k]) => k === key)) return false;
  metronome.key = key;
  metronomeSelect.value = String(key);
  for (const worker of metronome.workers) worker.postMessage({ cmd: "scorePlayer.metronomeKey", key });
  try { localStorage.setItem("scorePlayerMetronomeSound", String(key)); } catch { /* 存不了就算了 */ }
  return true;
}

// 只把節拍器的聲音算出來:做一份只有拍號與速度、沒有任何音符的迷你 MIDI,
// 在這一頁裡用 alphaTab 的匯出功能合成,音源用現在選的那一份,所以聽到的就是播放時的聲音。
// 不拿整首歌來匯出再把每一軌音量關掉:有些譜的音軌用到第 16 聲道,匯出時會連節拍器一起被關掉。
let standardSoundfontBytes = null;
function renderMetronome(beats = 3, volume = 1) {
  const constants = globalThis.__scoreSynthConstants;
  if (constants) constants.MetronomeKey = metronome.key;
  const midi = new alphaTab.midi.MidiFile();
  const bpm = Math.max(40, Math.min(240, state.api?.score?.tempo || 100));
  midi.addEvent(new alphaTab.midi.TimeSignatureEvent(0, 0, 4, 2, 24, 8));
  midi.addEvent(new alphaTab.midi.TempoChangeEvent(0, Math.round(60000000 / bpm)));
  midi.addEvent(new alphaTab.midi.EndOfTrackEvent(0, Math.round(midi.division * (beats - 0.5))));
  const options = new alphaTab.synth.AudioExportOptions();
  options.metronomeVolume = volume;
  options.useSyncPoints = false;
  standardSoundfontBytes ??= bytesOf(window.AT_ASSETS.soundfont);
  options.soundFonts = [sf.kind === "hq" && sf.hqData ? sf.hqData : standardSoundfontBytes];
  const exporter = alphaTab.synth.AlphaSynth.prototype.exportAudio.call({}, options, midi, [], new Map());
  const parts = [];
  for (let i = 0, chunk = exporter.render(500); chunk && i < 40; i += 1, chunk = exporter.render(500)) parts.push(chunk.samples);
  const out = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

let previewContext = null;
async function previewMetronome() {
  if (!metronome.ok || !state.ready || state.playing) return;
  try {
    const samples = renderMetronome(3);
    previewContext ??= new AudioContext();
    const frames = Math.floor(samples.length / 2);   // 左右聲道交錯存放
    const buffer = previewContext.createBuffer(2, Math.max(frames, 1), 44100);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < frames; i += 1) { left[i] = samples[2 * i]; right[i] = samples[2 * i + 1]; }
    const source = previewContext.createBufferSource();
    source.buffer = buffer;
    source.connect(previewContext.destination);
    source.start();
  } catch (error) {
    hint(`試聽失敗：${error?.message ?? error}`, true);
  }
}

metronomeSelect.addEventListener("change", () => {
  if (setMetronomeSound(Number(metronomeSelect.value))) {
    const name = METRONOME_SOUNDS.find(([k]) => k === metronome.key)?.[1];
    hint(state.playing ? `節拍器換成「${name}」` : `節拍器換成「${name}」，試聽一下`);
    previewMetronome();
  }
});
one("#metronome-preview").addEventListener("click", () => previewMetronome());

// 播放器好了:這首歌選過高音質(或全部的歌都選了高音質)就換過去,沒選過就照預設用標準的。
// 由 createApi() 裡的 playerReady 呼叫。自動換的不算使用者選的,不記。
function restoreSoundfont() {
  syncSoundfont();
}

// 只把樂器、音量、聲道放回這份譜剛打開時的樣子。⛔ 不重新載入譜:
// 那樣會丟掉還沒存的改動,開啟檔案或空白譜還會被換成別首(原本的寫法就是這樣壞的)。
function resetMixer() {
  const score = state.api?.score;
  ui.mixer.close();
  if (!score) return;
  const orig = state.origScore === score ? state.origSound : null;
  state.instruments.clear();
  state.trackVolumes.clear();
  for (const track of score.tracks) {
    const o = orig?.[track.index];
    if (o) {
      setProgram(track, o.program);
      track.playbackInfo.balance = o.balance;
    }
    state.api.changeTrackVolume([track], 1);   // 倍數 1 = 譜上原本的音量
  }
  reloadMidi();
  renderTrackList(score);
  hint("樂器、音量、聲道都還原成這份譜原本的設定");
}

// ── 外觀 ──────────────────────────────────────────────────────
const CURSOR_COLORS = [
  // 不放紫色:換成我的吉他時,彈不到的音標紫色(retune.js),游標也紫色就分不出來
  ["#e03131", "紅"], ["#f08c00", "橙"], ["#1971c2", "藍"], ["#2f9e44", "綠"], ["#0c8599", "青"],
];

// 外觀:譜面配色、游標顏色、譜的大小、一行幾小節、播放時畫面跟不跟著捲。都只影響看的,不動樂譜檔案
const LOOK_DEFAULT = { theme: "paper", cursorColor: "#e03131", zoom: 1, barsPerRow: -1, follow: true };
const ZOOMS = [0.8, 0.9, 1, 1.15, 1.3];
const BARS_PER_ROW = [-1, 2, 3, 4, 6];
function applyLook({ relayout = false } = {}) {
  document.documentElement.style.setProperty("--cursor", state.cursorColor);
  ui.surface.dataset.theme = state.theme;
  for (const button of all("[data-theme]")) button.classList.toggle("is-on", button.dataset.theme === state.theme);
  for (const swatch of all(".swatch")) swatch.classList.toggle("is-on", swatch.dataset.color === state.cursorColor);
  for (const b of all("[data-zoom]")) b.classList.toggle("is-on", Number(b.dataset.zoom) === state.zoom);
  for (const b of all("[data-bars-per-row]")) b.classList.toggle("is-on", Number(b.dataset.barsPerRow) === state.barsPerRow);
  for (const b of all("[data-follow]")) b.classList.toggle("is-on", (b.dataset.follow === "1") === state.follow);
  // 譜的大小、一行幾小節要重新排譜
  if (relayout && state.api) {
    const display = state.api.settings.display;
    if (display.scale !== state.zoom || display.barsPerRow !== state.barsPerRow) {
      display.scale = state.zoom;
      display.barsPerRow = state.barsPerRow;
      state.api.updateSettings();
      globalThis.markRendering?.();
      state.followAfterRender = true;
      state.api.render();
    }
  }
  try {
    localStorage.setItem("scorePlayerLook", JSON.stringify({ theme: state.theme, cursorColor: state.cursorColor,
      zoom: state.zoom, barsPerRow: state.barsPerRow, follow: state.follow }));
  } catch { /* 瀏覽器不給存就算了,下次開回預設值而已 */ }
}

function restoreLook() {
  try {
    const saved = JSON.parse(localStorage.getItem("scorePlayerLook") ?? "{}");
    // 只收現在有的選項:舊版存過的紫色游標會跟「彈不到的音」的紫色撞在一起
    if (["paper", "cream", "dark"].includes(saved.theme)) state.theme = saved.theme;
    if (CURSOR_COLORS.some(([c]) => c === saved.cursorColor)) state.cursorColor = saved.cursorColor;
    if (ZOOMS.includes(saved.zoom)) state.zoom = saved.zoom;
    if (BARS_PER_ROW.includes(saved.barsPerRow)) state.barsPerRow = saved.barsPerRow;
    if (typeof saved.follow === "boolean") state.follow = saved.follow;
  } catch { /* 存壞了就用預設值 */ }
}

function buildLookDialog() {
  ui.cursorColors.innerHTML = CURSOR_COLORS
    .map(([color, name]) => `<button class="swatch" type="button" data-color="${color}" style="background:${color}" title="${name}" aria-label="${name}色游標"></button>`)
    .join("");
  for (const swatch of all(".swatch")) {
    swatch.addEventListener("click", () => { state.cursorColor = swatch.dataset.color; applyLook(); });
  }
  for (const button of all("[data-theme]")) {
    button.addEventListener("click", () => { state.theme = button.dataset.theme; applyLook(); });
  }
  for (const b of all("[data-zoom]")) b.addEventListener("click", () => { state.zoom = Number(b.dataset.zoom); applyLook({ relayout: true }); });
  for (const b of all("[data-bars-per-row]")) b.addEventListener("click", () => { state.barsPerRow = Number(b.dataset.barsPerRow); applyLook({ relayout: true }); });
  for (const b of all("[data-follow]")) b.addEventListener("click", () => { state.follow = b.dataset.follow === "1"; applyLook(); });
}

ui.mixerButton.addEventListener("click", () => openSettings("sound"));
ui.mixerReset.addEventListener("click", resetMixer);
ui.lookReset.addEventListener("click", () => {
  Object.assign(state, LOOK_DEFAULT);
  applyLook({ relayout: true });
});

// 給自動測試用的:一次拿到現在的所有狀態
window.scorePlayer = {
  getSnapshot: () => ({
    ready: ui.app.dataset.appReady === "true",
    playerReady: state.ready,
    canPlay: state.canPlay,
    title: state.api?.score?.title ?? null,
    artist: state.api?.score?.artist ?? null,
    songCount: library.length,
    songIndex: state.songIndex,
    songKey: state.songKey,
    songLabel: ui.songLabel.textContent,
    importEncoding: state.api?.settings.importer.encoding ?? null,
    soundfont: sf.kind,
    soundfontStatus: sf.status,
    soundfontWanted: wantedSoundfont(),
    soundingTracks: all(".track.is-sounding").map((el) => Number(el.dataset.index)),
    reverb: reverb.level,
    countInBars: countIn.ok ? countIn.bars : null,
    reverbRouted: reverb.routed,
    reverbWet: [...reverb.buses.values()].map(({ wet }) => wet.gain.value),
    reverbDirect: [...reverb.buses.values()].map(({ direct }) => direct.gain.value),
    metronomeSound: metronome.key,
    metronomeSoundAvailable: metronome.ok,
    balances: state.api?.score?.tracks.map((t) => t.playbackInfo.balance) ?? [],
    trackCount: state.api?.score?.tracks.length ?? 0,
    trackNames: state.api?.score?.tracks.map((track) => track.name) ?? [],
    shownTracks: [...state.shownTracks],
    muted: [...state.muted],
    soloed: [...state.soloed],
    barCount: state.barCount,
    bar: state.bar,
    tick: state.tick,
    time: state.time,
    playing: state.playing,
    stave: state.stave,
    renders: state.renders,
    tracksWidth: tracksWidth(),
    overlay: ui.overlay.hidden ? null : ui.overlay.textContent,
    // 每一軌現在畫哪幾種譜表(std 五線譜、tab TAB 譜)
    staves: (state.api?.score?.tracks ?? []).map((t) => t.staves.map((st) => ({
      std: st.showStandardNotation, tab: st.showTablature && canShowTab(st),
    }))),
    lastClickBar: state.lastClickBar,
    theme: state.theme,
    cursorColor: state.cursorColor,
    zoom: state.api?.settings.display.scale ?? null,
    barsPerRow: state.api?.settings.display.barsPerRow ?? null,
    follow: state.follow,
    programs: state.api?.score?.tracks.map((track) => track.playbackInfo.program) ?? [],
    volumes: state.api?.score?.tracks.map((track) => trackVolume(track)) ?? [],
    speed: state.api?.playbackSpeed ?? 1,
    metronome: (state.api?.metronomeVolume ?? 0) > 0,
    countIn: (state.api?.countInVolume ?? 0) > 0,
    trainer: state.trainer,
    trainerRound: state.trainerRound,
    transpose: state.transpose,
    looping: state.api?.isLooping ?? false,
    range: state.api?.playbackRange
      ? { startTick: state.api.playbackRange.startTick, endTick: state.api.playbackRange.endTick }
      : null,
  }),
  seekToBar,
  showAll,
  setReverb,
  openSettings,
  setSpeed,
  setSpeedBpm,
  setCountInBars,
  setStave,
  setMetronomeSound,
  renderMetronome,
};

// ── 開機 ────────────────────────────────────────────────────────
(() => {
  all("[data-stave]").forEach((button) => button.classList.toggle("is-on", button.dataset.stave === state.stave));
  paintSpeed();
  if (!library.length) {
    ui.overlay.textContent = "這份播放器裡沒有任何樂譜";
    return;
  }
  restoreLook();
  buildLookDialog();
  applyLook();
  createApi();
  if (IS_FILE) {
    state.canPlay = false;
    hint("直接雙擊開的檔案只能看譜。要用 http:// 開頭的網址開，才聽得到", true);
  }
  const address = sourceFromAddress();
  if (address) loadFromAddress(address);
  // 先開哪一首由曲目清單決定(上次開的那首),它在這支後面才載入,所以等整頁讀完
  else document.addEventListener("DOMContentLoaded", () => (window.scoreSongs ? window.scoreSongs.openFirst() : loadSong(0)), { once: true });
})();
