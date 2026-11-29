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
- **Playback**: built-in synthesizer, metronome with nine selectable click sounds, count-in, per-track mute, solo, volume, and instrument selection. The space bar plays and pauses from anywhere except text fields.
- **Practice tools**: drag over the score to loop a passage, set the tempo from 25% to 150%,
  and use the speed trainer, which raises the tempo by 5% on every loop until the original speed is reached.
- **Following the music**: the current bar, beat, and sounding notes are highlighted, and the view scrolls line by line.
- **Fretboard view**: shows which frets are being played, labeled with note names (C, D, E…) or fret numbers. The notes of the current bar are shown in a lighter color, and the scale of the current key can be overlaid. An instrument menu at the end of the bar switches to an alto saxophone fingering chart.
- **Key signature and circle of fifths**: shows which notes the current key sharpens or flattens, with a clickable circle of fifths, the diatonic chords of each key, and pentatonic/blues scale overlays.
- **Note labels and chord names**: fretboard dots can show fret numbers, note names or scale degrees counted from the key's tonic (1 2 ♭3…, also in minor keys); the chord being played is named above the fretboard.
- **Sound**: all 128 General MIDI instruments, per-track volume and pan, and an optional high-quality SoundFont (MuseScore General, MIT) downloaded on demand and cached in the browser.
- **Editing**: techniques (hammer-on/pull-off, slide, bend, vibrato, palm mute, dead note, let ring, tie), rests, dots, triplets, insert/delete/copy/paste bars, transposing a selection, tempo/time/key signature changes, lyrics, chord names, new tracks, a blank score, and undo/redo; saves to Guitar Pro 7 (.gp).
- **Key detection**: estimates the key from the notes in the score.
- **Transposition**: shifts playback by up to five semitones up or down.
- **Editing**: change frets, pitches, and note lengths with the keyboard, undo up to 200 steps, and save back to a Guitar Pro file.
- **Printing**: opens a clean print layout that can also be saved as PDF.
- **Themes**: three color themes, including a dark theme.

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

The optional high-quality SoundFont is not stored in this repository (about 40 MB).
Run `npm run fetch-soundfont` to download it into `soundfonts/` (the checksum is verified),
and serve that folder next to the page; without it the player keeps using the built-in SoundFont.

### How it works

- `build_player.mjs` inlines the player code, the [alphaTab](https://github.com/CoderLine/alphaTab) engine,
  the music font, the SoundFont, and every score in `scores/` into one self-contained HTML file.
- `web/player.js` handles rendering, playback, looping, tempo, and the track mixer.
- `web/editor.js` implements note editing with undo and saving back to Guitar Pro.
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

### Sample score

`scores/Ode_to_Joy_sax.musicxml`: *Ode to Joy* (Ludwig van Beethoven, public domain).

### License

- Source code: MIT License. See [LICENSE](LICENSE).
- `web/icons.js` contains icons from [Lucide](https://lucide.dev) (ISC License; the license text is included in the file).
- The built page bundles third-party assets under their own licenses:
  alphaTab (MPL-2.0), the Bravura music font (SIL Open Font License 1.1),
  and the SONiVOX SoundFont (Apache License 2.0).
- The optional high-quality SoundFont is MuseScore General (MIT License; credits in
  [soundfonts/MuseScore_General_License.md](soundfonts/MuseScore_General_License.md)). It is downloaded separately, not bundled.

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
- **播放**:內建合成器、可以換 9 種聲音的節拍器、預備拍,以及每一軌的靜音、獨奏、音量與樂器選擇。空白鍵在任何地方都是播放／暫停,打字的欄位除外。
- **練習工具**:在譜上拖曳選取一段即可循環播放;速度可調整為 25% 到 150%;
  速度訓練器每循環一輪自動加快 5%,直到回到原速。
- **跟隨播放位置**:目前的小節、拍點與正在發聲的音符會標示出來,畫面逐行自動捲動。
- **指板圖**:顯示正在彈奏的格位,點上可以寫音名(C、D、E…)或第幾格;這一小節會彈到的音用淡紅色先標出來,也能疊上這個調的音階;最右邊的樂器選單可以換成中音薩克斯風按鍵圖。
- **調號與五度圈**:寫出這個調升降哪幾個音,並有可以點的五度圈、每個調的順階和弦、五聲與藍調音階。
- **音名與和弦名**:指板上的點可以寫格數、音名或級數(從這首歌的主音算 1,小調也是,例如 1 2 ♭3);指板上方寫出正在彈的和弦。
- **音色**:128 種 General MIDI 樂器、每軌音量與左右聲道,可選的高音質音源(MuseScore General,MIT 授權),選了才下載並存在瀏覽器裡。
- **編輯**:吉他技巧(搥勾弦、滑音、推弦、顫音、悶音、死音、延音、連結線)、休止符、附點、三連音、插入刪除與複製貼上小節、整段移調、速度拍號調號、歌詞、和弦名、新增音軌、新的空白譜、收回與重做;存成 Guitar Pro 7(.gp)。
- **調性判斷**:依譜上的音符估計樂曲的調性。
- **移調**:播放時可升降最多五個半音。
- **編輯**:用鍵盤修改格位、音高與音長,最多可復原 200 步,並可存回 Guitar Pro 檔。
- **列印**:開啟只有樂譜的列印版面,也可以儲存成 PDF。
- **配色**:三種配色,包含深色模式。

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

高音質音源約 40MB,不放在這個 repo 裡。執行 `npm run fetch-soundfont` 下載到 `soundfonts/`(會核對檢查碼),
再把這個資料夾放在頁面旁邊;沒有它時,播放器照常使用內建音源。

### 運作方式

- `build_player.mjs` 把播放器程式、[alphaTab](https://github.com/CoderLine/alphaTab) 引擎、
  樂譜字型、SoundFont 與 `scores/` 中的所有樂譜,打包成一個獨立的 HTML 檔。
- `web/player.js`:排版、播放、循環、速度與音軌混音。
- `web/editor.js`:音符編輯、復原,以及存回 Guitar Pro 檔。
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

`scores/Ode_to_Joy_sax.musicxml`:《快樂頌》(貝多芬,公共領域)。

### 授權

- 程式碼:MIT License,見 [LICENSE](LICENSE)。
- `web/icons.js` 的圖示取自 [Lucide](https://lucide.dev)(ISC 授權,授權全文附在檔案裡)。
- 建置出的頁面包含依各自授權散布的第三方資源:
  alphaTab(MPL-2.0)、Bravura 樂譜字型(SIL Open Font License 1.1)、SONiVOX SoundFont(Apache License 2.0)。
- 可選的高音質音源是 MuseScore General(MIT 授權,致謝見
  [soundfonts/MuseScore_General_License.md](soundfonts/MuseScore_General_License.md)),另外下載,不打包進頁面。
