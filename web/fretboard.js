// 指板圖 —— 播到哪裡,就顯示現在按哪幾格。
//
// 為什麼要有:六線譜上的數字要自己換算成「手放在指板哪裡」,初學者很難。
// Guitar Pro 8 畫面下方就有這一塊。
//
// 資料從哪來:alphaTab 的 activeBeatsChanged 事件會給「正在響的那幾拍」,
// 每個音符自己帶著 string 與 fret。不用自己從音高反推按法。
//
// 上方兩組切換(記在瀏覽器裡):
//   吉他 / 薩克斯風:預設吉他。沒有六線譜的軌(薩克斯風、鋼琴)在吉他模式下,
//     畫的是「這個音在吉他上的每一個位置」——那一軌本來就沒有格位可讀,只能列出全部,不挑其中一個。
//   數字 / 音名:點上寫第幾格,或寫是什麼音。預設音名。
//   音階:把這個調的七個音在指板上全部標出來(灰色小點,主音描藍邊)。預設打開。
// 點有三種深淺:灰色小點 = 這個調的音階;淡紅 = 這一小節等一下會彈到的音;深紅 = 正在響的音。
// 音名、調號、音階都由 web/theory.js 的 keyInfo() 從譜上的調號推出來。

// 畫到第幾格:平常 15 格;這一軌有彈到更高的把位就跟著拉長,最多 24 格。
// 固定 15 格的話,獨奏爬到 16 格以上那段整個看不到。
const MIN_FRETS = 15;
const MAX_FRETS = 24;
const MARKER_FRETS = [3, 5, 7, 9, 15, 17, 19, 21];   // 指板上那些圓點記號
const DOUBLE_MARKERS = [12, 24];                       // 這兩格是兩個點

// 每次畫都重算:改過譜之後最高把位可能變了,記住舊值反而會錯。一軌一兩千個音,算一次很快。
function fretsFor(track) {
  let highest = 0;
  for (const staff of track?.staves ?? []) {
    for (const bar of staff.bars ?? []) {
      for (const voice of bar.voices ?? []) {
        for (const beat of voice.beats ?? []) {
          for (const note of beat.notes ?? []) if (note.fret > highest) highest = note.fret;
        }
      }
    }
  }
  return Math.max(MIN_FRETS, Math.min(MAX_FRETS, highest));
}

// 這個函式原本在 player.js,改用 alphaTab 時隨著自製六線譜一起移除;指板圖仍需要它,所以在這裡保留一份。
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
// 沒有六線譜的軌借用標準調音的吉他來畫。順序跟 alphaTab 給的一樣:第 1 弦(最高音)在前。
const STANDARD_TUNING = [64, 59, 55, 50, 45, 40];
// Yamaha YDS-120 手冊的音色表:中音薩克斯風音色是 E♭ 調(-9),譜上的音比實際音高 9 個半音。
// 不是薩克斯風的軌要看按鍵圖時,用這個換算成中音薩克斯風譜上的音。
const ALTO_SAX_WRITTEN_OFFSET = 9;

const pitchClass = (midi) => ((midi % 12) + 12) % 12;

function fretNoteName(midi, tuning = []) {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  // 吉他譜的習慣:最細那條(最高音)寫小寫,其他大寫 —— e B G D A E、Drop D 是 e B G D A D。
  // 貝斯這種四、五條弦的,最高那條跟別條同名才寫小寫。
  if (midi !== Math.max(...tuning)) return name;
  const same = tuning.filter((other) => pitchClass(other) === pitchClass(midi)).length > 1;
  return tuning.length >= 6 || same ? name.toLowerCase() : name;
}

const fretboard = {
  on: false,
  view: "guitar",    // "guitar" 或 "sax"
  label: "name",     // 點上寫什麼:"fret" 第幾格、"name" 音名、"degree" 級數
  scaleKind: "key",  // 音階點標哪一種:種類在 theory.js 的 SCALE_KINDS(在五度圈對話框裡切)
  chord: null,       // 正在彈的和弦名稱
  scale: true,       // 要不要把這個調的音階標在指板上
  barNotes: false,   // 要不要把這一小節會彈到的音也標出來(淡紅點)。預設只亮正在響的(兩種紅一起亮看起來亂)
  barIndex: null,    // 現在在第幾小節(0 起算)。淡紅的「這一小節會彈到的音」從這裡找
  key: null,         // 現在這一小節的調:theory.js keyInfo() 的結果
  preview: [],       // 檢查用:淡紅點 { row, fret, pitch }
  scaleDots: [],     // 檢查用:音階點 { row, fret, pitch, root }
  concert: null,     // 正在響的最高那個音的實際音高(沒有六線譜的軌、或換算成薩克斯風時用)
  fromPitch: false,  // 這一次是不是「沒有六線譜,用音高找位置」畫的
  positions: [],     // 檢查用:用音高找出來的每個位置
  tuning: [],        // 由高音弦到低音弦的 MIDI
  active: new Map(), // string → fret
  dead: new Map(),   // 悶音(譜上的 x):string → fret。它沒有音高,不能畫成空弦
  frets: MIN_FRETS,  // 現在畫到第幾格
  midi: null,        // 管樂用:譜上正在響的那個音
  sounding: [],      // 檢查用:正在響的音與它的實際音高
  drawnRows: new Map(), // 檢查用:每條弦實際畫在第幾列(0 = 最上面)
};

