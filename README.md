# Score Player

[English](#english) | [繁體中文](#繁體中文)

<a id="english"></a>

## English

An interactive music score player packaged as a single HTML file.
It renders Guitar Pro and MusicXML scores, plays them back with a built-in synthesizer,
and adds practice tools such as looping, a speed trainer, transposition, a guitar fretboard view,
and saxophone fingering charts.

**Try it online: https://monsterbat.github.io/score-player/**

Nothing to install. Score files you open are read in your browser and are not uploaded anywhere.

### Features

- **Reads scores directly**: Guitar Pro 3–7 (`.gp`, `.gp3`, `.gp4`, `.gp5`, `.gpx`) and MusicXML (`.musicxml`, `.xml`, `.mxl`), with no conversion step.
- **Notation views**: standard notation with tablature, tablature only, or standard notation only. Tracks without strings (piano, saxophone) keep standard notation in the tablature-only view.
- **Playback**: built-in synthesizer, metronome with nine selectable click sounds, 1- or 2-bar count-in, per-track mute, solo, volume, pan, and instrument selection. The space bar plays and pauses from anywhere except text fields.
- **Multi-track view**: click a track to focus on it, or hold Command/Ctrl/Shift and click to view multiple tracks stacked together.
- **Practice tools**: drag over the score to loop a passage, adjust playback speed directly in BPM (25%–800% of the bar tempo, up to 8x), and use the speed trainer, which raises the tempo by 5% on every loop until the original speed is reached.
- **Following the music**: the current bar, beat, and sounding notes are highlighted, with optional auto-scrolling and per-track activity indicators.
- **Fretboard view**: shows which frets are being played, labeled with note names (C, D, E…), fret numbers, or scale degrees (1 2 ♭3…). Optionally previews all notes of the current bar and overlays scales. Also includes an alto saxophone fingering chart.
- **Key signature and circle of fifths**: shows which notes the current key sharpens or flattens, with a clickable circle of fifths, diatonic chords, and six scale overlays (major/minor, pentatonic, blues, harmonic minor, Dorian, Mixolydian).
- **My Guitar (retuning, capo & transposition)**: define your own 6-, 7-, or 8-string guitars with custom tunings, transpose up or down by semitones, and calculate capo positions while highlighting unplayable notes.
- **Sound**: all 128 General MIDI instruments, per-track volume and pan, optional room reverb, and an optional high-quality SoundFont (GeneralUser GS 2.0.3, about 32 MB) downloaded on demand and cached in the browser.
- **Local folders & score library**: open individual files or attach local folders directly in your browser (using the File System Access API where supported), with search, recent scores, and newest additions.
- **Editing**: edit frets, pitches, note lengths, techniques (hammer-on/pull-off, slide, bend, vibrato, palm mute, dead note, let ring, tie), rests, dots, triplets, insert/delete/copy/paste bars, transpose a selection, change tempo/time/key signatures, lyrics, chord names, add tracks, create a blank score, undo/redo up to 200 steps, and save back to Guitar Pro 7 (`.gp`).
- **Key detection**: estimates the key from the notes in the score when no key signature is written.
- **Printing & appearance**: clean print/PDF layout, three color themes (including dark mode), score zoom (80%–130%), bars per row, and customizable cursor colors.

### Run it locally

Requirements: Node.js 20 or later (required by Playwright).

```bash
npm install
npm run build      # writes output/score_player.html
```

Serve the output folder over HTTP and open the page in a browser:

```bash
python3 -m http.server --directory output 8000
# then open http://127.0.0.1:8000/score_player.html
```

The page must be opened over HTTP. The synthesizer runs in a Web Worker,
and browsers do not allow workers on pages opened directly from the file system;
in that case the score is displayed, playback is disabled, and the page explains why.

To add scores permanently, put the files in `scores/` and run `npm run build` again.
Scores can also be opened at any time with **Open file**.

The optional high-quality SoundFont is not stored in this repository (about 32 MB).
Run `npm run fetch-soundfont` to download it into `soundfonts/` (the checksum is verified),
and serve that folder next to the page; without it the player keeps using the built-in SoundFont.

### How it works

- `build_player.mjs` inlines the player code, the [alphaTab](https://github.com/CoderLine/alphaTab) engine,
  the music font, the SoundFont, and every score in `scores/` into one self-contained HTML file.
- `web/player.js` handles rendering, playback, looping, tempo, soundfonts, reverb, and the track mixer.
- `web/editor.js` and `web/editor_score.js` implement note/bar editing, undo/redo, and saving back to Guitar Pro 7 (`.gp`).
- `web/retune.js` handles custom guitar tunings, capo calculation, and transposition.
- `web/songlist.js` and `web/folders.js` manage the score menu, search, recent history, and local folder picker.
- `web/fretboard.js` and `web/saxfingering.js` draw the guitar fretboard and the saxophone fingering chart; `web/theory.js` derives key signatures, scales and the circle of fifths.
- `web/keydetect.js` estimates the key by correlating note durations with the Krumhansl–Kessler major and minor key profiles.

### Testing

```bash
npm run check      # builds the player, then runs a Playwright test suite in Google Chrome
```

The test suite starts a local server, loads the built page, and checks rendering, playback,
the fretboard and fingering chart, the help dialog, layout overflow, and console errors.
Additional song-specific checks run when `scores/expected.json` describes a Guitar Pro test file;
those files are not included in this repository for copyright reasons.

### Sample scores

- `scores/Ode_to_Joy_01_Guitar.gp`: *Ode to Joy (Guitar La-Shape)* (Ludwig van Beethoven, public domain) — 3-track guitar arrangement (Lead Guitar in C-major 5th–8th fret La-shape, Rhythm Guitar, Bass).
- `test_scores/Ode_to_Joy_Piano.musicxml`: *Ode to Joy* for piano (Ludwig van Beethoven, G major, public domain). Used only by the automated tests; not bundled into the player.

### License

- Source code: MIT License. See [LICENSE](LICENSE).
- `web/icons.js` contains icons from [Lucide](https://lucide.dev) (ISC License; the license text is included in the file).
- The built page bundles third-party assets under their own licenses:
  alphaTab (MPL-2.0), the Bravura music font (SIL Open Font License 1.1),
  and the SONiVOX SoundFont (Apache License 2.0).
- The optional high-quality SoundFont is GeneralUser GS 2.0.3 (permissive license; full terms in
  [soundfonts/GeneralUser-GS_License.txt](soundfonts/GeneralUser-GS_License.txt)). It is downloaded separately, not bundled.

---

<a id="繁體中文"></a>

## 繁體中文

**Score Player(互動樂譜播放器)**

打包成單一 HTML 檔的互動樂譜播放器。
可以直接顯示 Guitar Pro 與 MusicXML 樂譜、用內建合成器播放,
並提供循環練習、速度訓練、移調、吉他指板圖與薩克斯風指法圖等練習工具。

**線上試用:https://monsterbat.github.io/score-player/**

不用安裝。你開啟的樂譜只在自己的瀏覽器裡讀取,不會上傳到任何地方。

### 功能

- **直接讀取樂譜**:Guitar Pro 3–7(`.gp`、`.gp3`、`.gp4`、`.gp5`、`.gpx`)與 MusicXML(`.musicxml`、`.xml`、`.mxl`),不需要先轉檔。
- **顯示方式**:五線譜加 TAB 譜、只看 TAB 譜、只看五線譜。鋼琴、薩克斯風這類沒有弦的軌,只看 TAB 譜時照舊顯示五線譜。
- **播放**:內建合成器、可以換 9 種聲音的節拍器、1 或 2 小節預備拍,以及每一軌的靜音、獨奏、音量、左右聲道與樂器選擇。空白鍵在任何地方都是播放／暫停,打字的欄位除外。
- **多軌同時看**:點軌名專心看一軌,按住 Command／Ctrl／Shift 點可同時疊看多軌。
- **練習工具**:在譜上拖曳選取一段即可循環播放;速度直接以每分鐘幾拍調整(原速 25%～800%,最高 8 倍);自動加速每循環一輪加快 5%,直到回到原速。
- **跟隨播放位置**:目前的小節、拍點與正在發聲的音符會標示出來,可設定畫面自動捲動,左邊音軌清單並有發聲小燈。
- **指板圖**:顯示正在彈奏的格位,點上可寫音名(C、D、E…)、格數或級數(1 2 ♭3…),可選標示整小節會彈到的音與音階點,並內建中音薩克斯風按鍵圖。
- **調號與五度圈**:寫出這個調升降哪幾個音,附可點擊的五度圈、順階和弦與六種音階疊加(大小調、五聲、藍調、和聲小調、多利安、米索利地安)。
- **我的吉他(換調弦、移調夾、轉調)**:可自訂 6、7、8 弦吉他與調弦、整首升降半音、自動或手動算移調夾位置,並標出彈不到的音。
- **音色**:128 種 General MIDI 樂器、每軌音量與左右聲道、可選房間殘響,以及可選的高音質音源(GeneralUser GS 2.0.3,約 32MB),選了才下載並存在瀏覽器裡。
- **我的資料夾與曲目搜尋**:可直接開啟單一樂譜檔,或把電腦裡的樂譜資料夾掛進曲目清單,支援搜尋、最近打開與最新加入。
- **編輯**:用鍵盤或工具列改格位、音高、音長、吉他技巧(搥勾弦、滑音、推弦、顫音、悶音、死音、延音、連結線)、休止符、附點、三連音、插入刪除與複製貼上小節、整段升降半音、速度拍號調號、歌詞、和弦名、新增音軌、新的空白譜,最多復原 200 步,存成 Guitar Pro 7(`.gp`)。
- **調性判斷**:譜上沒寫調號時,依譜上音符估計樂曲的調性。
- **列印與外觀**:乾淨的列印／PDF 版面、三種配色(含深色模式)、譜面縮放(80%～130%)、一行幾小節與自訂游標顏色。

### 在自己的電腦上執行

需求:Node.js 20 以上(Playwright 的要求)。

```bash
npm install
npm run build      # 產生 output/score_player.html
```

用 HTTP 提供 output 資料夾,再用瀏覽器開啟:

```bash
python3 -m http.server --directory output 8000
# 接著開啟 http://127.0.0.1:8000/score_player.html
```

頁面必須透過 HTTP 開啟。合成器執行在 Web Worker 中,
而瀏覽器不允許直接從檔案系統開啟的頁面建立 Worker;
這種情況下仍可看譜,但無法播放,頁面上也會說明原因。

要把樂譜固定放進曲目清單,把檔案放進 `scores/` 後重新執行 `npm run build`。
也可以隨時用「開啟檔案」開啟其他樂譜。

高音質音源約 32MB,不放在這個 repo 裡。執行 `npm run fetch-soundfont` 下載到 `soundfonts/`(會核對檢查碼),
再把這個資料夾放在頁面旁邊;沒有它時,播放器照常使用內建音源。

### 運作方式

- `build_player.mjs` 把播放器程式、[alphaTab](https://github.com/CoderLine/alphaTab) 引擎、
  樂譜字型、SoundFont 與 `scores/` 中的所有樂譜,打包成一個獨立的 HTML 檔。
- `web/player.js`:排版、播放、循環、速度、音源、殘響與音軌混音。
- `web/editor.js`、`web/editor_score.js`:音符與小節編輯、復原重做,以及存回 Guitar Pro 7(`.gp`)。
- `web/retune.js`:自訂吉他調弦、移調夾換算與轉調。
- `web/songlist.js`、`web/folders.js`:曲目清單、搜尋、最近打開與本機資料夾讀取。
- `web/fretboard.js`、`web/saxfingering.js`:吉他指板圖與薩克斯風指法圖;`web/theory.js`:調號、音階與五度圈。
- `web/keydetect.js`:把音符時值的統計和 Krumhansl–Kessler 大小調調性輪廓做相關比對,估計樂曲的調性。

### 測試

```bash
npm run check      # 先建置播放器,再用 Playwright 在 Google Chrome 中執行測試
```

測試會啟動本機伺服器、載入建置好的頁面,並檢查排版、播放、指板圖與指法圖、說明視窗、版面溢出與主控台錯誤。
當 `scores/expected.json` 描述了 Guitar Pro 測試檔時,會另外執行針對該曲目的檢查;
這些檔案因版權因素沒有放在這個 repository 中。

### 範例樂譜

- `scores/Ode_to_Joy_01_Guitar.gp`:《快樂頌（吉他 La 型音階）》（貝多芬，公共領域），三軌吉他編曲版（C 大調第 5–8 格 La 型音階主吉他、節奏吉他、貝斯）。
- `test_scores/Ode_to_Joy_Piano.musicxml`:鋼琴版《快樂頌》(貝多芬,G 大調,公共領域)。只給自動測試用,不打包進播放器。

### 授權

- 程式碼:MIT License,見 [LICENSE](LICENSE)。
- `web/icons.js` 的圖示取自 [Lucide](https://lucide.dev)(ISC 授權,授權全文附在檔案裡)。
- 建置出的頁面包含依各自授權散布的第三方資源:
  alphaTab(MPL-2.0)、Bravura 樂譜字型(SIL Open Font License 1.1)、SONiVOX SoundFont(Apache License 2.0)。
- 可選的高音質音源是 GeneralUser GS 2.0.3(自由使用與散布授權,全文見
  [soundfonts/GeneralUser-GS_License.txt](soundfonts/GeneralUser-GS_License.txt)),另外下載,不打包進頁面。
