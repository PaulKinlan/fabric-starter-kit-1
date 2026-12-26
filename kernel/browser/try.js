// The page at /_fabric/try. It holds the edited files and hands them to fork.html, a sandboxed frame that runs them.
// It never runs the code itself: this page is on the site's own origin, where the owner may be signed in.
const form = document.querySelector("#edit"), frame = document.querySelector("#fork"), about = document.querySelector("#about");
const { text, note } = form.elements;
const fileList = document.querySelector("#file-list"), fileCount = document.querySelector("#file-count");
const activeFileEl = document.querySelector("#active-file"), editorMeta = document.querySelector("#editor-meta");
const reloadPreview = document.querySelector("#reload-preview"), bench = document.querySelector(".bench");
const say = (words) => { document.querySelector("#say").textContent = words; };
const json = async (response) => {
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
};
const post = (address, body) => fetch(address, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(json);

// A link to a fork carries its changes, compressed, after the #. Browsers don't send that part to the server.
const through = async (stream, bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const pack = async (value) => btoa(Array.from(await through(new CompressionStream("deflate-raw"), new TextEncoder().encode(JSON.stringify(value))), (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unpack = async (words) => JSON.parse(new TextDecoder().decode(await through(new DecompressionStream("deflate-raw"), Uint8Array.from(atob(words.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt()))));

// Someone who follows a link came for the app, so the code waits behind a button.
const visiting = (name) => {
  document.title = document.querySelector("#name").textContent = name;
  about.textContent = "Someone sent you this. It runs inside your browser and can't reach this site or your data. What you put in is gone when you reload.";
  const bar = document.querySelector("#visiting"), said = bar.querySelector("[role=status]");
  bar.hidden = false;
  bench.classList.add("alone");
  const editBtn = document.querySelector("#edit-it");
  editBtn.addEventListener("click", () => {
    const alone = bench.classList.toggle("alone");
    editBtn.textContent = alone ? "Fork & edit code" : "Hide code";
    if (!alone) text.focus({ preventScroll: true });
  });
  document.querySelector("#share-it").addEventListener("click", async () => { said.textContent = await navigator.clipboard.writeText(location.href).then(() => "Copied", () => "Copy it from the address bar"); });
};

const gitUrlInput = document.querySelector("#git-url"), gitLabel = document.querySelector("#git-label"), gitCopy = document.querySelector("#git-copy"), viewCode = document.querySelector("#view-code"), openFullscreen = document.querySelector("#open-fullscreen");
const setGit = (gitUrl, label) => {
  if (gitUrlInput) gitUrlInput.value = `git clone ${gitUrl}`;
  if (gitLabel) gitLabel.textContent = label;
};
setGit(location.origin, "Clone this app with Git");
gitCopy?.addEventListener("click", async () => {
  if (!gitUrlInput) return;
  gitUrlInput.select();
  const ok = await navigator.clipboard.writeText(gitUrlInput.value).then(() => true, () => document.execCommand("copy")).catch(() => false);
  gitCopy.textContent = ok ? "Copied" : "Select & copy";
  setTimeout(() => { gitCopy.textContent = "Copy git clone"; }, 2000);
});

const importToggle = document.querySelector("#import-toggle"), importPanel = document.querySelector("#import-panel");
const importJson = document.querySelector("#import-json"), importLoad = document.querySelector("#import-load");
const importClose = document.querySelector("#import-close"), importStatus = document.querySelector("#import-status");
const setImportOpen = (open) => {
  if (!importPanel || !importToggle) return;
  importPanel.hidden = !open;
  importToggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) importJson?.focus({ preventScroll: true });
};
importToggle?.addEventListener("click", () => setImportOpen(importPanel.hidden));
importClose?.addEventListener("click", () => setImportOpen(false));

const isAppPath = (p) => typeof p === "string" && p.startsWith("app/") && !p.includes("..") && !p.includes("\\");
const applyBundle = (raw) => {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object");
  const nextFiles = { ...live.files };
  let applied = 0;
  if (Array.isArray(parsed.changes)) {
    for (const ch of parsed.changes) {
      if (!ch || !isAppPath(ch.path)) throw new Error(`Invalid app path: ${ch?.path}`);
      if (ch.new === null) {
        delete nextFiles[ch.path];
      } else if (typeof ch.new === "string") {
        if (typeof ch.old === "string" && Object.hasOwn(nextFiles, ch.path)) {
          const idx = nextFiles[ch.path].indexOf(ch.old);
          if (idx === -1) throw new Error(`Text to replace not found in ${ch.path}`);
          nextFiles[ch.path] = nextFiles[ch.path].slice(0, idx) + ch.new + nextFiles[ch.path].slice(idx + ch.old.length);
        } else {
          nextFiles[ch.path] = ch.new;
        }
      } else {
        throw new Error(`Change for ${ch.path} needs a string or null "new" value`);
      }
      applied++;
    }
    if (typeof parsed.note === "string") note.value = parsed.note.slice(0, 200);
  } else {
    for (const [k, v] of Object.entries(parsed)) {
      if (!isAppPath(k)) continue;
      if (v === null) delete nextFiles[k];
      else if (typeof v === "string") nextFiles[k] = v;
      else continue;
      applied++;
    }
  }
  if (!applied) throw new Error("No app/ files found in that JSON bundle");
  files = nextFiles;
  visited = "";
  setGit(location.origin, "Clone the base app with Git (publish fork to get a fork Git URL)");
  bench.classList.remove("alone");
  const editBtn = document.querySelector("#edit-it");
  if (editBtn) editBtn.textContent = "Hide code";
  renderFileList();
  const pick = Object.hasOwn(files, "app/index.js") ? "app/index.js" : Object.keys(files).sort()[0] ?? "";
  if (pick) selectFile(pick);
  run();
  return applied;
};

importLoad?.addEventListener("click", () => {
  if (!importStatus) return;
  importStatus.textContent = "";
  try {
    const count = applyBundle(importJson.value);
    importStatus.textContent = `Loaded ${count} file ${count === 1 ? "change" : "changes"}.`;
    say(`Loaded ${count} file ${count === 1 ? "change" : "changes"} from JSON bundle.`);
    setImportOpen(false);
  } catch (error) {
    importStatus.textContent = error.message;
  }
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const live = await fetch("/_fabric/try/start").then(json);
let files = { ...live.files }, visited = "", visitedRevision = ""; // The published fork that runs here, as long as nobody edits it.
const hash = new URLSearchParams(location.hash.slice(1));
try {
  if (hash.has("change")) {
    const changeId = hash.get("change") ?? "";
    if (!UUID_RE.test(changeId)) throw new Error("That change link is invalid");
    const change = await fetch(`/_fabric/pull-requests/${encodeURIComponent(changeId)}`, { headers: { accept: "application/json" } }).then(json);
    if (!change.app) throw new Error("That one is only words, so there is nothing to run");
    files = change.app;
    visited = change.id;
    visitedRevision = change.revision ?? "";
    setGit(change.gitUrl || `${location.origin}/_fabric/git/forks/${change.id}`, "Clone this fork with Git");
    if (viewCode) {
      viewCode.href = `/_fabric/changes/${encodeURIComponent(change.id)}`;
      viewCode.hidden = false;
    }
    if (openFullscreen) {
      openFullscreen.href = `/_fabric/run/${encodeURIComponent(change.id)}`;
      openFullscreen.hidden = false;
    }
    visiting(change.note.trim().split("\n")[0].slice(0, 120));
  } else if (hash.has("fork")) {
    for (const [name, body] of Object.entries(await unpack(hash.get("fork")))) if (body === null) delete files[name]; else files[name] = String(body);
    setGit(location.origin, "Clone the base app with Git (save as a fork to get a fork Git URL)");
    visiting("A fork");
  } else if (hash.has("fork-json")) {
    applyBundle(hash.get("fork-json"));
    visiting(note.value.trim() || "Imported fork");
  } else if (hash.has("import")) {
    setImportOpen(true);
  }
} catch (error) { say(error.message); }

const changes = () => [...new Set([...Object.keys(live.files), ...Object.keys(files)])].filter((name) => files[name] !== live.files[name]).map((name) => ({ path: name, new: files[name] ?? null }));
const run = () => frame.contentWindow.postMessage({ files, data: live.data }, "*"); // It has no origin to name.

const baseline = { ...files };
let currentPath = Object.hasOwn(files, "app/index.js") ? "app/index.js" : Object.keys(files).sort()[0] ?? "";

const fileIcon = () => {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "file-icon");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linejoin", "round");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", "M3.5 2h6l3 3v9h-9V2zm6 0v3h3");
  svg.append(p);
  return svg;
};

const updateMeta = () => {
  if (!editorMeta) return;
  const content = files[currentPath] ?? "";
  const lines = content ? content.split("\n").length : 0;
  editorMeta.textContent = `${lines} ${lines === 1 ? "line" : "lines"}`;
};

const updateSelectedState = () => {
  for (const btn of fileList.querySelectorAll("button[data-path]")) {
    btn.setAttribute("aria-selected", btn.dataset.path === currentPath ? "true" : "false");
  }
};

const selectFile = (name) => {
  currentPath = name;
  if (activeFileEl) activeFileEl.textContent = name;
  text.value = files[name] ?? "";
  updateMeta();
  updateSelectedState();
};

const renderFileList = () => {
  const names = Object.keys(files).sort();
  if (fileCount) fileCount.textContent = `${names.length}`;
  fileList.replaceChildren(...names.map((name) => {
    const li = document.createElement("li");
    li.setAttribute("role", "none");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", name === currentPath ? "true" : "false");
    btn.dataset.path = name;
    btn.title = name;
    const label = document.createElement("span");
    label.className = "file-name";
    label.textContent = name.replace(/^app\//, "");
    btn.append(fileIcon(), label);
    if (files[name] !== baseline[name]) {
      const dot = document.createElement("span");
      dot.className = "file-dot";
      dot.setAttribute("aria-label", "Modified");
      btn.append(dot);
    }
    btn.addEventListener("click", () => selectFile(name));
    li.append(btn);
    return li;
  }));
};

fileList.addEventListener("keydown", (event) => {
  if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(event.key)) return;
  const buttons = [...fileList.querySelectorAll("button[data-path]")];
  const idx = buttons.findIndex((b) => b.dataset.path === currentPath);
  if (idx < 0 || !buttons.length) return;
  event.preventDefault();
  const delta = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
  const next = buttons[(idx + delta + buttons.length) % buttons.length];
  selectFile(next.dataset.path);
  next.focus();
});

renderFileList();
selectFile(currentPath);
reloadPreview?.addEventListener("click", run);
const fullscreenBtn = document.querySelector("#fullscreen-preview");
const setFullscreen = (on) => {
  document.body.classList.toggle("try-fullscreen", on);
  if (fullscreenBtn) {
    fullscreenBtn.setAttribute("aria-pressed", on ? "true" : "false");
    fullscreenBtn.textContent = on ? "Exit fullscreen" : "Fullscreen";
  }
};
fullscreenBtn?.addEventListener("click", () => setFullscreen(!document.body.classList.contains("try-fullscreen")));
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("try-fullscreen")) setFullscreen(false);
});
text.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    run();
  }
});
text.addEventListener("input", () => {
  const wasDirty = files[currentPath] !== baseline[currentPath];
  files[currentPath] = text.value;
  if (visited) setGit(location.origin, "Clone the base app with Git (offer your changes to get a fork Git URL)");
  visited = "";
  tell.hidden = true;
  updateMeta();
  const isDirty = files[currentPath] !== baseline[currentPath];
  if (wasDirty !== isDirty) renderFileList();
});
if (location.search === "?owner") document.querySelector("#publish").hidden = false;

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const what = event.submitter?.value ?? "run";
  say("");
  try {
    if (what === "run") return run();
    if (!changes().length) throw new Error("You haven't changed anything yet");
    if (what === "link") {
      const link = new URL(`/_fabric/try#fork=${await pack(Object.fromEntries(changes().map((change) => [change.path, change.new])))}`, location);
      await navigator.clipboard.writeText(link);
      return say(`Copied. The link holds the whole fork, ${link.href.length} characters.`);
    }
    if (what === "fork") {
      if (!note.value.trim()) return note.focus(), say("Give your fork a short name first.");
      const response = await fetch("/_fabric/forks", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ note: note.value, base: live.version, changes: changes() }) });
      const body = await response.json();
      if (response.status === 401) {
        return document.querySelector("#say").replaceChildren(
          body.error + " ",
          Object.assign(document.createElement("a"), { href: "/_fabric/account?back=/_fabric/try", textContent: "Sign in or create an account" }),
        );
      }
      if (!response.ok) throw new Error(body.error);
      if (body.gitUrl) setGit(body.gitUrl, "Clone this fork with Git");
      return document.querySelector("#say").replaceChildren(
        "Published fork. ",
        Object.assign(document.createElement("a"), { href: body.url, textContent: "Open fork" }),
        " · ",
        Object.assign(document.createElement("a"), { href: body.page, textContent: "View code" }),
        `. Keep this private statusUrl to update it: ${body.statusUrl}`,
      );
    }
    if (what === "offer") {
      if (!note.value.trim()) return note.focus(), say("Say what you changed first.");
      const response = await fetch("/_fabric/pull-requests", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ note: note.value, base: live.version, changes: changes() }) });
      const body = await response.json();
      if (response.status === 401) {
        return document.querySelector("#say").replaceChildren(
          body.error + " ",
          Object.assign(document.createElement("a"), { href: "/_fabric/account?back=/_fabric/try", textContent: "Sign in or create an account" }),
        );
      }
      if (!response.ok) throw new Error(body.error);
      const { url, statusUrl } = body;
      return document.querySelector("#say").replaceChildren("Sent. ", Object.assign(document.createElement("a"), { href: url, textContent: "See it" }), `. To change it later or follow it, keep this private address: ${statusUrl}`);
    }
    const { version } = await post("/_fabric/admin/publish", { note: note.value, base: live.version, changes: changes() });
    location.assign(`/?version=${version}`);
  } catch (error) { say(error.message); }
});