function fretboardTrack() {
  return state.api?.score?.tracks[[...state.shownTracks][0] ?? 0];
}

function fretboardTuning() {
  const track = fretboardTrack();
  const staff = track?.staves?.[0];
  if (staff?.isPercussion) return null;          // 打擊樂器沒有指板
  const tunings = staff?.stringTuning?.tunings;
  return tunings?.length ? [...tunings] : null;  // alphaTab 給的順序:第 1 弦(最高音)在前
}

// 現在這一小節的調號(沒在播就看第一小節)。調號可能中途換,所以每小節重看。
// 這一小節的調:照譜上的調號。整份譜都沒寫調號(全是 C 大調、沒有升降)而聽起來是別的調時,
// 用聽出來的調(很多 Guitar Pro 譜沒設調號,升降記號寫在每個音上;寫「C 大調」會讓人以為這首是 C 調)。
// 「整份都沒寫」要看剛打開時的原譜:轉調之後播放器會幫每個小節補上新的調號,那不算譜上寫的
function currentKey(track) {
  const bars = track?.staves?.[0]?.bars ?? [];
  const bar = bars[fretboard.barIndex ?? 0] ?? bars[0];
  if (!bar || !window.scoreTheory) return null;
  if (fretboard.noSig) {
    const heard = heardKey();
    if (heard) return heard;
  }
  return window.scoreTheory.keyInfo(bar.keySignature ?? 0, bar.keySignatureType === 1);
}
// 整首聽出來的調(keydetect.js 算的),換成調號:大調看主音,小調看關係大調。
// 轉調之後音都換了,要重算:同一首、同一個轉調只算一次
function heardKey() {
  const score = state.api?.score;
  if (!score || !window.scoreKey) return null;
  const tag = `${state.transpose ?? 0}`;
  if (fretboard.heardFor !== score || fretboard.heardTag !== tag) {
    fretboard.heardFor = score;
    fretboard.heardTag = tag;
    fretboard.heard = null;
    const h = window.scoreKey.detectKey(score);
    if (h && !(h.root === 0 && !h.minor) && !(h.root === 9 && h.minor)) {
      const major = h.minor ? (h.root + 3) % 12 : h.root;
      let f = (major * 7) % 12;
      if (f > 6) f -= 12;
      fretboard.heard = { ...window.scoreTheory.keyInfo(f, h.minor), heard: true };
    }
  }
  return fretboard.heard;
}
// 打開一首新的譜時(還沒轉調)看一次:是不是整份都沒寫調號
function scoreHasNoKeySignature(score) {
  for (const track of score?.tracks ?? []) {
    for (const staff of track.staves) {
      if (staff.isPercussion) continue;
      for (const bar of staff.bars) if ((bar.keySignature ?? 0) !== 0 || bar.keySignatureType === 1) return false;
    }
  }
  return true;
}

// 這一小節裡所有的拍(這一軌每個譜表、每個聲部)
// 看的那幾軌在這個時間點正在響的拍(每個聲部各一拍;休止符也算,指板上就是沒有點)
function beatsAtTick(barIndex, tick) {
  const out = [];
  for (const i of state.shownTracks) {
    const track = state.api?.score?.tracks[i];
    for (const staff of track?.staves ?? []) {
      for (const voice of staff.bars?.[barIndex]?.voices ?? []) {
        const beat = voice.beats.find((b) => tick >= b.absolutePlaybackStart && tick < b.absolutePlaybackStart + b.playbackDuration);
        if (beat) out.push(beat);
      }
    }
  }
  return out;
}

function beatsInBar(track, barIndex) {
  if (barIndex == null) return [];
  const out = [];
  for (const staff of track?.staves ?? []) {
    for (const voice of staff.bars?.[barIndex]?.voices ?? []) out.push(...(voice.beats ?? []));
  }
  return out;
}

// 點上要寫的字(格數模式回 null,由呼叫的人寫格數)
function pitchText(pitch) {
  const key = fretboard.key;
  if (fretboard.label === "fret" || !key || !Number.isFinite(pitch)) return null;
  const pc = pitchClass(pitch);
  if (fretboard.label === "degree") return window.scoreTheory.degreeName(pc, key);
  return key.names[pc];
}

