// 樂譜編輯 —— 點一個音符就能改它。
//
// 為什麼是這個做法:
//   alphaTab 已經把最難的兩件事做掉了(排譜、播放),而且它的音符資料是可以改的,
//   還能把整份譜寫回 Guitar Pro 檔。所以這裡只做「編輯操作」那一層:
//   選誰、改什麼、怎麼收回上一步、怎麼存出去。
//
// 改完資料 MUST 走 applyEdit(),它會重算樂譜內部狀態再重畫。
//    只改 note.fret 而不重畫,畫面不會動;重畫而不 finish(),音長與小節長度會算錯。
//
// 每一步都記兩個動作:undo(反過來)與 redo(再做一次同一件事),收回與重做都靠它。
//    redo 要「用同一批物件」再做一次,不要重建:收回刪除時加回去的是原本那個 Note,重做也一樣。
// 小節、樂譜層級的編輯(插入小節、複製貼上、速度拍號調號、歌詞和弦、新增音軌)在 editor_score.js。

const editor = {
  on: false,
  note: null,        // 現在選到的音符
  beat: null,        // 現在選到的拍(沒有音符的拍也選得到,才加得了音)
  string: 1,         // 現在停在第幾弦。用 alphaTab 的編號:1 是最低音那條,六線譜最下面一條
  undo: [],          // 每一步 { label, undo, redo }
  redo: [],          // 收回過、還可以重做的步驟。做了新的改動就清空
  tab: "note",       // 編輯列現在顯示哪一頁:note 音符 / tech 技巧 / bar 小節 / score 樂譜
  typing: "",        // 正在輸入的格位數字,兩位數要連打
  typingTimer: null,
  dirty: false,      // 有沒有改過還沒存
};

const SELECT_RGB = [25, 113, 194];  // 選到的音符染成這個藍

function editorTrack() {
  const shown = [...state.shownTracks];
  return state.api?.score?.tracks[shown[0] ?? 0] ?? null;
}

// ── 選取:把音符染色,不要自己畫框 ──────────────────────────
// 畫框要自己算座標,而重畫之後座標就變了。染色是交給 alphaTab 畫,它自己會對位。
function paintNote(note, selected) {
  if (!note) return;
  if (!note.style) note.style = new alphaTab.model.NoteStyle();
  // 沒選到時,換成我的吉他留下的紅黃記號(沒有就是不上色)
  const value = selected ? new alphaTab.model.Color(...SELECT_RGB) : (window.scoreRetune?.markColor(note) ?? null);
  for (const part of [
    alphaTab.model.NoteSubElement.GuitarTabFretNumber,
    alphaTab.model.NoteSubElement.StandardNotationNoteHead,
  ]) {
    if (value) note.style.colors.set(part, value);
    else note.style.colors.delete(part);
  }
}

function selectNote(note, redraw = true) {
  if (note && !note.isStringed && editor.on) {
    hint("這個音沒有格位。上下方向鍵改音高，Delete 刪掉");
  }
  if (editor.note && editor.note !== note) paintNote(editor.note, false);
  editor.note = note ?? null;
  editor.beat = note ? note.beat : editor.beat;
  if (note) {
    editor.string = note.string;
    paintNote(note, true);
  }
  if (redraw) redrawKeepingPosition();
  showEditorStatus();
}

// ── 排譜中先不改「結構」────────────────────────────────────────
// alphaTab 在背景排譜,排完把「每個音符畫在哪」用小節、音軌的編號對回現在這份譜。
// 排譜途中如果插入/刪掉小節或音軌,編號就對不上,它會在主控台丟錯,而且那一次的點選位置會錯。
// 所以會動到小節數、音軌數的操作(和它們的收回/重做)排隊,等上一次排譜結束才做。改格位這類不用等。
// 「排譜中」= 要求過的重畫還有幾次沒開始(expected),加上已經開始還沒結束的有幾次(active)。
// 兩個都要用「數」的:連續要求兩次重畫時,第一次的開始與結束不代表第二次也開始、結束了。
// (以前 expected 是一個是非旗標,任何一次開始就清掉,第一次排完就放行,第二次排完時對位置會丟錯。)
// alphaTab 自己因為視窗變寬變窄而重排(resize)也算一次。
const gate = { expected: 0, active: 0, queue: [], timer: null };
const gateBusy = () => gate.expected > 0 || gate.active > 0;
function markRendering() {
  gate.expected += 1;
  armGateTimer();
}
function armGateTimer() {
  clearTimeout(gate.timer);
  // 萬一排譜卡住或事件沒來,不要讓操作永遠等下去
  gate.timer = setTimeout(() => { gate.expected = 0; gate.active = 0; drainGate(); }, 4000);
}
function drainGate() {
  while (!gateBusy() && gate.queue.length) gate.queue.shift()();
}
function whenIdle(fn) {
  gate.queue.push(fn);
  drainGate();
}
state.api?.renderStarted.on(() => {
  if (gate.expected > 0) gate.expected -= 1;
  gate.active += 1;
  armGateTimer();
});
state.api?.resize.on(() => markRendering());
state.api?.postRenderFinished.on(() => {
  gate.active = Math.max(0, gate.active - 1);
  if (!gateBusy()) clearTimeout(gate.timer);
  drainGate();
});

// 重畫會把捲動位置與播放位置洗掉,所以先記下來再接回去。
// changed:譜的內容改了(不是只換選取的顏色),要連 MIDI 一起重產,播出來才是改過的音(player.js 的 reloadMidi)
function redrawKeepingPosition(changed = false) {
  markRendering();
  const at = state.api.tickPosition;
  const scroll = ui.surface.scrollTop;
  applyStave();  // 新加的音軌也要照現在的顯示方式畫
  if (changed) window.scoreReloadMidi?.();
  state.api.renderScore(state.api.score, [...state.shownTracks]);
  requestAnimationFrame(() => {
    ui.surface.scrollTop = scroll;
    state.api.tickPosition = at;
  });
}

