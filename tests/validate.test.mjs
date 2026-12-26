import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { validateApp } from "../scripts/validate-app.mjs";

const withTempApp = async (files, fn) => {
  const dir = mkdtempSync(join(tmpdir(), "fabric-val-fixture-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content);
    }
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("validateApp passes on starter app/ and examples/garden/", async () => {
  const appReport = await validateApp({ appDir: "app" });
  assert.equal(appReport.ok, true, JSON.stringify(appReport.checks.filter((c) => c.level === "FAIL")));
  assert.equal(appReport.failed, 0);

  const gardenReport = await validateApp({ appDir: "examples/garden", repo: false });
  assert.equal(gardenReport.ok, true, JSON.stringify(gardenReport.checks.filter((c) => c.level === "FAIL")));
  assert.equal(gardenReport.failed, 0);
});

test("validateApp fails when app/index.js is missing", async () => {
  await withTempApp({ "page.html": "<head></head><p>hi</p>" }, async (dir) => {
    const report = await validateApp({ appDir: dir, repo: false });
    assert.equal(report.ok, false);
    assert.ok(report.checks.some((c) => c.level === "FAIL" && /index\.js/.test(c.message)));
  });
});

test("validateApp catches circular .js imports", async () => {
  await withTempApp({
    "index.js": `import "./a.js"; export default { fetch() { return new Response("<head></head>ok", { headers: { "content-type": "text/html" } }); } };`,
    "a.js": `import "./b.js"; export const a = 1;`,
    "b.js": `import "./a.js"; export const b = 2;`,
  }, async (dir) => {
    const report = await validateApp({ appDir: dir, repo: false });
    assert.equal(report.ok, false);
    assert.ok(report.checks.some((c) => c.level === "FAIL" && /circular/i.test(c.message)));
  });
});

test("validateApp catches missing <head>, localStorage, unescaped XSS, and secret files", async () => {
  await withTempApp({
    "index.js": `export default {
      fetch(_req, { user }) {
        const who = user ? user.name : "guest";
        return new Response("<div>" + who + "</div><a href='/_fabric'>f</a>", { headers: { "content-type": "text/html" } });
      }
    };`,
    "page.html": "<div>no head tag</div>",
    "client.txt": "localStorage.setItem('k', 'v');",
    ".dev.vars": "SETUP_CODE=secret-value",
  }, async (dir) => {
    const report = await validateApp({ appDir: dir, repo: false });
    assert.equal(report.ok, false);
    const failed = report.checks.filter((c) => c.level === "FAIL").map((c) => `${c.message} ${c.detail}`);
    assert.ok(failed.some((s) => /head/i.test(s)), `expected <head> failure in ${failed}`);
    assert.ok(failed.some((s) => /localStorage/i.test(s)), `expected localStorage failure in ${failed}`);
    assert.ok(failed.some((s) => /escapes user\.name/i.test(s)), `expected XSS failure in ${failed}`);
    assert.ok(failed.some((s) => /\.dev\.vars/.test(s)), `expected secret failure in ${failed}`);
  });
});

test("validate.mjs CLI supports --json and exits non-zero on failure", async () => {
  const okOut = execFileSync("node", ["scripts/validate.mjs", "app", "--json"], { encoding: "utf8" });
  const okJson = JSON.parse(okOut);
  assert.equal(okJson.ok, true);
  assert.equal(okJson.failed, 0);

  await withTempApp({ "index.js": "export default {};" }, async (dir) => {
    let status = 0;
    let out = "";
    try {
      execFileSync("node", ["scripts/validate.mjs", dir, "--no-repo", "--json"], { encoding: "utf8" });
    } catch (err) {
      status = err.status;
      out = err.stdout;
    }
    assert.equal(status, 1);
    assert.equal(JSON.parse(out).ok, false);
  });
});