function drawFretboard() {
  const track = fretboardTrack();
  const staff = track?.staves?.[0];
  fretboard.key = currentKey(track);
  syncFretboardBar(track);

  if (staff?.isPercussion) {
    fretboard.tuning = [];
    ui.fretboard.innerHTML = '<p class="fretboard-empty">這一軌是打擊樂器，沒有指板</p>';
    return;
  }

  if (fretboard.view === "sax") {
    fretboard.tuning = [];
    // 薩克斯風軌:查譜上看到的音(displayValue),行為跟以前一樣。
    // 其他軌:把實際音高換算成中音薩克斯風譜上的音再查表,並在圖旁邊講明是換算的。
    if (window.scoreSaxFingering?.isSaxTrack(track)) {
      window.scoreSaxFingering.drawSaxFingering(fretboard.midi);
    } else {
      window.scoreSaxFingering?.drawSaxFingering(
        fretboard.concert == null ? null : fretboard.concert + ALTO_SAX_WRITTEN_OFFSET,
        { concert: fretboard.concert },
      );
    }
    return;
  }

  const ownTuning = fretboardTuning();
  fretboard.fromPitch = !ownTuning;
  const tuning = ownTuning ?? STANDARD_TUNING;
  fretboard.tuning = tuning;

  const strings = tuning.length;
  const capo = fretboard.fromPitch ? 0 : (staff?.capo ?? 0);   // 有移調夾時,譜上第 n 格是琴頸上第「夾的格數 + n」格
  const FRETS = fretboard.fromPitch ? MIN_FRETS : Math.min(30, fretsFor(track) + capo);
  fretboard.frets = FRETS;
  const left = 44;               // 左邊留給空弦音名
  const nutX = 62;               // 琴枕
  const width = 1000;
  const cellW = (width - nutX - 12) / FRETS;
  const rowH = 20;               // 點上要寫得下音名(C♯),弦距太窄相鄰兩弦的點會疊在一起
  const top = 16;
  const height = top * 2 + (strings - 1) * rowH;

  const y = (index) => top + index * rowH;
  const fretX = (fret) => nutX + (fret - 0.5) * cellW;   // 格子的中間(琴頸上的格數)
  // 譜上的格數 → 琴頸上的位置:有移調夾就往後推夾的格數;空弦(0)畫在移調夾左邊,沒夾就畫在琴枕左邊
  const noteX = (fret) => (fret === 0 ? (capo ? nutX + capo * cellW - 8 : nutX - 12) : fretX(fret + capo));
  const onNeck = (fret) => fret >= 0 && fret + capo <= FRETS;

  // 靜態琴頸(品格線、圓點、弦、格號、移調夾)只在調弦/移調夾/總格數變動時重畫;
  // 播放換拍只更新 .fret-notes 圖層,避免每拍銷毀並重建整張 SVG。
  const neckKey = `${tuning.join(",")}|${capo}|${FRETS}`;
  const existingSvg = ui.fretboard.firstElementChild;
  const existingNotes = existingSvg?.dataset?.neckKey === neckKey ? existingSvg.querySelector(".fret-notes") : null;
  let neckHtml = "";
  if (!existingNotes) {
    const neckParts = [];

    // 品格線
    for (let fret = 0; fret <= FRETS; fret += 1) {
      const x = nutX + fret * cellW;
      const isNut = fret === 0;
      neckParts.push(
        `<line x1="${x}" y1="${y(0)}" x2="${x}" y2="${y(strings - 1)}" ` +
        `stroke="${isNut ? "#9aa5b6" : "#5a6273"}" stroke-width="${isNut ? 4 : 1.2}"/>`,
      );
    }

    // 指板上的圓點記號
    const midY = (y(0) + y(strings - 1)) / 2;
    for (const fret of MARKER_FRETS) {
      if (fret > FRETS) continue;
      neckParts.push(`<circle cx="${fretX(fret)}" cy="${midY}" r="3.5" fill="#4a5364"/>`);
    }
    for (const fret of DOUBLE_MARKERS) {
      if (fret > FRETS) continue;
      const gap = rowH * 1.2;
      neckParts.push(`<circle cx="${fretX(fret)}" cy="${midY - gap}" r="3.5" fill="#4a5364"/>`);
      neckParts.push(`<circle cx="${fretX(fret)}" cy="${midY + gap}" r="3.5" fill="#4a5364"/>`);
    }

    // 弦與空弦音名
    tuning.forEach((open, index) => {
      const rowY = y(index);
      const thickness = 0.9 + (index / Math.max(1, strings - 1)) * 1.5;   // 低音弦畫粗一點
      neckParts.push(
        `<line x1="${nutX}" y1="${rowY}" x2="${width - 12}" y2="${rowY}" stroke="#8793a3" stroke-width="${thickness}"/>`,
      );
      neckParts.push(
        `<text x="${left}" y="${rowY + 4}" text-anchor="middle" font-size="11" ` +
        `font-family="ui-monospace,monospace" fill="#9aa5b6">${fretNoteName(open, tuning)}</text>`,
      );
    });

    // 格號
    for (const fret of [1, 3, 5, 7, 9, 12, 15, 17, 19, 21, 24]) {
      if (fret > FRETS) continue;
      neckParts.push(
        `<text x="${fretX(fret)}" y="${height - 1}" text-anchor="middle" font-size="9" fill="#6b7686">${fret}</text>`,
      );
    }

    // 移調夾:畫在夾的那一格的品格線上,寫「夾 N」
    if (capo > 0) {
      const cx = nutX + capo * cellW - 3;
      neckParts.push(`<rect class="fret-capo" x="${cx - 3}" y="${y(0) - 7}" width="6" height="${y(strings - 1) - y(0) + 14}" rx="3" fill="#c9a227"/>`);
      neckParts.push(`<text x="${cx}" y="${y(0) - 9}" text-anchor="middle" font-size="9" font-weight="700" fill="#e6c34a">夾 ${capo}</text>`);
    }
    neckHtml = neckParts.join("");
  }

  const parts = [];

  // 正在按的位置
  // alphaTab 的弦號:1 是最低音那條(六線譜最下面一條),往上遞增。
  // 指板是高音弦畫在最上面,所以要倒過來數,不然整塊指板上下顛倒。
  // 悶音:畫一個 ×(格位是 0 就畫在琴枕左邊,跟空弦同一個位置,一眼分得出來)
  for (const [stringNumber, fret] of fretboard.dead) {
    const index = strings - stringNumber;
    if (index < 0 || index >= strings || !onNeck(fret)) continue;
    const cx = noteX(fret);
    const cy = y(index);
    parts.push(
      `<path class="fret-dead" d="M${cx - 5} ${cy - 5}L${cx + 5} ${cy + 5}M${cx + 5} ${cy - 5}L${cx - 5} ${cy + 5}" ` +
      `stroke="#9aa5b6" stroke-width="2.2" stroke-linecap="round"/>`,
    );
  }

  const label = (fret, pitch) => pitchText(pitch) ?? String(fret);
  const textSize = (text) => (text.length >= 4 ? 7.5 : text.length === 3 ? 8.5 : text.length === 2 ? 10 : 11.5);

  // ── 先算出哪些位置要亮,再由淺到深畫:音階 → 這一小節 → 正在響 ──
  const at = (index, fret) => `${index}:${fret}`;
  const current = [];
  fretboard.drawnRows.clear();
  fretboard.positions = [];
  if (fretboard.fromPitch) {
    // 這一軌沒有格位:把正在響的那個音,在吉他上每一個彈得到的位置都畫出來
    if (fretboard.concert != null) {
      tuning.forEach((open, index) => {
        const fret = fretboard.concert - open;
        if (!onNeck(fret)) return;
        fretboard.positions.push({ row: index, fret, open });
        current.push({ index, fret, pitch: fretboard.concert });
      });
    }
  } else {
    const pitchOf = new Map(fretboard.sounding.map((n) => [n.string, n.pitch]));
    for (const [stringNumber, fret] of fretboard.active) {
      const index = strings - stringNumber;
      if (index < 0 || index >= strings) continue;
      fretboard.drawnRows.set(stringNumber, index);
      current.push({ index, fret, pitch: pitchOf.get(stringNumber) });
    }
  }
  const taken = new Set(current.map((c) => at(c.index, c.fret)));

  // 這一小節會彈到的音(正在響的那幾個除外)
  const preview = [];
  const addPreview = (index, fret, pitch) => {
    if (index < 0 || index >= strings || !onNeck(fret) || taken.has(at(index, fret))) return;
    taken.add(at(index, fret));
    preview.push({ index, fret, pitch });
  };
  // 「整小節」關著就不算:算了會把那些位置記成「被佔走」,音階的點與音名就被擠掉(畫面上卻沒有淡紅點)
  for (const beat of fretboard.barNotes ? beatsInBar(track, fretboard.barIndex) : []) {
    if (fretboard.fromPitch) {
      // 跟「正在響」同一個規則:一拍只取最高的那個音,不然鋼琴的伴奏會把指板塞滿
      let top = null;
      for (const note of beat.notes ?? []) {
        if (note.isDead || note.isPercussion) continue;
        const pitch = note.calculateRealValue(false, false);
        if (Number.isFinite(pitch) && pitch > 0) top = Math.max(top ?? -1, pitch);
      }
      if (top != null) tuning.forEach((open, index) => addPreview(index, top - open, top));
    } else {
      for (const note of beat.notes ?? []) {
        if (note.isDead || !(note.string > 0) || !Number.isFinite(note.fret)) continue;
        addPreview(strings - note.string, note.fret, note.calculateRealValue(false, false));
      }
    }
  }
  fretboard.preview = preview.map((p) => ({ row: p.index, fret: p.fret, pitch: p.pitch }));

  // 音階:這個調的七個音,在指板上全部標出來(被上面兩層佔走的位置不畫)
  fretboard.scaleDots = [];
  if (fretboard.scale && fretboard.key) {
    const inScale = new Set(window.scoreTheory.scaleOf(fretboard.key, fretboard.scaleKind));
    tuning.forEach((open, index) => {
      for (let fret = 1; fret + capo <= FRETS; fret += 1) {
        const pitch = open + capo + fret;
        if (!inScale.has(pitchClass(pitch)) || taken.has(at(index, fret))) continue;
        const root = pitchClass(pitch) === fretboard.key.tonic;
        fretboard.scaleDots.push({ row: index, fret, pitch, root });
        parts.push(
          `<circle class="fret-scale${root ? " is-root" : ""}" cx="${noteX(fret)}" cy="${y(index)}" r="7.5" fill="#353c49" ` +
          `stroke="${root ? "var(--accent)" : "#5f6878"}" stroke-width="${root ? 2 : 1}"/>`,
        );
        const text = pitchText(pitch);
        if (text) {
          parts.push(
            `<text class="fret-scale-label" x="${noteX(fret)}" y="${y(index) + 3}" text-anchor="middle" font-size="${text.length >= 3 ? 7 : 8.5}" ` +
            `font-weight="${root ? 700 : 400}" fill="${root ? "#ffffff" : "#b4bccb"}">${text}</text>`,
          );
        }
      }
    });
  }

  // 淡紅:這一小節等一下會彈到的
  for (const p of preview) {
    if (p.fret === 0) {
      parts.push(`<circle class="fret-open-preview" cx="${noteX(0)}" cy="${y(p.index)}" r="6" fill="none" stroke="var(--cursor)" stroke-opacity="0.45" stroke-width="2.5"/>`);
      continue;
    }
    const text = label(p.fret, p.pitch);
    parts.push(`<circle class="fret-preview" cx="${noteX(p.fret)}" cy="${y(p.index)}" r="9.5" fill="var(--cursor)" fill-opacity="0.38"/>`);
    parts.push(
      `<text class="fret-preview-label" x="${noteX(p.fret)}" y="${y(p.index) + 4}" text-anchor="middle" font-size="${textSize(text)}" ` +
      `font-weight="700" fill="#ffffff" fill-opacity="0.85">${text}</text>`,
    );
  }

  // 深紅:正在響的。空弦畫在琴枕左邊的空心圈,不寫字(左邊已經有空弦音名)。
  for (const c of current) {
    if (c.fret === 0) {
      parts.push(`<circle class="fret-open" cx="${noteX(0)}" cy="${y(c.index)}" r="6" fill="none" stroke="var(--cursor)" stroke-width="2.5"/>`);
      continue;
    }
    // 負的格數 = 這把吉他彈不到的音(換成我的吉他時標紫色的),指板上沒有位置可以畫
    if (!onNeck(c.fret)) continue;
    const text = label(c.fret, c.pitch);
    parts.push(`<circle class="fret-dot" cx="${noteX(c.fret)}" cy="${y(c.index)}" r="9.5" fill="var(--cursor)"/>`);
    parts.push(
      `<text class="fret-label" x="${noteX(c.fret)}" y="${y(c.index) + 4}" text-anchor="middle" font-size="${textSize(text)}" ` +
      `font-weight="700" fill="#ffffff">${text}</text>`,
    );
  }

  const notesHtml = parts.join("");
  if (existingNotes) {
    existingNotes.innerHTML = notesHtml;
  } else {
    ui.fretboard.innerHTML =
      `<svg class="fret-svg" data-neck-key="${neckKey}" viewBox="0 0 ${width} ${height}" role="img" aria-label="吉他指板">` +
      `<g class="fret-neck">${neckHtml}</g><g class="fret-notes">${notesHtml}</g></svg>`;
  }
}

