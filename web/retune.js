// 我的吉他:換調弦、移調夾、轉調。
//
// 三件事其實是同一件:每個音的實際音高先算好,再重新分配到「弦與格」。
//   換調弦 = 換每條弦的空弦音;移調夾 = 每條弦一起升 N 格;轉調 = 每個音一起升降 N 個半音。
//
// 這是加上去的功能。吉他「原譜」、移調「原調」、移調夾「自動」三個都在預設值時,
// 譜跟載入時一模一樣:原本的弦、格、技巧、調弦、調號、和弦名逐一放回去,不是重新算一次。
//
// 做法:每次換設定都先回到原譜(identity),再從原譜往目標算。
//   第一次離開原譜時把原譜的樣子記下來(base);回到原譜時,音高沒被改過的音直接放回原本的值,
//   在換算後的譜上改過音高的音,照新的音高排回原本的調弦。
// 改譜一律走 editor.js 的 whenIdle() 排隊、recompute() 重算、redrawKeepingPosition() 重畫,跟編輯同一條路。
//
// 位置怎麼選(每一拍一起選,同一拍的音不能用同一條弦):
//   1. 原本那條弦(從最細那條數起的第幾條)還按得到就留著 —— 轉調、移調夾、整把一起降時,手的形狀因此不變。
//   2. 按不到才換弦:找離原本把位最近的位置;滑音、搥勾的兩個音盡量放同一條弦。
//   3. 同一拍按的格子,最左跟最右不超過 5 格(空弦不算)。
//   4. 哪裡都放不下 = 彈不到:標紫色。格數照算(可能是負的),所以播出來的音高還是原譜的音。