// 改完資料一定要走這裡:重算 → 重畫 → 記一步可以收回的操作
// ── 音符之間的連結要跟著清 ──────────────────────────────────────
// 搥弦、連結線、滑音這些是「這個音連到下一個音」的物件參照。刪掉一個音、或拿掉技巧之後,
// 另一頭的參照還留著,alphaTab 把譜送去背景排譜時會用編號去找那個已經不在的音,當場丟錯,
// 那一次排譜就失敗(畫面停在舊的)。所以每次改完、重算之前,把指向「已經不在譜上」或「已經不是那種技巧」的參照清掉。
const NOTE_LINKS = ["hammerPullOrigin", "hammerPullDestination", "tieOrigin", "tieDestination", "slurOrigin",
  "slurDestination", "slideTarget", "slideOrigin", "effectSlurOrigin", "effectSlurDestination",
  "letRingDestination", "palmMuteDestination", "bendOrigin"];
function scrubLinks(score) {
  const live = new Set();
  for (const track of score.tracks) for (const staff of track.staves) for (const bar of staff.bars) {
    for (const voice of bar.voices) for (const beat of voice.beats) for (const note of beat.notes) live.add(note);
  }
  for (const note of live) {
    for (const key of NOTE_LINKS) if (note[key] && !live.has(note[key])) note[key] = null;
    if (!note.isTieDestination) note.tieOrigin = null;
    if (note.tieDestination && !note.tieDestination.isTieDestination) note.tieDestination = null;
    if (!note.isHammerPullOrigin) note.hammerPullDestination = null;
    if (note.hammerPullOrigin && !note.hammerPullOrigin.isHammerPullOrigin) note.hammerPullOrigin = null;
    if (note.slideOutType === alphaTab.model.SlideOutType.None) note.slideTarget = null;
    if (note.slideOrigin && note.slideOrigin.slideTarget !== note) note.slideOrigin = null;
    // 推弦拿掉之後,連在它後面的音還記著「推弦從那個音開始」,alphaTab 會去讀那個音已經不存在的推弦點
    if (note.bendOrigin && !note.bendOrigin.bendPoints?.length) note.bendOrigin = null;
  }
}

function recompute() {
  scrubLinks(state.api.score);
  state.api.score.finish(state.api.settings);
}

function applyEdit(label, undoFn, redoFn = null, structural = false) {
  recompute();
  editor.undo.push({ label, undo: undoFn, redo: redoFn, structural });
  if (editor.undo.length > 200) editor.undo.shift();
  editor.redo.length = 0;
  editor.dirty = true;
  redrawKeepingPosition(true);
  showEditorStatus();
}

function undoLast() {
  if (editor.undo.at(-1)?.structural) whenIdle(undoNow);
  else undoNow();
}

function redoLast() {
  if (editor.redo.at(-1)?.structural) whenIdle(redoNow);
  else redoNow();
}

function undoNow() {
  const step = editor.undo.pop();
  if (!step) {
    hint("沒有可以收回的動作了");
    return;
  }
  step.undo();
  recompute();
  if (step.redo) editor.redo.push(step);
  editor.dirty = editor.undo.length > 0;
  afterStructureChange();
  redrawKeepingPosition(true);
  hint(`收回：${step.label}`);
  showEditorStatus();
}

function redoNow() {
  const step = editor.redo.pop();
  if (!step) {
    hint("沒有可以重做的動作了");
    return;
  }
  step.redo();
  recompute();
  editor.undo.push(step);
  editor.dirty = true;
  afterStructureChange();
  redrawKeepingPosition(true);
  hint(`重做：${step.label}`);
  showEditorStatus();
}

// 加減音軌、小節之後,左邊音軌清單與小節數要跟著更新(editor_score.js 會蓋掉這個)
function afterStructureChange() {
  window.scoreEditorScore?.afterStructureChange?.();
}

// 改一批欄位:記下原本的值,收回時放回去,重做時再設一次。
// list:[{ obj, key, value }]。值是陣列或物件時,存的是參照,所以要給新的陣列,不要原地改。
function changeProps(label, list) {
  if (!list.length) return false;
  const before = list.map(({ obj, key }) => [obj, key, obj[key]]);
  const apply = () => { for (const { obj, key, value } of list) obj[key] = value; };
  apply();
  applyEdit(label, () => { for (const [obj, key, value] of before) obj[key] = value; }, apply);
  return true;
}

function showEditorStatus() {
  if (!editor.on) {
    ui.editStatus.textContent = "";
    return;
  }
  if (!editor.note && !editor.beat) {
    ui.editStatus.textContent = "點譜上一個音符開始改";
    return;
  }
  const bar = editor.beat ? editor.beat.voice.bar.index + 1 : "?";
  const stringed = isStringedTrack();
  const where = stringed ? `第 ${bar} 小節 · 第 ${stringForPeople(editor.string)} 弦` : `第 ${bar} 小節`;
  const what = editor.note
    ? (editor.note.isStringed ? `第 ${editor.note.fret} 格` : "選到一個音")
    : (stringed ? "這條弦沒有音" : "這一拍沒有音");
  const typing = editor.typing ? ` · 正在輸入 ${editor.typing}` : "";
  const unsaved = editor.dirty ? " · 尚未存檔" : "";
  const length = editor.beat ? barLengthNote(editor.beat.voice.bar) : "";
  ui.editStatus.textContent = `${where} · ${what}${typing}${unsaved}`;
  // 小節長度不對要一直看得到(只在提示泡泡講一次很容易漏看)
  if (length) ui.editStatus.insertAdjacentHTML("beforeend", ` · <b class="bar-length-warn">⚠️ ${length}</b>`);
  syncEditButtons();
}

