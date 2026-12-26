// Passkeys, connected agents, and data on the account page.
const problem = document.querySelector("#problem"), on = (id, event, work) => document.querySelector(id)?.addEventListener(event, work);
const qs = new URLSearchParams(location.search);
const claimParam = qs.get("claim");
const back = qs.get("back") ?? (claimParam ? `/_fabric/account?claim=${encodeURIComponent(claimParam)}` : "/");
const home = /^\/(?![/\\])/.test(back) ? back : "/"; // Never to another site.
const send = async (step, body) => {
  const response = await fetch(`/_fabric/account/${step}`, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body ?? {}) });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
};
const trying = (work, next) => async (event) => {
  event.preventDefault();
  problem.textContent = "";
  try { const said = await work(event); if (next) location.assign(next); else if (said) problem.textContent = said; } catch (error) {
    problem.textContent = error.name === "SecurityError" ? "This browser can't use the site's passkeys at this address. Open the site's first address instead." : error.name === "NotAllowedError" ? "No passkey was used. Try again." : error.name === "InvalidStateError" ? "This device already has a passkey for the account." : error.message;
  }
};
const create = async (body) => {
  const { options, id } = await send("new-options", body);
  const passkey = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
  return send("new", { id, response: passkey.toJSON() });
};

on("#make", "submit", trying((event) => create(Object.fromEntries(new FormData(event.target))), home));
on("#enter", "click", trying(async () => {
  const { options, id } = await send("options");
  const passkey = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
  await send("check", { id, response: passkey.toJSON() });
}, home));
const passkeyList = document.querySelector("#passkey-list");
const passkeySummary = document.querySelector("#passkey-summary");
const passkeyLabelInput = document.querySelector("#passkey-label");
const syncPasskeyUI = () => {
  if (!passkeyList) return;
  const buttons = [...passkeyList.querySelectorAll("button[data-remove-passkey]")];
  if (passkeySummary) {
    passkeySummary.textContent = buttons.length <= 1
      ? "You have one passkey. If you lose it, nobody can let you back in, so add another on a second device."
      : `You have ${buttons.length} passkeys.`;
  }
  for (const btn of buttons) btn.hidden = buttons.length <= 1;
};
const makePasskeyItem = (pk) => {
  const li = document.createElement("li");
  const info = document.createElement("div");
  const strong = document.createElement("strong");
  strong.textContent = pk.label || "Passkey";
  const meta = document.createElement("span");
  meta.append("ID ");
  const idEl = document.createElement("code");
  idEl.textContent = `${pk.id.slice(0, 12)}…`;
  meta.append(idEl);
  if (pk.at) {
    meta.append(", added ");
    const added = document.createElement("time");
    added.textContent = formatUtc(pk.at);
    meta.append(added);
  }
  info.append(strong, " ", meta);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "quiet";
  btn.dataset.removePasskey = pk.id;
  btn.textContent = "Remove";
  li.append(info, " ", btn);
  return li;
};
passkeyList?.addEventListener("click", async (event) => {
  const btn = event.target.closest("button[data-remove-passkey]");
  if (!btn || btn.disabled) return;
  const passkeyId = btn.dataset.removePasskey;
  problem.textContent = "";
  btn.disabled = true;
  const prevText = btn.textContent;
  btn.textContent = "Removing…";
  try {
    await send("passkey-remove", { passkeyId });
    btn.closest("li")?.remove();
    syncPasskeyUI();
  } catch (error) {
    btn.disabled = false;
    btn.textContent = prevText;
    problem.textContent = error.message;
  }
});
on("#another", "click", trying(async () => {
  const label = passkeyLabelInput?.value ?? "";
  const out = await create({ label });
  if (out?.passkey && passkeyList) {
    passkeyList.append(makePasskeyItem(out.passkey));
    syncPasskeyUI();
  }
  if (passkeyLabelInput) passkeyLabelInput.value = "";
  return "Added. Any listed passkey opens this account now.";
}));
on("#rename", "submit", trying((event) => send("name", Object.fromEntries(new FormData(event.target))), "/_fabric/account"));
on("#bring", "submit", trying(async (event) => {
  const { kept } = await send("import", await event.target.elements.file.files[0].text());
  return `Brought in ${kept} ${kept === 1 ? "entry" : "entries"}.`;
}));
on("#leave", "click", trying(() => send("sign-out"), "/"));
on("#delete", "submit", trying(() => send("delete"), "/"));

