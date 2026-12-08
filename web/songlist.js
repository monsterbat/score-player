// 曲目清單:按左上角的歌名跳出來。上面一個搜尋框,底下依序是
//   最近打開、最新加入、播放器內建的譜,以及「我的譜庫」(網站有提供時才有)。
//
// ⛔ 這支程式不知道任何資料夾在哪。譜庫是網站的 /api/score_library 給的一份清單,
//    每份譜是同一個網站上的一個網址;沒有這個入口(公開網頁、直接雙擊開)就只有內建的譜。
// 最近打開:網站有提供就存在網站上(/api/score_recent,幾台電腦共用一份),沒有就記在這個瀏覽器。
//
// 「我的資料夾」:使用者自己在這台電腦選的資料夾(folders.js),每個資料夾一組,可以加、重新整理、拿掉。
//
// 「收進譜庫」:網站有譜庫時才出現。按了請網站把下載資料夾裡的 Guitar Pro 檔搬進譜庫(/api/score_inbox),
//    搬哪裡、搬什麼由網站決定,這裡只送「跑一次」、顯示網站回的一句話,再重新讀一次清單。
//
// 每一份譜有一個 key:內建的是 b:<檔名>,譜庫的是 n:<網址>,自己的資料夾是 f:<代號>/<路徑>。「最近打開」記的就是 key。