// ── 改格位 ──────────────────────────────────────────────────────
// 兩位數要連打(1 然後 2 = 12)。停手 900 毫秒就當這個數字輸入完了。
function typeFret(digit) {
  if (!editor.beat) {
    hint("先點一個音符或一個拍");
    return;
  }
  const next = (editor.typing + digit).slice(-2);
  const asNumber = Number(next);
  const track = editorTrack();
  const maxFret = track?.fretCount ?? 24;

  // 兩位數超出琴格範圍時,當成「重新從這一位開始輸入」
  editor.typing = asNumber > maxFret ? digit : next;
  const before = editor.undo.length;
  setFret(Number(editor.typing));
  // 打兩位數(1 再 2 = 12)是一個動作:第二位跟第一位併成一步,收回一次就回到原本的格數
  if (editor.typing.length === 2 && editor.typedStep && editor.undo.at(-2) === editor.typedStep && editor.undo.length === before + 1) {
    const second = editor.undo.pop();
    const first = editor.undo.pop();
    editor.undo.push({
      label: second.label, structural: false,
      undo: () => { second.undo(); first.undo(); },
      redo: () => { first.redo?.(); second.redo?.(); },
    });
  }
  editor.typedStep = editor.undo.length > before || editor.typing.length === 2 ? editor.undo.at(-1) : editor.typedStep;

  clearTimeout(editor.typingTimer);
  editor.typingTimer = setTimeout(() => {
    editor.typing = "";
    showEditorStatus();
  }, 900);
}

function isStringedTrack() {
  return editorTrack()?.staves?.[0]?.isStringed ?? false;
}

function setFret(fret) {
  if (!isStringedTrack()) {
    hint("這一軌沒有格位。用上下方向鍵改音高", true);
    return;
  }
  const existing = noteOnString(editor.beat, editor.string);
  if (existing) {
    const before = existing.fret;
    if (before === fret) return;
    existing.fret = fret;
    selectNote(existing, false);
    applyEdit(`把第 ${stringForPeople(editor.string)} 弦改成第 ${fret} 格`, () => {
      existing.fret = before;
    }, () => { existing.fret = fret; });
    return;
  }
  addNoteOnString(editor.string, fret);
}

function noteOnString(beat, string) {
  return beat?.notes.find((note) => note.string === string) ?? null;
}

// ── 加音符 ──────────────────────────────────────────────────────
// 在沒有音符的弦上輸入數字,就是新增一個音。跟「改」用同一套操作,不必另外記按鍵。
function addNoteOnString(string, fret) {
  if (!editor.beat) return;
  const beat = editor.beat;
  const note = new alphaTab.model.Note();
  note.string = string;
  note.fret = fret;
  beat.addNote(note);
  selectNote(note, false);
  applyEdit(`在第 ${stringForPeople(string)} 弦加一個第 ${fret} 格的音`, () => {
    beat.removeNote(note);
    if (editor.note === note) editor.note = null;
  }, () => { beat.addNote(note); });
}

// ── 刪音符 ──────────────────────────────────────────────────────
function deleteSelected() {
  const note = editor.note;
  if (!note) {
    hint("先點一個音符");
    return;
  }
  const beat = note.beat;
  const label = note.isStringed ? `第 ${stringForPeople(note.string)} 弦第 ${note.fret} 格` : "這個音";
  beat.removeNote(note);
  editor.note = null;
  editor.beat = beat;
  // 收回時把「原本那個物件」加回去。
  // 一度改成用 string/fret 重建一個新的,鋼琴那種沒有弦的音符音高就整個不見了,而且不報錯。
  applyEdit(`刪掉${label}`, () => {
    beat.addNote(note);
    selectNote(note, false);
  }, () => {
    beat.removeNote(note);
    if (editor.note === note) editor.note = null;
  });
}

// ── 改音長 ──────────────────────────────────────────────────────
// 值就是「幾分音符」:1 全音符、2 二分、4 四分、8 八分、16 十六分、32 三十二分。
const DURATIONS = [
  [1, "全音符"], [2, "二分"], [4, "四分"], [8, "八分"], [16, "十六分"], [32, "三十二分"],
];

function setDuration(value) {
  if (!editor.beat) {
    hint("先點一個音符");
    return;
  }
  const beat = editor.beat;
  const before = beat.duration;
  if (before === value) return;
  beat.duration = value;
  // 音長變短:空出來的時間在這一拍後面補休止符(Guitar Pro 也是這樣),小節才不會少一截。
  // 有三連音的拍不補(長度算法不一樣);變長時不動後面的拍,狀態列會講這一小節多了幾拍。
  const voice = beat.voice;
  const plain = !(beat.tupletNumerator > 0 && beat.tupletNumerator !== beat.tupletDenominator);
  const rests = plain && before > 0 && value > 0 ? restsFor(ticksOf(before, beat.dots) - ticksOf(value, beat.dots)) : [];
  // insertBeat 照「前一拍的編號」插,新插的拍要等重算才有編號,所以一律插在這一拍後面、由後往前插
  const insertRests = () => { for (const r of [...rests].reverse()) voice.insertBeat(beat, r); };
  const removeRests = () => { for (const r of rests) { const at = voice.beats.indexOf(r); if (at >= 0) voice.beats.splice(at, 1); } };
  insertRests();
  const name = DURATIONS.find(([v]) => v === value)?.[1] ?? String(value);
  // 補了休止符就是改了拍數:收回、重做都要等譜排完才動(structural),排到一半改拍數 alphaTab 會丟錯
  applyEdit(`音長改成${name}`, () => { removeRests(); beat.duration = before; }, () => { beat.duration = value; insertRests(); }, rests.length > 0);
  hint(rests.length ? `這一拍改成${name}音符，後面補了 ${rests.length} 個休止符把小節填滿` : `這一拍改成${name}音符`);
}

// 音長 → 長度(四分音符 = 960,alphaTab 的 MIDI 刻度);附點 ×1.5、雙附點 ×1.75
function ticksOf(duration, dots = 0) {
  return (3840 / duration) * (dots === 1 ? 1.5 : dots === 2 ? 1.75 : 1);
}
// 把一段長度拆成最少個休止符(大的先放)
function restsFor(ticks) {
  const out = [];
  let left = ticks;
  for (const d of [1, 2, 4, 8, 16, 32, 64]) {
    while (left >= 3840 / d - 0.5) {
      const r = new alphaTab.model.Beat();
      r.duration = d;
      out.push(r);
      left -= 3840 / d;
    }
  }
  return out;
}

