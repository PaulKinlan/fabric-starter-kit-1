#!/usr/bin/env node
// Deterministic local validator for a Fabric starter `app/` directory (and optional repo config).
// Zero network access, zero external dependencies.
// Usage: node scripts/validate-app.mjs [appDir] [--repo] [--json] [--strict]
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const BIGGEST_FILE = 500_000;
const SECRET_NAME_RE = /(^|\/)(\.env(\.(?!example$|sample$|template$).*)?|\.dev\.vars(\.(?!example$|sample$|template$).*)?|\.npmrc|id_rsa(\..*)?)$|\.(pem|key)$/i;
const UNCOMPILED_RE = /\.(ts|tsx|jsx|mjs|cjs)$/i;

const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
  .replace(/(^|[^:])\/\/[^\n]*/g, "$1");

const stripJsonc = (raw) => {
  let out = "", inStr = false, esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i], next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
      continue;
    }
    if (ch === "\"") { inStr = true; out += ch; continue; }
    if (ch === "/" && next === "/") { while (i < raw.length && raw[i] !== "\n") i++; out += "\n"; continue; }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) { if (raw[i] === "\n") out += "\n"; i++; }
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
};

const listFiles = (root) => {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(relative(root, full).replaceAll("\\", "/"));
    }
  };
  walk(root);
  return out;
};

