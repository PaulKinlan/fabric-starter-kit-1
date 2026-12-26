// Non-sandboxed voice dictation helper opened from the sandboxed homepage via window.open().
// Streams Web Speech API interim & final transcripts straight back to window.opener in real time.
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const statusEl = document.querySelector("#voice-live-status");
const finalEl = document.querySelector("#voice-final");
const interimEl = document.querySelector("#voice-interim");
const toggleBtn = document.querySelector("#voice-toggle");
const doneBtn = document.querySelector("#voice-done");
const dotEl = document.querySelector("#voice-dot");

let rec = null;
let running = false;
let finalText = "";
let interimText = "";
let closing = false;

const send = (payload) => {
  try { window.opener?.postMessage({ type: "fabric-voice", ...payload }, "*"); } catch {}
};

const render = () => {
  if (finalEl) finalEl.textContent = finalText;
  if (interimEl) interimEl.textContent = interimText;
};

const setState = (state, message = "", error = "") => {
  running = state === "listening";
  if (dotEl) dotEl.className = running ? "live-dot voice-dot listening" : "live-dot voice-dot";
  if (statusEl) statusEl.textContent = message || error || (running ? "Listening… speak now." : "Stopped.");
  if (toggleBtn) toggleBtn.textContent = running ? "Stop listening" : "Start microphone";
  send({ state, finalText, interimText, error });
};

const stop = (closeAfter = false) => {
  closing = closeAfter;
  if (rec && running) {
    try { rec.stop(); } catch {}
  } else if (closeAfter) {
    send({ state: "ended", finalText, interimText });
    window.close();
  }
};

const start = () => {
  if (!SpeechRec) {
    setState("error", "", "Web Speech API isn't supported in this browser.");
    if (toggleBtn) toggleBtn.disabled = true;
    return;
  }
  if (running) return;
  rec = new SpeechRec();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = navigator.language || "en-US";
  rec.onstart = () => setState("listening", "Listening… speak now.");
  rec.onresult = (event) => {
    let nextFinal = "";
    let nextInterim = "";
    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res[0]?.transcript ?? "";
      if (res.isFinal) nextFinal += text;
      else nextInterim += text;
    }
    finalText = nextFinal;
    interimText = nextInterim;
    render();
    send({ state: "result", finalText, interimText });
  };
  rec.onerror = (event) => {
    const code = event.error || "error";
    const msg = code === "not-allowed"
      ? "Microphone permission was blocked. Click Start microphone and allow access."
      : code === "no-speech"
        ? "No speech heard yet — keep speaking or click Stop."
        : `Voice error: ${code}`;
    setState(code === "no-speech" ? "listening" : "error", msg, code === "no-speech" ? "" : msg);
  };
  rec.onend = () => {
    running = false;
    interimText = "";
    render();
    if (closing) {
      send({ state: "ended", finalText, interimText: "" });
      window.close();
      return;
    }
    setState("ended", "Finished listening. Click Start microphone to add more, or Done.");
  };
  try {
    rec.start();
  } catch (err) {
    setState("error", "Click Start microphone to begin dictating.", err?.message || "Could not start microphone");
  }
};

toggleBtn?.addEventListener("click", () => (running ? stop(false) : start()));
doneBtn?.addEventListener("click", () => stop(true));
addEventListener("keydown", (event) => {
  if (event.key === "Escape") stop(true);
});
addEventListener("message", (event) => {
  if (event.source !== window.opener) return;
  if (event.data?.type === "fabric-voice-stop") stop(true);
});
addEventListener("beforeunload", () => {
  try { rec?.abort(); } catch {}
  send({ state: "ended", finalText, interimText: "" });
});

start();