// 正在響的那幾拍 → 指板上該亮哪幾點
function updateFretboard(beats) {
  // 第幾小節關著也要記:播到一半才打開指板,淡紅點與調號才對得上
  const mine = (beats ?? []).find((b) => b.voice.bar.staff.track === fretboardTrack());
  if (mine) fretboard.barIndex = mine.voice.bar.index;
  if (!fretboard.on) return;
  // 和弦名:這一軌正在響的所有音;譜裡有寫和弦名就用譜上的
  const pitches = [];
  let written = null;
  for (const beat of beats ?? []) {
    if (beat.voice.bar.staff.track !== fretboardTrack()) continue;
    written = written ?? beat.chord?.name ?? null;
    for (const note of beat.notes) {
      if (note.isDead || note.isPercussion) continue;
      const pitch = note.calculateRealValue(false, false);
      if (Number.isFinite(pitch) && pitch > 0) pitches.push(pitch);
    }
  }
  if (beats?.length) {
    fretboard.chord = written || window.scoreTheory?.chordName(pitches, currentKey(fretboardTrack())) || null;
  }
  fretboard.active.clear();
  fretboard.dead.clear();
  fretboard.midi = null;
  fretboard.concert = null;
  fretboard.sounding = [];
  for (const beat of beats ?? []) {
    // 只看現在顯示的那一軌,不然八軌的音會全部疊在同一塊指板上
    if (!state.shownTracks.has(beat.voice.bar.staff.track.index)) continue;
    for (const note of beat.notes) {
      if (note.isDead && note.string > 0) {
        fretboard.dead.set(note.string, note.fret);
        continue;
      }
      if (Number.isFinite(note.string) && Number.isFinite(note.fret) && note.string > 0) {
        fretboard.active.set(note.string, note.fret);
        fretboard.sounding.push({ string: note.string, fret: note.fret, pitch: note.calculateRealValue(false, false) });
      }
      // 管樂一次只吹得出一個音。譜上有和聲時取最高的那個,主旋律通常在上面。
      // 要用 displayValue(譜上看到的),不是 realValue —— 指法表查的是記譜音。
      if (Number.isFinite(note.displayValue)) {
        fretboard.midi = Math.max(fretboard.midi ?? -1, note.displayValue);
      }
      // 實際音高:不含底下「移調」選單(那個只改聲音,譜不動),跟指板上的位置對得起來
      if (!note.isDead && !note.isPercussion) {
        const pitch = note.calculateRealValue(false, false);
        if (Number.isFinite(pitch) && pitch > 0) fretboard.concert = Math.max(fretboard.concert ?? -1, pitch);
      }
    }
  }
  drawFretboard();
}

