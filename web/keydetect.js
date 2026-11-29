// 判斷這首歌是什麼調:讓只熟悉彈奏、不熟悉樂理的使用者,也能快速知道樂曲的調性。
//
// 先查過現成的:npm 上的 key detection 套件(bpm-key-finder、pyKeyFinder 那一類)
//    全部是「從音訊猜」的,要先做 chroma 特徵抽取。我們手上已經有精確的音符與時值,
//    那一整層不需要,只需要它們共用的統計方法。所以這裡自己實作那 40 行。
//
// 方法:Krumhansl-Schmuckler。把每個音級(C, C#, D…)在整首歌裡響了多久加起來,
// 得到 12 個數字,再跟 24 組「典型的大小調輪廓」比對相關係數,最像的那個就是答案。

// Krumhansl & Kessler (1982) 量出來的調性輪廓。不要自己改這些數字。
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
// 調名用一般樂譜最常見的寫法(D♭ 大調、C♯ 小調),不寫「C♯/D♭」那種兩個並列的
const MAJOR_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const MINOR_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B"];
const keyName = (root, minor) => `${(minor ? MINOR_NAMES : MAJOR_NAMES)[root]} ${minor ? "小調" : "大調"}`;

// 譜上寫的調號 → 調名。keySignature 是升降記號的數量,負數是降記號。
const MAJOR_BY_FIFTHS = {
  "-7": "C♭", "-6": "G♭", "-5": "D♭", "-4": "A♭", "-3": "E♭", "-2": "B♭", "-1": "F",
  0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F♯", 7: "C♯",
};
const MINOR_BY_FIFTHS = {
  "-7": "A♭", "-6": "E♭", "-5": "B♭", "-4": "F", "-3": "C", "-2": "G", "-1": "D",
  0: "A", 1: "E", 2: "B", 3: "F♯", 4: "C♯", 5: "G♯", 6: "D♯", 7: "A♯",
};

function correlation(a, b) {
  const n = a.length;
  const meanA = a.reduce((x, y) => x + y, 0) / n;
  const meanB = b.reduce((x, y) => x + y, 0) / n;
  let top = 0;
  let leftSq = 0;
  let rightSq = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    top += da * db;
    leftSq += da * da;
    rightSq += db * db;
  }
  const bottom = Math.sqrt(leftSq * rightSq);
  return bottom === 0 ? 0 : top / bottom;
}

// 走過整份譜,把每個音級響了多久加起來。
// 用「時值」加權而不是「出現次數」—— 一個全音符的 C 對調性的影響,
//    本來就比一個十六分音符的 C 大得多。
function pitchProfile(score, trackIndexes) {
  const weights = new Array(12).fill(0);
  let notes = 0;
  // 換歌的瞬間這棵樹可能還沒長好(曾出現過一次
  //    「Cannot read properties of undefined (reading 'bars')」,後來重現不出來)。
  //    這條路每次重新排版都會走一遍,壞掉就整個徽章不見,所以每一層都擋。
  for (const track of score.tracks ?? []) {
    if (trackIndexes && !trackIndexes.has(track.index)) continue;
    for (const staff of track?.staves ?? []) {
      if (staff?.isPercussion) continue;   // 打擊樂器沒有音高,算進去只會干擾
      for (const bar of staff?.bars ?? []) {
        for (const voice of bar?.voices ?? []) {
          for (const beat of voice?.beats ?? []) {
            const length = Math.max(1, beat.playbackDuration || 0);
            for (const note of beat?.notes ?? []) {
              if (note.isDead) continue;         // 悶音(x)沒有音高
              // 不要自己用 tunings[string - 1] 換算:alphaTab 的第 1 弦是最低音那條,
              //    而 tunings 是從最高音排起,兩邊方向相反,算出來的音會錯。
              //    calculateRealValue(不含移調, 不含泛音)有弦沒弦都算得對。
              const midi = note.calculateRealValue(false, false);
              if (midi <= 0) continue;
              weights[((midi % 12) + 12) % 12] += length;
              notes += 1;
            }
          }
        }
      }
    }
  }
  return { weights, notes };
}

function detectKey(score, trackIndexes) {
  const { weights, notes } = pitchProfile(score, trackIndexes);
  if (notes < 8) return null;   // 音太少,算出來只是噪音

  const results = [];
  for (let root = 0; root < 12; root += 1) {
    const rotated = weights.map((_, i) => weights[(i + root) % 12]);
    results.push({ root, mode: "大調", score: correlation(rotated, MAJOR_PROFILE) });
    results.push({ root, mode: "小調", score: correlation(rotated, MINOR_PROFILE) });
  }
  results.sort((a, b) => b.score - a.score);
  const best = results[0];
  const second = results[1];
  return {
    name: keyName(best.root, best.mode === "小調"),
    root: best.root,
    minor: best.mode === "小調",
    score: best.score,
    runnerUp: keyName(second.root, second.mode === "小調"),
    gap: best.score - second.score,
    notes,
  };
}

