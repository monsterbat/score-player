// 樂理小工具:調號 → 升降哪幾個音、這個調的音階、五度圈。
//
// 全部從「調號有幾個升降記號」推出來,不查表:
//   升記號的順序固定是 F C G D A E B,降記號倒過來 B E A D G C F。
//   調號 n 個升記號 = 前 n 個字母升半音;n 個降記號 = 前 n 個字母降半音。
//   大調主音每多一個升記號就往上走五度(7 個半音),小調主音是大調主音往上 9 個半音(關係小調)。
// 音名照字母拼:C♯ 大調的第三音寫 E♯,不寫 F。指板與五度圈都用這裡拼出來的名字,跟譜上的調號對得起來。

const THEORY_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const THEORY_LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"];
const FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"];
const THEORY_SHARP_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const THEORY_FLAT_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];

const pcOf = (n) => ((n % 12) + 12) % 12;

// fifths:升記號數(正)或降記號數(負),-7 ~ 7。minor:是不是小調。
function keyInfo(fifths, minor = false) {
  const f = Math.max(-7, Math.min(7, Math.round(Number(fifths) || 0)));
  const sharped = f > 0 ? SHARP_ORDER.slice(0, f) : [];
  const flatted = f < 0 ? FLAT_ORDER.slice(0, -f) : [];
  const spelled = new Map();
  THEORY_LETTERS.forEach((letter, i) => {
    const shift = sharped.includes(letter) ? 1 : flatted.includes(letter) ? -1 : 0;
    spelled.set(pcOf(THEORY_LETTER_PC[i] + shift), letter + (shift > 0 ? "♯" : shift < 0 ? "♭" : ""));
  });
  // 調外的音:升記號調寫升、降記號調寫降
  const names = Array.from({ length: 12 }, (_, pc) => spelled.get(pc) ?? (f < 0 ? THEORY_FLAT_NAMES : THEORY_SHARP_NAMES)[pc]);
  const majorTonic = pcOf(f * 7);
  const tonic = minor ? pcOf(majorTonic + 9) : majorTonic;
  const scale = MAJOR_STEPS.map((s) => pcOf(majorTonic + s)).sort((a, b) => pcOf(a - tonic) - pcOf(b - tonic));
  const relativeTonic = minor ? majorTonic : pcOf(majorTonic + 9);
  return {
    fifths: f,
    minor,
    tonic,
    name: `${names[tonic]} ${minor ? "小調" : "大調"}`,
    relative: `${names[relativeTonic]} ${minor ? "大調" : "小調"}`,
    accidentals: f > 0 ? sharped.map((l) => `${l}♯`) : flatted.map((l) => `${l}♭`),
    scale,                                  // 從主音排起的 7 個音級
    scaleNames: scale.map((pc) => names[pc]),
    names,                                  // 12 個音級在這個調裡的寫法
  };
}

// ── 級數 ──────────────────────────────────────────────────
// 從這首歌自己的主音算 1,大調小調都一樣:E 小調的 E 是 1、G 是 ♭3、B 是 5,
// 剛好是 Em 和弦的組成音,也跟音階公式(小調 1 2 ♭3 4 5 ♭6 ♭7、藍調 1 ♭3 4 ♭5 5 ♭7)對得起來。
// 只看離主音幾個半音,寫法照吉他教材常見的一套:♭2 ♭3 ♭5 ♭6 ♭7。
const DEGREE_NAMES = ["1", "♭2", "2", "♭3", "3", "4", "♭5", "5", "♭6", "6", "♭7", "7"];

function degreeName(pc, info) {
  return DEGREE_NAMES[pcOf(pc - info.tonic)];
}

// ── 和弦名稱 ──────────────────────────────────────────────────
// 把同時響的音收成音級,找一個根音讓它們剛好是某種和弦。最低音是根音的優先(C6 跟 Am7 同一組音,看低音決定)。
// 低音不是根音就寫成轉位:C/E。認不出來就回 null,不硬猜。
const CHORD_TYPES = [
  ["", [0, 4, 7]], ["m", [0, 3, 7]], ["7", [0, 4, 7, 10]], ["maj7", [0, 4, 7, 11]], ["m7", [0, 3, 7, 10]],
  ["dim", [0, 3, 6]], ["aug", [0, 4, 8]], ["sus4", [0, 5, 7]], ["sus2", [0, 2, 7]], ["6", [0, 4, 7, 9]],
  ["m6", [0, 3, 7, 9]], ["m7♭5", [0, 3, 6, 10]], ["dim7", [0, 3, 6, 9]], ["add9", [0, 2, 4, 7]],
  ["madd9", [0, 2, 3, 7]], ["7sus4", [0, 5, 7, 10]], ["mMaj7", [0, 3, 7, 11]], ["9", [0, 2, 4, 7, 10]],
  ["maj9", [0, 2, 4, 7, 11]], ["m9", [0, 2, 3, 7, 10]], ["5", [0, 7]],
];