function setFretboard(on) {
  fretboard.on = on;
  ui.fretboardButton.classList.toggle("is-on", on);
  ui.fretboardWrap.hidden = !on;
  if (on) drawFretboard();
  try {
    localStorage.setItem("scorePlayerFretboard", on ? "1" : "0");
  } catch { /* 存不了就算了,下次開回預設 */ }
}

ui.fretboardButton.addEventListener("click", () => setFretboard(!fretboard.on));

const fretboardCaption = document.querySelector("#fretboard-caption");
const fretboardLabelGroup = document.querySelector("#fretboard-label-group");
const fretboardKey = document.querySelector("#fretboard-key");
const fretboardChord = document.querySelector("#fretboard-chord");
const scaleKindButtons = [...document.querySelectorAll("[data-scale-kind]")];
const scaleKindNote = document.querySelector("#scale-kind-note");
const fretboardScaleGroup = document.querySelector("#fretboard-scale-group");
const scaleButton = document.querySelector("#fretboard-scale");
const barNotesButton = document.querySelector("#fretboard-bar-notes");
const circleButton = document.querySelector("#circle-button");
const instrumentSelect = document.querySelector("#fretboard-instrument");
const labelButtons = [...document.querySelectorAll("[data-fb-label]")];

// 上方那一排跟著現在的狀態走:哪顆亮著、數字/音名要不要出現、左邊寫什麼
function syncFretboardBar(track) {
  instrumentSelect.value = fretboard.view;
  for (const b of labelButtons) b.classList.toggle("is-on", b.dataset.fbLabel === fretboard.label);
  const percussion = !!track?.staves?.[0]?.isPercussion;
  // 薩克斯風按鍵圖上沒有格數可寫,這一組藏起來
  fretboardLabelGroup.hidden = fretboard.view === "sax" || percussion;
  fretboardScaleGroup.hidden = fretboard.view === "sax" || percussion;
  scaleButton.classList.toggle("is-on", fretboard.scale);
  barNotesButton?.classList.toggle("is-on", fretboard.barNotes);
  const key = fretboard.key;
  fretboardKey.hidden = percussion || !key;
  circleButton.parentElement.hidden = percussion || !key;
  // C 大調、A 小調沒有升降,就只寫調名;聽出來的調(譜上沒寫調號)滑鼠停著講明
  fretboardKey.innerHTML = key && !percussion ? `<b>${key.name}</b>${key.accidentals.length ? window.scoreTheory.accidentalText(key) : ""}` : "";
  fretboardKey.title = key?.heard ? "譜上沒有寫調號，這是聽整首判斷的調" : "";
  fretboardChord.textContent = fretboard.chord && !percussion ? fretboard.chord : "";
  for (const b of scaleKindButtons) b.classList.toggle("is-on", b.dataset.scaleKind === fretboard.scaleKind);
  if (scaleKindNote) scaleKindNote.textContent = window.scoreTheory?.scaleText(percussion ? null : key, fretboard.scaleKind) ?? "";
  const stringed = !!track?.staves?.[0]?.stringTuning?.tunings?.length;
  fretboardCaption.textContent =
    percussion ? "" :
    fretboard.view === "guitar" && !stringed ? "這一軌不是吉他譜：亮的是這個音在吉他上的每一個位置" :
    "";
}