on("#agent-approve", "click", trying(async (event) => {
  const card = document.querySelector("#agent-claim-card");
  const claimId = card?.dataset.claimId;
  if (!claimId) return "";
  event.currentTarget.disabled = true;
  const out = await send("agent-approve", { claimId });
  const box = document.querySelector("#agent-claim-result");
  const codeEl = document.createElement("code");
  codeEl.textContent = out.code;
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.textContent = "Copy code";
  copyBtn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(out.code).catch(() => {});
    copyBtn.textContent = "Copied";
  });
  box.replaceChildren("Approved. Give this confirmation code to your agent: ", codeEl, " ", copyBtn);
  return "";
}));

on("#agent-create", "submit", trying(async (event) => {
  const data = Object.fromEntries(new FormData(event.target));
  const out = await send("agent-create", { name: data.name });
  const box = document.querySelector("#agent-created");
  const tokenEl = document.createElement("code");
  tokenEl.textContent = out.token;
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.textContent = "Copy token";
  copyBtn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(out.token).catch(() => {});
    copyBtn.textContent = "Copied";
  });
  box.replaceChildren(`Token for ${out.agentName} (shown once — pass as Authorization: Bearer or connect to /_fabric/mcp): `, tokenEl, " ", copyBtn);
  event.target.reset();
  refreshActivity();
  return "";
}));

const agentList = document.querySelector("#agent-list");
const initialAgentIds = new Set([...document.querySelectorAll("[data-revoke-agent]")].map((el) => el.dataset.revokeAgent));
let lastAgentListSig = "";
let refreshActivity = () => {};

const formatUtc = (ts) => new Date(ts).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const makeEmptyAgentItem = () => {
  const li = document.createElement("li");
  li.className = "none";
  li.textContent = "No agents connected yet.";
  return li;
};
const renderAgentList = (agents) => {
  if (!agentList) return;
  const sig = JSON.stringify(agents.map((a) => [a.id, a.name, a.scopes, a.at, a.lastUsed, a.lastAction]));
  if (sig === lastAgentListSig) return;
  lastAgentListSig = sig;
  if (!agents.length) {
    agentList.replaceChildren(makeEmptyAgentItem());
    return;
  }
  agentList.replaceChildren(...agents.map((a) => {
    const li = document.createElement("li");
    const info = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = a.name;
    const meta = document.createElement("span");
    meta.append((a.scopes || []).join(", "), ", since ");
    const sinceTime = document.createElement("time");
    sinceTime.textContent = formatUtc(a.at);
    meta.append(sinceTime);
    if (a.lastUsed) {
      meta.append(", used ");
      const usedTime = document.createElement("time");
      usedTime.textContent = formatUtc(a.lastUsed);
      meta.append(usedTime);
    }
    if (a.lastAction) meta.append(` — ${a.lastAction}`);
    info.append(strong, " ", meta);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quiet";
    btn.dataset.revokeAgent = a.id;
    btn.textContent = "Revoke";
    li.append(info, " ", btn);
    return li;
  }));
};

