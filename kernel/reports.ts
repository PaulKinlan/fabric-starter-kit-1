// What went wrong and how fast it was, for the live app, each fork that runs here and the kernel's own pages. Apps do nothing for this:
// the kernel adds the headers and the script. This file reads reports and takes out what could say who someone is. kernel/store.ts
// keeps them. Anyone can send a report, so all of it is a stranger's words, also when it says that it comes from a browser.
import { sha256 } from "./core.ts";
import { SOURCE } from "./source.ts";

export interface Problem { type: string; message: string; stack: string; page: string; browser: string; visit?: string }
// `closed` are visits that ended as they should, by a random number that is only used to tell a crash from a reload.
export interface Reports { problems: Problem[]; speed: [metric: string, value: number][]; closed?: string[] }
export interface ProblemGroup extends Problem { key: string; place: string; firstVersion: number; lastVersion: number; count: number; first: number; last: number }
export interface Speed { place: string; version: number; metric: string; visits: number; p75: number }
export interface Health { problems: ProblemGroup[]; speed: Speed[] }

// Milliseconds, but for CLS, which has no unit. `good` is from https://web.dev/articles/vitals, or for "server" our own.
export const METRICS: Record<string, { name: string; good: number }> = {
  server: { name: "Server answers", good: 200 }, TTFB: { name: "First byte", good: 800 }, FCP: { name: "First content", good: 1800 },
  LCP: { name: "Largest content", good: 2500 }, INP: { name: "Answers a tap", good: 200 }, CLS: { name: "Layout shift", good: 0.1 },
};

// --- What a page is told ---

export const endpoint = (origin: string, place: string, version: number) => `${origin}/_fabric/reports/${place}/${version}`;

// Global Privacy Control, or the button at /_fabric/reports.
export const saysNo = (request: Request) => request.headers.get("sec-gpc") === "1" || /(?:^|;\s*)fabric_reports=off(?:;|$)/.test(request.headers.get("cookie") ?? "");

// The browser itself then reports crashes, blocked requests, deprecated calls and interventions, also when no script can run any more.
// In Chrome, not for sandboxed pages, which every page of the app is: measured with version 159, it sends nothing for them, not even a
// crash. So report.js looks for pages that stopped without closing. The header stays, for APP_SANDBOX "off" and for the day this works.
export function askForReports(headers: Headers, to: string) {
  headers.set("reporting-endpoints", `default="${to}"`);
  headers.set("document-policy", "include-js-call-stacks-in-crash-reports");
}
// `report-uri` is the older name. It works everywhere, also in a sandbox, but a browser that sees `report-to` next to it uses only that.
export const cspReports = (to: string) => `; report-uri ${to}`;
export const reportScript = (to: string) => `<script data-to="${to}">${SOURCE["kernel/browser/report.js"]}</script>`;

// --- What comes back ---

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text);