function saveFretboardChoice() {
  try {
    localStorage.setItem("scorePlayerFretboardMode",
      JSON.stringify({ view: fretboard.view, label: fretboard.label, scale: fretboard.scale, scaleKind: fretboard.scaleKind, barNotes: fretboard.barNotes }));
  } catch { /* 存不了就算了,下次開回預設 */ }
}

function setFretboardView(view) {
  if (view !== "guitar" && view !== "sax") return;
  fretboard.view = view;
  saveFretboardChoice();
  drawFretboard();
}

function setFretboardLabel(label) {
  if (!["fret", "name", "degree"].includes(label)) return;
  fretboard.label = label;
  saveFretboardChoice();
  drawFretboard();
}

function setFretboardScale(on) {
  fretboard.scale = !!on;
  saveFretboardChoice();
  drawFretboard();
}

instrumentSelect.addEventListener("change", () => setFretboardView(instrumentSelect.value));
scaleButton.addEventListener("click", () => setFretboardScale(!fretboard.scale));
// 「整小節」:這一小節會彈到的其他音也標成淡紅點(預設關)
function setFretboardBarNotes(on) {
  fretboard.barNotes = !!on;
  saveFretboardChoice();
  drawFretboard();
}
barNotesButton?.addEventListener("click", () => setFretboardBarNotes(!fretboard.barNotes));