function writtenKeyInfo(score) {
  const first = score.masterBars[0];
  if (!first) return null;
  const fifths = first.keySignature;
  const minor = first.keySignatureType === 1;   // 0 大調 1 小調
  const table = minor ? MINOR_BY_FIFTHS : MAJOR_BY_FIFTHS;
  const name = table[String(fifths)];
  if (!name) return null;
  const root = ((((fifths * 7) + (minor ? 9 : 0)) % 12) + 12) % 12;
  return { name: `${name} ${minor ? "小調" : "大調"}`, root, minor };
}

function writtenKey(score) {
  return writtenKeyInfo(score)?.name ?? null;
}

function refreshKey() {
  const score = state.api?.score;
  if (!score?.tracks?.length) return;
  const written = writtenKeyInfo(score);
  // 用整首所有有音高的軌來算 —— 調性是這首歌的,不會因為你在看哪一軌而改變。
  const heard = detectKey(score);

  if (!heard) {
    ui.keyBadge.innerHTML = written ? `${icon("key")}<span>調號 ${written.name}</span>` : "";
    ui.keyBadge.title = written ? `譜上的調號是 ${written.name}。這首歌的音太少，程式沒辦法自己聽出是什麼調` : "";
    ui.keyBadge.hidden = !written;
    return;
  }

  // 用音高比,不比字:G♭ 大調跟 F♯ 大調是同一個調,只是寫法不同
  const same = Boolean(written) && written.root === heard.root && written.minor === heard.minor;
  const name = same ? written.name : heard.name;
  // 把握程度:跟第二名差多少。差很少代表這首歌本身就在兩個調之間游移。
  const unsure = heard.gap < 0.06;
  ui.keyBadge.hidden = false;
  ui.keyBadge.innerHTML = `${icon("key")}<span>${name}${unsure ? "（不太確定）" : ""}</span>`;
  ui.keyBadge.classList.toggle("is-mismatch", Boolean(written) && !same);
  // 滑鼠停在上面時出現的說明。用白話寫:看的人多半只會彈、不一定懂樂理。
  ui.keyBadge.title = [
    `這首歌的調：${name}`,
    !written ? `譜上沒有寫調號，這是程式把整首 ${heard.notes} 個音聽過一遍，判斷最像的調。`
      : same ? `程式把整首 ${heard.notes} 個音聽過一遍，最像 ${name}，跟譜上寫的調號一樣。`
      : `橘色框：譜上的調號寫 ${written.name}，可是聽起來比較像 ${heard.name}。`
        + (written.root === 0 && !written.minor
          ? "這份譜多半是沒有設調號（沒設就是 C 大調），很多 Guitar Pro 譜都這樣，音符上的升降記號照樣是對的。"
          : "常見原因：歌中途轉調，或譜的調號標錯了。"),
    unsure ? `最像的跟第二像的 ${heard.runnerUp} 差不多，這首歌可能在兩個調之間來回。` : "",
  ].filter(Boolean).join("\n");
}

if (state.api) {
  state.api.renderFinished.on(() => {
    refreshKey();
    if (!keyPop.hidden) showKeyPop();   // 換歌之後說明跟著換
  });
}

// 點調性徽章就在底下講它的意思。只靠滑鼠停著等瀏覽器跳說明,很多人不知道要停,手機上也停不了。
const keyPop = document.createElement("div");
keyPop.className = "key-pop";
keyPop.hidden = true;
keyPop.setAttribute("role", "note");
document.body.append(keyPop);

function showKeyPop() {
  const lines = (ui.keyBadge.title || "").split("\n").filter(Boolean);
  if (!lines.length || ui.keyBadge.hidden) { keyPop.hidden = true; return; }
  keyPop.innerHTML = lines.map((line) => `<p>${line.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])}</p>`).join("");
  const r = ui.keyBadge.getBoundingClientRect();
  keyPop.hidden = false;
  keyPop.style.top = `${Math.round(r.bottom + 6)}px`;
  keyPop.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - keyPop.offsetWidth - 8)))}px`;
}

ui.keyBadge.setAttribute("role", "button");
ui.keyBadge.tabIndex = 0;
ui.keyBadge.addEventListener("click", () => (keyPop.hidden ? showKeyPop() : (keyPop.hidden = true)));
ui.keyBadge.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  if (keyPop.hidden) showKeyPop();
  else keyPop.hidden = true;
});
document.addEventListener("pointerdown", (event) => {
  if (!keyPop.hidden && !keyPop.contains(event.target) && !ui.keyBadge.contains(event.target)) keyPop.hidden = true;
}, true);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") keyPop.hidden = true; });

window.scoreKey = {
  getSnapshot: () => {
    const score = state.api?.score;
    return {
      written: score ? writtenKey(score) : null,
      heard: score ? detectKey(score) : null,
      badge: ui.keyBadge.textContent,
      visible: !ui.keyBadge.hidden,
      mismatch: ui.keyBadge.classList.contains("is-mismatch"),
      popup: keyPop.hidden ? null : keyPop.textContent,
    };
  },
  detectKey,
  refreshKey,
};
