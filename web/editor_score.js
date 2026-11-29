// 樂譜編輯的第二半:小節與整份譜層級的改動。
// 插入/刪除小節、複製貼上小節、速度拍號調號、歌詞和弦名、新增音軌、新的空白譜。
//
// 跟 editor.js 共用同一套收回/重做(applyEdit),每一步都給 undo 與 redo。
//
// 小節為什麼要自己接線:alphaTab 只提供「加在最後面」(addMasterBar / addBar),
//    插在中間要自己把陣列接好,再重算每個小節的編號、前後關係、起點刻度與反覆記號分組。
//    relinkBars() 就是做這件事;漏了任何一項,播放位置或反覆記號會錯,而且不會報錯。

function scoreNow() {
  return state.api?.score ?? null;
}

// 現在在第幾小節(0 起算):選到的拍 > 播放位置
function currentBarIndex() {
  if (editor.beat) return editor.beat.voice.bar.index;
  return Math.max(0, barAtTick(state.api?.tickPosition ?? 0) - 1);
}

function relinkBars(score) {
  const mbs = score.masterBars;
  mbs.forEach((mb, i) => {
    mb.score = score;
    mb.index = i;
    mb.previousMasterBar = mbs[i - 1] ?? null;
    mb.nextMasterBar = mbs[i + 1] ?? null;
    mb.start = i === 0 ? 0 : mbs[i - 1].start + (mbs[i - 1].isAnacrusis ? 0 : mbs[i - 1].calculateDuration());
  });
  score.rebuildRepeatGroups();
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      staff.bars.forEach((bar, i) => {
        bar.staff = staff;
        bar.index = i;
        bar.previousBar = staff.bars[i - 1] ?? null;
        bar.nextBar = staff.bars[i + 1] ?? null;
      });
    }
  }
}

// 一個小節的休止符:4/4 放一個全休止符,其他拍號照拍數放(3/4 = 三個四分休止符)
function fillRests(voice, numerator, denominator) {
  const whole = numerator === denominator;
  const count = whole ? 1 : numerator;
  for (let i = 0; i < count; i += 1) {
    const beat = new alphaTab.model.Beat();
    beat.duration = whole ? 1 : denominator;
    voice.addBeat(beat);
  }
}

function emptyBar(template, masterBar) {
  const bar = new alphaTab.model.Bar();
  if (template) {
    bar.clef = template.clef;
    bar.clefOttava = template.clefOttava;
    bar.keySignature = template.keySignature;
    bar.keySignatureType = template.keySignatureType;
  }
  const voice = new alphaTab.model.Voice();
  bar.addVoice(voice);
  fillRests(voice, masterBar.timeSignatureNumerator, masterBar.timeSignatureDenominator);
  // 聲部數要跟旁邊的小節一樣:alphaTab 會把每個聲部跟前一小節同一個聲部接起來,少一個就整份譜算不下去。
  // 第二個以後的聲部放一個「空拍」,跟 Guitar Pro 檔裡沒用到的聲部一樣。
  for (let v = 1; v < (template?.voices.length ?? 1); v += 1) {
    const extra = new alphaTab.model.Voice();
    const empty = new alphaTab.model.Beat();
    empty.isEmpty = true;
    empty.duration = 1;
    extra.addBeat(empty);
    bar.addVoice(extra);
  }
  return bar;
}

// 一筆「小節」紀錄:從第 at 小節開始的幾個小節,包含每一軌每個譜表的那一格。收回與重做都用同一筆。
function takeBars(at, count) {
  const score = scoreNow();
  const record = { at, masterBars: score.masterBars.splice(at, count), staves: [] };
  for (const track of score.tracks) {
    for (const staff of track.staves) record.staves.push([staff, staff.bars.splice(at, count)]);
  }
  relinkBars(score);
  return record;
}

function putBars(record) {
  const score = scoreNow();
  score.masterBars.splice(record.at, 0, ...record.masterBars);
  for (const [staff, bars] of record.staves) staff.bars.splice(record.at, 0, ...bars);
  relinkBars(score);
}

