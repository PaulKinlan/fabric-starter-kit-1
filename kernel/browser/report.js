// The kernel puts this at the top of every page, before the app's own scripts. It sends errors soon, and speed once, when the visitor
// leaves. Crashes and blocked requests come from the browser itself. kernel/reports.ts says what is kept.
{
  const to = document.currentScript.dataset.to, seen = new Map();
  let waiting = [], timer, sent = 0;
  // Plain text, so that a sandboxed page can send it without asking first. The app's fetch() isn't used, since it carries the ticket.
  const send = (reports) => navigator.sendBeacon(to, JSON.stringify(reports));
  const flush = () => { clearTimeout(timer); timer = 0; if (waiting.length) send(waiting); waiting = []; };
  const report = (type, message, stack = "") => {
    const key = type + message, times = (seen.get(key) ?? 0) + 1;
    seen.set(key, times);
    if (times > 3 || ++sent > 20) return; // An error in every frame is one problem.
    waiting.push({ type, url: location.href, body: { message: String(message).slice(0, 1000), stack: String(stack).slice(0, 4000) } });
    timer ||= setTimeout(flush, 1000);
  };

  addEventListener("error", (event) => {
    const { target } = event;
    if (target instanceof Element) return report("load-error", `${target.localName} didn't load: ${target.currentSrc || target.src || target.href || ""}`);
    report("error", event.message, event.error?.stack || `at ${event.filename}:${event.lineno}:${event.colno}`);
  }, true); // Also for what doesn't load: that event stays at its element.
  addEventListener("unhandledrejection", ({ reason }) => report("unhandled-rejection", reason?.message ?? reason, reason?.stack));

  // A crash ends all scripts, and Chrome doesn't report it for a sandboxed page. But a tab keeps its name. So the name says "open" while
  // someone looks at the page, and a next page in the same tab that still finds it knows that this one never closed.
  const mark = "fabric-open ", visit = Math.random().toString(36).slice(2), ours = () => self === top && (name === "" || name.startsWith(mark));
  const open = (yes) => { if (ours()) name = yes ? `${mark}${visit} ${location.pathname}` : ""; };
  if (ours() && name && !document.wasDiscarded) {
    const [, before, path] = name.split(" ");
    // A reload can be quicker than the name. The server then has heard from the page before, and drops this.
    setTimeout(() => { waiting.push({ type: "tab-died", url: new URL(path, location.href).href, body: { visit: before, message: "The page stopped without closing. It crashed or used too much memory" } }); flush(); }, 3000);
  }
  open(document.visibilityState === "visible");
  addEventListener("beforeunload", () => open(false));
  addEventListener("pageshow", () => open(document.visibilityState === "visible"));

  // The browser's own warnings, where it doesn't send them itself.
  if (self.origin === "null" && globalThis.ReportingObserver) new ReportingObserver((list) => { for (const { type, body } of list) if (/^(deprecation|intervention)$/.test(type)) report(type, body.message, body.sourceFile && `at ${body.sourceFile}:${body.lineNumber}:${body.columnNumber}`); }, { buffered: true }).observe();

  const speed = {}, taps = new Map();
  let shift = 0, from = 0, until = 0, worst;
  const watch = (type, use, options) => { if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) new PerformanceObserver((list) => list.getEntries().forEach(use)).observe({ type, buffered: true, ...options }); };
  // A page that opened in the background paints when someone looks, which says nothing about its speed.
  let hidden = document.visibilityState === "hidden" ? 0 : Infinity;
  addEventListener("visibilitychange", ({ timeStamp }) => { if (document.visibilityState === "hidden") hidden = Math.min(hidden, timeStamp); }, true);
  watch("navigation", ({ responseStart }) => { if (responseStart > 0) speed.TTFB = responseStart; });
  watch("paint", ({ name, startTime }) => { if (name === "first-contentful-paint" && startTime < hidden) speed.FCP = startTime; });
  watch("largest-contentful-paint", ({ startTime }) => { if (startTime < hidden) speed.LCP = startTime; });
  watch("layout-shift", ({ value, startTime, hadRecentInput }) => {
    if (hadRecentInput) return;
    if (startTime - until > 1000 || startTime - from > 5000) { shift = 0; from = startTime; }
    shift += value;
    until = startTime;
    speed.CLS = Math.max(speed.CLS ?? 0, shift);
  });
  const tap = ({ interactionId, duration }) => { if (interactionId) taps.set(interactionId, Math.max(taps.get(interactionId) ?? 0, duration)); };
  watch("event", tap, { durationThreshold: 40 });
  watch("first-input", tap);
  watch("long-animation-frame", (frame) => { if (frame.blockingDuration > (worst?.blockingDuration ?? 200)) worst = frame; });

  addEventListener("visibilitychange", () => {
    open(document.visibilityState === "visible");
    if (document.visibilityState !== "hidden") return;
    if (!speed.done) {
      speed.CLS ??= globalThis.PerformanceObserver?.supportedEntryTypes?.includes("layout-shift") ? 0 : undefined;
      // The slowest answer to a tap, leaving out one for every 50, as the Core Web Vitals do.
      const slow = [...taps.values()].sort((a, b) => b - a);
      if (slow.length) speed.INP = slow[Math.min(slow.length - 1, Math.floor((performance.interactionCount ?? slow.length) / 50))];
      if (worst) {
        const script = [...worst.scripts].sort((a, b) => b.duration - a.duration)[0];
        report("slow-frame", `The page stood still for ${Math.round(worst.blockingDuration)} ms${script ? ` in ${script.sourceFunctionName || script.invoker}` : ""}`, script?.sourceURL && `at ${script.sourceFunctionName || script.invoker} (${script.sourceURL}:0:${script.sourceCharPosition})`);
      }
      waiting.push({ type: "speed", body: { ...speed, visit } });
      speed.done = true;
    }
    flush();
  }, true);
}
