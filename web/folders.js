// 我的資料夾:使用者在這台電腦選的資料夾,裡面的譜列進曲目清單(2026-11-24)。
// 譜只在使用者自己的電腦上讀,不會上傳到任何地方。
//
// 瀏覽器分兩種:
//   有 showDirectoryPicker 的(Chrome、Edge):選過的資料夾記在瀏覽器(IndexedDB),下次打開不用重選。
//     瀏覽器沒有給長期讀取權限時,要使用者按一下「允許讀取」(瀏覽器規定一定要本人按)。
//   沒有的(Safari、Firefox):用可以選資料夾的檔案框,只在這次有效。資料夾名字記著,下次提醒重選。
//
// 每份譜的 key 是 f:<資料夾代號>/<在資料夾裡的路徑>。重選同一個資料夾時沿用代號,最近打開才對得起來。

(() => {
  const READABLE = /\.(gp|gp3|gp4|gp5|gpx|musicxml|xml|mxl)$/i;
  // ⛔ 不要用 "scorePlayer":那個資料庫是高音質音源的快取在用(player.js),同名同版本時只有先開的那邊建得出表格
  const DB_NAME = "scorePlayerFolders";
  const STORE = "folders";
  const LIMIT = 3000;   // 一個資料夾最多收幾份譜;選到整顆硬碟時不要掃到天荒地老
  const CAN_PICK = typeof window.showDirectoryPicker === "function";

  // { id, name, handle (Chrome 才有), state: "ok" | "ask" | "repick" | "error", note, files: [{ path, name, dir, added, file? }] }
  const folders = [];
  let changed = () => {};
  let repickId = null;

  // 給不支援選資料夾視窗的瀏覽器用的檔案框
  const input = document.createElement("input");
  input.type = "file";
  input.id = "folder-input";
  input.multiple = true;
  input.webkitdirectory = true;
  input.hidden = true;
  document.body.append(input);

  // ── 存在瀏覽器裡的資料夾清單 ─────────────────────────────────
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function db(mode, work) {
    try {
      const conn = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = conn.transaction(STORE, mode);
        const result = work(tx.objectStore(STORE));
        tx.oncomplete = () => { conn.close(); resolve(result?.result); };
        tx.onerror = () => { conn.close(); reject(tx.error); };
      });
    } catch {
      return undefined;   // 私密瀏覽、或瀏覽器不給存:這次照樣能用,只是下次記不得
    }
  }
  const dbAll = () => db("readonly", (s) => s.getAll()).then((rows) => rows ?? []);
  const dbPut = (rec) => db("readwrite", (s) => s.put(rec));
  const dbDelete = (id) => db("readwrite", (s) => s.delete(id));

  const newId = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, "x").padEnd(6, "x");
  const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : "");

  // ── 掃資料夾 ───────────────────────────────────────────────
  async function scanHandle(handle) {
    const files = [];
    const walk = async (dir, prefix) => {
      for await (const [name, entry] of dir.entries()) {
        if (files.length >= LIMIT) return;
        if (name.startsWith(".")) continue;
        if (entry.kind === "directory") await walk(entry, `${prefix}${name}/`);
        else if (READABLE.test(name)) {
          const file = await entry.getFile();
          files.push({ path: `${prefix}${name}`, name, dir: prefix.replace(/\/$/, ""), added: day(file.lastModified) });
        }
      }
    };
    await walk(handle, "");
    return files;
  }

  function scanList(fileList) {
    const files = [];
    for (const file of fileList) {
      if (files.length >= LIMIT) break;
      const parts = (file.webkitRelativePath || file.name).split("/");
      const path = parts.slice(1).join("/") || file.name;   // 第一段是資料夾本身的名字
      if (!READABLE.test(file.name) || path.split("/").some((p) => p.startsWith("."))) continue;
      files.push({ path, name: file.name, dir: path.split("/").slice(0, -1).join("/"), added: day(file.lastModified), file });
    }
    return { name: (fileList[0]?.webkitRelativePath || "").split("/")[0] || "我的資料夾", files };
  }

  async function fill(folder) {
    try {
      folder.files = await scanHandle(folder.handle);
      folder.state = "ok";
      folder.note = folder.files.length >= LIMIT ? `只列了前 ${LIMIT} 份` : "";
    } catch (error) {
      folder.files = [];
      folder.state = "error";
      folder.note = `讀不到這個資料夾：${error?.message ?? error}`;
    }
  }

  // ── 對外的動作 ─────────────────────────────────────────────
  // 打開播放器時:把記著的資料夾找回來。有權限的直接掃,沒有的標成要按一下。
  async function restore() {
    for (const rec of await dbAll()) {
      const folder = { id: rec.id, name: rec.name, handle: rec.handle ?? null, state: "repick", note: "", files: [] };
      if (folder.handle) {
        let perm = "prompt";
        try { perm = await folder.handle.queryPermission({ mode: "read" }); } catch { /* 當成要再問 */ }
        if (perm === "granted") await fill(folder);
        else folder.state = "ask";
      }
      folders.push(folder);
    }
  }

  async function add() {
    if (!CAN_PICK) {
      repickId = null;
      input.value = "";
      input.click();   // 選好之後由 change 那段接手
      return null;
    }
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: "score-folder", mode: "read" });
    } catch (error) {
      if (error?.name === "AbortError") return null;   // 按了取消
      throw error;
    }
    // 同一個資料夾再選一次:重新掃,不多一份
    for (const f of folders) {
      if (f.handle && await f.handle.isSameEntry(handle).catch(() => false)) {
        await fill(f);
        changed();
        return f.id;
      }
    }
    const folder = { id: newId(), name: handle.name, handle, state: "ok", note: "", files: [] };
    await fill(folder);
    folders.push(folder);
    await dbPut({ id: folder.id, name: folder.name, handle });
    changed();
    return folder.id;
  }

  input.addEventListener("change", async () => {
    if (!input.files?.length) return;
    const { name, files } = scanList(input.files);
    let folder = folders.find((f) => f.id === repickId);
    if (!folder) {
      folder = { id: newId(), name, handle: null, state: "ok", note: "", files: [] };
      folders.push(folder);
      await dbPut({ id: folder.id, name, handle: null });
    }
    folder.files = files;
    folder.state = "ok";
    folder.note = files.length >= LIMIT ? `只列了前 ${LIMIT} 份` : "";
    repickId = null;
    changed();
  });

  // 「允許讀取」:瀏覽器規定要使用者自己按,所以只能從按鈕叫
  async function allow(id) {
    const folder = folders.find((f) => f.id === id);
    if (!folder) return;
    if (!folder.handle) {
      repickId = id;
      input.value = "";
      input.click();
      return;
    }
    let perm = "denied";
    try { perm = await folder.handle.requestPermission({ mode: "read" }); } catch { /* 當成沒給 */ }
    if (perm === "granted") await fill(folder);
    else folder.note = "瀏覽器沒有給讀取權限";
    changed();
  }

  async function refresh(id) {
    const folder = folders.find((f) => f.id === id);
    if (!folder) return;
    if (folder.handle) await fill(folder);
    else return allow(id);   // 記不住資料夾的瀏覽器只能重選
    changed();
  }

  // 拿掉:只是不列在清單裡,⛔ 不會動到資料夾裡的任何檔案
  async function remove(id) {
    const at = folders.findIndex((f) => f.id === id);
    if (at < 0) return;
    folders.splice(at, 1);
    await dbDelete(id);
    changed();
  }

  // 開一份譜:用 key 找回那個檔案
  async function fileFor(key) {
    const m = /^f:([a-z0-9]+)\/(.+)$/.exec(key);
    const folder = m && folders.find((f) => f.id === m[1]);
    if (!folder) throw new Error("找不到這個資料夾");
    const item = folder.files.find((f) => f.path === m[2]);
    if (!item) throw new Error("資料夾裡沒有這個檔案了");
    if (item.file) return item.file;
    if (!folder.handle) throw new Error("要重新選一次資料夾");
    const parts = m[2].split("/");
    let dir = folder.handle;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    return (await dir.getFileHandle(parts.at(-1))).getFile();
  }

  window.scoreFolders = {
    canPick: CAN_PICK,
    restore,
    add,
    allow,
    refresh,
    remove,
    fileFor,
    onChange: (fn) => { changed = fn; },
    list: () => folders.map((f) => ({ id: f.id, name: f.name, state: f.state, note: f.note, files: f.files.map(({ file, ...rest }) => rest) })),
  };
})();