function newBarsRecord(at, count, templateIndex) {
  const score = scoreNow();
  const ref = score.masterBars[Math.max(0, Math.min(templateIndex, score.masterBars.length - 1))];
  const record = { at, masterBars: [], staves: [] };
  for (let k = 0; k < count; k += 1) {
    const mb = new alphaTab.model.MasterBar();
    mb.timeSignatureNumerator = ref.timeSignatureNumerator;
    mb.timeSignatureDenominator = ref.timeSignatureDenominator;
    mb.timeSignatureCommon = ref.timeSignatureCommon;
    mb.tripletFeel = ref.tripletFeel;
    record.masterBars.push(mb);
  }
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const template = staff.bars[Math.max(0, Math.min(templateIndex, staff.bars.length - 1))];
      record.staves.push([staff, record.masterBars.map((mb) => emptyBar(template, mb))]);
    }
  }
  return record;
}

function clearSelection() {
  if (editor.note) paintNote(editor.note, false);
  editor.note = null;
  editor.beat = null;
}

function insertBar(after) {
  const score = scoreNow();
  if (!score) return;
  const here = currentBarIndex();
  const at = after ? here + 1 : here;
  const record = newBarsRecord(at, 1, here);
  putBars(record);
  clearSelection();
  editor.beat = record.staves.find(([staff]) => staff.track === editorTrack())?.[1][0]?.voices[0]?.beats[0] ?? null;
  applyEdit(`在第 ${at + 1} 小節插入一個空小節`, () => { takeBars(record.at, 1); clearSelection(); }, () => putBars(record), true);
  afterStructureChange();
  hint(`插入了第 ${at + 1} 小節（空的），後面的小節往後移`);
}

function deleteBar() {
  const score = scoreNow();
  if (!score) return;
  if (score.masterBars.length <= 1) { hint("只剩一個小節了，不能再刪", true); return; }
  const at = currentBarIndex();
  clearSelection();
  const record = takeBars(at, 1);
  applyEdit(`刪掉第 ${at + 1} 小節`, () => putBars(record), () => { takeBars(record.at, 1); clearSelection(); }, true);
  afterStructureChange();
  hint(`刪掉第 ${at + 1} 小節（所有音軌的這一小節都刪掉了）`);
}

// ── 複製、貼上 ────────────────────────────────────────────────
// 只複製看得到的那一軌。貼上 = 從現在這一小節開始蓋過去,不夠的小節自動在最後面補。
const NOTE_FIELDS = ["accentuated", "bendType", "bendStyle", "fret", "string", "octave", "tone", "percussionArticulation",
  "isVisible", "isLeftHandTapped", "isHammerPullOrigin", "harmonicType", "harmonicValue", "isGhost", "isLetRing",
  "isPalmMute", "isDead", "isStaccato", "slideInType", "slideOutType", "vibrato", "isTieDestination",
  "leftHandFinger", "rightHandFinger", "trillValue", "trillSpeed", "durationPercent", "accidentalMode", "dynamics", "ornament"];
// isEmpty 一定要帶:空聲部裡的佔位拍沒帶到,貼過去會變成一個真的休止符(而且存進檔案)
const BEAT_FIELDS = ["duration", "dots", "isLetRing", "isPalmMute", "text", "tupletNumerator", "tupletDenominator",
  "vibrato", "chordId", "graceType", "pickStroke", "dynamics", "fade", "slashed", "brushType", "brushDuration", "crescendo",
  "isEmpty", "ottava", "isLegatoOrigin", "tap", "slap", "pop", "deadSlapped", "whammyBarType", "whammyStyle",
  "tremoloPicking", "beamingMode", "wahPedal", "golpe", "rasgueado", "barreFret", "barreShape", "fermata"];

function cloneNote(note) {
  const copy = new alphaTab.model.Note();
  for (const key of NOTE_FIELDS) copy[key] = note[key];
  if (note.bendPoints?.length) {
    copy.bendPoints = null;
    copy.maxBendPoint = null;
    const type = note.bendType;
    for (const p of note.bendPoints) copy.addBendPoint(new alphaTab.model.BendPoint(p.offset, p.value));
    copy.bendType = type;
  }
  return copy;
}

