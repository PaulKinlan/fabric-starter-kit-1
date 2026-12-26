// Chromeless fullscreen fork runner at /_fabric/run/<forkId>.
// Hosts fork.html in a strict sandbox while brokering local IndexedDB draft persistence over postMessage.
const mainEl = document.querySelector("main");
const forkId = mainEl?.dataset.forkId || "";
const frame = document.querySelector("#fork");
const pill = document.querySelector("#run-bar");
const toggleBtn = document.querySelector("#run-pill-toggle");
const savedEl = document.querySelector("#run-saved");
const resetBtn = document.querySelector("#run-reset");
const DB_NAME = "fabric-fork-drafts";
const STORE_NAME = "drafts";
const MAX_DRAFT_BYTES = 2_000_000;

const openDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME);
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

const readDraft = async () => {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(`fork:${forkId}`);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
};

const writeDraft = async (draft) => {
  try {
    const size = JSON.stringify(draft).length;
    if (size > MAX_DRAFT_BYTES) {
      if (savedEl) savedEl.textContent = "Draft too large to save locally";
      return;
    }
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ ...draft, updatedAt: Date.now() }, `fork:${forkId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (savedEl) savedEl.textContent = "Saved locally";
  } catch {}
};

const deleteDraft = async () => {
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(`fork:${forkId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    if (savedEl) savedEl.textContent = "Draft cleared";
  } catch {}
};

const fetchJson = async (path) => {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
};

let currentRevision = "";
let seedData = {};
let frameReady = false;
let currentFiles = null;

const bootFrame = async () => {
  if (!frameReady || !currentFiles) return;
  const draft = await readDraft();
  if (draft && savedEl) savedEl.textContent = "Restored local draft";
  frame.contentWindow.postMessage({ files: currentFiles, data: seedData, draft, persist: true }, "*");
};

toggleBtn?.addEventListener("click", () => {
  const collapsed = pill.classList.toggle("collapsed");
  toggleBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
  toggleBtn.textContent = collapsed ? "Fabric" : "Hide";
});

resetBtn?.addEventListener("click", async () => {
  await deleteDraft();
  frame.contentWindow.postMessage({ resetDraft: true }, "*");
});

addEventListener("message", ({ source, data }) => {
  if (source !== frame.contentWindow) return;
  if (data === "ready") {
    frameReady = true;
    bootFrame();
  } else if (data?.draftSync) {
    writeDraft(data.draftSync);
  }
});

const [live, change] = await Promise.all([
  fetchJson("/_fabric/try/start"),
  fetchJson(`/_fabric/pull-requests/${encodeURIComponent(forkId)}`),
]);
seedData = live.data;
currentFiles = change.app;
currentRevision = change.revision ?? "";
if (change.note) document.title = change.note.trim().split("\n")[0].slice(0, 120);
frame.src = frame.src;
if (frameReady) bootFrame();

// Poll for agent updates to this fork while keeping local IndexedDB draft state intact.
let busy = false;
const checkUpdate = async () => {
  if (busy || document.visibilityState !== "visible") return;
  busy = true;
  try {
    const updated = await fetchJson(`/_fabric/pull-requests/${encodeURIComponent(forkId)}`);
    if (updated?.app && updated.revision && updated.revision !== currentRevision) {
      currentRevision = updated.revision;
      currentFiles = updated.app;
      if (savedEl) savedEl.textContent = "Updated by agent";
      await bootFrame();
    }
  } catch {}
  finally { busy = false; }
};
setInterval(checkUpdate, 5000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUpdate(); });