// Addresses lose what is after ? and #. Long numbers and ids go, because here an id in an address can be a key: a conversation in the
// inbox, a pull request's private address, a ticket.
// Each pattern starts at the edge of a word, so that a long nasty text can't keep this busy.
export function scrub(value: unknown, most = 500): string {
  if (typeof value !== "string") return "";
  return cut(value.slice(0, 20_000)
    .replace(/[^\s"'()<>]+/g, (word) => {
      if (/^data:/.test(word) && word.length > 40) return "data:…";
      const slash = word.indexOf("/"), end = slash < 0 ? -1 : word.slice(slash).search(/[?#]/);
      if (end >= 0) word = word.slice(0, slash + end) + (/(?::\d+){1,2}$/.exec(word.slice(-20))?.[0] ?? ""); // A stack's line and column stay.
      return word.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");
    })
    .replace(/(?<![\w.+-])[\w.+-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+/gi, "<email>")
    .replace(/(?<![\w-])[\w-]{9,}/g, (word) => (/[0-9a-f]{24}|\d{9}|^[0-9a-f]{8}(-[0-9a-f]{4}){3}-/i.test(word) ? "<id>" : word))
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").trim(), most);
}
const pathOf = (address: unknown) => { try { return scrub(new URL(String(address)).pathname, 200); } catch { return ""; } };

// "Chrome 159 on Android" is enough to look for a problem, and the whole header can tell people apart.
export function browserOf(agent: string | null): string {
  const text = agent ?? "", [, name, version] = /\b(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|(?:Headless)?Chrome)\/(\d+)/.exec(text.replace(/Chrome(?=.*\b(?:Edg|OPR|SamsungBrowser)\/)/, "")) ?? [, /Safari\//.test(text) ? "Safari" : "", /Version\/(\d+)/.exec(text)?.[1] ?? ""];
  const names: Record<string, string> = { Edg: "Edge", OPR: "Opera", SamsungBrowser: "Samsung Internet", FxiOS: "Firefox", CriOS: "Chrome" };
  if (!name) return "";
  const system = /Android/.test(text) ? "Android" : /iPhone|iPad/.test(text) ? "iOS" : /Windows/.test(text) ? "Windows" : /Mac OS/.test(text) ? "macOS" : /CrOS/.test(text) ? "ChromeOS" : /Linux/.test(text) ? "Linux" : "";
  return `${names[name] ?? name} ${version}${system && ` on ${system}`}`.trim();
}

const some = (value: unknown): Record<string, any> => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

// Takes the browser's own deliveries (Reporting API, and the older csp-report) and what kernel/browser/report.js sends.
export function readReports(text: string, agent: string | null): Reports {
  const found: Reports = { problems: [], speed: [], closed: [] }, given = JSON.parse(text), browser = browserOf(agent);
  for (const report of (Array.isArray(given) ? given : [given]).slice(0, 25).map(some)) {
    const old = some(report["csp-report"]), body = report["csp-report"] ? { effectiveDirective: old["effective-directive"] ?? old["violated-directive"], blockedURL: old["blocked-uri"], sourceFile: old["source-file"], lineNumber: old["line-number"], disposition: old.disposition } : some(report.body);
    if (report.type === "speed") {
      for (const [metric, value] of Object.entries(body)) if (metric !== "server" && Object.hasOwn(METRICS, metric) && Number.isFinite(value) && value >= 0) found.speed.push([metric, Math.min(value, 600_000)]);
      if (body.visit) found.closed!.push(String(body.visit).slice(0, 40));
      continue;
    }
    const type = report["csp-report"] ? "csp-violation" : String(report.type ?? "").replace(/[^a-z-]/gi, "").slice(0, 40);
    if (!type) continue;
    // Where a blocked address leads is what matters. The rest of it can hold anything.
    const blocked = (() => { try { const { protocol, origin, pathname } = new URL(body.blockedURL); return /^http/.test(protocol) ? origin + pathname : protocol; } catch { return String(body.blockedURL ?? ""); } })();
    const message = type === "csp-violation" ? `${body.effectiveDirective ?? "The policy"} ${body.disposition === "report" ? "noticed" : "blocked"} ${blocked}` : type === "crash" ? `The tab crashed: ${body.reason ?? "no reason given"}` : (body.message ?? body.id ?? "No message");
    const from = body.sourceFile ? `at ${body.sourceFile}:${Number(body.lineNumber) || 0}:${Number(body.columnNumber) || 0}` : "";
    found.problems.push({ type, message: scrub(message), stack: scrub(body.stack ?? from, 2000), page: pathOf(report.url ?? old["document-uri"]), browser, ...(type === "tab-died" && { visit: String(body.visit).slice(0, 40) }) });
  }
  return found;
}

// The same problem from many visits is one group: its place, kind, words without numbers and quotes, and top of the stack without lines.
export function groupOf(place: string, { type, message, stack }: Problem): Promise<string> {
  const words = message.replace(/(["'`]).*?\1/g, "…").replace(/\d+/g, "N");
  const top = stack.split("\n").map((line) => line.trim()).filter((line) => /^at |@/.test(line)).slice(0, 3).map((line) => line.replace(/(:\d+){1,2}\)?$/, "").replace(/https?:\/\/[^/\s]+/g, ""));
  return sha256([place, type, words, ...top].join("\n")).then((hash) => hash.slice(0, 16));
}

// Speeds are counted in steps of 8%, so a day takes a few rows however many visits there are.
export const stepOf = (metric: string, value: number) => Math.round(Math.log(Math.max(metric === "CLS" ? value * 1000 : value, 1)) / Math.log(1.08));
export const valueOf = (metric: string, step: number) => { const value = step ? 1.08 ** step : 0; return metric === "CLS" ? Math.round(value) / 1000 : Math.round(value); };
export function p75(metric: string, steps: { step: number; n: number }[]): number {
  let left = steps.reduce((sum, { n }) => sum + n, 0) * 0.75;
  for (const { step, n } of [...steps].sort((a, b) => a.step - b.step)) if ((left -= n) <= 0) return valueOf(metric, step);
  return 0;
}