function cloneBeat(beat) {
  const copy = new alphaTab.model.Beat();
  for (const key of BEAT_FIELDS) copy[key] = beat[key];
  copy.lyrics = beat.lyrics ? beat.lyrics.slice() : null;
  if (beat.whammyBarPoints?.length) {
    const type = beat.whammyBarType;
    copy.whammyBarPoints = null;
    for (const p of beat.whammyBarPoints) copy.addWhammyBarPoint(new alphaTab.model.BendPoint(p.offset, p.value));
    copy.whammyBarType = type;
  }
  for (const note of beat.notes) copy.addNote(cloneNote(note));
  return copy;
}

function copyBars() {
  const track = editorTrack();
  const bars = selectedBarIndexes();
  if (!track || !bars.length) { hint("先點一個音符，或在譜上拖曳選幾個小節"); return; }
  editor.clipboard = {
    stringCount: track.staves[0]?.stringTuning?.tunings?.length ?? 0,
    bars: bars.map((i) => track.staves.map((staff) => (staff.bars[i]?.voices ?? []).map((v) => v.beats.map(cloneBeat)))),
  };
  hint(`複製了第 ${bars[0] + 1}${bars.length > 1 ? ` 到 ${bars.at(-1) + 1}` : ""} 小節（${bars.length} 個）。點要貼的小節，按 Command + V`);
}

function pasteBars() {
  const clip = editor.clipboard;
  const track = editorTrack();
  if (!clip) { hint("還沒有複製任何小節。選好小節按 Command + C"); return; }
  if (!track) return;
  const strings = track.staves[0]?.stringTuning?.tunings?.length ?? 0;
  if (strings !== clip.stringCount) {
    hint(`複製的是 ${clip.stringCount || "沒有弦"}${clip.stringCount ? " 弦" : ""}的譜，這一軌是 ${strings || "沒有弦"}${strings ? " 弦" : ""}，貼不過去`, true);
    return;
  }
  const score = scoreNow();
  const at = currentBarIndex();
  const need = at + clip.bars.length - score.masterBars.length;
  const added = need > 0 ? newBarsRecord(score.masterBars.length, need, score.masterBars.length - 1) : null;
  if (added) putBars(added);

  // 每個要被蓋掉的聲部,記下原本的拍;貼上的拍每次重做都用同一批複本
  const changes = [];
  clip.bars.forEach((staves, k) => {
    staves.forEach((voices, s) => {
      const bar = track.staves[s]?.bars[at + k];
      if (!bar) return;
      voices.forEach((beats, v) => {
        let voice = bar.voices[v];
        let created = false;
        if (!voice) { voice = new alphaTab.model.Voice(); created = true; }
        changes.push({ bar, voice, created, before: voice.beats, after: beats.map(cloneBeat) });
      });
    });
  });
  const apply = () => {
    for (const c of changes) {
      if (c.created && !c.bar.voices.includes(c.voice)) c.bar.addVoice(c.voice);
      c.voice.beats = [];
      for (const beat of c.after) c.voice.addBeat(beat);
    }
  };
  const revert = () => {
    for (const c of changes) {
      c.voice.beats = c.before;
      if (c.created) {
        const i = c.bar.voices.indexOf(c.voice);
        if (i >= 0) c.bar.voices.splice(i, 1);
      }
    }
  };
  clearSelection();
  apply();
  applyEdit(`貼上 ${clip.bars.length} 個小節到第 ${at + 1} 小節`,
    () => { revert(); if (added) takeBars(added.at, added.masterBars.length); clearSelection(); },
    () => { if (added) putBars(added); apply(); }, true);
  afterStructureChange();
  hint(`貼上了 ${clip.bars.length} 個小節，從第 ${at + 1} 小節開始${added ? `（最後面補了 ${need} 個小節）` : ""}`);
}