(() => {
  const MAX_FRET = 24;
  const SPAN = 5;
  const MAX_AUTO_CAPO = 7;
  const MAX_CAPO = 9;
  // 彈不到的音標紫色(內部仍叫 red):正在響的音是游標顏色(預設紅),同一種紅會分不出來
  const MARK = { red: [174, 62, 201], yellow: [232, 140, 0] };
  const STORE_KEY = "scorePlayerGuitars";
  const API = "/api/score_guitars";
  const LIMITS = { guitars: 20, name: 20, minStrings: 6, maxStrings: 8, low: 23, high: 76 };

  // 常見調弦,由第 1 弦(最細、最高音)排到最粗那條。跟 alphaTab 的 tunings 同一個方向。
  const PRESETS = [
    { name: "標準 E", tuning: [64, 59, 55, 50, 45, 40] },
    { name: "Drop D", tuning: [64, 59, 55, 50, 45, 38] },
    { name: "全部降半音", tuning: [63, 58, 54, 49, 44, 39] },
    { name: "全部降全音", tuning: [62, 57, 53, 48, 43, 38] },
    { name: "Drop C", tuning: [62, 57, 53, 48, 43, 36] },
    { name: "七弦標準", tuning: [64, 59, 55, 50, 45, 40, 35] },
    { name: "七弦 Drop A", tuning: [64, 59, 55, 50, 45, 40, 33] },
    { name: "八弦標準", tuning: [64, 59, 55, 50, 45, 40, 35, 30] },
  ];
  const DEFAULT_GUITARS = [{ id: "g1", name: "一般調弦", kind: "electric", tuning: [64, 59, 55, 50, 45, 40] }];

  const SHARP = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const CHORD_SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const CHORD_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  // 轉調後的調號:升降記號少的那個;一樣多時大調用 D♭、F♯、B,小調用 C♯、E♭… 這組(開源 abcjs 的表)
  const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
  const MINOR_FIFTHS = [-3, 4, -1, 6, 1, -4, 3, -2, 5, 0, -5, 2];

  const pc = (m) => ((m % 12) + 12) % 12;
  const pitchName = (m) => `${SHARP[pc(m)]}${Math.floor(m / 12) - 1}`;
  const plainName = (m) => SHARP[pc(m)];

  const rt = {
    guitars: [],
    server: false,       // 設定存在網站上(有 /api/score_guitars)還是瀏覽器
    guitarId: "",        // "" = 原譜
    semitones: 0,
    capo: "auto",        // "auto" 或 0~9(0 = 不夾)
    applied: null,       // 現在譜上套用中的設定;null = 原譜
    base: null,          // 原譜的樣子
    marks: new Map(),    // Note → "red" | "yellow"
    result: null,
    appliedKeys: new Map(),    // Bar → 我們設上去的調號(看得出使用者後來有沒有自己改)
    appliedChords: new Map(),  // Chord → 我們設上去的和弦名
    after: new Map(),          // Note → 換算完當下的音高(回原譜時看得出使用者後來有沒有改過這個音)
  };

  const ui2 = {
    choices: document.querySelector("#guitar-choices"),   // 設定 → 我的吉他:用哪一把(一把一張卡片)
    capo: document.querySelector("#capo-select"),
    bar: document.querySelector("#retune-bar"),
    barText: document.querySelector("#retune-text"),
    reset: document.querySelector("#retune-reset"),
    editor: document.querySelector("#guitar-editor"),     // 設定 → 我的吉他:下面那一塊「新增或修改」
    list: document.querySelector("#guitar-list"),
    add: document.querySelector("#guitar-add"),
    save: document.querySelector("#guitars-save"),
    cancel: document.querySelector("#guitars-cancel"),
    dirty: document.querySelector("#guitars-dirty"),
  };

  // ── 譜的資料 ─────────────────────────────────────────────────
  const isPercussion = (staff) => staff.isPercussion;
  const tuningsOf = (staff) => staff.stringTuning?.tunings ?? [];
  // 「吉他軌」= 有六線譜、6 弦以上、不是打擊,而且是吉他的音色(General MIDI 24~31)或軌名寫吉他。
  // 主唱、弦樂、合成器有時也寫在六線譜上,它們不換成我的吉他、也不算「彈不到」,只跟著轉調
  const isGuitarStaff = (staff) => {
    if (isPercussion(staff) || tuningsOf(staff).length < 6) return false;
    const track = staff.track;
    const program = track?.playbackInfo?.program ?? 25;
    return (program >= 24 && program <= 31) || /guit|gtr|吉他/i.test(track?.name ?? "");
  };
  const isStringStaff = (staff) => !isPercussion(staff) && tuningsOf(staff).length > 0;

  function* staves(score) {
    for (const track of score.tracks) for (const staff of track.staves) if (!isPercussion(staff)) yield staff;
  }
  function* notesOfStaff(staff) {
    for (const bar of staff.bars) for (const voice of bar.voices) for (const beat of voice.beats) for (const note of beat.notes) yield note;
  }
  const isNatural = (note) => note.harmonicType === alphaTab.model.HarmonicType.Natural;
  // 這個音「聽起來」的音高:自然泛音聽到的是泛音,其他是按的那一格
  const soundOf = (note) => note.calculateRealValue(false, isNatural(note));
  const frettedOf = (note) => note.calculateRealValue(false, false);
  const pitched = (note) => note.isStringed || note.isPiano;

  const guitarOf = (id) => rt.guitars.find((g) => g.id === id) ?? null;
  const isIdentity = (t) => !t.guitarId && t.semitones === 0 && t.capo === "auto";

  // ── 原譜的樣子 ───────────────────────────────────────────────
  function takeBase(score) {
    const base = { notes: new Map(), staves: new Map(), bars: new Map(), chords: new Map() };
    for (const staff of staves(score)) {
      base.staves.set(staff, { tuning: staff.stringTuning, tunings: [...tuningsOf(staff)], capo: staff.capo });
      for (const chord of staff.chords?.values() ?? []) base.chords.set(chord, { name: chord.name, showDiagram: chord.showDiagram });
      for (const bar of staff.bars) base.bars.set(bar, { keySignature: bar.keySignature, keySignatureType: bar.keySignatureType });
      for (const note of notesOfStaff(staff)) {
        if (!pitched(note)) continue;
        base.notes.set(note, {
          string: note.string, fret: note.fret, octave: note.octave, tone: note.tone,
          harmonicType: note.harmonicType, harmonicValue: note.harmonicValue,
          slideOutType: note.slideOutType, isHammerPullOrigin: note.isHammerPullOrigin,
          sound: soundOf(note), fretted: frettedOf(note),
        });
      }
    }
    return base;
  }

  // ── 調號與和弦名 ─────────────────────────────────────────────
  function transposeKey(fifths, type, s) {
    if (s % 12 === 0) return fifths;
    const minor = type === 1;
    const tonic = pc(fifths * 7 + (minor ? 9 : 0));
    return (minor ? MINOR_FIFTHS : MAJOR_FIFTHS)[pc(tonic + s)];
  }
  const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function shiftRoot(letter, acc, s, flats) {
    const value = LETTER[letter] + (acc === "#" || acc === "♯" ? 1 : acc === "b" || acc === "♭" ? -1 : 0);
    return (flats ? CHORD_FLAT : CHORD_SHARP)[pc(value + s)];
  }
  // 和弦名:根音與斜線後面的低音一起移,m7、sus4 這些照抄
  function transposeChordName(name, s, flats) {
    if (!name || s % 12 === 0) return name;
    return name
      .replace(/^([A-G])([#b♯♭]?)/, (_, l, a) => shiftRoot(l, a, s, flats))
      .replace(/\/([A-G])([#b♯♭]?)/, (_, l, a) => `/${shiftRoot(l, a, s, flats)}`);
  }

  // ── 回到原譜 ─────────────────────────────────────────────────
  function restoreIdentity(score) {
    const base = rt.base;
    if (!base) return;
    const prevS = rt.applied?.semitones ?? 0;
    // 先記下每個音現在「是什麼音」,換回原本的調弦後還要用
    const now = new Map();
    for (const staff of staves(score)) for (const note of notesOfStaff(staff)) if (pitched(note)) now.set(note, soundOf(note) - prevS);

    for (const [staff, b] of base.staves) {
      b.tuning.tunings = [...b.tunings];
      staff.stringTuning = b.tuning;
      staff.capo = b.capo;
    }
    for (const [bar, b] of base.bars) {
      const ours = rt.appliedKeys.get(bar);
      if (!ours || (bar.keySignature === ours.keySignature && bar.keySignatureType === ours.keySignatureType)) {
        bar.keySignature = b.keySignature;
        bar.keySignatureType = b.keySignatureType;
      } else {
        // 換算後自己改過調號:把改過的值移回原調
        bar.keySignature = transposeKey(bar.keySignature, bar.keySignatureType, -prevS);
      }
    }
    for (const [chord, b] of base.chords) {
      const ours = rt.appliedChords.get(chord);
      chord.name = ours === undefined || chord.name === ours ? b.name : transposeChordName(chord.name, -prevS, false);
      chord.showDiagram = b.showDiagram;
    }

    const loose = [];   // 換算後才加的音,或音高被改過的音:照現在的音高排回原本的調弦
    for (const [note, sound] of now) {
      const b = base.notes.get(note);
      // 換算完之後沒人動過的音(悶音、彈不到的音也算)直接放回原本的值
      if (b && rt.after.get(note) === sound + prevS) {
        note.string = b.string; note.fret = b.fret; note.octave = b.octave; note.tone = b.tone;
        note.harmonicType = b.harmonicType; note.harmonicValue = b.harmonicValue;
        note.slideOutType = b.slideOutType; note.isHammerPullOrigin = b.isHammerPullOrigin;
      } else loose.push([note, sound]);
    }
    for (const [note, sound] of loose) {
      if (!note.isStringed) {
        note.octave = Math.floor(sound / 12);
        note.tone = pc(sound);
        continue;
      }
      if (isNatural(note)) { note.harmonicType = alphaTab.model.HarmonicType.None; note.harmonicValue = 0; }
      placeLoose(note, sound);
    }
    clearMarks();
    rt.appliedKeys.clear();
    rt.appliedChords.clear();
    rt.after.clear();
    rt.applied = null;
    rt.base = null;
  }

  // 單一個音排到它那一軌現在的調弦上(回原譜時用):原弦按得到就留,不然找最近的
  function placeLoose(note, pitch) {
    const staff = note.beat.voice.bar.staff;
    const open = tuningsOf(staff).map((t) => t + staff.capo);
    const hi0 = Math.min(open.length - 1, Math.max(0, open.length - note.string));
    const used = new Set(note.beat.notes.filter((n) => n !== note).map((n) => open.length - n.string));
    let best = null;
    open.forEach((o, hi) => {
      const f = pitch - o;
      if (used.has(hi) || f < 0 || f > MAX_FRET - staff.capo) return;
      const cost = hi === hi0 ? 0 : 10 + Math.abs(f - Math.max(0, note.fret));
      if (!best || cost < best.cost) best = { hi, f, cost };
    });
    if (!best) best = { hi: hi0, f: pitch - open[hi0] };
    note.string = open.length - best.hi;
    note.fret = best.f;
  }

  // ── 往目標算 ─────────────────────────────────────────────────
  function capoFor(staff, target, guitar) {
    const b = rt.base.staves.get(staff);
    if (target.capo !== "auto") return target.capo;
    // 自動:木吉他升調時夾 N 格,指法跟原譜一樣;其他照原譜本來夾的
    const program = staff.track.playbackInfo.program;
    const acoustic = guitar ? guitar.kind === "acoustic" : program === 24 || program === 25;
    const up = b.capo + target.semitones;
    if (acoustic && target.semitones > 0 && target.semitones <= MAX_AUTO_CAPO && up <= MAX_CAPO) return up;
    return b.capo;
  }

  function forward(score, target) {
    const s = target.semitones;
    const guitar = guitarOf(target.guitarId);
    const result = { unplayable: new Map(), techniques: 0, capos: new Set(), lowestMissing: null, notes: 0 };

    for (const staff of staves(score)) {
      const b = rt.base.staves.get(staff);
      // 調號
      for (const bar of staff.bars) {
        const k = rt.base.bars.get(bar);
        if (!k || s === 0) continue;
        bar.keySignature = transposeKey(k.keySignature, k.keySignatureType, s);
        rt.appliedKeys.set(bar, { keySignature: bar.keySignature, keySignatureType: bar.keySignatureType });
      }
      const flats = (staff.bars[0]?.keySignature ?? 0) <= 0;

      if (!isStringStaff(staff)) {
        // 鋼琴、薩克斯風這類沒有弦的:只跟著轉調
        if (s !== 0) for (const note of notesOfStaff(staff)) {
          if (!note.isPiano) continue;
          const sound = rt.base.notes.get(note).sound + s;
          note.octave = Math.floor(sound / 12);
          note.tone = pc(sound);
        }
        continue;
      }

      const guitarStaff = isGuitarStaff(staff);
      const tunings = guitarStaff && guitar ? [...guitar.tuning] : [...b.tunings];
      const capo = guitarStaff ? capoFor(staff, target, guitar) : b.capo;
      const changed = s !== 0 || capo !== b.capo || tunings.join() !== b.tunings.join();
      if (!changed) continue;
      if (tunings.join() !== b.tunings.join()) {
        staff.stringTuning = new alphaTab.model.Tuning(guitar?.name ?? "", tunings, false);
      }
      staff.capo = capo;
      if (guitarStaff) result.capos.add(capo);

      for (const chord of staff.chords?.values() ?? []) {
        chord.name = transposeChordName(rt.base.chords.get(chord)?.name ?? chord.name, s, flats);
        rt.appliedChords.set(chord, chord.name);
        if (chord.strings?.length) chord.showDiagram = false;   // 和弦圖是照原本的調弦畫的,換了就不準
      }
      const out = placeStaff(staff, b, tunings, capo, s);
      result.notes += out.notes;
      result.techniques += out.techniques;
      if (out.unplayable) result.unplayable.set(staff.track.name || `第 ${staff.track.index + 1} 軌`, out.unplayable);
      if (out.lowest !== null && (result.lowestMissing === null || out.lowest < result.lowestMissing)) result.lowestMissing = out.lowest;
    }
    return result;
  }

  // 一軌的音排到新的弦與格上
  function placeStaff(staff, b, tunings, capo, s, { dryRun = false } = {}) {
    const O = b.tunings.map((t) => t + b.capo);           // 原本每條弦(從最細數起)的空弦音高
    const T = tunings.map((t) => t + capo);               // 目標每條弦的空弦音高
    // 最高到第 24 格;原譜本來就寫到更高格的(合成器、弦樂寫在六線譜上常見),照原譜的格數放行
    let top = MAX_FRET;
    for (const note of notesOfStaff(staff)) top = Math.max(top, (rt.base.notes.get(note)?.fret ?? 0) + b.capo);
    const maxRel = top - capo;
    const placed = new Map();                              // Note → { hi, f, red }
    let notes = 0;
    let techniques = 0;
    let unplayable = 0;
    let lowest = null;
    let anchor = null;

    for (const bar of staff.bars) {
      // 同一個時間點的音放在一起(跨聲部);倚音自己一組
      const slots = new Map();
      for (const voice of bar.voices) for (const beat of voice.beats) {
        if (!beat.notes.length) continue;
        const key = beat.graceType ? `g${beat.id}` : `t${beat.playbackStart}`;
        if (!slots.has(key)) slots.set(key, { at: beat.playbackStart, notes: [] });
        slots.get(key).notes.push(...beat.notes);
      }
      for (const slot of [...slots.values()].sort((x, y) => x.at - y.at)) {
        const items = slot.notes.map((note) => makeItem(note, b, O, T, maxRel, s, placed, anchor));
        // 原譜這一拍本來就比 5 格寬(泛音、點弦這類),照原譜的寬度放行
        const frets = slot.notes.map((n) => rt.base.notes.get(n)?.fret ?? 0).filter((f) => f > 0);
        const span = frets.length ? Math.max(SPAN, Math.max(...frets) - Math.min(...frets)) : SPAN;
        const best = solveSlot(items, span);
        const used = new Set(best.filter(Boolean).map((c) => c.hi));
        let sum = 0;
        let count = 0;
        items.forEach((item, i) => {
          let c = best[i];
          let red = false;
          if (!c) {
            red = true;
            // 放不下:找一條空著的弦寫上去,格數照算(可能是負的),聲音才會是原譜的音
            const order = [...T.keys()].sort((x, y) => Math.abs(x - item.hi0) - Math.abs(y - item.hi0));
            const hi = order.find((h) => !used.has(h)) ?? Math.min(item.hi0, T.length - 1);
            used.add(hi);
            c = { hi, f: item.pitch - T[hi] };
            if (item.pitch < T[T.length - 1] && (lowest === null || item.pitch < lowest)) lowest = item.pitch;
            unplayable += 1;
          } else if (c.f > 0) { sum += c.f; count += 1; }
          placed.set(item.note, { hi: c.hi, f: c.f, red, harmonic: Boolean(c.harmonic) });
        });
        if (count) anchor = sum / count;
        notes += items.length;
      }
    }
    if (dryRun) return { unplayable, lowest };

    for (const [note, p] of placed) {
      const base = rt.base.notes.get(note);
      note.string = T.length - p.hi;
      note.fret = p.f;
      if (base && base.harmonicType === alphaTab.model.HarmonicType.Natural && !p.harmonic) {
        note.harmonicType = alphaTab.model.HarmonicType.None;
        note.harmonicValue = 0;
        setMark(note, "yellow");
        techniques += 1;
      }
      if (p.red) setMark(note, "red");
    }
    // 搥弦、勾弦、滑音:兩個音不在同一條弦就接不起來,拿掉並標黃
    for (const [note] of placed) {
      const dest = note.hammerPullDestination;
      if (note.isHammerPullOrigin && dest && placed.has(dest) && placed.get(dest).hi !== placed.get(note).hi) {
        note.isHammerPullOrigin = false;
        note.hammerPullDestination = null;
        dest.hammerPullOrigin = null;
        if (!rt.marks.has(note)) setMark(note, "yellow");
        techniques += 1;
      }
      const target = note.slideTarget;
      const linked = note.slideOutType === alphaTab.model.SlideOutType.Shift || note.slideOutType === alphaTab.model.SlideOutType.Legato;
      if (linked && target && placed.has(target) && placed.get(target).hi !== placed.get(note).hi) {
        note.slideOutType = alphaTab.model.SlideOutType.None;
        note.slideTarget = null;
        target.slideOrigin = null;
        if (!rt.marks.has(note)) setMark(note, "yellow");
        techniques += 1;
      }
    }
    return { notes, techniques, unplayable, lowest };
  }

  // 一個音的所有可能位置
  function makeItem(note, b, O, T, maxRel, s, placed, anchor) {
    const base = rt.base.notes.get(note);
    const hi0 = Math.max(0, O.length - base.string);
    const f0 = base.fret;
    const natural = base.harmonicType === alphaTab.model.HarmonicType.Natural;
    const pitch = (natural ? base.sound : base.fretted) + s;
    const item = { note, hi0, pitch, cands: [] };

    const tie = note.isTieDestination ? note.tieOrigin : null;
    if (tie && placed.has(tie)) {
      const p = placed.get(tie);
      item.cands = p.red ? [] : [{ hi: p.hi, f: p.f, cost: 0 }];
      item.hi0 = p.hi;   // 延音線連著的音一定跟前一個音同一條弦、同一格
      return item;
    }
    // 自然泛音:同一條弦空弦音一樣、而且沒有轉調,才保留泛音
    if (natural && s === 0 && hi0 < T.length && T[hi0] === O[hi0]) {
      item.cands = [{ hi: hi0, f: f0, cost: 0, harmonic: true }];
      return item;
    }
    if (note.isDead) {
      const hi = Math.min(hi0, T.length - 1);
      item.cands = [{ hi, f: Math.max(0, Math.min(maxRel, f0)), cost: 0 }];
      return item;
    }
    // 滑音、搥勾進來的音:前一個音放在哪條弦,這個音就盡量也放那裡
    const from = note.hammerPullOrigin ?? (note.slideOrigin?.slideTarget === note ? note.slideOrigin : null);
    const fromHi = from && placed.has(from) && !placed.get(from).red ? placed.get(from).hi : null;
    const sameString = hi0 < T.length ? pitch - T[hi0] : null;
    const aim = f0 > 0 && sameString !== null ? Math.max(0, Math.min(maxRel, sameString)) : (anchor ?? 0);
    T.forEach((open, hi) => {
      const f = pitch - open;
      if (f < 0 || f > maxRel) return;
      let cost = hi === hi0 ? 0 : 10 + Math.abs(f - aim) + 0.5 * Math.abs(hi - hi0);
      if (fromHi !== null && hi !== fromHi) cost += 8;
      item.cands.push({ hi, f, cost });
    });
    item.cands.sort((x, y) => x.cost - y.cost);
    return item;
  }

  // 同一拍的音一起選:先放最多個音,再挑總成本最低;一條弦一個音,按的格子跨度不超過 5 格
  function solveSlot(items, span = SPAN) {
    const order = items.map((_, i) => i).sort((a, b) => items[a].cands.length - items[b].cands.length);
    const pick = new Array(items.length).fill(null);
    let best = { placed: -1, cost: Infinity, pick: pick.slice() };
    const used = new Set();
    let budget = 20000;   // 很大的和弦也不會卡住
    function dfs(k, placedCount, cost, lo, hi) {
      if (--budget < 0) return;
      const left = order.length - k;
      if (placedCount + left < best.placed || (placedCount + left === best.placed && cost >= best.cost)) return;
      if (k === order.length) {
        best = { placed: placedCount, cost, pick: pick.slice() };
        return;
      }
      const i = order[k];
      for (const c of items[i].cands) {
        if (used.has(c.hi)) continue;
        let nlo = lo;
        let nhi = hi;
        if (c.f > 0) {
          nlo = Math.min(lo, c.f);
          nhi = Math.max(hi, c.f);
          if (nhi - nlo > span) continue;
        }
        used.add(c.hi);
        pick[i] = c;
        dfs(k + 1, placedCount + 1, cost + c.cost, nlo, nhi);
        used.delete(c.hi);
        pick[i] = null;
      }
      dfs(k + 1, placedCount, cost, lo, hi);
    }
    dfs(0, 0, 0, Infinity, -Infinity);
    return best.pick;
  }

  // ── 紫色(彈不到)、黃色記號 ───────────────────────────────────────────
  const PARTS = () => [alphaTab.model.NoteSubElement.GuitarTabFretNumber, alphaTab.model.NoteSubElement.StandardNotationNoteHead];
  function setMark(note, kind) {
    rt.marks.set(note, kind);
    paintMark(note);
  }
  function paintMark(note) {
    const kind = rt.marks.get(note);
    if (!note.style) note.style = new alphaTab.model.NoteStyle();
    for (const part of PARTS()) {
      if (kind) note.style.colors.set(part, new alphaTab.model.Color(...MARK[kind]));
      else note.style.colors.delete(part);
    }
  }
  function clearMarks() {
    const marked = [...rt.marks.keys()];
    rt.marks.clear();
    for (const note of marked) paintMark(note);
  }
  // 存檔時記號不能跟著存進去:那是畫面上的東西
  function withoutMarks(fn) {
    const marked = [...rt.marks.entries()];
    rt.marks.clear();
    for (const [note] of marked) paintMark(note);
    try {
      return fn();
    } finally {
      for (const [note, kind] of marked) setMark(note, kind);
    }
  }
  const markColor = (note) => {
    const kind = rt.marks.get(note);
    return kind ? new alphaTab.model.Color(...MARK[kind]) : null;
  };

  // ── 建議:怎麼調弦或轉調就全部彈得到 ─────────────────────────
  function suggest(score, target, result) {
    let total = 0;
    for (const n of result.unplayable.values()) total += n;
    if (!total) return "";
    const guitar = guitarOf(target.guitarId);
    const guitarStaves = [...staves(score)].filter(isGuitarStaff);
    const tryWith = (tuningsFor, s) => guitarStaves.reduce((sum, staff) => {
      const b = rt.base.staves.get(staff);
      return sum + placeStaff(staff, b, tuningsFor(staff), staff.capo, s, { dryRun: true }).unplayable;
    }, 0);
    const current = (staff) => (guitar ? [...guitar.tuning] : [...rt.base.staves.get(staff).tunings]);
    // 彈不到的都在貝斯這類軌上的話,調吉他也沒用,不給建議
    const onGuitars = guitarStaves.length ? tryWith(current, target.semitones) : 0;
    if (!onGuitars) return "";
    // 貝斯這類軌也有彈不到的:建議只管吉他軌,要講明,不然會以為照做就全部沒紫色
    const scope = onGuitars < total ? "吉他軌" : "";
    // 只把最粗那條調低 1~2 個半音
    for (const down of [1, 2]) {
      const lower = (staff) => { const t = current(staff); t[t.length - 1] -= down; return t; };
      if (guitarStaves.length && tryWith(lower, target.semitones) === 0) {
        const t = lower(guitarStaves[0]);
        return `${scope}把第 ${t.length} 弦（最粗那條）從 ${plainName(t.at(-1) + down)} 調低成 ${plainName(t.at(-1))} 就全部彈得到`;
      }
    }
    // 太低的音靠升調、太高的音靠降調;找改動最少的。下面的「移調」選單是 −5 到 +5
    for (let k = 1; k <= 10; k += 1) {
      for (const step of [k, -k]) {
        const to = target.semitones + step;
        if (Math.abs(to) > 5 || to === 0) continue;
        if (tryWith(current, to) === 0) return `整首${step > 0 ? "再升" : "再降"} ${k} 個半音${scope}就全部彈得到（移調選 ${to > 0 ? "＋" : "−"}${Math.abs(to)}）`;
      }
    }
    return "";
  }

  // ── 換設定 ───────────────────────────────────────────────────
  function transform(score, target) {
    restoreIdentity(score);
    if (isIdentity(target)) {
      rt.result = null;
      return;
    }
    if (rt.base === null) {
      // 回原譜時已經把連結(搥弦、滑音)放回去了,重算一次才找得到目標音
      score.finish(state.api.settings);
      rt.base = takeBase(score);
    }
    const result = forward(score, target);
    rt.after.clear();
    for (const staff of staves(score)) for (const note of notesOfStaff(staff)) if (pitched(note)) rt.after.set(note, soundOf(note));
    result.suggestion = suggest(score, target, result);
    rt.applied = { ...target };
    rt.result = result;
  }

  function current() {
    return { guitarId: rt.guitarId, semitones: rt.semitones, capo: rt.capo };
  }

  function confirmEdited() {
    if (!rt.applied || !editor.dirty) return true;
    return window.confirm(
      "你在換算後的譜上改過、還沒存。\n\n" +
      "切換後程式會照新的設定重新排指法，你手動改的指法不會留著（改的音還在）。\n\n" +
      "按「取消」回去存檔（編輯工具列的「存成 .gp 檔」），按「確定」照樣切換。",
    );
  }

  function clearEditorHistory() {
    if (editor.note) paintNote(editor.note, false);
    editor.note = null;
    editor.undo.length = 0;
    editor.redo.length = 0;
  }

  // 使用者換了吉他、移調或移調夾
  function change(next) {
    return new Promise((resolve) => whenIdle(() => {
      const before = current();
      Object.assign(rt, next);
      if (!confirmEdited()) {
        Object.assign(rt, before);
        syncControls();
        resolve(false);
        return;
      }
      clearEditorHistory();
      const t0 = performance.now();
      transform(state.api.score, current());
      rt.lastMs = Math.round(performance.now() - t0);
      recompute();
      redrawKeepingPosition(true);   // 連 MIDI 一起重產
      syncControls();
      paintBar();
      resolve(true);
    }));
  }

  // 新的一首譜:吉他沿用,移調與移調夾回到預設。換算在排譜之前做完,不用多排一次
  function onScoreLoaded(score) {
    rt.base = null;
    rt.applied = null;
    rt.marks.clear();
    rt.appliedKeys.clear();
    rt.appliedChords.clear();
    rt.after.clear();
    rt.result = null;
    rt.semitones = 0;
    rt.capo = "auto";
    if (rt.guitarId && !guitarOf(rt.guitarId)) rt.guitarId = "";
    if (!isIdentity(current())) {
      transform(score, current());
      score.finish(state.api.settings);
    }
    syncControls();
    paintBar();
  }

  // ── 畫面 ─────────────────────────────────────────────────────
  function syncControls() {
    if (ui2.choices) {
      // 一把一張卡片:名字、木吉他或電吉他、每條弦的音。第一張是「原譜」(照譜上原本的按法)
      const card = (id, name, sub) => `<label class="guitar-choice${rt.guitarId === id ? " is-on" : ""}">`
        + `<input type="radio" name="guitar-choice" value="${escapeHtml(id)}"${rt.guitarId === id ? " checked" : ""}>`
        + `<span class="guitar-choice-name">${name}</span><span class="guitar-choice-sub">${sub}</span></label>`;
      ui2.choices.innerHTML = [card("", "原譜", "照譜上原本的按法"),
        ...rt.guitars.map((g) => card(g.id, escapeHtml(g.name), `${g.kind === "acoustic" ? "木吉他" : "電吉他"} · ${g.tuning.length} 弦 · ${tuningText(g.tuning)}`))].join("");
    }
    if (ui2.capo) {
      ui2.capo.value = String(rt.capo);
      ui2.capo.classList.toggle("is-on", rt.capo !== "auto");
    }
    state.transpose = rt.semitones;
    ui.transpose.value = String(rt.semitones);
    ui.transpose.classList.toggle("is-on", rt.semitones !== 0);
  }

  function describe() {
    const parts = [];
    const guitar = guitarOf(rt.guitarId);
    if (guitar) parts.push(`吉他：${guitar.name}（${guitar.kind === "acoustic" ? "木吉他" : "電吉他"}，${tuningText(guitar.tuning)}）`);
    if (rt.semitones) parts.push(`${rt.semitones > 0 ? "升" : "降"} ${Math.abs(rt.semitones)} 個半音`);
    const capos = [...(rt.result?.capos ?? [])];
    if (capos.length === 1 && capos[0] > 0) parts.push(`夾第 ${capos[0]} 格`);
    else if (rt.capo === 0 && capos.length) parts.push("不夾");
    return parts.join(" · ");
  }

  function paintBar() {
    if (!ui2.bar) return;
    const on = Boolean(rt.applied);
    ui2.bar.hidden = !on;
    if (!on) return;
    const r = rt.result;
    const missing = [...r.unplayable.entries()];
    const total = missing.reduce((sum, [, n]) => sum + n, 0);
    const bits = [describe()];
    if (total) bits.push(`<b class="retune-red">${total} 個音彈不到（紫色）</b>：${missing.map(([name, n]) => `${escapeHtml(name)} ${n}`).join("、")}`);
    else bits.push("全部彈得到");
    if (r.techniques) bits.push(`<b class="retune-yellow">${r.techniques} 處技巧拿掉（黃色）</b>`);
    if (r.suggestion) bits.push(`建議：${escapeHtml(r.suggestion)}`);
    ui2.barText.innerHTML = bits.join(" · ");
  }

  const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // 給人看的調弦:由最粗那條寫到最細那條,吉他手習慣的寫法
  const tuningText = (tuning) => [...tuning].reverse().map(plainName).join(" ");

  // ── 我的吉他:讀、存 ─────────────────────────────────────────
  function validGuitar(g) {
    return g && typeof g.name === "string" && g.name.trim().length > 0 && g.name.length <= LIMITS.name
      && (g.kind === "electric" || g.kind === "acoustic")
      && Array.isArray(g.tuning) && g.tuning.length >= LIMITS.minStrings && g.tuning.length <= LIMITS.maxStrings
      && g.tuning.every((m) => Number.isInteger(m) && m >= LIMITS.low && m <= LIMITS.high);
  }
  function cleanList(list) {
    if (!Array.isArray(list)) return null;
    const out = list.slice(0, LIMITS.guitars).filter(validGuitar)
      .map((g, i) => ({ id: typeof g.id === "string" && /^[a-z0-9]{1,12}$/.test(g.id) ? g.id : `g${i + 1}`, name: g.name.trim(), kind: g.kind, tuning: g.tuning.slice() }));
    const seen = new Set();
    for (const g of out) { while (seen.has(g.id)) g.id = `g${Math.floor(Math.random() * 1e6)}`; seen.add(g.id); }
    return out;
  }

  async function loadGuitars() {
    let list = null;
    // GitHub 上的公開網頁沒有地方可以存,直接記在瀏覽器(去問只會在主控台留一行 404)
    if (location.protocol.startsWith("http") && !location.hostname.endsWith("github.io")) {
      try {
        const res = await fetch(API, { cache: "no-store" });
        const data = res.ok ? await res.json() : null;
        if (data?.ok && Array.isArray(data.guitars)) {
          rt.server = true;
          list = cleanList(data.guitars);
        }
      } catch { /* 這個網站沒有存設定的入口:改記在瀏覽器 */ }
    }
    if (!rt.server) {
      try { list = cleanList(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null")); } catch { list = null; }
    }
    rt.guitars = list?.length ? list : DEFAULT_GUITARS.map((g) => ({ ...g, tuning: g.tuning.slice() }));
    syncControls();
    if (!dirty) resetDraft();
  }

  async function saveGuitars(list) {
    const clean = cleanList(list);
    if (!clean) return { ok: false, err: "格式不對" };
    if (rt.server) {
      try {
        const res = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ guitars: clean }) });
        const data = await res.json();
        if (!data.ok) return { ok: false, err: data.err ?? "存不進去" };
      } catch (error) {
        return { ok: false, err: `連不到網站：${error?.message ?? error}` };
      }
    } else {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(clean)); } catch { return { ok: false, err: "瀏覽器不讓存" }; }
    }
    rt.guitars = clean;
    return { ok: true };
  }

  // ── 設定我的吉他(設定 → 我的吉他 下面那一塊) ───────────────
  // 改的是草稿,按「存好」才寫進清單;改了還沒存時旁邊講明,也能取消回到存好的樣子
  let draft = [];
  let dirty = false;
  const noteOptions = (selected) => {
    const out = [];
    for (let m = LIMITS.high; m >= LIMITS.low; m -= 1) out.push(`<option value="${m}"${m === selected ? " selected" : ""}>${pitchName(m)}</option>`);
    return out.join("");
  };
  function setDirty(on) {
    dirty = on;
    if (ui2.dirty) ui2.dirty.hidden = !on;
    if (ui2.cancel) ui2.cancel.hidden = !on;
    if (ui2.save) ui2.save.disabled = !on;
  }
  function renderDraft() {
    if (!ui2.list) return;
    // 弦從最粗排到最細,跟上面卡片寫的調弦(例如 A E A D G B E)同一個順序
    ui2.list.innerHTML = draft.map((g, gi) => `
      <section class="guitar-card" data-gi="${gi}">
        <div class="guitar-row">
          <input class="guitar-name" data-field="name" maxlength="${LIMITS.name}" value="${escapeHtml(g.name)}" aria-label="名字">
          <select data-field="kind" aria-label="木吉他或電吉他">
            <option value="electric"${g.kind === "electric" ? " selected" : ""}>電吉他</option>
            <option value="acoustic"${g.kind === "acoustic" ? " selected" : ""}>木吉他</option>
          </select>
          <select data-field="count" aria-label="幾條弦">
            ${[6, 7, 8].map((n) => `<option value="${n}"${g.tuning.length === n ? " selected" : ""}>${n} 弦</option>`).join("")}
          </select>
          <select class="guitar-preset" data-field="preset" aria-label="帶入常見調弦">
            <option value="">帶入常見調弦…</option>
            ${PRESETS.map((p, pi) => `<option value="${pi}">${p.name}(${tuningText(p.tuning)})</option>`).join("")}
          </select>
          <button class="btn guitar-del" type="button" data-act="del" aria-label="刪掉這把" data-tip="刪掉這把"${draft.length < 2 ? " disabled" : ""}>${icon("delete")}</button>
        </div>
        <div class="guitar-strings" style="--strings:${g.tuning.length}">
          ${g.tuning.map((m, si) => ({ m, si })).reverse().map(({ m, si }) => `<label>
            <span>第 ${si + 1} 弦${si === 0 ? "・最細" : si === g.tuning.length - 1 ? "・最粗" : ""}</span>
            <select data-string="${si}">${noteOptions(m)}</select></label>`).join("")}
        </div>
      </section>`).join("");
  }
  // 從存好的清單重新抄一份草稿(打開這一頁、存好、取消修改時)
  function resetDraft() {
    draft = rt.guitars.map((g) => ({ ...g, tuning: g.tuning.slice() }));
    setDirty(false);
    renderDraft();
  }
  // 打開「設定 → 我的吉他」時叫:沒有改到一半的就照存好的清單重畫
  function showEditor() {
    if (!dirty) resetDraft();
  }
  function openEditor() {
    window.scorePlayer?.openSettings?.("guitars");
    ui2.editor?.scrollIntoView({ block: "start" });
  }
  ui2.list?.addEventListener("change", (event) => {
    const card = event.target.closest("[data-gi]");
    if (!card) return;
    const g = draft[Number(card.dataset.gi)];
    const field = event.target.dataset.field;
    if (field === "kind") g.kind = event.target.value;
    else if (field === "preset" && event.target.value !== "") {
      g.tuning = PRESETS[Number(event.target.value)].tuning.slice();
      renderDraft();
    } else if (field === "count") {
      const n = Number(event.target.value);
      while (g.tuning.length < n) g.tuning.push(Math.max(LIMITS.low, g.tuning.at(-1) - 5));
      g.tuning.length = n;
      renderDraft();
    } else if (event.target.dataset.string !== undefined) {
      g.tuning[Number(event.target.dataset.string)] = Number(event.target.value);
    } else return;
    setDirty(true);
  });
  ui2.list?.addEventListener("input", (event) => {
    const card = event.target.closest("[data-gi]");
    if (card && event.target.dataset.field === "name") {
      draft[Number(card.dataset.gi)].name = event.target.value;
      setDirty(true);
    }
  });
  ui2.list?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-act='del']");
    const card = button?.closest("[data-gi]");
    if (!card || draft.length < 2) return;
    draft.splice(Number(card.dataset.gi), 1);
    setDirty(true);
    renderDraft();
  });
  ui2.add?.addEventListener("click", () => {
    if (draft.length >= LIMITS.guitars) { hint(`最多 ${LIMITS.guitars} 把`, true); return; }
    // 存好的清單裡用過的代號也不重用:刪掉正在用的那把再新增,新的那把不能頂替它的代號
    const used = new Set([...draft, ...rt.guitars].map((g) => g.id));
    let n = draft.length + 1;
    while (used.has(`g${n}`)) n += 1;
    draft.push({ id: `g${n}`, name: `吉他 ${n}`, kind: "electric", tuning: PRESETS[0].tuning.slice() });
    setDirty(true);
    renderDraft();
    ui2.list.lastElementChild?.scrollIntoView({ block: "nearest" });
    ui2.list.lastElementChild?.querySelector(".guitar-name")?.select();
  });
  ui2.cancel?.addEventListener("click", () => resetDraft());
  ui2.save?.addEventListener("click", async () => {
    const bad = draft.find((g) => !g.name.trim());
    if (bad) { hint("每一把都要有名字", true); return; }
    const res = await saveGuitars(draft);
    if (!res.ok) { hint(`沒存成：${res.err}`, true); return; }
    resetDraft();
    hint("存好了");
    // 正在用的那把被改了,照新的調弦重排
    if (rt.guitarId && !guitarOf(rt.guitarId)) await change({ guitarId: "" });
    else if (rt.guitarId) await change({});
    else syncControls();
  });

  ui2.choices?.addEventListener("change", (event) => {
    const value = event.target?.value ?? "";
    change({ guitarId: value });
    const g = guitarOf(value);
    hint(g ? `換成「${g.name}」的按法（${tuningText(g.tuning)}）` : "回到原譜的按法");
  });
  ui2.capo?.addEventListener("change", () => {
    const value = ui2.capo.value === "auto" ? "auto" : Number(ui2.capo.value);
    change({ capo: value });
  });
  ui2.reset?.addEventListener("click", () => {
    change({ guitarId: "", semitones: 0, capo: "auto" });
    hint("還原成原譜");
  });

  state.api?.scoreLoaded.on(onScoreLoaded);
  loadGuitars();

  window.scoreRetune = {
    openGuitars: () => openEditor(),
    showEditor,
    setSemitones: (n) => change({ semitones: n }),
    setGuitar: (id) => change({ guitarId: id }),
    setCapo: (value) => change({ capo: value }),
    reset: () => change({ guitarId: "", semitones: 0, capo: "auto" }),
    markColor,
    withoutMarks,
    // 存檔檔名後面加的字,例如「(七弦,升 2)」
    fileSuffix: () => {
      if (!rt.applied) return "";
      const bits = [];
      const g = guitarOf(rt.guitarId);
      if (g) bits.push(g.name);
      if (rt.semitones) bits.push(`${rt.semitones > 0 ? "升" : "降"}${Math.abs(rt.semitones)}`);
      const capos = [...(rt.result?.capos ?? [])];
      if (capos.length === 1 && capos[0] > 0) bits.push(`夾${capos[0]}`);
      return bits.length ? `(${bits.join(",")})` : "";
    },
    isConverted: () => Boolean(rt.applied),
    saveGuitars,
    reloadGuitars: loadGuitars,
    // 給自動測試用
    getSnapshot: () => ({
      guitarId: rt.guitarId, semitones: rt.semitones, capo: rt.capo,
      applied: rt.applied, server: rt.server, lastMs: rt.lastMs ?? null,
      guitars: rt.guitars.map((g) => ({ ...g })),
      marks: { red: [...rt.marks.values()].filter((k) => k === "red").length, yellow: [...rt.marks.values()].filter((k) => k === "yellow").length },
      unplayable: rt.result ? Object.fromEntries(rt.result.unplayable) : {},
      techniques: rt.result?.techniques ?? 0,
      suggestion: rt.result?.suggestion ?? "",
      capos: [...(rt.result?.capos ?? [])],
      bar: ui2.bar && !ui2.bar.hidden ? ui2.barText.textContent : "",
    }),
    marksOf: (note) => rt.marks.get(note) ?? null,
    PRESETS,
  };
})();