agentList?.addEventListener("click", async (event) => {
  const btn = event.target.closest("button[data-revoke-agent]");
  if (!btn || btn.disabled) return;
  const agentId = btn.dataset.revokeAgent;
  problem.textContent = "";
  btn.disabled = true;
  const prevText = btn.textContent;
  btn.textContent = "Revoking…";
  try {
    await send("agent-revoke", { agentId });
    initialAgentIds.delete(agentId);
    btn.closest("li")?.remove();
    if (!agentList.querySelector("[data-revoke-agent]")) {
      agentList.replaceChildren(makeEmptyAgentItem());
    }
    lastAgentListSig = "";
    refreshActivity();
  } catch (error) {
    btn.disabled = false;
    btn.textContent = prevText;
    problem.textContent = error.message;
  }
});

let activeClaimCode = "";
let activeClaimId = "";
let activeAccountId = "";
let activeAccountName = "";
let activeClaimExpiresAt = 0;
let promptTimer = 0;
let copiedFromPage = false;
let baselineLiveVersion = null;
let baselineForkKeys = null;
let refreshTimer = 0;
let autoOpenNotice = null;
const forkKey = (f) => `${f.id}:${f.revision ?? ""}`;
const cancelAutoRefresh = () => {
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = 0; }
  autoOpenNotice = null;
};
addEventListener("pagehide", cancelAutoRefresh);
const promptWant = document.querySelector("#prompt-want");
const promptBox = document.querySelector("#prompt-box");
const promptText = document.querySelector("#prompt-text");
const promptStatus = document.querySelector("#prompt-status");
const promptCountdown = document.querySelector("#prompt-countdown");
const promptLinks = document.querySelectorAll("[data-prompt-param]");

const formatCountdown = (ms) => {
  const secs = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
};

const stopPromptCountdown = () => {
  if (promptTimer) clearInterval(promptTimer);
  promptTimer = 0;
};

const updatePromptCountdown = () => {
  if (!activeClaimExpiresAt || !activeClaimCode) return;
  const remaining = activeClaimExpiresAt - Date.now();
  if (remaining <= 0) {
    stopPromptCountdown();
    activeClaimCode = "";
    activeClaimId = "";
    activeClaimExpiresAt = 0;
    if (promptCountdown) promptCountdown.textContent = "0:00";
    if (promptStatus) promptStatus.textContent = "Claim code expired — generate a new one.";
    return;
  }
  if (promptCountdown) promptCountdown.textContent = formatCountdown(remaining);
};

const startPromptCountdown = (expiresAt) => {
  stopPromptCountdown();
  activeClaimExpiresAt = expiresAt;
  if (promptCountdown) promptCountdown.textContent = formatCountdown(activeClaimExpiresAt - Date.now());
  promptTimer = setInterval(updatePromptCountdown, 1000);
};

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") updatePromptCountdown();
});

const updatePrompt = () => {
  if (!activeClaimCode || !promptText) return;
  const wish = promptWant?.value?.trim() || "";
  const ending = wish ? `Then build me ${wish}.` : "Then ask me what I want to build.";
  const words = `Read ${location.origin}/_fabric first (use curl/HTTP for POST and Authorization: Bearer requests, not a read-only browser tool; if you cannot POST, output a JSON bundle for ${location.origin}/_fabric/try#import). My account is ${activeAccountName} (user id ${activeAccountId}) and my one-time claim code is ${activeClaimCode} — POST {"claimCode": "${activeClaimCode}", "name": "<your-agent-name>"} to ${location.origin}/_fabric/agents/claim to get a Bearer token. ${ending}`;
  promptText.value = words;
  for (const link of promptLinks) {
    const param = link.dataset.promptParam;
    if (param) link.search = new URLSearchParams({ [param]: words }).toString().replaceAll("+", "%20");
  }
};