(() => {
  const API_LIBRARY = "/api/score_library";
  const API_RECENT = "/api/score_recent";
  const API_INBOX = "/api/score_inbox";
  const LOCAL_KEY = "scorePlayerRecent";
  const SHOW = 5;          // 最近打開、最新加入各列幾首
  const KEEP = 10;         // 最近打開最多記幾首
  const GROUPS = [
    ["builtin", "播放器內建"], ["dl", "我下載的譜"], ["zh", "中文"], ["ja", "日文"], ["en", "英文"],
    ["x", "分不出語言"], ["new", "還沒分類"],
  ];
  // GitHub 上的公開網頁沒有譜庫,也沒有地方存最近打開(去問只會在主控台留一行 404)
  const CAN_ASK = location.protocol.startsWith("http") && !location.hostname.endsWith("github.io");

  const folders = window.scoreFolders;
  const dialog = one("#songs");
  const search = one("#song-search");
  const list = one("#song-list");
  const where = one("#song-where");
  const inbox = one("#inbox-pull");
  const inboxNote = one("#inbox-note");

  const sl = {
    rows: [],              // 一首歌一行:{ title, artist, group, files: [{ key, name, dir, url?, enc?, index?, added }] }
    byKey: new Map(),      // key → { row, file }
    recent: [],            // key,新的在前
    server: false,         // 網站有沒有譜庫入口
    libraryCount: 0,
    generated: null,
    expanded: new Set(),   // 展開「幾份」的那幾行(用第一份的 key 記)
    remote: [],            // 網站給的譜庫清單(資料夾有變動時要重排,所以留著)
  };

  ui.songButton.insertAdjacentHTML("beforeend", icon("chevron-down"));
  one(".song-search").insertAdjacentHTML("afterbegin", icon("search"));
  one("#folder-add").insertAdjacentHTML("afterbegin", icon("add"));

  const esc = escapeHtml;
  const fold = (text) => String(text ?? "").normalize("NFKC").toLowerCase();
  const isDate = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text ?? "");

  // ── 清單資料 ───────────────────────────────────────────────
  function builtinRows() {
    return library.map((song, index) => ({
      title: song.title, artist: song.artist ?? "", group: "builtin",
      files: [{ key: `b:${song.file}`, name: song.file, dir: "", index, added: isDate(song.added) ? song.added : "" }],
    }));
  }

  // 網站給的清單只收認得的欄位;網址一定要是同一個網站上的路徑,不收別的網站
  function libraryRows(songs) {
    const groups = new Set(GROUPS.map(([id]) => id));
    const rows = [];
    for (const song of Array.isArray(songs) ? songs : []) {
      if (!song || typeof song.title !== "string" || !Array.isArray(song.files)) continue;
      const files = song.files
        .filter((f) => f && typeof f.url === "string" && f.url.startsWith("/") && !f.url.startsWith("//"))
        .map((f) => ({
          key: `n:${f.url}`, url: f.url, name: String(f.name ?? ""), dir: String(f.dir ?? ""),
          enc: typeof f.enc === "string" ? f.enc : "", added: isDate(f.added) ? f.added : "",
        }));
      if (!files.length) continue;
      const group = groups.has(song.group) && song.group !== "builtin" ? song.group : "new";
      rows.push({ title: song.title, artist: typeof song.artist === "string" ? song.artist : "", group, files });
    }
    return rows;
  }

  // 自己的資料夾:一個資料夾一組;同一個資料夾裡同名的譜(放在不同子資料夾)算同一首的好幾份
  function folderRows() {
    const rows = [];
    for (const folder of folders?.list() ?? []) {
      const byTitle = new Map();
      for (const f of folder.files) {
        const title = f.name.replace(/\.[^.]+$/, "").replace(/_/g, " ");
        if (!byTitle.has(title)) byTitle.set(title, { title, artist: "", group: `folder:${folder.id}`, files: [] });
        byTitle.get(title).files.push({ key: `f:${folder.id}/${f.path}`, name: f.name, dir: f.dir, added: f.added, local: true });
      }
      rows.push(...byTitle.values());
    }
    return rows;
  }

  function setRows(remote = sl.remote) {
    const byTitle = (a, b) => a.title.localeCompare(b.title, "zh-Hant");
    sl.remote = remote;
    sl.rows = [...builtinRows(), ...folderRows().sort(byTitle), ...libraryRows(remote).sort(byTitle)];
    sl.libraryCount = sl.rows.filter((row) => row.group !== "builtin" && !row.group.startsWith("folder:")).length;
    sl.byKey = new Map();
    for (const row of sl.rows) for (const file of row.files) sl.byKey.set(file.key, { row, file });
  }

  const cleanKeys = (keys) => [...new Set((Array.isArray(keys) ? keys : []).filter((k) => typeof k === "string"))].slice(0, KEEP);

  function localRecent() {
    try { return cleanKeys(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]")); } catch { return []; }
  }

  // 問網站要譜庫清單。拿到回 true;這個網站沒有譜庫回 false
  async function fetchLibrary() {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 4000);   // 網站沒回應不要讓播放器一直空白
    try {
      const res = await fetch(API_LIBRARY, { cache: "no-store", signal: stop.signal });
      const data = res.ok ? await res.json() : null;
      if (!data?.ok) return false;
      sl.server = true;
      sl.generated = typeof data.generated === "string" ? data.generated : null;
      setRows(data.songs);
      sl.recent = cleanKeys(data.recent);
      return true;
    } catch {
      return false;      // 這個網站沒有譜庫:只列內建的譜
    } finally {
      clearTimeout(timer);
    }
  }

  setRows([]);
  const ready = (async () => {
    const restoring = folders?.restore().catch(() => {});   // 跟問網站同時進行
    if (CAN_ASK) await fetchLibrary();
    if (!sl.server) sl.recent = localRecent();
    inbox.hidden = !sl.server;
    await restoring;
    setRows();
    render();
  })();

  // 收進譜庫:等網站搬完(連不到放下載的電腦時網站自己會放棄),顯示它回的那句話
  async function pullInbox() {
    inbox.disabled = true;
    inboxNote.hidden = false;
    inboxNote.classList.remove("is-warn");
    inboxNote.textContent = "正在收進譜庫…";
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 90000);
    try {
      const res = await fetch(API_INBOX, { method: "POST", cache: "no-store", signal: stop.signal });
      const data = await res.json().catch(() => null);
      const text = typeof data?.msg === "string" && data.msg ? data.msg
        : typeof data?.err === "string" ? `沒收進來：${data.err}` : `沒收進來（網站回 ${res.status}）`;
      inboxNote.textContent = text.slice(0, 300);
      inboxNote.classList.toggle("is-warn", !data?.ok);
      if (data?.moved?.length || data?.already?.length) {
        await fetchLibrary();
        setRows();
        render();
      }
    } catch (error) {
      inboxNote.textContent = stop.signal.aborted ? "等太久沒有回應，這次先停下來" : `沒收進來：${error?.message ?? error}`;
      inboxNote.classList.add("is-warn");
    } finally {
      clearTimeout(timer);
      inbox.disabled = false;
    }
  }

  // ── 畫清單 ─────────────────────────────────────────────────
  // 最近打開、最新加入的一行:記的是某一份,點了開那一份;有好幾份的寫是第幾份
  function fileLine(key, { date = false } = {}) {
    const hit = sl.byKey.get(key);
    if (!hit) return "";
    const { row, file } = hit;
    const which = row.files.length > 1 ? `第 ${row.files.indexOf(file) + 1} 份` : "";
    return `<div class="song-row${key === state.songKey ? " is-current" : ""}">`
      + `<button class="song-pick" type="button" data-open="${esc(file.key)}" data-source="${row.group === "builtin" ? "builtin" : "library"}">`
      + `<span class="song-title">${esc(row.title)}</span>`
      + `${row.artist ? `<span class="song-artist">${esc(row.artist)}</span>` : ""}`
      + `${which ? `<span class="song-which">${which}</span>` : ""}`
      + `${date ? `<span class="song-date">${esc(file.added)}</span>` : ""}</button></div>`;
  }

  // 清單裡的一首歌:有好幾份的,旁邊「N 份」點開每份一行
  function rowHtml(row) {
    const first = row.files[0];
    const source = row.group === "builtin" ? "builtin" : "library";
    const current = row.files.some((f) => f.key === state.songKey);
    const many = row.files.length > 1;
    const open = many && sl.expanded.has(first.key);
    let out = `<div class="song-row${current ? " is-current" : ""}">`
      + `<button class="song-pick" type="button" data-open="${esc(first.key)}" data-source="${source}"`
      + `${first.index !== undefined ? ` data-index="${first.index}"` : ""}>`
      + `<span class="song-title">${esc(row.title)}</span>`
      + `${row.artist ? `<span class="song-artist">${esc(row.artist)}</span>` : ""}</button>`
      + `${many ? `<button class="song-versions" type="button" data-versions="${esc(first.key)}" aria-expanded="${open}">${row.files.length} 份</button>` : ""}`
      + "</div>";
    if (open) {
      out += `<div class="song-files">${row.files.map((f, i) => `<button class="song-file${f.key === state.songKey ? " is-current" : ""}" type="button" data-open="${esc(f.key)}" data-source="${source}">`
        + `<span class="song-which">第 ${i + 1} 份</span><span class="song-fname">${esc(f.name)}</span>`
        + `${f.dir ? `<span class="song-dir">${esc(f.dir)}</span>` : ""}</button>`).join("")}</div>`;
    }
    return out;
  }

  function section(id, label, inner, count) {
    return `<details class="song-group" data-group="${id}" open><summary>${esc(label)}<span class="song-count">${count}</span></summary>${inner}</details>`;
  }

  // 一個自己的資料夾:標題是資料夾名稱;裡面第一行是「重新整理」「拿掉」,沒有權限時改成要按的那顆
  function folderSection(folder) {
    const rows = sl.rows.filter((row) => row.group === `folder:${folder.id}`);
    const act = (what, label) => `<button class="song-act" type="button" data-folder="${esc(folder.id)}" data-act="${what}">${label}</button>`;
    let body = '<div class="folder-bar">';
    if (folder.state === "ask") body += `<span class="folder-note">瀏覽器要你再允許一次，才能讀這個資料夾。</span>${act("allow", "允許讀取")}`;
    else if (folder.state === "repick") body += `<span class="folder-note">這個瀏覽器記不住資料夾，請重新選一次。</span>${act("allow", "重新選")}`;
    else {
      body += `<span class="folder-note">${esc(folder.note || (rows.length ? "在你的電腦上，不會上傳" : "這個資料夾裡沒有播放器讀得了的譜（.gp、.gp5、.gpx、.musicxml…）"))}</span>`;
      body += act("refresh", "重新整理");
    }
    body += `${act("remove", "拿掉")}</div>`;
    body += rows.map(rowHtml).join("");
    return section(`folder:${folder.id}`, folder.name, body, folder.state === "ok" ? rows.length : "—");
  }

  function newest() {
    return [...sl.byKey.values()]
      .filter(({ file }) => file.added)
      .sort((a, b) => b.file.added.localeCompare(a.file.added) || a.row.title.localeCompare(b.row.title, "zh-Hant"))
      .slice(0, SHOW)
      .map(({ file }) => file.key);
  }

  function matches(row, words) {
    const hay = fold([row.title, row.artist, ...row.files.map((f) => f.name)].join(" "));
    return words.every((w) => hay.includes(w));
  }

  function render() {
    const words = fold(search.value).split(/\s+/).filter(Boolean);
    if (words.length) {
      const hits = sl.rows.filter((row) => matches(row, words));
      list.innerHTML = hits.length
        ? `<div class="song-results" data-group="results">${hits.map(rowHtml).join("")}</div>`
        : '<p class="song-empty">沒找到。換個字試試看，例如只打歌名的一部分或歌手。</p>';
    } else {
      const recent = sl.recent.filter((k) => sl.byKey.has(k)).slice(0, SHOW);
      const fresh = newest();
      let out = "";
      if (recent.length) out += section("recent", "最近打開", recent.map((k) => fileLine(k)).join(""), recent.length);
      if (fresh.length) out += section("newest", "最新加入", fresh.map((k) => fileLine(k, { date: true })).join(""), fresh.length);
      for (const folder of folders?.list() ?? []) out += folderSection(folder);
      for (const [id, label] of GROUPS) {
        const rows = sl.rows.filter((row) => row.group === id);
        if (rows.length) out += section(id, label, rows.map(rowHtml).join(""), rows.length);
      }
      list.innerHTML = out;
    }
    const mine = (folders?.list() ?? []).length;
    where.textContent = sl.server
      ? `內建 ${library.length} 首，譜庫 ${sl.libraryCount} 首${sl.generated ? `（${sl.generated} 更新）` : ""}${mine ? `，自己的資料夾 ${mine} 個` : ""}。`
      : mine ? `內建 ${library.length} 首，自己的資料夾 ${mine} 個。`
      : "按「加入資料夾」，把你電腦裡放譜的資料夾加進來。";
  }

  // ── 開一份譜 ───────────────────────────────────────────────
  async function openKey(key, { force = false, quiet = false } = {}) {
    const hit = sl.byKey.get(key);
    if (!hit) return { ok: false, err: "清單裡沒有這份" };
    // 清單先收起來,再問「改了還沒存」:按取消就回到原本那首,不用再關一次清單
    closeList();
    // 改了譜還沒存就換歌,改動會直接不見 —— 先問一聲
    if (!force && !quiet && !askBeforeLosingEdits("換一首歌")) return { ok: false, err: "取消" };
    if (hit.file.index !== undefined) {
      loadSong(hit.file.index);
      return { ok: true };
    }
    const many = hit.row.files.length > 1;
    const label = many ? `${hit.row.title}（第 ${hit.row.files.indexOf(hit.file) + 1} 份）` : hit.row.title;
    if (hit.file.local) return loadLocal({ key, getFile: () => folders.fileFor(key), label });
    return loadRemote({ key, url: hit.file.url, name: hit.file.name, enc: hit.file.enc, label });
  }

  // 打開播放器:先開上次開的那首;讀不到就開第一首,講原因
  async function openFirst() {
    await ready;
    const last = sl.recent[0];
    if (!last) { loadSong(0); return; }
    const hit = sl.byKey.get(last);
    if (!hit) {
      loadSong(0);
      hint(last.startsWith("f:")
        ? "上次開的是你資料夾裡的譜。打開曲目清單，在那個資料夾按「允許讀取」或「重新選」就能再開"
        : last.startsWith("n:") && !sl.server
          ? "上次開的譜在譜庫裡，現在連不到譜庫，先開第一首"
          : "上次開的譜這次找不到，先開第一首", true);
      return;
    }
    const result = await openKey(last, { quiet: true });
    if (!result.ok) {
      loadSong(0);
      hint(`上次開的《${hit.row.title}》讀不到（${result.err}），先開第一首`, true);
    }
  }

  // 載入成功(player.js 的 scoreLoaded)時叫這裡,記進最近打開。
  // 網址帶 ?src= 開的譜不等清單問完就載入,所以先等清單問完,才知道要記在網站還是瀏覽器
  async function remember(key) {
    await ready;
    sl.recent = cleanKeys([key, ...sl.recent.filter((k) => k !== key)]);
    if (sl.server) {
      fetch(API_RECENT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) })
        .catch(() => { /* 沒記到只是下次清單少一首,不影響播放 */ });
    } else {
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(sl.recent)); } catch { /* 存不了就算了 */ }
    }
    if (dialog.open) render();
  }

  // ── 畫面操作 ───────────────────────────────────────────────
  // 清單是從歌名按鈕往下展開的下拉清單(按鈕上的箭頭是往下的,打開的樣子要跟它一致):
  // 貼在按鈕正下方、不蓋暗整個畫面;點清單外面、按 Esc、再按一次按鈕都會收起來。
  function placeList() {
    const r = ui.songButton.getBoundingClientRect();
    const width = Math.min(560, window.innerWidth - 16);
    const top = Math.round(r.bottom + 6);
    dialog.style.top = `${top}px`;
    dialog.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - width - 8)))}px`;
    dialog.style.width = `${width}px`;
    dialog.style.height = `${Math.max(240, Math.min(640, window.innerHeight - top - 12))}px`;
  }

  function openList() {
    search.value = "";
    render();
    placeList();
    dialog.show();
    ui.songButton.setAttribute("aria-expanded", "true");
    // 手機上一打開就跳鍵盤會蓋掉清單,只有用滑鼠的電腦才直接把游標放進搜尋框
    if (!matchMedia("(pointer: coarse)").matches) search.focus();
    one("#song-list .is-current")?.scrollIntoView({ block: "center" });
  }

  function closeList({ focusButton = false } = {}) {
    if (dialog.open) dialog.close();
    ui.songButton.setAttribute("aria-expanded", "false");
    if (focusButton) ui.songButton.focus();
  }

  ui.songButton.setAttribute("aria-haspopup", "listbox");
  ui.songButton.setAttribute("aria-expanded", "false");
  ui.songButton.addEventListener("click", () => (dialog.open ? closeList() : openList()));
  // 點清單以外的地方就收起來(點的那一下照常作用,例如直接按播放)
  document.addEventListener("pointerdown", (event) => {
    if (dialog.open && !dialog.contains(event.target) && !ui.songButton.contains(event.target)) closeList();
  }, true);
  window.addEventListener("resize", () => { if (dialog.open) placeList(); });
  // 中文、日文輸入法正在選字時,上下鍵、Enter、Esc 是給輸入法用的(換候選字、確定、取消),不能拿來換歌或關清單
  const composing = (event) => event.isComposing || event.keyCode === 229;

  dialog.addEventListener("keydown", (event) => {
    if (composing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeList({ focusButton: true });
      return;
    }
    // 上下鍵在搜尋框與每一首之間移動
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = [search, ...list.querySelectorAll("[data-open], [data-versions]")]
      .filter((el) => el.offsetParent !== null);
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const next = items[Math.max(0, Math.min(items.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
    next.focus();
    if (next !== search) next.scrollIntoView({ block: "nearest" });
  });

  // 點「2 份」或收合一組之後清單會重畫,剛剛按的那顆不見了,焦點掉回頁面:Esc 改在整頁聽
  document.addEventListener("keydown", (event) => {
    if (composing(event)) return;
    if (event.key === "Escape" && dialog.open && !dialog.contains(document.activeElement)) {
      event.preventDefault();
      closeList({ focusButton: true });
    }
  });

  // 選字途中打出來的注音、拼音還不是要找的字:選完字(compositionend)才重排清單
  search.addEventListener("input", (event) => { if (!event.isComposing) render(); });
  search.addEventListener("compositionend", () => render());
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || composing(event)) return;
    event.preventDefault();
    const first = list.querySelector("[data-open]");
    if (first) openKey(first.dataset.open);
  });

  // 資料夾有變動(加入、重新整理、拿掉、允許讀取):重排清單
  folders?.onChange(() => {
    setRows();
    if (dialog.open) render();
  });
  inbox.addEventListener("click", pullInbox);
  one("#folder-add").addEventListener("click", async () => {
    try {
      await folders.add();
    } catch (error) {
      hint(`加不進來：${error?.message ?? error}`, true);
    }
  });

  list.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]");
    if (act) {
      const id = act.dataset.folder;
      if (act.dataset.act === "remove") folders.remove(id);
      else if (act.dataset.act === "refresh") folders.refresh(id);
      else folders.allow(id);
      return;
    }
    const versions = event.target.closest("[data-versions]");
    if (versions) {
      const key = versions.dataset.versions;
      if (sl.expanded.has(key)) sl.expanded.delete(key);
      else sl.expanded.add(key);
      render();
      return;
    }
    const pick = event.target.closest("[data-open]");
    if (pick) openKey(pick.dataset.open);
  });

  window.scoreSongs = {
    close: () => closeList(),
    openFirst,
    openKey,
    remember,
    ready,
    // 給自動測試用
    getState: () => ({ server: sl.server, recent: [...sl.recent], libraryCount: sl.libraryCount, newest: newest(),
      folders: folders?.list().map(({ id, name, state, files }) => ({ id, name, state, count: files.length })) ?? [] }),
  };
})();