// ── 速度、拍號、調號:從這一小節開始 ────────────────────────────
function setTempo(bpm) {
  const score = scoreNow();
  const value = Math.round(Number(bpm));
  if (!score || !(value >= 20 && value <= 400)) { hint("速度要在 20 到 400 之間", true); return; }
  const mb = score.masterBars[currentBarIndex()];
  const automation = alphaTab.model.Automation.buildTempoAutomation(false, 0, value, 2);
  const rest = mb.tempoAutomations.filter((a) => a.ratioPosition > 0);
  changeProps(`第 ${mb.index + 1} 小節起速度改成 ${value}`, [{ obj: mb, key: "tempoAutomations", value: [automation, ...rest] }]);
  updateTempo();
  hint(`從第 ${mb.index + 1} 小節起，速度 ♩ = ${value}`);
}

// 拍號與調號都是「從這一小節起,一直到原本下一次換的地方」,跟 Guitar Pro 一樣
function setTimeSignature(numerator, denominator) {
  const score = scoreNow();
  const num = Math.round(Number(numerator));
  const den = Number(denominator);
  if (!score || !(num >= 1 && num <= 32) || ![1, 2, 4, 8, 16, 32].includes(den)) { hint("拍號不對", true); return; }
  const start = currentBarIndex();
  const first = score.masterBars[start];
  const old = [first.timeSignatureNumerator, first.timeSignatureDenominator];
  const changes = [];
  for (let i = start; i < score.masterBars.length; i += 1) {
    const mb = score.masterBars[i];
    if (mb.timeSignatureNumerator !== old[0] || mb.timeSignatureDenominator !== old[1]) break;
    changes.push({ obj: mb, key: "timeSignatureNumerator", value: num }, { obj: mb, key: "timeSignatureDenominator", value: den },
      { obj: mb, key: "timeSignatureCommon", value: false });
  }
  changeProps(`第 ${start + 1} 小節起拍號改成 ${num}/${den}`, changes);
  hint(`從第 ${start + 1} 小節起拍號 ${num}/${den}。原本的音不會自動重排，小節可能不滿或超過`);
}

function setKeySignature(fifths, minor) {
  const score = scoreNow();
  const f = Math.round(Number(fifths));
  if (!score || !(f >= -7 && f <= 7)) return;
  const start = currentBarIndex();
  const type = minor ? alphaTab.model.KeySignatureType.Minor : alphaTab.model.KeySignatureType.Major;
  const changes = [];
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      if (staff.isPercussion) continue;
      const first = staff.bars[start];
      if (!first) continue;
      const old = [first.keySignature, first.keySignatureType];
      for (let i = start; i < staff.bars.length; i += 1) {
        const bar = staff.bars[i];
        if (bar.keySignature !== old[0] || bar.keySignatureType !== old[1]) break;
        changes.push({ obj: bar, key: "keySignature", value: f }, { obj: bar, key: "keySignatureType", value: type });
      }
    }
  }
  const name = window.scoreTheory?.keyInfo(f, minor).name ?? "";
  changeProps(`第 ${start + 1} 小節起調號改成 ${name}`, changes);
  hint(`從第 ${start + 1} 小節起調號 ${name}。音高沒有變，只改譜上的升降記號`);
}

// ── 歌詞、和弦名:打在選到的那一拍 ──────────────────────────────
function setLyric(text) {
  const beat = editor.beat;
  if (!beat) { hint("先點一個音符或一個拍"); return false; }
  const value = text.trim() ? [text.trim()] : null;
  changeProps(value ? `第 ${beat.voice.bar.index + 1} 小節加歌詞「${text.trim()}」` : "拿掉歌詞", [{ obj: beat, key: "lyrics", value }]);
  return true;
}

let chordCounter = 0;
function setChordName(text) {
  const beat = editor.beat;
  if (!beat) { hint("先點一個音符或一個拍"); return false; }
  const name = text.trim();
  if (!name) {
    changeProps("拿掉和弦名", [{ obj: beat, key: "chordId", value: null }]);
    return true;
  }
  const staff = beat.voice.bar.staff;
  chordCounter += 1;
  const id = `user-${Date.now().toString(36)}-${chordCounter}`;
  const chord = new alphaTab.model.Chord();
  chord.name = name;
  chord.showDiagram = false;
  chord.showFingering = false;
  staff.addChord(id, chord);
  changeProps(`第 ${beat.voice.bar.index + 1} 小節寫上和弦 ${name}`, [{ obj: beat, key: "chordId", value: id }]);
  return true;
}