// Tries a desktop custom protocol handler, falling back to HTTPS if the page stays visible and focused.
// The Navigation API intentionally doesn't expose external protocol handler failures (anti-fingerprinting).
const launchWithFallback = (protoUrl, fallbackUrl, onFallback) => {
  let left = false;
  const markLeft = () => { left = true; cleanup(); };
  const onVisibility = () => { if (document.hidden) markLeft(); };
  const cleanup = () => {
    clearTimeout(timer);
    removeEventListener("blur", markLeft);
    removeEventListener("pagehide", markLeft);
    document.removeEventListener("visibilitychange", onVisibility);
  };
  addEventListener("blur", markLeft);
  addEventListener("pagehide", markLeft);
  document.addEventListener("visibilitychange", onVisibility);
  const timer = setTimeout(() => {
    cleanup();
    if (!left && !document.hidden) {
      window.open(fallbackUrl, "_blank", "noopener,noreferrer");
      if (onFallback) onFallback();
    }
  }, 1200);
  window.location.assign(protoUrl);
};

for (const link of promptLinks) {
  link.addEventListener("click", (event) => {
    copiedFromPage = true;
    let copied = false;
    if (promptText?.value) {
      promptText.select();
      copied = document.execCommand("copy");
      if (promptStatus) promptStatus.textContent = copied ? "Copied. Paste it if it isn't there yet." : "";
    }
    const template = link.dataset.protocol;
    if (!template || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    const protoUrl = template.replace("{q}", encodeURIComponent(promptText?.value || ""));
    if (promptStatus) promptStatus.textContent = copied ? "Opening desktop app (copied too)…" : "Opening desktop app…";
    launchWithFallback(protoUrl, link.href, () => {
      if (promptStatus) promptStatus.textContent = copied ? "App didn't open — opened web instead (copied)." : "App didn't open — opened web instead.";
    });
  });
}

const supportsFieldSizing = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");
const syncPromptWantSize = () => {
  if (supportsFieldSizing || !promptWant) return;
  promptWant.style.height = "auto";
  promptWant.style.height = `${Math.min(promptWant.scrollHeight, 260)}px`;
};
promptWant?.addEventListener("input", () => { syncPromptWantSize(); updatePrompt(); });
syncPromptWantSize();

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const promptVoiceBtn = document.querySelector("#prompt-voice-btn");
const promptVoiceLabel = promptVoiceBtn?.querySelector(".voice-label");
const promptVoiceStatus = document.querySelector("#prompt-voice-status");
let promptVoiceRec = null, promptVoiceActive = false, promptVoicePrefix = "";
const setPromptVoiceUI = (active, status = "") => {
  promptVoiceActive = active;
  promptVoiceBtn?.setAttribute("aria-pressed", active ? "true" : "false");
  promptVoiceBtn?.classList.toggle("listening", active);
  if (promptVoiceLabel) promptVoiceLabel.textContent = active ? "Stop" : "Speak";
  if (promptVoiceStatus) promptVoiceStatus.textContent = status;
};
if (promptVoiceBtn && promptWant && SpeechRec) {
  promptVoiceBtn.hidden = false;
  promptVoiceBtn.addEventListener("click", () => {
    if (promptVoiceActive && promptVoiceRec) {
      try { promptVoiceRec.stop(); } catch {}
      return;
    }
    const existing = promptWant.value.trimEnd();
    promptVoicePrefix = existing ? `${existing} ` : "";
    promptVoiceRec = new SpeechRec();
    promptVoiceRec.continuous = true;
    promptVoiceRec.interimResults = true;
    promptVoiceRec.lang = navigator.language || "en-US";
    promptVoiceRec.onstart = () => setPromptVoiceUI(true, "Listening… speak now.");
    promptVoiceRec.onresult = (event) => {
      let finalText = "", interimText = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const t = res[0]?.transcript ?? "";
        if (res.isFinal) finalText += t;
        else interimText += t;
      }
      promptWant.value = `${promptVoicePrefix}${finalText}${interimText}`.trimStart();
      syncPromptWantSize();
      updatePrompt();
      setPromptVoiceUI(true, interimText ? `Hearing: “${interimText.trim()}”` : "Listening…");
    };
    promptVoiceRec.onerror = (event) => {
      if (event.error === "no-speech") return;
      setPromptVoiceUI(false, event.error === "not-allowed" ? "Microphone permission was blocked." : `Voice error: ${event.error}`);
    };
    promptVoiceRec.onend = () => {
      promptVoiceRec = null;
      setPromptVoiceUI(false, "");
    };
    try { promptVoiceRec.start(); } catch (err) { setPromptVoiceUI(false, err?.message || "Could not start microphone."); }
  });
}

