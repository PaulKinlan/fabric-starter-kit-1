import assert from "node:assert/strict";
import { test } from "node:test";
import { browserOf, groupOf, p75, readReports, scrub, stepOf } from "../kernel/reports.ts";

test("what could say who someone is goes", () => {
  assert.equal(scrub("Failed for sam@example.com and sam%40example.com"), "Failed for <email> and <email>");
  assert.equal(scrub("at f (https://a.example/app.js?key=1#x:10:5)"), "at f (https://a.example/app.js:10:5)");
  assert.equal(scrub("https://a.example/x?name=Sam"), "https://a.example/x");
  assert.equal(scrub("https://me:pass@a.example/x"), "https://a.example/x");
  assert.equal(scrub(`/_fabric/inbox/${crypto.randomUUID()}`), "/_fabric/inbox/<id>");
  assert.equal(scrub(`ticket ${"ab".repeat(32)} call 07700900123`), "ticket <id> call <id>");
  assert.equal(scrub("What now? Is it a # or not"), "What now? Is it a # or not");
  assert.equal(scrub("Cannot read properties of undefined (reading 'x')"), "Cannot read properties of undefined (reading 'x')");
  assert.equal(scrub("a\u202eb\nc"), "a b\nc");
  assert.equal(scrub("x".repeat(600)).length, 501);
  assert.equal(scrub({}), "");
  const start = Date.now();
  for (const hard of ["/".repeat(50_000), "a-".repeat(25_000), "a.".repeat(25_000), "a:".repeat(25_000), "0-".repeat(25_000), "/?".repeat(25_000), "data:".repeat(10_000)]) scrub(hard);
  assert.ok(Date.now() - start < 3000, `nobody can keep it busy: ${Date.now() - start} ms`);
});

test("a browser becomes its name and version", () => {
  const chrome = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
  assert.equal(browserOf(chrome), "Chrome 159 on Android");
  assert.equal(browserOf(`${chrome.replace("Linux; Android 10; K", "Windows NT 10.0")} Edg/158.0`), "Edge 158 on Windows");
  assert.equal(browserOf("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"), "Safari 26 on iOS");
  assert.equal(browserOf("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"), "Firefox 140 on Linux");
  assert.equal(browserOf("curl/8"), "");
});

test("all three kinds of report are read, and nonsense isn't", () => {
  const { problems } = readReports(JSON.stringify([
    { type: "crash", url: "https://a.example/play?x=1", body: { reason: "unresponsive", stack: "at spin (https://a.example/a.js:3:1)" } },
    { type: "csp-violation", url: "https://a.example/", body: { effectiveDirective: "img-src", blockedURL: "https://b.example/i.png?u=sam", disposition: "enforce" } },
  ]), "");
  assert.deepEqual(problems.map(({ type, message, page }) => [type, message, page]), [["crash", "The tab crashed: unresponsive", "/play"], ["csp-violation", "img-src blocked https://b.example/i.png", "/"]]);
  assert.match(problems[0].stack, /spin/);
  assert.equal(readReports(JSON.stringify({ "csp-report": { "document-uri": "https://a.example/", "violated-directive": "script-src", "blocked-uri": "inline", disposition: "report" } }), "").problems[0].message, "script-src noticed inline");
  const odd = readReports(JSON.stringify([null, 1, "x", {}, { type: "speed", body: { LCP: "1", FCP: -1, server: 1, evil: 3, TTFB: 12, __proto__: 1 } }, { type: "error", body: { message: { a: 1 }, stack: 4 } }]), null);
  assert.deepEqual(odd.speed, [["TTFB", 12]]);
  assert.equal(odd.problems.length, 1);
});

test("the same problem is one group, whatever its numbers and lines", async () => {
  const at = (message, line) => groupOf("app", { type: "error", message, stack: `Error: ${message}\n    at f (https://a.example/a.js:${line}:2)`, page: "", browser: "" });
  assert.equal(await at("Row 3 of 'x' is gone", 4), await at("Row 71 of 'y' is gone", 90));
  assert.notEqual(await at("Row 3 is gone", 4), await at("Column 3 is gone", 4));
});

test("p75 is within its step", () => {
  const steps = new Map();
  for (let i = 1; i <= 100; i++) steps.set(stepOf("LCP", i * 10), (steps.get(stepOf("LCP", i * 10)) ?? 0) + 1);
  const at = p75("LCP", [...steps].map(([step, n]) => ({ step, n })));
  assert.ok(at > 700 && at < 810, String(at));
  assert.equal(p75("CLS", [{ step: stepOf("CLS", 0), n: 1 }]), 0);
});