function setScaleKind(kind) {
  if (!Object.hasOwn(window.scoreTheory?.SCALE_KINDS ?? {}, kind)) return;
  fretboard.scaleKind = kind;
  fretboard.scale = true;          // 挑了音階就是要看,順手打開
  saveFretboardChoice();
  drawFretboard();
}
for (const b of scaleKindButtons) b.addEventListener("click", () => setScaleKind(b.dataset.scaleKind));
circleButton.addEventListener("click", () => {
  const key = fretboard.key;
  window.scoreTheory?.openCircle(key ? { fifths: key.fifths, minor: key.minor } : null);
});
for (const b of labelButtons) b.addEventListener("click", () => setFretboardLabel(b.dataset.fbLabel));

try {
  const saved = JSON.parse(localStorage.getItem("scorePlayerFretboardMode") ?? "{}");
  // 薩克斯風按鍵圖的選單先收起來,以前存過「薩克斯風」也回到吉他。程式留著,選單打開就回來
  if (saved.view === "guitar") fretboard.view = saved.view;
  if (typeof saved.barNotes === "boolean") fretboard.barNotes = saved.barNotes;
  if (["fret", "name", "degree"].includes(saved.label)) fretboard.label = saved.label;
  else if (["solfege", "jianpu"].includes(saved.label)) fretboard.label = "degree";  // 舊版的唱名、簡譜併成級數
  if (Object.hasOwn(window.scoreTheory?.SCALE_KINDS ?? {}, saved.scaleKind)) fretboard.scaleKind = saved.scaleKind;
  if (typeof saved.scale === "boolean") fretboard.scale = saved.scale;
} catch { /* 讀不到就用預設:吉他、音名 */ }