// ── 歌名、作者 ──────────────────────────────────────────────
// 存檔的檔名也照歌名取。空白譜一開始叫「新的譜」,這裡改。
function setScoreInfo(title, artist) {
  const score = scoreNow();
  if (!score) return false;
  const t = String(title ?? "").trim().slice(0, 120);
  const a = String(artist ?? "").trim().slice(0, 120);
  if (!t) { hint("歌名不能空白", true); return false; }
  const list = [];
  if (t !== score.title) list.push({ obj: score, key: "title", value: t });
  if (a !== score.artist) list.push({ obj: score, key: "artist", value: a });
  if (!list.length) return false;
  changeProps(`歌名改成「${t}」`, list);
  showSongInfo();
  hint(`歌名「${t}」${a ? `、作者「${a}」` : ""}，存檔的檔名也會用這個`);
  return true;
}

// 左上角的歌名按鈕與旁邊那一行跟著譜走(收回、重做也一樣)
function showSongInfo() {
  const score = scoreNow();
  if (!score) return;
  // 譜裡沒有歌名(開啟的檔案沒寫)就留著原本寫的檔名
  if (score.title) ui.songLabel.textContent = score.artist ? `${score.title} — ${score.artist}` : score.title;
  window.scoreShowSongMeta?.(score);
}

// ── 新增音軌 ────────────────────────────────────────────────
const NEW_TRACKS = {
  guitar: { name: "吉他", program: 25, tuning: [64, 59, 55, 50, 45, 40], clef: "G2" },
  bass: { name: "貝斯", program: 33, tuning: [43, 38, 33, 28], clef: "F4" },
  piano: { name: "鋼琴", program: 0, tuning: null, clef: "G2" },
};

// 每一軌要兩個自己的 MIDI 聲道;第 10 聲道(編號 9)是鼓專用,不能拿
function freeChannels(score) {
  const used = new Set();
  for (const t of score.tracks) used.add(t.playbackInfo.primaryChannel).add(t.playbackInfo.secondaryChannel);
  const free = [];
  for (let c = 0; c < 16 && free.length < 2; c += 1) if (c !== 9 && !used.has(c)) free.push(c);
  return free;
}

function addTrack(kind) {
  const score = scoreNow();
  const spec = NEW_TRACKS[kind];
  if (!score || !spec) return;
  const channels = freeChannels(score);
  if (channels.length < 2) { hint("MIDI 聲道用完了，不能再加音軌", true); return; }
  const track = new alphaTab.model.Track();
  const same = score.tracks.filter((t) => t.name.startsWith(spec.name)).length;
  track.name = same ? `${spec.name} ${same + 1}` : spec.name;
  track.playbackInfo.program = spec.program;
  track.playbackInfo.primaryChannel = channels[0];
  track.playbackInfo.secondaryChannel = channels[1];
  const staff = new alphaTab.model.Staff();
  if (spec.tuning) staff.stringTuning = new alphaTab.model.Tuning("", spec.tuning.slice(), true);
  else staff.showTablature = false;
  track.addStaff(staff);
  const keyRef = score.tracks.find((t) => !t.isPercussion)?.staves[0];
  for (const mb of score.masterBars) {
    const bar = new alphaTab.model.Bar();
    bar.clef = alphaTab.model.Clef[spec.clef];
    const ref = keyRef?.bars[mb.index];
    if (ref) { bar.keySignature = ref.keySignature; bar.keySignatureType = ref.keySignatureType; }
    const voice = new alphaTab.model.Voice();
    bar.addVoice(voice);
    fillRests(voice, mb.timeSignatureNumerator, mb.timeSignatureDenominator);
    staff.addBar(bar);
  }
  // 排版整個換成另一軌:排完時現在那一拍不在畫面上就捲過去(player.js 的 followAfterRender)
  const add = () => {
    score.addTrack(track);
    state.shownTracks = new Set([track.index]);
    state.followAfterRender = true;
  };
  const remove = () => {
    const i = score.tracks.indexOf(track);
    if (i >= 0) score.tracks.splice(i, 1);
    score.tracks.forEach((t, n) => { t.index = n; });
    state.shownTracks = new Set([0]);
    state.followAfterRender = true;
  };
  clearSelection();
  add();
  applyEdit(`加一軌「${track.name}」`, remove, add, true);
  afterStructureChange();
  hint(`加了一軌「${track.name}」，現在顯示的就是它。點譜上的休止符，按數字填音`);
}