// 這一小節多了或少了幾拍(以四分音符算);剛好就回空字串
function barLengthNote(bar) {
  const expected = bar.masterBar.calculateDuration();
  let longest = 0;
  for (const v of bar.voices) {
    if (v.isEmpty) continue;
    longest = Math.max(longest, v.beats.reduce((n, b) => n + (b.playbackDuration || 0), 0));
  }
  if (!longest || Math.abs(longest - expected) < 1) return "";
  const beats = Math.round((Math.abs(longest - expected) / 960) * 100) / 100;
  return longest > expected ? `這一小節多了 ${beats} 拍` : `這一小節少了 ${beats} 拍`;
}

// ── 改音高(給鋼琴那種沒有弦的音軌用)────────────────────────────
// 弦樂器改的是「第幾格」,鍵盤樂器沒有格位,改的是音高本身。
// alphaTab 把音高拆成 octave 與 tone 兩個欄位,realValue = octave * 12 + tone(實測過)。
function transposeNote(semitones) {
  const note = editor.note;
  if (!note) {
    hint("先點一個音符");
    return;
  }
  const before = { octave: note.octave, tone: note.tone };
  const midi = note.octave * 12 + note.tone + semitones;
  if (midi < 12 || midi > 127) {
    hint("已經到音域的邊界了");
    return;
  }
  const after = { octave: Math.floor(midi / 12), tone: midi % 12 };
  note.octave = after.octave;
  note.tone = after.tone;
  applyEdit(semitones > 0 ? "音高升高半音" : "音高降低半音", () => {
    note.octave = before.octave;
    note.tone = before.tone;
  }, () => {
    note.octave = after.octave;
    note.tone = after.tone;
  });
}

// ── 加減「拍」──────────────────────────────────────────────────
// 加或刪一個拍會改變這一小節的總長度。Guitar Pro 也允許小節不滿或超過,
//    所以這裡不擋,但會在提示裡講出來,避免改完才發現小節長度不對。
function addBeatAfter() {
  const beat = editor.beat;
  if (!beat) {
    hint("先點一個音符或一個拍");
    return;
  }
  const voice = beat.voice;
  const fresh = new alphaTab.model.Beat();
  fresh.duration = beat.duration;   // 跟現在這一拍一樣長,是個休止符
  voice.insertBeat(beat, fresh);
  editor.beat = fresh;
  if (editor.note) paintNote(editor.note, false);
  editor.note = null;
  applyEdit("加一個拍", () => {
    const at = voice.beats.indexOf(fresh);
    if (at >= 0) voice.beats.splice(at, 1);
    editor.beat = beat;
  }, () => { voice.insertBeat(beat, fresh); }, true);   // 改拍數:收回、重做要等譜排完
  hint("加了一個空拍，這一小節會變長。直接按數字就能填音進去");
}

function deleteBeat() {
  const beat = editor.beat;
  if (!beat) {
    hint("先點一個音符或一個拍");
    return;
  }
  const voice = beat.voice;
  if (voice.beats.length <= 1) {
    hint("這一小節只剩一個拍了，刪掉會變成空小節", true);
    return;
  }
  const at = voice.beats.indexOf(beat);
  if (at < 0) return;
  voice.beats.splice(at, 1);
  if (editor.note) paintNote(editor.note, false);
  editor.note = null;
  editor.beat = voice.beats[Math.min(at, voice.beats.length - 1)] ?? null;
  applyEdit("刪掉一個拍", () => {
    voice.beats.splice(at, 0, beat);
    editor.beat = beat;
  }, () => {
    const i = voice.beats.indexOf(beat);
    if (i >= 0) voice.beats.splice(i, 1);
    if (editor.beat === beat) editor.beat = voice.beats[Math.min(i, voice.beats.length - 1)] ?? null;
  }, true);   // 改拍數:收回、重做要等譜排完
  hint("刪掉一個拍，這一小節會變短");
}

// ── 吉他技巧 ────────────────────────────────────────────────────
// 選一個音,按鍵或按鈕加上;再按一次拿掉。每一種技巧只動自己那幾個欄位,彼此不會互相蓋掉。
const TECHNIQUES = {
  hammer: {
    name: "搥弦/勾弦",
    has: (n) => n.isHammerPullOrigin,
    set: (n, on) => [{ obj: n, key: "isHammerPullOrigin", value: on }],
  },
  slide: {
    name: "滑音",
    has: (n) => n.slideOutType !== alphaTab.model.SlideOutType.None,
    set: (n, on) => [{ obj: n, key: "slideOutType", value: on ? alphaTab.model.SlideOutType.Legato : alphaTab.model.SlideOutType.None }],
  },
  vibrato: {
    name: "顫音",
    has: (n) => n.vibrato !== alphaTab.model.VibratoType.None,
    set: (n, on) => [{ obj: n, key: "vibrato", value: on ? alphaTab.model.VibratoType.Slight : alphaTab.model.VibratoType.None }],
  },
  palmMute: {
    name: "悶音",
    has: (n) => n.isPalmMute,
    set: (n, on) => [{ obj: n, key: "isPalmMute", value: on }],
  },
  dead: {
    name: "死音",
    has: (n) => n.isDead,
    set: (n, on) => [{ obj: n, key: "isDead", value: on }],
  },
  letRing: {
    name: "延音",
    has: (n) => n.isLetRing,
    set: (n, on) => [{ obj: n, key: "isLetRing", value: on }],
  },
  tie: {
    name: "連結線",
    has: (n) => n.isTieDestination,
    set: (n, on) => [{ obj: n, key: "isTieDestination", value: on }],
  },
};