function chordName(pitches, info) {
  const list = (pitches ?? []).filter(Number.isFinite);
  const pcs = [...new Set(list.map(pcOf))];
  if (pcs.length < 2 || !info) return null;
  const bass = pcOf(Math.min(...list));
  const key = (arr) => [...arr].sort((a, b) => a - b).join(",");
  const match = (root, withFifth) => {
    const set = new Set(pcs.map((p) => pcOf(p - root)));
    if (withFifth) set.add(7);
    const want = key(set);
    return CHORD_TYPES.find(([, iv]) => key(iv) === want)?.[0];
  };
  const roots = [bass, ...pcs.filter((p) => p !== bass)];
  for (const withFifth of [false, true]) {          // 第二輪:吉他常省略五音(C7 只彈 C E B♭)
    for (const root of roots) {
      const type = match(root, withFifth);
      if (type === undefined || (withFifth && type === "5")) continue;
      return info.names[root] + type + (bass !== root ? `/${info.names[bass]}` : "");
    }
  }
  return null;
}

// ── 這個調的七個和弦(順階和弦)────────────────────────────────
// 每個音級往上疊兩個三度(在音階裡隔一個音取),就是這個調自己的和弦。
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"];
function diatonicChords(info) {
  const sc = info.scale;
  return sc.map((root, i) => {
    const third = sc[(i + 2) % 7];
    const fifth = sc[(i + 4) % 7];
    const t = pcOf(third - root);
    const f = pcOf(fifth - root);
    const type = t === 4 && f === 7 ? "" : t === 3 && f === 7 ? "m" : t === 3 && f === 6 ? "dim" : "aug";
    const roman = type === "" || type === "aug" ? ROMAN[i] : ROMAN[i].toLowerCase();
    return {
      roman: roman + (type === "dim" ? "°" : type === "aug" ? "+" : ""),
      name: info.names[root] + type,
      notes: [root, third, fifth].map((p) => info.names[p]),
    };
  });
}