const extractSpecifiers = (code) => {
  const clean = stripComments(code);
  const specs = [];
  const re = /(?:^|[\s;{}])(?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?(["'])([^"']+)\1/g;
  let m;
  while ((m = re.exec(clean))) specs.push(m[2]);
  return specs;
};

const resolveRelative = (appDir, fromRel, spec) => {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return { error: `non-relative import "${spec}"` };
  const targetAbs = resolve(appDir, dirname(fromRel), spec);
  const rootAbs = resolve(appDir);
  if (targetAbs !== rootAbs && !targetAbs.startsWith(`${rootAbs}/`) && !targetAbs.startsWith(`${rootAbs}\\`)) {
    return { error: `import "${spec}" escapes ${appDir}` };
  }
  return { rel: relative(rootAbs, targetAbs).replaceAll("\\", "/"), abs: targetAbs };
};

const createMemoryStore = () => {
  const map = new Map();
  return {
    get: async (key) => map.get(String(key)),
    put: async (key, value) => { map.set(String(key), value); },
    delete: async (key) => { map.delete(String(key)); },
    list: async (prefix = "") => [...map.entries()]
      .filter(([k]) => k.startsWith(String(prefix)))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
    _raw: map,
  };
};

export async function validateApp(options = {}) {
  const appDir = resolve(options.appDir ?? "app");
  const strict = Boolean(options.strict);
  const checks = [];
  const record = (level, message, detail = "") => checks.push({ level, message, detail });
  const must = (ok, message, detail = "") => { record(ok ? "PASS" : "FAIL", message, ok ? "" : detail); return ok; };
  const should = (ok, message, detail = "") => { record(ok ? "PASS" : "WARN", message, ok ? "" : detail); return ok; };

  if (!must(existsSync(appDir), `App directory exists (${appDir})`, "directory not found")) {
    return summarize(appDir, checks, strict);
  }

  const files = listFiles(appDir);
  const indexRel = "index.js";
  must(files.includes(indexRel), "Contains app/index.js", `missing index.js in ${appDir}`);

  // 1. File packaging, encoding, size, secret & extension checks
  const fileTexts = new Map();
  let allText = true, allSized = true, noSecrets = true, noUncompiled = true;
  for (const rel of files) {
    if (SECRET_NAME_RE.test(rel)) { noSecrets = false; record("FAIL", `No secret-looking file: ${rel}`, "remove secrets from app/"); }
    if (UNCOMPILED_RE.test(rel)) { noUncompiled = false; record("FAIL", `Plain .js module only: ${rel}`, "app/ runs uncompiled in workers and browsers"); }
    const bytes = readFileSync(join(appDir, rel));
    if (bytes.length > BIGGEST_FILE) { allSized = false; record("FAIL", `File within 500 KB limit: ${rel}`, `${bytes.length} bytes`); }
    const text = bytes.toString("utf8");
    if (!Buffer.from(text).equals(bytes)) { allText = false; record("FAIL", `UTF-8 text file: ${rel}`, "binary files are not supported by the starter"); }
    else fileTexts.set(rel, text);
  }
  if (noSecrets) record("PASS", "No secret-looking filenames in app/");
  if (noUncompiled) record("PASS", "No uncompiled .ts/.tsx/.jsx/.mjs/.cjs files in app/");
  if (allSized) record("PASS", `All ${files.length} files are <= 500 KB`);
  if (allText) record("PASS", `All ${files.length} files are valid UTF-8 text`);

  // 2. Module imports & circular dependency detection
  const graph = new Map();
  let importsOk = true;
  for (const [rel, text] of fileTexts) {
    if (extname(rel) !== ".js") continue;
    const deps = [];
    for (const spec of extractSpecifiers(text)) {
      const resolved = resolveRelative(appDir, rel, spec);
      if (resolved.error) { importsOk = false; record("FAIL", `Valid import in ${rel}`, resolved.error); continue; }
      if (!fileTexts.has(resolved.rel)) { importsOk = false; record("FAIL", `Import target exists in ${rel}`, `"${spec}" -> missing ${resolved.rel}`); continue; }
      if (extname(resolved.rel) === ".js") deps.push(resolved.rel);
    }
    graph.set(rel, deps);
  }
  if (importsOk) record("PASS", "All ES module imports use explicit relative paths inside app/");

  let cycle = null;
  const visiting = new Set(), visited = new Set(), stack = [];
  const dfs = (node) => {
    visiting.add(node);
    stack.push(node);
    for (const dep of graph.get(node) ?? []) {
      if (visiting.has(dep)) {
        cycle = [...stack.slice(stack.indexOf(dep)), dep].join(" -> ");
        return;
      }
      if (!visited.has(dep)) {
        dfs(dep);
        if (cycle) return;
      }
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  };
  for (const node of graph.keys()) { if (!visited.has(node)) dfs(node); if (cycle) break; }
  must(!cycle, "No circular .js imports (required for browser forks)", cycle ?? "");

  // 3. Sandbox, storage & HTML rules
  const forbiddenChecks = [
    { re: /\bdocument\.cookie\b/, label: "document.cookie" },
    { re: /\blocalStorage\b/, label: "localStorage" },
    { re: /\bsessionStorage\b/, label: "sessionStorage" },
    { re: /\bnavigator\.serviceWorker\b/, label: "navigator.serviceWorker" },
  ];
  let sandboxOk = true, peopleOk = true, externalFetchOk = true;
  for (const [rel, text] of fileTexts) {
    if (!/\.(js|txt|html)$/i.test(rel)) continue;
    const clean = extname(rel) === ".html" ? text : stripComments(text);
    for (const rule of forbiddenChecks) {
      if (rule.re.test(clean)) {
        sandboxOk = false;
        record("FAIL", `Sandbox-compatible API usage in ${rel}`, `uses forbidden ${rule.label}`);
      }
    }
    if (extname(rel) === ".js") {
      if (/\bstore\.(get|put|delete|list)\s*\(\s*["'`]~people\//.test(clean)) {
        peopleOk = false;
        record("FAIL", `Reserved store prefix in ${rel}`, "do not read/write ~people/ on store; use mine");
      }
      if (/\bfetch\s*\(\s*["'`]https?:\/\//i.test(clean)) {
        externalFetchOk = false;
        record("WARN", `No outbound fetch() in server module ${rel}`, "server code runs with globalOutbound: null");
      }
    }
  }
  if (sandboxOk) record("PASS", "No cookies, localStorage, sessionStorage, or serviceWorker APIs");
  if (peopleOk) record("PASS", "No reserved ~people/ access on shared store");
  if (externalFetchOk) record("PASS", "No hardcoded outbound HTTP fetch() in server modules");

  let htmlHeadOk = true, relativeUrlsOk = true;
  for (const [rel, text] of fileTexts) {
    if (extname(rel) !== ".html") continue;
    if (!/<head[\s>]/i.test(text)) {
      htmlHeadOk = false;
      record("FAIL", `${rel} has a <head> element`, "the kernel injects <base> and <link rel=\"fabric\"> into <head>");
    }
    const rootRel = /(?:href|src|action)\s*=\s*["']\/(?!\/|_fabric\b)([^"']*)/gi;
    const bad = [];
    let m;
    while ((m = rootRel.exec(text))) bad.push(`/${m[1]}`);
    if (bad.length) {
      relativeUrlsOk = false;
      record("WARN", `Relative URLs in ${rel}`, `root-relative URL(s) break under /_fabric/forks/<id>/: ${bad.slice(0, 4).join(", ")}`);
    }
  }
  if (htmlHeadOk) record("PASS", "Every HTML file includes <head>");
  if (relativeUrlsOk) record("PASS", "HTML asset and form URLs are relative");

  const anyFabricLink = [...fileTexts.values()].some((t) => /\/_fabric(\/try|\/fork)?\b/.test(t));
  should(anyFabricLink, "App links to /_fabric, /_fabric/try, or /_fabric/fork", "add a visible link so visitors can discover forking");

  // 4. In-process runtime contract smoke test
  if (files.includes(indexRel) && importsOk && !cycle) {
    const tempDir = mkdtempSync(join(tmpdir(), "fabric-validate-"));
    try {
      writeFileSync(join(tempDir, "package.json"), JSON.stringify({ type: "module" }));
      for (const [rel, text] of fileTexts) {
        const dest = join(tempDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        if (extname(rel) === ".js") {
          const rewritten = text.replace(
            /((?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?)(["'])([^"']+)\2/g,
            (full, prefix, quote, spec) => {
              if (!spec.startsWith("./") && !spec.startsWith("../")) return full;
              const resolved = resolveRelative(appDir, rel, spec);
              if (resolved.error || extname(resolved.rel) === ".js") return full;
              return `${prefix}${quote}${spec}.__fabric_text.mjs${quote}`;
            },
          );
          writeFileSync(dest, rewritten);
        } else {
          writeFileSync(dest, text);
          writeFileSync(`${dest}.__fabric_text.mjs`, `export default ${JSON.stringify(text)};\n`);
        }
      }
      const mod = await import(`${pathToFileURL(join(tempDir, indexRel)).href}?t=${Date.now()}`);
      const app = mod.default;
      const hasFetch = Boolean(app && typeof app.fetch === "function");
      if (must(hasFetch, "app/index.js default-exports { fetch }", "missing default export fetch()")) {
        const store = createMemoryStore();
        const mine = createMemoryStore();
        const anonRes = await app.fetch(new Request("https://validate.invalid/"), { store, user: null, mine: null });
        const anonHtml = await anonRes.clone().text();
        must(anonRes instanceof Response && anonRes.status < 500, "Anonymous GET / returns a healthy Response", `status ${anonRes?.status}`);
        if (/html/i.test(anonRes.headers.get("content-type") ?? "")) {
          must(/<head[\s>]/i.test(anonHtml), "Anonymous GET / HTML includes <head>", "missing <head> in rendered response");
        }

        const testUser = { id: "00000000-0000-4000-8000-000000000001", name: "Test <User>" };
        const userRes = await app.fetch(new Request("https://validate.invalid/"), { store, user: testUser, mine });
        const userHtml = await userRes.clone().text();
        must(userRes instanceof Response && userRes.status < 500, "Signed-in GET / returns a healthy Response", `status ${userRes?.status}`);
        if (/html/i.test(userRes.headers.get("content-type") ?? "")) {
          must(!userHtml.includes("Test <User>"), "Signed-in GET / escapes user.name in HTML", "raw unescaped user.name found in HTML output");
        }

        let shared = {};
        if (typeof app.share === "function") {
          try {
            shared = await app.share({ store });
            const serialized = JSON.stringify(shared ?? {});
            must(!serialized.includes("~people/"), "share() omits private ~people/ keys", "found ~people/ in share() output");
            record("PASS", "share() returns JSON-serializable public data");
          } catch (err) {
            record("FAIL", "share() succeeds without throwing", err.message);
          }
        }
        if (typeof app.seed === "function") {
          try {
            await app.seed(shared ?? {}, { store: createMemoryStore() });
            record("PASS", "seed() hydrates an empty store");
          } catch (err) {
            record("FAIL", "seed() hydrates an empty store", err.message);
          }
        }
        if (typeof app.about === "function") {
          try {
            const aboutVal = await app.about({ store, user: testUser, mine });
            JSON.stringify(aboutVal ?? null);
            record("PASS", "about() returns JSON-serializable user data");
          } catch (err) {
            record("FAIL", "about() succeeds without throwing", err.message);
          }
        }
        if (typeof app.forget === "function") {
          try {
            await app.forget({ store, user: testUser, mine });
            record("PASS", "forget() removes user data without throwing");
          } catch (err) {
            record("FAIL", "forget() removes user data without throwing", err.message);
          }
        }
      }
    } catch (err) {
      record("FAIL", "Runtime import & smoke test of app/index.js", err.message);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // 5. Optional repo config checks when wrangler.jsonc is present
  const repoRoot = options.repo === false ? null : [process.cwd(), dirname(appDir)].find((d) => existsSync(join(d, "wrangler.jsonc")));
  if (repoRoot) {
    try {
      const cfg = JSON.parse(stripJsonc(readFileSync(join(repoRoot, "wrangler.jsonc"), "utf8")));
      must(cfg.preview_urls === false, "wrangler.jsonc disables preview_urls", "set \"preview_urls\": false to prevent branch preview leaks");
      should(cfg.vars?.APP_SANDBOX !== "off", "wrangler.jsonc keeps APP_SANDBOX enabled", "APP_SANDBOX=\"off\" lets merged app code act as the owner");
      const hasKernel = Array.isArray(cfg.durable_objects?.bindings) && cfg.durable_objects.bindings.some((b) => b.name === "KERNEL");
      const hasLoader = Array.isArray(cfg.worker_loaders) && cfg.worker_loaders.some((b) => b.binding === "LOADER");
      must(hasKernel, "wrangler.jsonc declares KERNEL Durable Object binding", "missing durable_objects.bindings entry KERNEL");
      must(hasLoader, "wrangler.jsonc declares LOADER worker_loaders binding", "missing worker_loaders entry LOADER");
    } catch (err) {
      record("FAIL", "wrangler.jsonc is valid JSONC", err.message);
    }
    must(existsSync(join(repoRoot, "AGENTS.md")), "Repository contains AGENTS.md", "missing AGENTS.md in repo root");
  }

  return summarize(appDir, checks, strict);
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
    ? `OK (${report.passed} passed, ${report.warnings} warnings, ${report.failed} failed).`
    : `FAILED (${report.passed} passed, ${report.warnings} warnings, ${report.failed} failed).`);
  return lines.join("\n");
};

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const positional = args.filter((a) => !a.startsWith("--"));
  const report = await validateApp({ appDir: positional[0] ?? "app", repo: !flags.has("--no-repo"), strict: flags.has("--strict") });
  console.log(flags.has("--json") ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.ok ? 0 : 1;
}