// 推弦:沒有 → 全音 → 半音 → 沒有。數值單位是四分之一音(全音 = 4),位置 0~60 是這個音的長度。
function bendLevel(note) {
  if (note.bendType === alphaTab.model.BendType.None || !note.bendPoints?.length) return 0;
  return Math.max(...note.bendPoints.map((p) => p.value));
}
function bendPointsFor(level) {
  if (!level) return null;
  return [new alphaTab.model.BendPoint(0, 0), new alphaTab.model.BendPoint(15, level), new alphaTab.model.BendPoint(60, level)];
}
function toggleBend() {
  const note = requireNote();
  if (!note) return;
  const now = bendLevel(note);
  const next = now === 0 ? 4 : now === 4 ? 2 : 0;
  const points = bendPointsFor(next);
  changeProps(next ? `推弦${next === 4 ? "全音" : "半音"}` : "拿掉推弦", [
    { obj: note, key: "bendType", value: next ? alphaTab.model.BendType.Bend : alphaTab.model.BendType.None },
    { obj: note, key: "bendPoints", value: points },
    { obj: note, key: "maxBendPoint", value: points ? points[1] : null },
  ]);
  hint(next ? `推弦 ${next === 4 ? "全音" : "半音"}，再按一次 B 換下一種` : "拿掉推弦");
}

function requireNote() {
  if (!editor.note) {
    hint("先點一個音符");
    return null;
  }
  return editor.note;
}

function toggleTechnique(id) {
  if (id === "bend") return toggleBend();
  const tech = TECHNIQUES[id];
  const note = requireNote();
  if (!tech || !note) return;
  if (id === "tie" && !note.isTieDestination) {
    // 連結線要接在前一拍同一條弦(鋼琴:同一個音高)的音後面,前面沒有就不給加。
    // 接上之後這個音就是前一個音的延長,音高要跟它一樣。
    const prev = note.beat.previousBeat;
    const match = prev?.notes.find((n) => (note.isStringed ? n.string === note.string : n.realValue === note.realValue));
    if (!match) {
      hint("前一拍同一條弦沒有音，連結線接不上去", true);
      return;
    }
    changeProps("加上連結線", [
      { obj: note, key: "isTieDestination", value: true },
      { obj: note, key: "tieOrigin", value: match },
      { obj: match, key: "tieDestination", value: note },
      ...(note.isStringed ? [{ obj: note, key: "fret", value: match.fret }]
        : [{ obj: note, key: "octave", value: match.octave }, { obj: note, key: "tone", value: match.tone }]),
    ]);
    hint("加上連結線：這個音接著前一個音繼續響，不重新彈");
    return;
  }
  const on = !tech.has(note);
  changeProps(`${on ? "加上" : "拿掉"}${tech.name}`, tech.set(note, on));
  hint(`${on ? "加上" : "拿掉"}${tech.name}`);
}

// ── 休止符、附點、三連音、音長加減 ──────────────────────────────
function toggleRest() {
  const beat = editor.beat;
  if (!beat) { hint("先點一個音符或一個拍"); return; }
  if (!beat.notes.length) { hint("這一拍已經是休止符了。直接按數字就能填音進去"); return; }
  const notes = [...beat.notes];
  const remove = () => { for (const n of notes) beat.removeNote(n); if (notes.includes(editor.note)) editor.note = null; };
  if (editor.note) paintNote(editor.note, false);
  remove();
  applyEdit("改成休止符", () => { for (const n of notes) beat.addNote(n); }, remove);
  hint("這一拍改成休止符");
}

function toggleDot() {
  const beat = editor.beat;
  if (!beat) { hint("先點一個音符或一個拍"); return; }
  const value = beat.dots ? 0 : 1;
  changeProps(value ? "加附點" : "拿掉附點", [{ obj: beat, key: "dots", value }]);
  hint(value ? "加附點，這一拍變成原本的 1.5 倍長" : "拿掉附點");
}

function toggleTriplet() {
  const beat = editor.beat;
  if (!beat) { hint("先點一個音符或一個拍"); return; }
  const on = !(beat.tupletNumerator === 3 && beat.tupletDenominator === 2);
  changeProps(on ? "改成三連音" : "拿掉三連音", [
    { obj: beat, key: "tupletNumerator", value: on ? 3 : -1 },
    { obj: beat, key: "tupletDenominator", value: on ? 2 : -1 },
  ]);
  hint(on ? "改成三連音：三個這種音符佔兩個的長度" : "拿掉三連音");
}

function stepDuration(longer) {
  const beat = editor.beat;
  if (!beat) { hint("先點一個音符"); return; }
  const order = DURATIONS.map(([v]) => v);
  const i = order.indexOf(beat.duration);
  const next = order[Math.max(0, Math.min(order.length - 1, (i < 0 ? 2 : i) + (longer ? -1 : 1)))];
  if (next === beat.duration) { hint(longer ? "已經是全音符了" : "已經是最短的了"); return; }
  setDuration(next);
}

// ── 選的那一段 ────────────────────────────────────────────────
// 拖曳選起來的範圍(循環用的同一個範圍)換成小節編號;沒選範圍就是現在這一拍所在的小節。
function selectedBarIndexes() {
  const range = state.api?.playbackRange;
  if (range && range.endTick > range.startTick) {
    const from = barAtTick(range.startTick) - 1;
    const to = barAtTick(range.endTick - 1) - 1;
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }
  return editor.beat ? [editor.beat.voice.bar.index] : [];
}

// 整段升降半音:有拖曳選一段就整段,沒有就只動選到的那個音
function shiftSelection(semitones) {
  const track = editorTrack();
  const bars = state.api?.playbackRange ? selectedBarIndexes() : [];
  const notes = [];
  if (bars.length) {
    for (const staff of track?.staves ?? []) {
      for (const i of bars) for (const voice of staff.bars[i]?.voices ?? []) for (const beat of voice.beats) notes.push(...beat.notes);
    }
  } else if (editor.note) notes.push(editor.note);
  if (!notes.length) { hint("先點一個音符，或在譜上拖曳選一段"); return; }
  const changes = [];
  for (const n of notes) {
    if (n.isPercussion) continue;
    if (n.isStringed) {
      const fret = n.fret + semitones;
      if (fret < 0 || fret > (track?.fretCount ?? 24)) {
        hint(`有音已經在第 ${n.fret} 格，再${semitones > 0 ? "升" : "降"}就超出琴格了，這一段沒有動`, true);
        return;
      }
      changes.push({ obj: n, key: "fret", value: fret });
    } else {
      const midi = n.octave * 12 + n.tone + semitones;
      changes.push({ obj: n, key: "octave", value: Math.floor(midi / 12) }, { obj: n, key: "tone", value: midi % 12 });
    }
  }
  const where = bars.length ? `第 ${bars[0] + 1} 到 ${bars.at(-1) + 1} 小節` : "這個音";
  changeProps(`${where}${semitones > 0 ? "升" : "降"}半音`, changes);
  hint(`${where}整段${semitones > 0 ? "升" : "降"}半音（${notes.length} 個音）`);
}