// ── 指板上要標哪一種音階 ────────────────────────────────────
// key:這個調的七個音。pentatonic:五聲音階(大調用大調五聲,小調用小調五聲)。blues:主音上的藍調音階。
// harmonic、dorian 蓋在小調的主音上(大調歌曲用它的關係小調),mixolydian 蓋在大調的主音上(小調歌曲用關係大調)。
// 只收畫出來跟「大小調」不一樣的幾種:同一組音換個起點的調式(例如大調歌曲的多利安)點下去指板一模一樣,收了只是多一顆按鈕。
const SCALE_KINDS = {
  key: "大小調",
  pentatonic: "五聲音階",
  blues: "藍調音階",
  harmonic: "和聲小調",
  dorian: "多利安",
  mixolydian: "米索利地安",
};
const SCALE_NOTES = {
  key: "這首歌的調的七個音。",
  pentatonic: "七個音拿掉兩個，剩五個，最常拿來即興獨奏。",
  blues: "主音上的小調五聲，多一個降五度的音，藍調、搖滾獨奏常用。",
  harmonic: "小調把第七個音升高半音，小調歌曲回到主和弦前常聽到。",
  dorian: "小調把第六個音升高半音，聽起來比一般小調亮。",
  mixolydian: "大調把第七個音降低半音，搖滾的反覆樂句常用。",
};
const SCALE_STEPS = {
  blues: [0, 3, 5, 6, 7, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
function scaleRoot(info, kind) {
  if (kind === "harmonic" || kind === "dorian") return info.minor ? info.tonic : pcOf(info.tonic + 9);
  if (kind === "mixolydian") return info.minor ? pcOf(info.tonic + 3) : info.tonic;
  return info.tonic;
}
function scaleOf(info, kind = "key") {
  if (kind === "pentatonic") return (info.minor ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]).map((s) => pcOf(info.tonic + s));
  const steps = SCALE_STEPS[kind];
  if (steps) {
    const root = scaleRoot(info, kind);
    return steps.map((s) => pcOf(root + s));
  }
  return info.scale;
}
// 按鈕下面那一行:「A 和聲小調：A B C D E F G♯。小調把第七個音升高半音…」
function scaleText(info, kind = "key") {
  if (!SCALE_KINDS[kind]) kind = "key";
  if (!info) return SCALE_NOTES[kind];
  const title = kind === "key" ? info.name : `${info.names[scaleRoot(info, kind)]} ${SCALE_KINDS[kind]}`;
  return `${title}：${scaleNames(info, kind).join(" ")}。${SCALE_NOTES[kind]}`;
}
// 音名照音樂上的寫法:改過的那個音從原本的音名升降,不從調號借
// (C 米索利地安寫 B♭ 不寫 A♯,A 和聲小調寫 G♯ 不寫 A♭,C 藍調寫 G♭ 不寫 F♯)
function scaleNames(info, kind) {
  const pcs = scaleOf(info, kind);
  if (kind === "blues") {
    let f = info.minor ? info.fifths : info.fifths - 3;    // 主音上的小調(同主音小調)
    if (f < -7) f += 12;
    const minor = keyInfo(f, true);
    return pcs.map((pc, i) => (i === 3 ? flatName(minor.names[pcOf(pc + 1)]) : minor.names[pc]));
  }
  const fix = { harmonic: [6, sharpName, -1], dorian: [5, sharpName, -1], mixolydian: [6, flatName, 1] }[kind];
  return pcs.map((pc, i) => (fix && i === fix[0] ? fix[1](info.names[pcOf(pc + fix[2])]) : info.names[pc]));
}
// 把音名升半音:G → G♯、F♯ → F𝄪、B♭ → B
function sharpName(name) {
  if (name.endsWith("♭")) return name.slice(0, -1);
  if (name.endsWith("♯")) return `${name.slice(0, -1)}𝄪`;
  return `${name}♯`;
}
// 把音名降半音:B → B♭、B♭ → B𝄫、F♯ → F
function flatName(name) {
  if (name.endsWith("♯")) return name.slice(0, -1);
  if (name.endsWith("♭")) return `${name.slice(0, -1)}𝄫`;
  return `${name}♭`;
}

// 一句話講調號:「升 F♯ C♯」「降 B♭」「沒有升降記號」
function accidentalText(info) {
  if (!info.accidentals.length) return "沒有升降記號";
  return `${info.fifths > 0 ? "升" : "降"} ${info.accidentals.join(" ")}`;
}

// ── 五度圈 ──────────────────────────────────────────────
// 12 個位置,從正上方的 C 開始順時針,每一格多一個升記號(逆時針多一個降記號)。
// 正下方那一格同時是 F♯(6 個升)與 G♭(6 個降),同一組音、兩種寫法。
const CIRCLE_SLOTS = [0, 1, 2, 3, 4, 5, 6, -5, -4, -3, -2, -1];
const circle = { selected: null, current: null };

function slotOf(fifths) {
  return pcOf(fifths);   // -7(C♭)跟 5(B)同一格,7(C♯)跟 -5(D♭)同一格
}

function wedge(cx, cy, r1, r2, a1, a2) {
  const pt = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x1, y1] = pt(r2, a1); const [x2, y2] = pt(r2, a2);
  const [x3, y3] = pt(r1, a2); const [x4, y4] = pt(r1, a1);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}A${r2} ${r2} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}` +
    `L${x3.toFixed(1)} ${y3.toFixed(1)}A${r1} ${r1} 0 0 0 ${x4.toFixed(1)} ${y4.toFixed(1)}Z`;
}

function circleSvg() {
  const cx = 180; const cy = 180;
  const step = Math.PI / 6;
  const parts = [];
  const cur = circle.current;
  const sel = circle.selected;
  CIRCLE_SLOTS.forEach((fifths, i) => {
    const a1 = i * step - step / 2; const a2 = a1 + step;
    const mid = i * step;
    const at = (r) => [cx + r * Math.sin(mid), cy - r * Math.cos(mid)];
    for (const minor of [false, true]) {
      const [r1, r2] = minor ? [76, 120] : [120, 172];
      const isCurrent = cur && slotOf(cur.fifths) === i && cur.minor === minor;
      const isSelected = sel && slotOf(sel.fifths) === i && sel.minor === minor;
      const fill = isCurrent ? "var(--accent)" : minor ? "var(--panel)" : "var(--panel-2)";
      parts.push(
        `<path class="cof-slot${isCurrent ? " is-current" : ""}${isSelected ? " is-selected" : ""}" ` +
        `data-fifths="${fifths}" data-minor="${minor ? 1 : 0}" d="${wedge(cx, cy, r1, r2, a1, a2)}" ` +
        `fill="${fill}" stroke="var(--line)" stroke-width="1"/>`,
      );
      const info = keyInfo(fifths, minor);
      const alt = fifths === 6 ? keyInfo(-6, minor) : null;
      const label = minor
        ? `${info.names[info.tonic]}m${alt ? `/${alt.names[alt.tonic]}m` : ""}`
        : `${info.names[info.tonic]}${alt ? `/${alt.names[alt.tonic]}` : ""}`;
      const [lx, ly] = at(minor ? 98 : 152);
      const size = minor ? (alt ? 9 : 12) : (alt ? 12 : 16);
      parts.push(
        `<text x="${lx.toFixed(1)}" y="${(ly + size * 0.35).toFixed(1)}" text-anchor="middle" font-size="${size}" ` +
        `font-weight="${minor ? 500 : 700}" fill="${isCurrent ? "var(--accent-ink)" : "var(--ink)"}" pointer-events="none">${label}</text>`,
      );
      if (!minor) {
        const [nx, ny] = at(130);
        const count = fifths === 0 ? "0" : fifths === 6 ? "6♯/6♭" : `${Math.abs(fifths)}${fifths > 0 ? "♯" : "♭"}`;
        parts.push(
          `<text x="${nx.toFixed(1)}" y="${(ny + 3).toFixed(1)}" text-anchor="middle" font-size="9" ` +
          `fill="${isCurrent ? "var(--accent-ink)" : "var(--muted)"}" pointer-events="none">${count}</text>`,
        );
      }
    }
  });
  // 選到的那一格最後再描一次框:先畫的框會被旁邊後畫的格子蓋掉一半
  if (sel) {
    const i = slotOf(sel.fifths);
    const a1 = i * step - step / 2;
    const [r1, r2] = sel.minor ? [76, 120] : [120, 172];
    parts.push(`<path d="${wedge(cx, cy, r1, r2, a1, a1 + step)}" fill="none" stroke="var(--ink)" stroke-width="2.5" pointer-events="none"/>`);
  }
  parts.push(`<circle cx="${cx}" cy="${cy}" r="76" fill="var(--panel)" stroke="var(--line)"/>`);
  if (cur) {
    parts.push(`<text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">這首歌</text>`);
    parts.push(`<text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="16" font-weight="700" fill="var(--ink)">${keyInfo(cur.fifths, cur.minor).name}</text>`);
  }
  return `<svg viewBox="0 0 360 360" role="img" aria-label="五度圈">${parts.join("")}</svg>`;
}

