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
    `<p>關係${info.minor ? "大" : "小"}調：${info.relative}，用同一組升降記號</p>`;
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
  getSnapshot: () => ({
    open: !!document.querySelector("#circle")?.open,
    slots: document.querySelectorAll("#circle-chart .cof-slot").length,
    current: { ...(document.querySelector("#circle-chart .cof-slot.is-current")?.dataset ?? {}) },
    selected: { ...(document.querySelector("#circle-chart .cof-slot.is-selected")?.dataset ?? {}) },
    info: document.querySelector("#circle-info")?.textContent ?? "",
  }),
};