// What people type into a fork stays in this tab, and a fork could hide it in an error. So a person reads the words first, and sends them or not.
const tell = document.querySelector("#tell"), told = tell.querySelector("[role=status]");
let words = "";
const stopped = (problem) => {
  words = problem.slice(0, 500);
  if (!visited) return say(`Something went wrong in the fork: ${words}`);
  tell.querySelector("pre").textContent = words;
  tell.querySelector("button").disabled = false;
  told.textContent = "";
  tell.hidden = false;
};
tell.querySelector("button").addEventListener("click", async ({ target }) => {
  target.disabled = true;
  const { ok, status } = await fetch(`/_fabric/reports/fork-${visited}/0`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ type: "told", body: { message: words } }) }).catch(() => ({}));
  told.textContent = ok ? "Sent. Thank you." : status === 429 ? "That's enough for now." : "That didn't arrive.";
});

addEventListener("message", ({ source, data }) => {
  if (source !== frame.contentWindow) return;
  if (data === "ready") run();
  else if (typeof data?.problem === "string") stopped(data.problem);
});
frame.src = frame.src; // It may have loaded before this script listened.

// Auto-refresh preview when the agent updates the currently viewed fork (stops once the user edits code locally).
let forkPollBusy = false;
const pollVisitedFork = async () => {
  if (!visited || forkPollBusy || document.visibilityState !== "visible") return;
  forkPollBusy = true;
  try {
    const updated = await fetch(`/_fabric/pull-requests/${encodeURIComponent(visited)}`, { headers: { accept: "application/json" } }).then(json);
    if (updated?.app && updated.revision && updated.revision !== visitedRevision) {
      visitedRevision = updated.revision;
      files = { ...updated.app };
      for (const k of Object.keys(baseline)) delete baseline[k];
      Object.assign(baseline, files);
      const nextTitle = updated.note?.trim().split("\n")[0].slice(0, 120);
      if (nextTitle) document.title = document.querySelector("#name").textContent = nextTitle;
      renderFileList();
      const targetPath = Object.hasOwn(files, currentPath) ? currentPath : (Object.hasOwn(files, "app/index.js") ? "app/index.js" : Object.keys(files).sort()[0] ?? "");
      if (targetPath) selectFile(targetPath);
      run();
      say("Updated by agent — preview refreshed.");
    }
  } catch {}
  finally { forkPollBusy = false; }
};
setInterval(pollVisitedFork, 4000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollVisitedFork(); });