function circleInfoHtml() {
  const k = circle.selected ?? circle.current ?? { fifths: 0, minor: false };
  const info = keyInfo(k.fifths, k.minor);
  const count = info.accidentals.length;
  return `<p class="cof-key"><b>${info.name}</b>　調號 ${count ? `${count} 個${info.fifths > 0 ? "升" : "降"}記號：${info.accidentals.join(" ")}` : "沒有升降記號"}</p>` +
    `<p>音階：${info.scaleNames.join(" ")}</p>` +
    `<p>關係${info.minor ? "大" : "小"}調：${info.relative}，用同一組升降記號</p>` +
    `<p class="cof-sub">這個調的七個和弦</p><table class="cof-chords">` +
    diatonicChords(info).map((c) => `<tr><td>${c.roman}</td><td><b>${c.name}</b></td><td>${c.notes.join(" ")}</td></tr>`).join("") +
    "</table>";
}

function renderCircle() {
  const box = document.querySelector("#circle-chart");
  const text = document.querySelector("#circle-info");
  if (!box || !text) return;
  box.innerHTML = circleSvg();
  text.innerHTML = circleInfoHtml();
  for (const slot of box.querySelectorAll(".cof-slot")) {
    slot.addEventListener("click", () => {
      let fifths = Number(slot.dataset.fifths);
      const minor = slot.dataset.minor === "1";
      // 正下方那格點一次是 F♯,再點一次換成 G♭ 的寫法
      if (fifths === 6 && circle.selected?.fifths === 6 && circle.selected.minor === minor) fifths = -6;
      else if (fifths === 6 && circle.selected?.fifths === -6 && circle.selected.minor === minor) fifths = 6;
      circle.selected = { fifths, minor };
      renderCircle();
    });
  }
}

// current:這首歌現在的調 { fifths, minor };打開時預設選它
function openCircle(current) {
  circle.current = current ?? null;
  circle.selected = current ?? null;
  renderCircle();
  document.querySelector("#circle")?.showModal();
}

window.scoreTheory = {
  keyInfo,
  accidentalText,
  openCircle,
  degreeName,
  chordName,
  diatonicChords,
  scaleOf,
  scaleText,
  SCALE_KINDS,
  getSnapshot: () => ({
    open: !!document.querySelector("#circle")?.open,
    slots: document.querySelectorAll("#circle-chart .cof-slot").length,
    current: { ...(document.querySelector("#circle-chart .cof-slot.is-current")?.dataset ?? {}) },
    selected: { ...(document.querySelector("#circle-chart .cof-slot.is-selected")?.dataset ?? {}) },
    info: document.querySelector("#circle-info")?.textContent ?? "",
  }),
};