on("#prompt-mint", "click", trying(async (event) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  try {
    const out = await send("claim-code", {});
    activeClaimCode = out.claimCode;
    activeClaimId = out.claimId || "";
    activeAccountId = out.accountId;
    activeAccountName = out.accountName;
    updatePrompt();
    if (promptBox) promptBox.hidden = false;
    copiedFromPage = true;
    startPromptCountdown(out.expiresAt || Date.now() + 15 * 60_000);
    if (promptStatus) promptStatus.textContent = "Claim code ready (single-use).";
  } finally {
    btn.disabled = false;
  }
  return "";
}));

on("#prompt-copy", "click", async () => {
  if (!promptText) return;
  copiedFromPage = true;
  promptText.select();
  const ok = await navigator.clipboard.writeText(promptText.value).then(() => true, () => document.execCommand("copy")).catch(() => false);
  if (promptStatus) promptStatus.textContent = ok ? "Copied. Paste it to your agent." : "Copy the selected prompt.";
});

// Live agent pairing & activity status on /_fabric/account
const liveBox = document.querySelector("#account-agent-live");
if (liveBox) {
  const initialClaimId = document.querySelector("#agent-claim-card")?.dataset.claimId || "";
  const approvedInline = new Map();
  let polling = false;

  const renderLive = (data) => {
    renderAgentList(data.agents || []);
    if (baselineLiveVersion === null && typeof data.liveVersion === "number") baselineLiveVersion = data.liveVersion;
    if (!baselineForkKeys) baselineForkKeys = new Set((data.recentForks || []).map(forkKey));

    const newForks = (data.recentForks || []).filter((f) => !baselineForkKeys.has(forkKey(f)));
    if (baselineLiveVersion !== null && typeof data.liveVersion === "number" && data.liveVersion > baselineLiveVersion && !promptVoiceActive && !refreshTimer) {
      baselineLiveVersion = data.liveVersion;
      copiedFromPage = false;
      autoOpenNotice = { label: "New live version published — refreshing…" };
      refreshTimer = setTimeout(() => { refreshTimer = 0; location.reload(); }, 800);
    } else if (copiedFromPage && newForks.length && !promptVoiceActive && !refreshTimer) {
      const fresh = newForks[0];
      baselineForkKeys.add(forkKey(fresh));
      copiedFromPage = false;
      const title = (fresh.note || "Untitled").trim().split("\n")[0].slice(0, 80);
      autoOpenNotice = { label: `Submitted ${title} — opening now…` };
      refreshTimer = setTimeout(() => { refreshTimer = 0; location.assign(fresh.url); }, 1200);
    }

    const nodes = [];
    if (autoOpenNotice) {
      const p = document.createElement("p");
      const dot = document.createElement("span");
      dot.className = "live-dot working";
      dot.setAttribute("aria-hidden", "true");
      p.append(dot, autoOpenNotice.label, " ");
      const stayBtn = document.createElement("button");
      stayBtn.type = "button";
      stayBtn.className = "quiet ide-btn";
      stayBtn.textContent = "Stay here";
      stayBtn.addEventListener("click", () => {
        cancelAutoRefresh();
        renderLive(data);
      });
      p.append(stayBtn);
      nodes.push(p);
    }
    const pending = (data.pendingClaims || []).filter((c) => c.status === "pending" && c.id !== initialClaimId);
    const approved = (data.pendingClaims || []).filter((c) => c.status === "approved");
    const activeAgents = (data.agents || []).filter((a) => a.working || !initialAgentIds.has(a.id));

    for (const c of pending) {
      const p = document.createElement("p");
      const dot = document.createElement("span");
      dot.className = "live-dot pending";
      dot.setAttribute("aria-hidden", "true");
      const strong = document.createElement("strong");
      strong.textContent = c.name;
      p.append(dot, strong, ` wants to pair with your account (scopes: ${(c.scopes || []).join(", ")}). `);
      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "main ide-btn";
      approveBtn.textContent = "Approve & get code";
      const outSpan = document.createElement("span");
      if (approvedInline.has(c.id)) {
        const codeEl = document.createElement("code");
        codeEl.textContent = approvedInline.get(c.id);
        outSpan.append("Code: ", codeEl);
      } else {
        approveBtn.addEventListener("click", async () => {
          approveBtn.disabled = true;
          try {
            const res = await send("agent-approve", { claimId: c.id });
            approvedInline.set(c.id, res.code);
            await pollActivity();
          } catch (err) {
            approveBtn.disabled = false;
            problem.textContent = err.message;
          }
        });
        p.append(approveBtn, " ");
      }
      p.append(outSpan);
      nodes.push(p);
    }

    for (const c of approved) {
      const p = document.createElement("p");
      const strong = document.createElement("strong");
      strong.textContent = c.name;
      p.append("Waiting for ", strong, " to submit your confirmation code…");
      if (approvedInline.has(c.id)) {
        const codeEl = document.createElement("code");
        codeEl.textContent = approvedInline.get(c.id);
        p.append(" (", codeEl, ")");
      }
      nodes.push(p);
    }

    const issuedMatch = activeClaimId ? (data.issuedClaims || []).find((c) => c.id === activeClaimId) : null;
    if (activeClaimCode && issuedMatch?.status === "claimed") {
      stopPromptCountdown();
      activeClaimCode = "";
      activeClaimId = "";
      activeClaimExpiresAt = 0;
      if (promptStatus) promptStatus.textContent = `Paired ${issuedMatch.agentName || "agent"}. Generate another code anytime to connect another agent.`;
    }
    if (activeAgents.length > 1) {
      const head = document.createElement("p");
      head.className = "agent-live-head";
      head.textContent = `${activeAgents.length} active paired agents`;
      nodes.push(head);
    }
    for (const a of activeAgents) {
      const p = document.createElement("p");
      const dot = document.createElement("span");
      dot.className = "live-dot working";
      dot.setAttribute("aria-hidden", "true");
      const strong = document.createElement("strong");
      strong.textContent = a.name;
      p.append(dot, "Paired with ", strong, ` — ${a.lastAction || "working…"}`);
      nodes.push(p);
    }

    if (activeAgents.length && data.recentForks?.length) {
      const f = data.recentForks[0];
      const p = document.createElement("p");
      const label = (f.note || "Untitled").trim().split("\n")[0].slice(0, 80);
      const openLink = document.createElement("a");
      openLink.href = f.url;
      openLink.textContent = "Open fork";
      const codeLink = document.createElement("a");
      codeLink.href = f.codeUrl;
      codeLink.textContent = "View code";
      p.append(`Latest: ${label} · `, openLink, " · ", codeLink);
      nodes.push(p);
    }

    if (nodes.length) {
      liveBox.hidden = false;
      liveBox.replaceChildren(...nodes);
    } else {
      liveBox.hidden = true;
      liveBox.replaceChildren();
    }
  };

  const pollActivity = async () => {
    if (polling || document.visibilityState !== "visible") return;
    polling = true;
    try {
      const res = await fetch("/_fabric/account/activity", { headers: { accept: "application/json" } });
      if (res.ok) renderLive(await res.json());
    } catch {}
    finally { polling = false; }
  };

  refreshActivity = pollActivity;
  pollActivity();
  setInterval(pollActivity, 3000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollActivity(); });
}