// ── 鍵盤表:每個鍵只做一件事 ────────────────────────────────────
// 測試會檢查這張表沒有重複的鍵,說明視窗的「鍵盤」頁也照這張表。
const EDIT_KEYS = [
  { key: "h", label: "搥弦/勾弦", run: () => toggleTechnique("hammer") },
  { key: "s", label: "滑音", run: () => toggleTechnique("slide") },
  { key: "b", label: "推弦（全音 → 半音 → 拿掉）", run: () => toggleTechnique("bend") },
  { key: "v", label: "顫音", run: () => toggleTechnique("vibrato") },
  { key: "p", label: "悶音", run: () => toggleTechnique("palmMute") },
  { key: "x", label: "死音", run: () => toggleTechnique("dead") },
  { key: "l", label: "延音", run: () => toggleTechnique("letRing") },
  { key: "t", label: "連結線", run: () => toggleTechnique("tie") },
  { key: "r", label: "改成休止符", run: toggleRest },
  { key: ".", label: "附點", run: toggleDot },
  { key: "#", label: "三連音（Shift + 3）", run: toggleTriplet },
  { key: "-", label: "音長短一級", run: () => stepDuration(false) },
  { key: "=", label: "音長長一級", run: () => stepDuration(true) },
];

// 編輯列的按鈕狀態跟著選到的音:有這個技巧的按鈕亮著
function syncEditButtons() {
  const note = editor.note;
  for (const b of all("[data-tech]")) {
    const id = b.dataset.tech;
    const on = note ? (id === "bend" ? bendLevel(note) > 0 : TECHNIQUES[id]?.has(note)) : false;
    b.classList.toggle("is-on", Boolean(on));
  }
  const beat = editor.beat;
  for (const b of all("[data-beat-edit]")) {
    const id = b.dataset.beatEdit;
    const on = beat && (id === "dot" ? beat.dots > 0 : id === "triplet" ? beat.tupletNumerator === 3 : id === "rest" ? !beat.notes.length : false);
    b.classList.toggle("is-on", Boolean(on));
  }
  for (const b of all("[data-duration]")) b.classList.toggle("is-on", Number(b.dataset.duration) === beat?.duration);
  window.scoreEditorScore?.syncScoreFields?.();
}

function setEditTab(tab) {
  editor.tab = tab;
  for (const b of all("[data-edit-tab]")) b.classList.toggle("is-on", b.dataset.editTab === tab);
  for (const page of all("[data-edit-page]")) page.hidden = page.dataset.editPage !== tab;
}

// ── 換弦、換音符 ────────────────────────────────────────────────
// 給人看的弦號:吉他手講的「第 1 弦」是最細、最高音那條,跟 alphaTab 的編號剛好相反。
function stringForPeople(string) {
  const count = editorTrack()?.staves?.[0]?.stringTuning?.tunings?.length || 6;
  return count - string + 1;
}

function moveString(step) {
  const track = editorTrack();
  const count = track?.staves?.[0]?.stringTuning?.tunings?.length || 6;
  editor.string = Math.max(1, Math.min(count, editor.string + step));
  const here = noteOnString(editor.beat, editor.string);
  if (here) selectNote(here);
  else {
    if (editor.note) paintNote(editor.note, false);
    editor.note = null;
    redrawKeepingPosition();
    showEditorStatus();
  }
}

function moveBeat(step) {
  const beat = editor.beat;
  if (!beat) return;
  const next = step > 0 ? beat.nextBeat : beat.previousBeat;
  if (!next) {
    hint(step > 0 ? "已經是最後一個拍了" : "已經是第一個拍了");
    return;
  }
  editor.beat = next;
  const here = noteOnString(next, editor.string) ?? next.notes[0] ?? null;
  if (here) selectNote(here);
  else {
    if (editor.note) paintNote(editor.note, false);
    editor.note = null;
    redrawKeepingPosition();
    showEditorStatus();
  }
}

// ── 存檔 ────────────────────────────────────────────────────────
// 寫回 Guitar Pro 7 格式(.gp)。TuxGuitar 與 Guitar Pro 都讀得懂,我們自己也讀得懂。
// 鼓組清單:Guitar Pro 5 以前的檔,鼓軌上沒有鼓組清單,音符記的是打擊樂器編號,播放時 alphaTab 照編號查內建清單。
// 存成 .gp 時 alphaTab 卻把同一個數字當成「內建清單的第幾項」寫進去,讀回來小鼓變成邦哥鼓。
// 所以存檔前先把內建清單放到軌上、音符改記第幾項,存完放回原樣。
// alphaTab 沒有開放內建清單:存一份只有一軌空鼓的譜再讀回來,讀回來的那一軌就帶著整份清單,順序跟存檔用的一樣。
let builtinDrumKit = null;
function drumKit() {
  if (builtinDrumKit) return builtinDrumKit;
  const M = alphaTab.model;
  const score = new M.Score();
  score.addMasterBar(new M.MasterBar());
  const track = new M.Track();
  const staff = new M.Staff();
  staff.isPercussion = true;
  track.addStaff(staff);
  const bar = new M.Bar();
  staff.addBar(bar);
  const voice = new M.Voice();
  bar.addVoice(voice);
  const beat = new M.Beat();
  beat.isEmpty = true;
  voice.addBeat(beat);
  score.addTrack(track);
  score.finish(state.api.settings);
  const bytes = new alphaTab.exporter.Gp7Exporter().export(score, state.api.settings);
  builtinDrumKit = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, state.api.settings).tracks[0].percussionArticulations;
  return builtinDrumKit;
}