if (state.api) {
  state.api.activeBeatsChanged.on((args) => updateFretboard(args.activeBeats));
  // 換譜、換軌、停掉都要把亮點清掉,不要留著上一首的手型
  state.api.scoreLoaded.on((score) => {
    if (fretboard.sigFor !== score) {   // 新的一首:這時還是原譜(轉調在後面才套)
      fretboard.sigFor = score;
      fretboard.noSig = scoreHasNoKeySignature(score);
    }
    fretboard.active.clear(); fretboard.midi = null; fretboard.concert = null;
    fretboard.sounding = []; fretboard.barIndex = null; fretboard.chord = null;
    if (fretboard.on) drawFretboard();
  });
  state.api.renderFinished.on(() => { if (fretboard.on) drawFretboard(); });
  // 暫停時要「留著」最後那個手型 —— 人就是停在那裡看著練的。
  // 一暫停就清空,看起來會像指板壞了;只有按停止(回到開頭)才清空。
  state.api.playerStateChanged.on(() => { fretboard.pausedKey = null; });
  ui.stop.addEventListener("click", () => {
    fretboard.pausedKey = null;
    fretboard.active.clear();
    fretboard.dead.clear();
    fretboard.midi = null;
    fretboard.concert = null;
    fretboard.sounding = [];
    fretboard.barIndex = null;
    fretboard.chord = null;
    if (fretboard.on) drawFretboard();
  });
  // 停著的時候:指板亮游標指著的那一拍(紅色),點譜跳到哪就亮哪。
  // playedBeatChanged 停著時跳位置不會觸發,所以看播放位置,自己找出那一拍。
  // 播放中不看這個:有反覆記號時播放位置的刻度跟小節對不上,交給 activeBeatsChanged 帶的拍。
  state.api.playerPositionChanged.on((args) => {
    if (state.playing) return;
    const index = barAtTick(args.currentTick) - 1;
    if (!Number.isInteger(index) || index < 0) return;
    const beats = beatsAtTick(index, args.currentTick);
    const key = `${index}:${args.currentTick}:${beats.map((b) => b.id ?? b.index).join(",")}`;
    if (key === fretboard.pausedKey) return;
    fretboard.pausedKey = key;
    fretboard.barIndex = index;
    if (beats.length) { updateFretboard(beats); return; }
    // 那裡沒有拍(空的小節):清掉,不留上一個位置的手型
    fretboard.active.clear();
    fretboard.dead.clear();
    fretboard.sounding = [];
    fretboard.midi = null;
    fretboard.concert = null;
    fretboard.chord = null;
    if (fretboard.on) drawFretboard();
  });
}

// 開機:記得上次的選擇
try {
  setFretboard(localStorage.getItem("scorePlayerFretboard") === "1");
} catch {
  setFretboard(false);
}

window.scoreFretboard = {
  getSnapshot: () => ({
    on: fretboard.on,
    strings: fretboard.tuning.length,
    frets: fretboard.frets,
    active: [...fretboard.active].map(([s, f]) => ({ string: s, fret: f })),
    // 每個亮點畫在哪一條、那一條的空弦音高 —— 空弦 + 格數要等於這個音的實際音高才算畫對
    // row 讀的是畫的時候實際用的那一列,不在這裡重算:重算的話,畫錯了也驗不出來
    rows: fretboard.sounding.map((n) => {
      const row = fretboard.drawnRows.get(n.string);
      return { ...n, row, open: row === undefined ? null : fretboard.tuning[row] };
    }),
    midi: fretboard.midi,
    concert: fretboard.concert,
    view: fretboard.view,
    label: fretboard.label,
    fromPitch: fretboard.fromPitch,
    positions: fretboard.positions.map((p) => ({ ...p })),
    labels: [...ui.fretboard.querySelectorAll(".fret-label")].map((t) => t.textContent),
    caption: fretboardCaption.textContent,
    // 現在畫的是不是薩克斯風按鍵圖(看的是畫面,不是這一軌是什麼樂器)
    sax: fretboard.view === "sax" && !fretboardTrack()?.staves?.[0]?.isPercussion,
    saxTrack: !!window.scoreSaxFingering?.isSaxTrack(fretboardTrack()),
    dots: ui.fretboard.querySelectorAll("circle.fret-dot").length,
    deadMarks: ui.fretboard.querySelectorAll(".fret-dead").length,
    openMarks: ui.fretboard.querySelectorAll("circle.fret-open").length,
    barIndex: fretboard.barIndex,
    key: fretboard.key ? { name: fretboard.key.name, accidentals: [...fretboard.key.accidentals], tonic: fretboard.key.tonic, scale: [...fretboard.key.scale] } : null,
    keyText: fretboardKey.textContent,
    scale: fretboard.scale,
    barNotes: fretboard.barNotes,
    scaleKind: fretboard.scaleKind,
    chord: fretboard.chord,
    chordText: fretboardChord.textContent,
    scaleLabels: [...ui.fretboard.querySelectorAll(".fret-scale-label")].map((t) => t.textContent),
    preview: fretboard.preview.map((p) => ({ ...p })),
    previewDots: ui.fretboard.querySelectorAll("circle.fret-preview, circle.fret-open-preview").length,
    previewLabels: [...ui.fretboard.querySelectorAll(".fret-preview-label")].map((t) => t.textContent),
    scaleDots: fretboard.scaleDots.map((d) => ({ ...d })),
    scaleMarks: ui.fretboard.querySelectorAll("circle.fret-scale").length,
  }),
  setFretboard,
  setView: setFretboardView,
  setBarNotes: setFretboardBarNotes,
  setLabel: setFretboardLabel,
  setScale: setFretboardScale,
  setScaleKind,
  update: updateFretboard,   // 測試用:直接餵幾個拍進來看指板怎麼畫
};