// ── 新的空白譜 ──────────────────────────────────────────────
// 用 alphaTab 自己的文字譜格式產一份 8 小節、4/4、120 的吉他譜,再當成一般的譜載入。
function newScore() {
  if (!window.scoreEditorGuard.confirmDiscardEdits("開一份新的空白譜")) return;
  const tex = [
    '\\title "新的譜"',
    "\\tempo 120",
    ".",
    '\\track "吉他"',
    "\\staff {score tabs}",
    // 標準調弦不必寫出來(寫了會跟開頭的速度記號疊在一起)
    "\\tuning (E4 B3 G3 D3 A2 E2) { hide }",
    "\\instrument 25",
    Array(8).fill("r.1").join(" | "),
  ].join("\n");
  state.pendingKey = null;   // 空白譜不是清單裡的哪一首,不記進最近打開
  state.songKey = null;
  ui.songLabel.textContent = "新的譜";
  state.api.tex(tex);
  editor.undo.length = 0;
  editor.redo.length = 0;
  editor.dirty = false;
  clearSelection();
  hint("開了一份新的空白譜：8 小節、4/4、速度 120、一軌吉他。點休止符，按數字填音");
}

// ── 結構變了之後:左邊音軌清單、小節數、選單 ───────────────────
function afterStructureChangeImpl() {
  const score = scoreNow();
  if (!score) return;
  showSongInfo();
  state.barCount = score.masterBars.length;
  if (![...state.shownTracks].every((i) => i < score.tracks.length)) state.shownTracks = new Set([0]);
  renderTrackList(score);
  updateReadout?.();
}

// 樂譜頁的輸入框跟著現在這一小節的值
function syncScoreFields() {
  const score = scoreNow();
  if (!score || editor.tab !== "score") return;
  const i = currentBarIndex();
  const mb = score.masterBars[i];
  const bar = editorTrack()?.staves[0]?.bars[i];
  const tempo = document.querySelector("#edit-tempo");
  const num = document.querySelector("#edit-ts-num");
  const den = document.querySelector("#edit-ts-den");
  const key = document.querySelector("#edit-key");
  const lyric = document.querySelector("#edit-lyric");
  const chord = document.querySelector("#edit-chord");
  const title = document.querySelector("#edit-title");
  const artist = document.querySelector("#edit-artist");
  const focused = document.activeElement;
  if (title !== focused) title.value = score.title ?? "";
  if (artist !== focused) artist.value = score.artist ?? "";
  if (mb && tempo !== focused) {
    let bpm = score.tempo;
    for (const m of score.masterBars.slice(0, i + 1)) if (m.tempoAutomations.length) bpm = m.tempoAutomations[0].value;
    tempo.value = String(Math.round(bpm));
  }
  if (mb && num !== focused) num.value = String(mb.timeSignatureNumerator);
  if (mb && den !== focused) den.value = String(mb.timeSignatureDenominator);
  if (bar && key !== focused) key.value = `${bar.keySignature}:${bar.keySignatureType === 1 ? 1 : 0}`;
  if (lyric !== focused) lyric.value = editor.beat?.lyrics?.[0] ?? "";
  if (chord !== focused) chord.value = editor.beat?.chord?.name ?? "";
}

// 中文輸入法選字時按 Enter 是「確定這個字」,不是「寫進去、跳下一拍」
const composing = (event) => event.isComposing || event.keyCode === 229;