function withDrumKit(work) {
  const restore = [];
  for (const track of state.api?.score?.tracks ?? []) {
    if (!track.isPercussion || track.percussionArticulations.length) continue;
    const kit = drumKit();
    // 播放時同一個編號有好幾項,alphaTab 用的是最後一項
    const indexOf = new Map(kit.map((a, i) => [a.id, i]));
    const notes = [];
    for (const staff of track.staves) for (const bar of staff.bars) for (const voice of bar.voices) for (const beat of voice.beats) {
      for (const note of beat.notes) if (indexOf.has(note.percussionArticulation)) notes.push([note, note.percussionArticulation]);
    }
    track.percussionArticulations = kit.slice();
    for (const [note, id] of notes) note.percussionArticulation = indexOf.get(id);
    restore.push(() => {
      track.percussionArticulations = [];
      for (const [note, id] of notes) note.percussionArticulation = id;
    });
  }
  try {
    return work();
  } finally {
    restore.forEach((undo) => undo());
  }
}

function exportGp() {
  return withoutSelectionColor(() => withDrumKit(() =>
    withFileStaves(() => new alphaTab.exporter.Gp7Exporter().export(state.api.score, state.api.settings))));
}

function saveScore() {
  try {
    const clean = exportGp();
    const suffix = window.scoreRetune?.fileSuffix() ?? "";
    const name = `${state.api.score.title || "score"}${suffix}`.replace(/[\\/:*?"<>|]+/g, "_");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([clean], { type: "application/octet-stream" }));
    link.download = `${name}.gp`;
    link.click();
    URL.revokeObjectURL(link.href);
    editor.dirty = false;
    showEditorStatus();
    hint(`已存成 ${name}.gp，存到你的「下載」資料夾`);
  } catch (error) {
    hint(`存檔失敗：${error?.message ?? error}`, true);
  }
}

// 選取用的藍色不能跟著存進檔案 —— 那是畫面上的東西,不是樂譜的內容。
function withoutSelectionColor(fn) {
  const note = editor.note;
  if (note) paintNote(note, false);
  try {
    return window.scoreRetune ? window.scoreRetune.withoutMarks(fn) : fn();
  } finally {
    if (note) paintNote(note, true);
  }
}

// ── 開關編輯模式 ────────────────────────────────────────────────
function setEditMode(on) {
  editor.on = on;
  ui.app.dataset.editing = String(on);
  ui.editButton.classList.toggle("is-on", on);
  ui.editBar.hidden = !on;
  if (on) {
    state.api.pause();
    // 編輯時要點得到音符。這個設定要開,alphaTab 才會記每個音符的位置。
    // 手機、平板沒有實體鍵盤:音符頁多一排格位數字(player.css 的 .edit-keypad)
    hint(matchMedia("(pointer: coarse)").matches ? "點譜上一個音符，再按底下的數字改格位" : "點譜上一個音符，然後用鍵盤改它");
  } else {
    if (editor.note) paintNote(editor.note, false);
    editor.note = null;
    editor.beat = null;
    redrawKeepingPosition();
  }
  showEditorStatus();
}

// ── 接上畫面 ────────────────────────────────────────────────────
function wireEditor(api) {
  api.noteMouseDown.on((note) => {
    if (!editor.on) return;
    whenIdle(() => selectNote(note));
  });
  api.beatMouseDown.on((beat) => {
    if (!editor.on || !beat) return;
    whenIdle(() => selectEmptyBeat(beat));
  });
}

// 點到小節裡沒有音符的位置也要選得到,不然加不了新的音
function selectEmptyBeat(beat) {
  if (beat.notes.length) return;
  if (editor.note) paintNote(editor.note, false);
  editor.note = null;
  editor.beat = beat;
  redrawKeepingPosition();
  showEditorStatus();
}

ui.editButton.addEventListener("click", () => setEditMode(!editor.on));
// 按鈕跟鍵盤走同一條隊伍(理由見上面的 gate)
const queuedClick = (el, fn) => el?.addEventListener("click", () => whenIdle(fn));
queuedClick(ui.editSave, saveScore);
queuedClick(ui.editUndo, undoLast);
queuedClick(document.querySelector("#edit-redo"), redoLast);
for (const b of all("[data-edit-tab]")) b.addEventListener("click", () => setEditTab(b.dataset.editTab));
for (const b of all("[data-tech]")) queuedClick(b, () => toggleTechnique(b.dataset.tech));
for (const b of all("[data-beat-edit]")) {
  queuedClick(b, () => ({ dot: toggleDot, triplet: toggleTriplet, rest: toggleRest })[b.dataset.beatEdit]?.());
}
for (const b of all("[data-shift]")) queuedClick(b, () => shiftSelection(Number(b.dataset.shift)));
queuedClick(ui.editDelete, deleteSelected);
queuedClick(ui.beatAdd, addBeatAfter);
queuedClick(ui.beatDelete, deleteBeat);
// 螢幕上的格位數字(手機、平板用):跟按實體數字鍵一樣,兩位數連著按
for (const b of all("[data-fret-key]")) {
  const k = b.dataset.fretKey;
  queuedClick(b, () => {
    if (/^[0-9]$/.test(k)) typeFret(k);
    else if (isStringedTrack()) moveString(k === "up" ? 1 : -1);
    else transposeNote(k === "up" ? 1 : -1);
  });
}

for (const button of all("[data-duration]")) {
  queuedClick(button, () => setDuration(Number(button.dataset.duration)));
}

document.addEventListener("keydown", (event) => {
  if (!editor.on) return;
  if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
  if (document.querySelector("dialog[open]")) return;
  // 每個按鍵的動作都排進同一條隊伍:排譜中按的鍵,等排完照順序做,不會插隊也不會丟掉
  const act = (fn) => { event.preventDefault(); whenIdle(fn); };
  const key = event.key.toLowerCase();
  const command = event.metaKey || event.ctrlKey;

  if (command && key === "z") return act(event.shiftKey ? redoLast : undoLast);
  if (command && key === "y") return act(redoLast);
  if (command && (key === "c" || key === "v")) {
    // 有選到文字(例如說明視窗)時不搶,讓瀏覽器照常複製
    if (String(window.getSelection?.() ?? "")) return;
    return act(key === "c" ? () => window.scoreEditorScore?.copyBars() : () => window.scoreEditorScore?.pasteBars());
  }
  if (command && key === "s") return act(saveScore);
  if (command || event.altKey) return;

  // Shift + 3 是三連音,不是格位 3。看實體按鍵(event.code):非美式鍵盤 Shift + 3 打出來的不一定是「#」
  if (event.shiftKey && event.code === "Digit3") return act(toggleTriplet);
  if (/^[0-9]$/.test(event.key) && !event.shiftKey) return act(() => typeFret(event.key));
  if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    return act(() => shiftSelection(event.key === "ArrowUp" ? 1 : -1));
  }
  const mapped = EDIT_KEYS.find((k) => k.key === key || (k.key === "=" && event.key === "+"));
  if (mapped) return act(mapped.run);
  switch (event.key) {
    // 上下鍵:有弦的樂器是換弦,鍵盤樂器沒有弦可換,改的是音高。
    // 往上 = 六線譜上面那條 = 音比較高的弦 = alphaTab 的弦號 +1
    case "ArrowUp": return act(() => (isStringedTrack() ? moveString(1) : transposeNote(1)));
    case "ArrowDown": return act(() => (isStringedTrack() ? moveString(-1) : transposeNote(-1)));
    case "ArrowLeft": return act(() => moveBeat(-1));
    case "ArrowRight": return act(() => moveBeat(1));
    case "Backspace":
    case "Delete": return act(deleteSelected);
    case "Escape": return act(() => selectNote(null));
    default: return undefined;
  }
}, true);

// 改了東西還沒存就想關掉視窗,要攔一下
window.addEventListener("beforeunload", (event) => {
  if (!editor.dirty) return;
  event.preventDefault();
  event.returnValue = "";
});

// 換歌、開別的檔也一樣會把改動洗掉,而且比關分頁更容易誤按。
// 沒有這一步時,改完直接換歌會讓改動消失,而且不會有任何提示。
// 這個函式給 player.js 在換譜之前呼叫。
function confirmDiscardEdits(what) {
  if (!editor.dirty) return true;
  const ok = window.confirm(
    `你改了譜還沒存。${what}會把改動丟掉。\n\n` +
    "按「取消」回去存檔（編輯工具列的「存成 .gp 檔」），按「確定」丟掉改動。",
  );
  if (ok) {
    editor.dirty = false;
    editor.undo.length = 0;
    editor.note = null;
    editor.beat = null;
    showEditorStatus();
  }
  return ok;
}

window.scoreEditorGuard = { confirmDiscardEdits, isDirty: () => editor.dirty };

// 給自動測試用
window.scoreEditor = {
  getSnapshot: () => ({
    on: editor.on,
    dirty: editor.dirty,
    undoDepth: editor.undo.length,
    redoDepth: editor.redo.length,
    tab: editor.tab,
    tech: editor.note ? Object.fromEntries([...Object.keys(TECHNIQUES).map((id) => [id, Boolean(TECHNIQUES[id].has(editor.note))]), ["bend", bendLevel(editor.note)]]) : null,
    dots: editor.beat?.dots ?? null,
    triplet: editor.beat ? editor.beat.tupletNumerator === 3 : null,
    rest: editor.beat ? !editor.beat.notes.length : null,
    busy: gateBusy() || gate.queue.length > 0,
    keys: EDIT_KEYS.map((k) => k.key),
    string: editor.string,
    stringForPeople: stringForPeople(editor.string),
    // 這條弦的空弦音高:測「往上鍵是不是換到比較高的弦」用
    stringOpen: (() => {
      const tunings = editorTrack()?.staves?.[0]?.stringTuning?.tunings ?? [];
      return tunings[tunings.length - editor.string] ?? null;
    })(),
    fret: editor.note?.fret ?? null,
    hasNote: Boolean(editor.note),
    hasBeat: Boolean(editor.beat),
    duration: editor.beat?.duration ?? null,
    stringed: isStringedTrack(),
    midi: editor.note && !editor.note.isStringed
      ? editor.note.octave * 12 + editor.note.tone : null,
    beatsInBar: editor.beat?.voice?.beats.length ?? null,
    typing: editor.typing,
    status: ui.editStatus.textContent,
  }),
  setEditMode,
  selectFirstNote: () => {
    const track = editorTrack();
    for (const staff of track?.staves ?? []) {
      for (const bar of staff?.bars ?? []) {
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            if (beat.notes.length) { selectNote(beat.notes[0]); return true; }
          }
        }
      }
    }
    return false;
  },
  typeFret,
  select: (note) => selectNote(note),
  selectBeat: (beat) => {
    if (editor.note) paintNote(editor.note, false);
    editor.note = null;
    editor.beat = beat;
    showEditorStatus();
  },
  setDuration,
  deleteSelected,
  undoLast,
  redoLast,
  toggleTechnique,
  toggleRest,
  toggleDot,
  toggleTriplet,
  stepDuration,
  shiftSelection,
  setEditTab,
  // 測試用:等排隊的操作都做完、排譜也結束
  idle: () => new Promise((resolve) => {
    const check = () => (gateBusy() || gate.queue.length ? setTimeout(check, 50) : resolve(true));
    check();
  }),
  moveString,
  moveBeat,
  transposeNote,
  addBeatAfter,
  deleteBeat,
  exportBytes: () => exportGp().length,
  exportGp,
};

// editor.js 在 player.js 之後才執行,所以這時 state.api 已經建好了。
if (state.api) wireEditor(state.api);
