#!/usr/bin/env node
// Deterministic read-only validator for any live Fabric site.
// Usage: node scripts/check-site.mjs https://example.com/ [--json] [--strict] [--all-files]
import { createHash } from "node:crypto";
import { resolve } from "node:path";

const SECRET_PATH_RE = /(^|\/)(\.env(\.(?!example$|sample$|template$).*)?|\.dev\.vars(\.(?!example$|sample$|template$).*)?|\.npmrc|id_rsa(\..*)?)$|\.(pem|key)$/i;

export async function checkSite(urlString, options = {}) {
  const strict = Boolean(options.strict);
  const allFiles = Boolean(options.allFiles);
  const start = new URL(urlString ?? "http://localhost:8787/");
  const checks = [];
  const record = (level, message, detail = "") => checks.push({ level, message, detail });
  const must = (ok, message, detail = "") => { record(ok ? "PASS" : "FAIL", message, ok ? "" : detail); return ok; };
  const should = (ok, message, detail = "") => { record(ok ? "PASS" : "WARN", message, ok ? "" : detail); return ok; };
  const ask = (address, headers = {}, method = "GET", redirect = "follow") =>
    fetch(address, { method, headers, redirect, signal: AbortSignal.timeout(20_000) });

  const page = await ask(start);
  const html = await page.text();
  const header = /<([^>]+)>\s*;[^,]*\brel="?fabric\b/i.exec(page.headers.get("link") ?? "")?.[1];
  const tag = html.match(/<link\b[^>]*>/gi)?.find((link) => /\brel\s*=\s*["']?fabric\b/i.test(link));
  const found = header ?? /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag ?? "")?.[1];
  must(Boolean(found), "The page says where /_fabric is", 'add Link: </_fabric>; rel="fabric", or the same as a <link>');
  should((page.headers.get("x-content-type-options") ?? "").toLowerCase() === "nosniff", "Front page sends X-Content-Type-Options: nosniff", `got ${page.headers.get("x-content-type-options") ?? "none"}`);

  const csp = page.headers.get("content-security-policy") ?? "";
  if (csp) {
    const hasSandbox = /\bsandbox\b/i.test(csp);
    const hasSameOrigin = /\ballow-same-origin\b/i.test(csp);
    if (hasSandbox) must(!hasSameOrigin, "Sandbox CSP omits allow-same-origin", "sandbox + allow-same-origin lets app scripts reach the host origin");
    else should(false, "Front page uses a sandbox CSP", "recommended for user-editable Fabric apps");
  } else {
    should(false, "Front page uses a sandbox CSP", "missing Content-Security-Policy header");
  }

  const at = new URL(found ?? "/_fabric", start);
  const words = await ask(at, { accept: "text/plain" });
  const text = await words.text();
  must(words.ok && /text\/plain/.test(words.headers.get("content-type") ?? ""), "/_fabric answers in plain words", `${words.status} ${words.headers.get("content-type")}`);

  const machine = await ask(at, { accept: "application/json" });
  const about = await machine.json().catch(() => null);
  if (!must(Boolean(about && machine.ok), "/_fabric answers in JSON when asked", `${machine.status}`)) {
    return summarize(start.href, checks, strict);
  }
  should(Boolean(about.app && about.protocol), "The JSON has `app` and `protocol`", "add them");
  should(about.protocol === "https://fabric.stevekrouse.com/protocol" || text.includes("fabric.stevekrouse.com/protocol"), "It links to the protocol", "link to https://fabric.stevekrouse.com/protocol");
  should(/\baccept\b/i.test(machine.headers.get("vary") ?? ""), "Caches know that the answer depends on Accept", "add Vary: Accept");
  should(machine.headers.get("access-control-allow-origin") === "*", "Pages on other sites can read it", "add Access-Control-Allow-Origin: *");

  const llms = await ask(new URL("/llms.txt", at));
  should(llms.ok && /_fabric/.test(await llms.text()), "/llms.txt points to /_fabric", "an agent that has never heard of Fabric starts there");

  if (must(Boolean(about.source), "It says where the source is", "`source` is missing")) {
    const files = await (await ask(new URL(about.source, at))).json();
    const paths = Object.keys(files);
    must(paths.length > 0 && Object.values(files).every((hash) => /^[0-9a-f]{64}$/.test(hash)), "The source is a map of paths to SHA-256", "each value is the SHA-256 of the file, in hex");
    const leaked = paths.filter((p) => SECRET_PATH_RE.test(p));
    must(leaked.length === 0, "No source file looks like a secret", leaked.join(", "));
    should(paths.some((p) => /^(readme|agents?|claude)\.md$/i.test(p)), "A README or agent file says how the code is arranged", "add one");

    const targets = allFiles
      ? paths
      : [...new Set([paths[0], paths[Math.floor(paths.length / 2)], paths.at(-1), paths.find((p) => /\.html?$/.test(p))].filter(Boolean))];
    for (const p of targets) {
      const file = await ask(`${new URL(about.source, at)}/${p.split("/").map(encodeURIComponent).join("/")}`);
      const bytes = Buffer.from(await file.arrayBuffer());
      must(createHash("sha256").update(bytes).digest("hex") === files[p], `${p} matches its hash`, `${file.status}`);
      must(/^text\/plain/.test(file.headers.get("content-type") ?? ""), `${p} is sent as text`, `it is ${file.headers.get("content-type")}, so its scripts could run on the site`);
      should((file.headers.get("x-content-type-options") ?? "").toLowerCase() === "nosniff", `${p} sends nosniff`, `got ${file.headers.get("x-content-type-options") ?? "none"}`);
    }
  }

  for (const [name, method] of [["data", "GET"], ["pullRequests", "GET"], ["fork", "GET"]]) {
    if (should(Boolean(about[name]), `It has \`${name}\``, "optional")) {
      const answer = await ask(new URL(about[name], at), { accept: name === "fork" ? "*/*" : "application/json" }, method);
      must(answer.ok, `\`${name}\` answers`, `${answer.status}`);
    }
  }
  should(Boolean(about.inbox), "It has `inbox`", "optional, but security problems need a private address");

  const wrong = await ask(`${at.href.replace(/\/$/, "")}/no-such-address`);
  const errBody = await wrong.json().catch(() => ({}));
  should(wrong.status === 404 && Boolean(errBody.error), 'An unknown address gives 404 and {"error"}', `${wrong.status}`);

  // Extra deterministic checks for fabric-starter-kit sites (100% read-only).
  const sk = about.starterKit;
  if (sk && typeof sk === "object") {
    must(/<base\s+href="\/">/i.test(html), "Front page includes <base href=\"/\">", "missing injected <base href=\"/\">");
    const swRes = await ask(start, { "service-worker": "script" });
    must(swRes.status === 403, "Service worker scripts are blocked (403)", `got ${swRes.status}`);

    const dataRes = await ask(new URL(about.data ?? "/_fabric/data/live", at));
    const dataText = await dataRes.text();
    let dataOk = dataRes.ok && !dataText.includes("~people/");
    try { JSON.parse(dataText); } catch { dataOk = false; }
    must(dataOk, "Public data endpoint returns JSON without ~people/", `status ${dataRes.status}`);

    const infoRefs = await ask(new URL("/info/refs?service=git-upload-pack", start), {}, "GET", "manual");
    must(infoRefs.status === 200 || infoRefs.status === 302, "Git smart/dumb discovery (/info/refs) answers", `got ${infoRefs.status}`);
    if (sk.git) {
      const headRes = await ask(new URL(`${sk.git}/HEAD`, start));
      must(headRes.ok && /^ref:\s+refs\/heads\//.test(await headRes.text()), "Git HEAD is readable", `status ${headRes.status}`);
      const refsRes = await ask(new URL(`${sk.git}/info/refs`, start));
      const refsText = await refsRes.text();
      must(refsRes.ok && /^[0-9a-f]{40}\trefs\/heads\/main/m.test(refsText), "Git info/refs exposes refs/heads/main", `status ${refsRes.status}`);
    }

    const adminRes = await ask(new URL("/_fabric/admin", start));
    must(adminRes.status === 401 || adminRes.status === 403, "Owner page rejects unauthenticated GET", `got ${adminRes.status}`);
    const adminMcpRes = await ask(new URL("/_fabric/admin/mcp", start), { "content-type": "application/json" }, "POST");
    must(adminMcpRes.status === 401, "Owner MCP rejects unauthenticated POST", `got ${adminMcpRes.status}`);
    const acctDataRes = await ask(new URL("/_fabric/account/data", start));
    must(acctDataRes.status === 401, "Account data export rejects unauthenticated GET", `got ${acctDataRes.status}`);
    const acctActRes = await ask(new URL("/_fabric/account/activity", start), { origin: "null" });
    must(acctActRes.status === 401 || acctActRes.status === 404, "Account activity rejects unauthenticated sandboxed GET", `got ${acctActRes.status}`);
    if (sk.mcp) {
      const contribMcp = await ask(new URL(sk.mcp, start), { "content-type": "application/json" }, "POST");
      must(contribMcp.status === 401, "Contributor MCP rejects unauthenticated POST", `got ${contribMcp.status}`);
    }
    if (sk.agentPair) {
      const pairRes = await ask(new URL(sk.agentPair, start), { accept: "text/html" });
      must(pairRes.ok && /html/i.test(pairRes.headers.get("content-type") ?? ""), "Agent pairing page is reachable", `status ${pairRes.status}`);
    }
    if (sk.skill) {
      const skillRes = await ask(new URL(sk.skill, start));
      must(skillRes.ok && /^text\/plain/i.test(skillRes.headers.get("content-type") ?? ""), "Bundled SKILL.md is served as text/plain", `status ${skillRes.status}`);
    }
    if (sk.try) {
      const tryRes = await ask(new URL(sk.try, start));
      const tryStartRes = await ask(new URL(`${sk.try}/start`, start));
      must(tryRes.ok && tryStartRes.ok, "Browser fork IDE (/_fabric/try and /start) answers", `try=${tryRes.status}, start=${tryStartRes.status}`);
    }
  }

  return summarize(start.href, checks, strict);
}

const summarize = (target, checks, strict) => {
  const passed = checks.filter((c) => c.level === "PASS").length;
  const warnings = checks.filter((c) => c.level === "WARN").length;
  const failed = checks.filter((c) => c.level === "FAIL").length;
  const ok = failed === 0 && (!strict || warnings === 0);
  return { ok, target, passed, warnings, failed, checks };
};

export const formatReport = (report) => {
  const lines = report.checks.map((c) => `${c.level} ${c.message}${c.detail ? `: ${c.detail}` : ""}`);
  lines.push("", report.ok
    ? `It follows the protocol (${report.passed} passed, ${report.warnings} warnings). This only reads, so try a pull request and a message by hand.`
    : `${report.failed} to fix (${report.passed} passed, ${report.warnings} warnings).`);
  return lines.join("\n");
};

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const positional = args.filter((a) => !a.startsWith("--"));
  const report = await checkSite(positional[0] ?? "http://localhost:8787/", {
    strict: flags.has("--strict"),
    allFiles: flags.has("--all-files"),
  });
  console.log(flags.has("--json") ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.ok ? 0 : 1;
}