// ── 接上畫面 ────────────────────────────────────────────────
(function wireScoreEditing() {
  const keySelect = document.querySelector("#edit-key");
  if (keySelect && window.scoreTheory) {
    const options = [];
    for (const minor of [false, true]) {
      for (let f = -7; f <= 7; f += 1) {
        const info = window.scoreTheory.keyInfo(f, minor);
        options.push(`<option value="${f}:${minor ? 1 : 0}">${info.name}(${info.accidentals.length ? window.scoreTheory.accidentalText(info) : "沒有升降"})</option>`);
      }
    }
    keySelect.innerHTML = options.join("");
  }
  const on = (selector, event, fn) => document.querySelector(selector)?.addEventListener(event, fn);
  on('[data-bar-edit="insert-before"]', "click", () => whenIdle(() => insertBar(false)));
  on('[data-bar-edit="insert-after"]', "click", () => whenIdle(() => insertBar(true)));
  on('[data-bar-edit="delete"]', "click", () => whenIdle(deleteBar));
  on('[data-bar-edit="copy"]', "click", () => whenIdle(copyBars));
  on('[data-bar-edit="paste"]', "click", () => whenIdle(pasteBars));
  on('[data-score-edit="tempo"]', "click", () => whenIdle(() => setTempo(document.querySelector("#edit-tempo").value)));
  on('[data-score-edit="timesig"]', "click", () => whenIdle(() =>
    setTimeSignature(document.querySelector("#edit-ts-num").value, document.querySelector("#edit-ts-den").value)));
  on('[data-score-edit="keysig"]', "click", () => {
    const [f, m] = document.querySelector("#edit-key").value.split(":");
    whenIdle(() => setKeySignature(Number(f), m === "1"));
  });
  on('[data-score-edit="add-track"]', "click", () => whenIdle(() => addTrack(document.querySelector("#edit-new-track").value)));
  const applyInfo = () => whenIdle(() => setScoreInfo(document.querySelector("#edit-title").value, document.querySelector("#edit-artist").value));
  on('[data-score-edit="info"]', "click", applyInfo);
  for (const id of ["#edit-title", "#edit-artist"]) {
    on(id, "keydown", (event) => { if (event.key === "Enter" && !composing(event)) { event.preventDefault(); applyInfo(); event.target.blur(); } });
  }
  on('[data-score-edit="new-score"]', "click", newScore);
  // 歌詞:按 Enter 寫進去並跳到下一拍,可以一路打下去
  on("#edit-lyric", "keydown", (event) => {
    if (event.key !== "Enter" || composing(event)) return;
    event.preventDefault();
    const text = event.target.value;
    whenIdle(() => lyricAndNext(text, event.target));
  });
  on("#edit-chord", "keydown", (event) => {
    if (event.key !== "Enter" || composing(event)) return;
    event.preventDefault();
    const text = event.target.value;
    whenIdle(() => { if (setChordName(text)) event.target.blur(); });
  });
  // 切到樂譜頁時把現在的值填進去;每次排完譜也重填(開了新的空白譜、換了一首、收回之後,欄位不能還是上一份的值)
  for (const b of all("[data-edit-tab]")) b.addEventListener("click", syncScoreFields);
  state.api?.postRenderFinished.on(() => syncScoreFields());
})();

// 歌詞打完按 Enter:寫進這一拍,再跳到下一拍,可以一路打下去
function lyricAndNext(text, input) {
  if (!setLyric(text)) return;
  input.value = "";
  const next = editor.beat?.nextBeat;
  if (!next) return;
  if (editor.note) paintNote(editor.note, false);
  editor.beat = next;
  editor.note = next.notes[0] ?? null;
  if (editor.note) { editor.string = editor.note.string; paintNote(editor.note, true); }
  redrawKeepingPosition();
  showEditorStatus();
}

// 動到小節數、音軌數的操作排隊,等上一次排譜結束才做(原因寫在 editor.js 的 gate)
const queued = (fn) => (...args) => whenIdle(() => fn(...args));

window.scoreEditorScore = {
  afterStructureChange: afterStructureChangeImpl,
  syncScoreFields,
  copyBars,
  pasteBars: queued(pasteBars),
  insertBar: queued(insertBar),
  deleteBar: queued(deleteBar),
  setTempo,
  setTimeSignature,
  setKeySignature,
  setLyric,
  setChordName,
  addTrack: queued(addTrack),
  setScoreInfo: queued(setScoreInfo),
  newScore,
  hasClipboard: () => Boolean(editor.clipboard),
};
