// The whole site, on `wrangler dev` with an empty database: what a stranger, the owner and the owner's agent can do.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { checkSite } from "../scripts/check-site.mjs";

const port = 20_000 + Math.floor(Math.random() * 20_000), site = `http://localhost:${port}`, code = "a-setup-code-for-tests";
const folder = mkdtempSync(join(tmpdir(), "fabric-"));
let server, cookie, agent, account;

before(async () => {
  server = spawn("npx", ["wrangler", "dev", "--port", String(port), "--persist-to", folder, "--var", `SETUP_CODE:${code}`, "--var", "REQUIRE_ACCOUNT_TO_PUBLISH:no", "--show-interactive-dev-session=false"], { detached: true, stdio: "ignore", env: { ...process.env, APP_FOLDER: "examples/garden" } });
  for (let i = 0; i < 90; i++) {
    if (await fetch(`${site}/_fabric`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("wrangler dev didn't start");
});
after(() => process.kill(-server.pid));

const get = (path, headers = {}) => fetch(site + path, { headers, redirect: "manual" });
const post = (path, body, headers = {}) => fetch(site + path, { method: "POST", redirect: "manual", headers, body: typeof body === "string" || body instanceof URLSearchParams ? body : JSON.stringify(body) });
const owner = (path, fields) => post(`/_fabric/admin/${path}`, new URLSearchParams(fields), { cookie, origin: site });
const offer = async (changes, note = "A test", base = 1) => (await post("/_fabric/pull-requests", { note, base, changes })).json();
const pull = async (id) => (await get(`/_fabric/pull-requests/${id}`)).json();
const live = async () => Number((await (await get("/_fabric", { accept: "application/json" })).json()).version);
const tool = async (name, args = {}, key = agent) => {
  const { result } = await (await post("/_fabric/admin/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { authorization: `Bearer ${key}`, "content-type": "application/json" })).json();
  return { ...result, text: result.content[0].text };
};
const heading = (old, words) => [{ path: "app/page.html", old, new: words }];

// Passkeys in software: what a phone would answer.
const sha = (data) => createHash("sha256").update(data).digest(), b64 = (data) => Buffer.from(data).toString("base64url");
const said = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: site, crossOrigin: false }));
const makePasskey = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" }), credential = randomBytes(16);
  const created = (challenge) => {
    const { x, y } = publicKey.export({ format: "jwk" });
    const cose = Buffer.concat([Buffer.from("a5010203262001215820", "hex"), Buffer.from(x, "base64url"), Buffer.from("225820", "hex"), Buffer.from(y, "base64url")]);
    const data = Buffer.concat([sha("localhost"), Buffer.from([0x45, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, 16]), credential, cose]);
    const attestation = Buffer.concat([Buffer.from("a363666d74646e6f6e656761747453746d74a0686175746844617461", "hex"), Buffer.from([0x58, data.length]), data]);
    return { id: b64(credential), rawId: b64(credential), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(said("webauthn.create", challenge)), attestationObject: b64(attestation) } };
  };
  let counter = 0;
  const signed = (challenge) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(++counter, 0);
    const data = Buffer.concat([sha("localhost"), Buffer.from([0x05]), count]), client = said("webauthn.get", challenge);
    return { id: b64(credential), rawId: b64(credential), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(sign("sha256", Buffer.concat([data, sha(client)]), privateKey)) } };
  };
  return { created, signed };
};
const ownerKey = makePasskey(), samKey = makePasskey();
const step = (name, body, origin = site) => post(`/_fabric/admin/sign-in/${name}`, body, { origin });

test("a stranger can find and read the source, and every hash is right", async () => {
  const front = await get("/");
  assert.equal((await fetch(site, { method: "HEAD" })).status, 200);
  assert.match(front.headers.get("link"), /rel="fabric"/);
  assert.match(await front.text(), /<base href="\/">/);
  assert.match(await (await get("/llms.txt")).text(), /_fabric\/pull-requests/);
  const about = await (await get("/_fabric", { accept: "application/json" })).json(), files = await (await get(about.source)).json();
  assert.equal(about.protocol, "https://fabric.stevekrouse.com/protocol");
  for (const path of ["app/index.js", "kernel/worker.ts", "AGENTS.md", "skills/fabric/SKILL.md", ".gitignore"]) assert.equal(sha(Buffer.from(await (await get(`/_fabric/source/live/${path}`)).arrayBuffer())).toString("hex"), files[path], path);
  assert.match((await get("/_fabric/source/live/app/page.html")).headers.get("content-type"), /text\/plain/);
  assert.equal((await get("/_fabric/source/live/.dev.vars")).status, 404);
  const icoFallback = await get("/favicon.ico");
  assert.equal(icoFallback.status, 302);
  assert.match(icoFallback.headers.get("location"), /\/_fabric\/browser\/favicon\.svg$/);
});

test("the site is a Git remote", () => {
  const into = join(folder, "clone");
  execFileSync("git", ["clone", "-q", site, into]);
  execFileSync("git", ["-C", into, "fsck", "--strict"], { stdio: "pipe" });
  assert.equal(readFileSync(join(into, "app/index.js"), "utf8"), readFileSync("examples/garden/index.js", "utf8"));
});

test("nobody gets in without the setup code or the passkey", async () => {
  assert.equal((await get("/_fabric/admin")).status, 401);
  assert.equal((await owner("undo", { id: 2 })).status, 401);
  assert.equal((await post("/_fabric/admin/mcp", { id: 1 }, { "content-type": "application/json" })).status, 401);
  assert.equal((await step("new-options", { code: "wrong", name: "Eve" })).status, 403);
  assert.equal((await step("new-options", { code, name: "Eve" }, "https://evil.example")).status, 403);
});

test("the owner makes a passkey once, and signs in with it", async () => {
  const { options, id } = await (await step("new-options", { code, name: "Pat" })).json();
  assert.equal((await step("new", { code, id, response: ownerKey.created(options.challenge) })).status, 200);
  assert.equal((await step("new-options", { code, name: "Eve" })).status, 403, "a code works once");
  const again = await (await step("options", {})).json(), answer = ownerKey.signed(again.options.challenge);
  const entered = await step("check", { id: again.id, response: answer });
  assert.equal(entered.status, 200);
  const setCookies = entered.headers.getSetCookie();
  const adminCookieHeader = setCookies.find((c) => c.startsWith("fabric_session="));
  const accountCookieHeader = setCookies.find((c) => c.startsWith("fabric_account="));
  assert.match(adminCookieHeader ?? "", /Path=\/_fabric\/admin; HttpOnly; SameSite=Strict/);
  assert.match(accountCookieHeader ?? "", /Path=\/; HttpOnly; SameSite=Lax/);
  cookie = adminCookieHeader.split(";")[0];
  let ownerAcct = accountCookieHeader.split(";")[0];
  assert.equal((await step("check", { id: again.id, response: answer })).status, 400, "an answer works once");
  assert.match(await (await get("/_fabric/admin", { cookie })).text(), /Signed in as <strong>Pat/);
  assert.match(await (await get("/", { cookie: ownerAcct })).text(), /Your account, Pat/);
  const ownerAcctPage = await (await get("/_fabric/account", { cookie: ownerAcct })).text();
  assert.match(ownerAcctPage, /Account ID: <code>[0-9a-f-]{36}<\/code>/i);
  assert.match(ownerAcctPage, /Pat/);
  assert.equal((await get("/_fabric/admin", { cookie: ownerAcct })).status, 401, "account cookie alone never grants admin");

  // Owner passkey also works directly on /_fabric/account sign-in.
  const acctOpts1 = await (await accountPost("options", {})).json();
  const acctIn1 = await accountPost("check", { id: acctOpts1.id, response: ownerKey.signed(acctOpts1.options.challenge) });
  assert.equal(acctIn1.status, 200);
  ownerAcct = acctIn1.headers.get("set-cookie").split(";")[0];
  assert.match(await (await get("/", { cookie: ownerAcct })).text(), /Your account, Pat/);

  // Backfill path: deleting the visitor account row and signing in again at /_fabric/account re-links from sign-in:owner.
  assert.equal((await accountPost("delete", {}, { cookie: ownerAcct })).status, 200);
  const acctOpts2 = await (await accountPost("options", {})).json();
  const acctIn2 = await accountPost("check", { id: acctOpts2.id, response: ownerKey.signed(acctOpts2.options.challenge) });
  assert.equal(acctIn2.status, 200);
  const ownerAcct2 = acctIn2.headers.get("set-cookie").split(";")[0];
  assert.match(await (await get("/", { cookie: ownerAcct2 })).text(), /Your account, Pat/);

  const page = await (await owner("agent", { name: "Pat's agent" })).text();
  agent = /fabric_[\w-]+/.exec(page)[0];
});

test("the owner's forms only work from the owner's page", async () => {
  for (const origin of ["null", "https://evil.example"]) assert.equal((await post("/_fabric/admin/undo", "id=1", { cookie, origin })).status, 403);
  assert.equal((await post("/_fabric/admin/undo", "id=1", { cookie })).status, 403);
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test("a fork runs after the owner's yes, on its own data, and new code asks again", async () => {
  const { id, statusUrl } = await offer(heading("<h1>A shared garden</h1>", "<h1>My fork</h1>"));
  assert.match(id, UUID_RE, "fork/PR IDs must be strong UUIDv4 GUIDs");
  assert.equal((await get("/_fabric/pull-requests/1")).status, 404, "guessable integer PR ID returns 404");
  assert.equal((await get("/_fabric/forks/1/")).status, 404, "guessable integer fork ID returns 404");
  assert.equal((await get("/_fabric/changes/1")).status, 404, "guessable integer change ID returns 404");
  const at = `/_fabric/forks/${id}/`;
  assert.equal((await get(at)).status, 404);
  assert.equal((await owner("pull", { id, action: "run", revision: "0".repeat(64) })).status, 409, "only the code the owner saw");
  assert.equal((await owner("pull", { id, action: "run", revision: (await pull(id)).revision })).status, 303);
  const fork = await get(at), body = await fork.text();
  assert.match(body, /<h1>My fork/);
  assert.match(body, new RegExp(`<base href="${at}">`));
  assert.match(fork.headers.get("content-security-policy"), /^sandbox allow-scripts allow-forms; default-src http/);
  assert.equal((await post(`${at}plant`, "")).status, 303);
  assert.match(await (await get(at)).text(), /aria-label="1 plants"/);
  assert.match(await (await get("/")).text(), /aria-label="0 plants"/, "the live app has none of it");
  const update = await post(new URL(statusUrl).pathname, { note: "Other code", base: 1, changes: heading("<h1>A shared garden</h1>", "<h1>Swapped</h1>") });
  assert.equal(update.status, 201);
  assert.equal((await get(at)).status, 404, "swapped code doesn't run");
});

test("the app's code reaches nothing", async () => {
  const code = `export default { async fetch(request, given) {
    const net = await fetch("https://example.com/").then(() => "network", () => "none");
    return new Response(JSON.stringify({ net, given: Object.keys(given), cookie: request.headers.get("cookie"), auth: request.headers.get("authorization") }), { headers: { "set-cookie": "fabric_session=x; Path=/", "content-security-policy": "x" } });
  } }`;
  const { text } = await tool("make_fork", { note: "Look around", base: 1, changes: [{ path: "app/index.js", new: code }] }), { id } = JSON.parse(text);
  const response = await get(`/_fabric/forks/${id}/`, { cookie, authorization: "Bearer x" });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.match(response.headers.get("content-security-policy"), /^sandbox/);
  assert.deepEqual(await response.json(), { net: "none", given: ["store", "user", "mine"], cookie: null, auth: null });
});

test("an agent can make forks and answer, but not publish", async () => {
  const names = (await (await post("/_fabric/admin/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `Bearer ${agent}`, "content-type": "application/json" })).json()).result.tools.map(({ name }) => name);
  assert.ok(names.includes("make_fork") && !names.includes("publish") && !names.includes("merge_pull_request"));
  assert.equal((await tool("publish", { note: "x", base: 1, changes: heading("Anyone can plant", "Eve") })).isError, true);
  assert.equal(await live(), 1);
});

test("a merge keeps both sides, and refuses the same lines", async () => {
  const a = await offer(heading("<h1>A shared garden</h1>", "<h1>One</h1>")), b = await offer(heading("<h1>A shared garden</h1>", "<h1>Two</h1>"));
  const c = await offer([{ path: "app/style.css", old: "min-height: 160px", new: "min-height: 200px" }]);
  const merge = async ({ id }) => (await owner("pull", { id, action: "merge", revision: (await pull(id)).revision, answer: "Thanks" })).status;
  assert.equal(await merge(a), 303);
  assert.equal(await merge(b), 409);
  assert.equal(await merge(c), 303);
  assert.equal(await live(), 3);
  assert.match(await (await get("/")).text(), /<h1>One/);
  const status = await (await fetch(a.statusUrl)).json();
  assert.deepEqual([status.status, status.version, status.answer], ["merged", "2", "Thanks"]);
});

test("broken code and changes to the kernel don't go live", async () => {
  const publish = (changes) => post("/_fabric/admin/publish", { base: 3, note: "x", changes }, { cookie, origin: site });
  assert.equal((await publish([{ path: "app/index.js", new: "export default {" }])).status, 422);
  assert.equal((await publish([{ path: "app/index.js", new: "export default { fetch() { throw new Error('no') } }" }])).status, 422);
  assert.equal((await publish([{ path: "kernel/worker.ts", new: "" }])).status, 409);
  assert.equal((await post("/_fabric/admin/publish", { base: 2, note: "x", changes: heading("Anyone can plant", "Old") }, { cookie, origin: site })).status, 409);
  assert.equal(await live(), 3);
  assert.equal((await get("/")).status, 200);
});

test("undo takes back one version and keeps the ones after it", async () => {
  assert.equal((await owner("undo", { id: 2 })).status, 303);
  assert.match(await (await get("/")).text(), /<h1>A shared garden/);
  assert.match(await (await get("/_fabric/source/live/app/style.css")).text(), /min-height: 200px/);
  execFileSync("git", ["-C", join(folder, "clone"), "pull", "-q", "--ff-only"]);
  assert.match(readFileSync(join(folder, "clone/app/style.css"), "utf8"), /200px/);
});

test("the inbox carries a conversation", async () => {
  const sent = await post("/_fabric/inbox", "Is this <b>on</b>?"), at = new URL(sent.headers.get("location")).pathname;
  assert.equal(sent.status, 202);
  assert.equal((await get(at)).status, 202);
  assert.match((await tool("read_inbox")).text, /Is this <b>on/);
  await tool("reply", { conversation: at.split("/").pop(), body: "Yes" });
  const answered = await get(at);
  assert.equal(answered.status, 200);
  assert.match(await answered.text(), /Pat's agent: Yes/);
  assert.equal((await get(at, { "if-none-match": answered.headers.get("etag") })).status, 304);
  const page = await (await get("/_fabric/admin", { cookie })).text();
  assert.ok(page.includes("&#60;b&#62;on") && !page.includes("<b>on"));
});

test("an agent without an account makes an app from the blank page", async () => {
  const blank = ["index.js", "page.html", "style.css", "copy.txt", "favicon.svg", "manifest.webmanifest"].map((name) => ({ path: `app/${name}`, new: readFileSync(`app/${name}`, "utf8") }));
  const sent = await post("/_fabric/forks", { note: "A blank page", changes: blank }), made = await sent.json();
  assert.equal(sent.status, 201);
  assert.equal(made.url, `${site}/_fabric/try#change=${made.id}`);
  assert.equal(made.gitUrl, `${site}/_fabric/git/forks/${made.id}`);
  const forkCloneDir = join(folder, "fork-clone");
  execFileSync("git", ["clone", "-q", made.gitUrl, forkCloneDir]);
  execFileSync("git", ["-C", forkCloneDir, "fsck", "--strict"], { stdio: "pipe" });
  assert.equal(readFileSync(join(forkCloneDir, "app/page.html"), "utf8"), readFileSync("app/page.html", "utf8"));
  const tryHtml = await (await get("/_fabric/try")).text();
  assert.ok(tryHtml.includes('id="git-bar"') && tryHtml.includes('id="git-url"'), "/_fabric/try shows git clone bar");
  assert.ok(tryHtml.includes('id="file-list"') && tryHtml.includes('id="active-file"') && tryHtml.includes('id="fork"'), "/_fabric/try renders 3-column IDE");
  assert.ok(!tryHtml.includes('<select name="path">'), "/_fabric/try replaces select dropdown with file list");
  const changeHtml = await (await get(`/_fabric/changes/${made.id}`)).text();
  assert.ok(changeHtml.includes(`git clone ${site}/_fabric/git/forks/${made.id}`), "change page shows fork git clone command");
  assert.ok(changeHtml.includes(`/_fabric/run/${made.id}`), "change page links to fullscreen runner");

  // Fullscreen runner, per-fork /_fabric, and fork deploy page.
  const runRes = await get(`/_fabric/run/${made.id}`);
  assert.equal(runRes.status, 200);
  assert.equal(runRes.headers.get("link"), `</_fabric/forks/${made.id}/_fabric>; rel="fabric"`);
  const runHtml = await runRes.text();
  assert.ok(runHtml.includes("/_fabric/browser/run.js"));
  assert.ok(runHtml.includes("allow-popups-to-escape-sandbox"));
  const forkFabJson = await (await get(`/_fabric/forks/${made.id}/_fabric`, { accept: "application/json" })).json();
  assert.equal(forkFabJson.starterKit.forkId, made.id);
  assert.equal(forkFabJson.source, `/_fabric/forks/${made.id}/_fabric/source`);
  const forkFabText = await (await get(`/_fabric/forks/${made.id}/_fabric`)).text();
  assert.match(forkFabText, /git clone /);
  const forkManifest = await (await get(forkFabJson.source)).json();
  const forkIndexRes = await get(`${forkFabJson.source}/app/index.js`);
  const forkIndexBytes = Buffer.from(await forkIndexRes.arrayBuffer());
  assert.equal(sha(forkIndexBytes).toString("hex"), forkManifest["app/index.js"]);
  assert.match(forkIndexRes.headers.get("content-type"), /text\/plain/);
  assert.equal(forkIndexRes.headers.get("x-content-type-options"), "nosniff");
  const forkDeployRes = await get(`/_fabric/fork?from=${made.id}`);
  assert.equal(forkDeployRes.status, 200);
  assert.match(forkDeployRes.headers.get("content-security-policy") ?? "", /connect-src 'self' https:\/\/api\.github\.com/);
  const forkDeployHtml = await forkDeployRes.text();
  assert.ok(forkDeployHtml.includes('id="gh-import-open"'));
  assert.ok(forkDeployHtml.includes('id="gh-repo"'));
  assert.ok(forkDeployHtml.includes('id="gh-watch"'));
  assert.ok(forkDeployHtml.includes('id="gh-setup-code"'));
  assert.ok(forkDeployHtml.includes('id="gh-setup-copy"'));
  assert.ok(forkDeployHtml.includes('windowfeatures="split,splitposition=right,splitsize=55"'));
  assert.ok(forkDeployHtml.includes(`${site}/_fabric/git/forks/${made.id}.git`));
  assert.ok((await (await get("/_fabric/browser/fork-deploy.js")).text()).includes("split,splitposition=right,splitsize=55"));
  const repoWrangler = readFileSync("wrangler.jsonc", "utf8");
  assert.doesNotMatch(repoWrangler, /"(PASSKEY_HOME|ADDRESSES)"\s*:/, "wrangler.jsonc omits PASSKEY_HOME and ADDRESSES from active vars");
  const smartRefsRes = await get("/_fabric/git/info/refs?service=git-upload-pack");
  assert.equal(smartRefsRes.status, 200);
  assert.match(smartRefsRes.headers.get("content-type") ?? "", /application\/x-git-upload-pack-advertisement/);
  assert.ok((await smartRefsRes.text()).startsWith("001e# service=git-upload-pack\n0000"));
  const forkSmartRefs = await get(`/_fabric/git/forks/${made.id}.git/info/refs?service=git-upload-pack`);
  assert.equal(forkSmartRefs.status, 200);
  assert.match(forkSmartRefs.headers.get("content-type") ?? "", /application\/x-git-upload-pack-advertisement/);
  const smartForkCloneDir = join(folder, "fork-clone-smart");
  execFileSync("git", ["clone", "-q", `${site}/_fabric/git/forks/${made.id}.git`, smartForkCloneDir]);
  execFileSync("git", ["-C", smartForkCloneDir, "fsck", "--strict"], { stdio: "pipe" });
  const clonedWrangler = readFileSync(join(smartForkCloneDir, "wrangler.jsonc"), "utf8");
  assert.doesNotMatch(clonedWrangler, /"(PASSKEY_HOME|ADDRESSES)"\s*:/, "cloned fork wrangler.jsonc omits PASSKEY_HOME and ADDRESSES");
  assert.equal((await post("/_fabric/forks", { note: "Only words" })).status, 400);
  assert.ok(!(await (await get("/_fabric/pull-requests")).json()).some(({ id }) => id === made.id), "the owner isn't asked to merge it");
  assert.ok((await (await get("/_fabric/forks")).json()).some(({ id }) => id === made.id));
  assert.match(await (await get("/_fabric/forks", { accept: "text/html" })).text(), /A blank page/);
  assert.equal((await get(`/_fabric/forks/${made.id}/`)).status, 404, "it doesn't run on the server");
  const again = await (await post(new URL(made.statusUrl).pathname, { note: "Still blank", changes: blank })).json();
  assert.equal(again.id, made.id);
  assert.equal((await owner("pull", { id: made.id, action: "merge", revision: (await pull(made.id)).revision })).status, 303);
  assert.ok((await (await get("/")).text()).includes(`Read ${site}/_fabric first`));
  const frontHtml = await (await get("/")).text();
  for (const agent of ["antigravity.google/", "chatgpt.com/", "claude.ai/new", "claude.ai/code", "gemini.google.com/app", "www.perplexity.ai/search"]) assert.ok(frontHtml.includes(`href="https://${agent}"`), agent);
  for (const proto of ["antigravity://open?prompt={q}", "codex://new?prompt={q}", "claude://claude.ai/new?q={q}", "claude-cli://open?q={q}"]) assert.ok(frontHtml.includes(`data-protocol="${proto}"`), proto);
  for (const marker of ["AGENTS.md", "npx skills add PaulKinlan/fabric-starter-kit", "/_fabric/source/live/skills/fabric/SKILL.md", "git clone ", "/_fabric/try", "/_fabric/fork", "id=\"agent-live\"", '<textarea id="want"', 'id="voice-btn"', "data-site="]) assert.ok(frontHtml.includes(marker), `homepage missing ${marker}`);
  const voicePageRes = await get("/_fabric/voice");
  assert.equal(voicePageRes.status, 200);
  assert.match(voicePageRes.headers.get("content-type"), /text\/html/);
  assert.doesNotMatch(voicePageRes.headers.get("content-security-policy") ?? "", /\bsandbox\b/);
  assert.match(voicePageRes.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  assert.ok((await voicePageRes.text()).includes("/_fabric/browser/voice.js"));
  const voiceJsRes = await get("/_fabric/browser/voice.js");
  assert.equal(voiceJsRes.status, 200);
  assert.match(voiceJsRes.headers.get("content-type"), /javascript/);
  assert.match((await get("/copy.js")).headers.get("content-type"), /javascript/);
  const appFavicon = await get("/favicon.svg");
  assert.equal(appFavicon.status, 200);
  assert.match(appFavicon.headers.get("content-type"), /image\/svg\+xml/);
  const appManifest = await get("/manifest.webmanifest");
  assert.equal(appManifest.status, 200);
  assert.match(appManifest.headers.get("content-type"), /application\/manifest\+json/);
  assert.equal((await appManifest.json()).short_name, "Fabric");
  for (const meta of ['rel="icon"', 'rel="manifest"', 'name="theme-color"', 'property="og:title"']) assert.ok(frontHtml.includes(meta), `homepage missing ${meta}`);
  const kernelFavicon = await get("/_fabric/browser/favicon.svg");
  assert.equal(kernelFavicon.status, 200);
  assert.match(kernelFavicon.headers.get("content-type"), /image\/svg\+xml/);
  assert.equal(kernelFavicon.headers.get("x-content-type-options"), "nosniff");
  assert.match(kernelFavicon.headers.get("content-security-policy"), /sandbox/);
});

const accountPost = (step, body, headers = {}) => post(`/_fabric/account/${step}`, body, { origin: site, "content-type": "application/json", ...headers });
const session = (response) => response.headers.get("set-cookie").split(";")[0];
const form = async (cookie) => {
  const html = await (await get("/", { cookie })).text();
  return /name="fabric-ticket" value="([0-9a-f]{64})"/.exec(html)?.[1]
    ?? /request\.headers\.set\("fabric-ticket",\s*"([0-9a-f]{64})"\)/.exec(html)?.[1];
};
const plant = (cookie, ticket) => post("/plant", new URLSearchParams(ticket ? { "fabric-ticket": ticket } : {}), { cookie, origin: "null" });

test("anyone can make an account, and the app hears who they are", async () => {
  await owner("undo", { id: await live() }); // Back to the garden.
  assert.equal((await post("/_fabric/account/new-options", { name: "Eve" }, { origin: "null" })).status, 403, "the app's pages can't do this");
  assert.equal((await accountPost("new-options", { name: " \u202e " })).status, 400);
  const { options, id } = await (await accountPost("new-options", { name: "Sam <b>" })).json(), made = await accountPost("new", { id, response: samKey.created(options.challenge) });
  assert.equal(made.status, 200);
  assert.match(made.headers.get("set-cookie"), /Path=\/; HttpOnly; SameSite=Lax/);
  const again = await (await accountPost("options", {})).json(), entered = await accountPost("check", { id: again.id, response: samKey.signed(again.options.challenge) });
  assert.equal(entered.status, 200);
  const sam = session(entered), front = await get("/", { cookie: sam }), page = await front.text();
  assert.match(page, /Your account, Sam &#60;b&#62;/);
  assert.match(front.headers.get("cache-control"), /private, no-store/);
  assert.ok(!page.includes(sam.split("=")[1]), "the page never holds the cookie");
  assert.doesNotMatch(await (await get("/")).text(), /fabric-ticket/);

  assert.equal((await plant(sam)).status, 303);
  assert.doesNotMatch(await (await get("/")).text(), /Planted by/, "a form from another site has no ticket, so it is nobody's");
  assert.equal((await plant("", "0".repeat(64))).status, 303);
  assert.doesNotMatch(await (await get("/")).text(), /Planted by/);
  assert.equal((await plant("", await form(sam))).status, 303);
  assert.match(await (await get("/")).text(), /Planted by Sam/);
  assert.match(await (await get("/", { cookie: sam })).text(), /Your last plant was/);
  assert.equal((await fetch(`${site}/plant`, { method: "POST", redirect: "manual", headers: { "fabric-ticket": await form(sam) } })).status, 303, "fetch() sends it as a header");
  assert.equal((await (await get("/")).text()).match(/Planted by Sam/g).length, 2);
  const upload = new FormData();
  upload.set("fabric-ticket", await form(sam));
  assert.equal((await fetch(`${site}/plant`, { method: "POST", redirect: "manual", body: upload })).status, 303);
  assert.equal((await (await get("/")).text()).match(/Planted by Sam/g).length, 3);
  assert.equal((await get("/_fabric/admin", { cookie: sam })).status, 401, "an account isn't the owner");
  account = sam;
});

test("what someone keeps stays theirs, and comes with them", async () => {
  const shared = await (await get("/_fabric/data/live")).text();
  assert.ok(!shared.includes("Sam") && !shared.includes("~people"));
  assert.equal((await get("/_fabric/account/data")).status, 401);
  const text = await (await get("/_fabric/account/data", { cookie: account })).text(), file = JSON.parse(text);
  assert.equal(file.account.name, "Sam <b>");
  assert.equal(file.shared.plants.length, 3);
  assert.ok(file.mine.last);
  assert.equal((await accountPost("import", { mine: { last: "🌵", note: { a: 1 } } }, { cookie: account })).status, 200);
  assert.match(await (await get("/", { cookie: account })).text(), /Your last plant was 🌵/);
  assert.equal((await accountPost("import", { mine: [] }, { cookie: account })).status, 400);

  const spy = `export default { async fetch(request, { store, user }) { return Response.json({ user, all: (await store.list()).map(([key]) => key), direct: await store.get("~people/x").then(() => "read", () => "refused") }); } }`;
  const sent = await offer([{ path: "app/index.js", new: spy }], "Look at people", await live());
  await owner("pull", { id: sent.id, action: "run", revision: (await pull(sent.id)).revision });
  assert.deepEqual(await (await get(`/_fabric/forks/${sent.id}/`, { cookie: account })).json(), { user: null, all: [], direct: "refused" }, "a fork doesn't hear who it is");
  await owner("pull", { id: sent.id, action: "merge", revision: (await pull(sent.id)).revision });
  const { user, all, direct } = await (await get("/", { cookie: account })).json();
  assert.equal(user.name, "Sam <b>");
  assert.ok(all.length && all.every((key) => key.startsWith("plant:")) && direct === "refused");
  await owner("undo", { id: await live() });
});

test("a visitor can pair an agent via cds-for-agents handshake and revoke it", async () => {
  const regRes = await post("/_fabric/agents/register", JSON.stringify({ name: "steve-helper" }), { "content-type": "application/json" });
  assert.equal(regRes.status, 201);
  const reg = await regRes.json();
  assert.match(reg.agentId, UUID_RE);
  assert.equal(reg.verifyUrl, `${site}/_fabric/account?claim=${reg.agentId}`);

  // Confirming before human approval fails closed.
  const early = await post("/_fabric/agents/confirm", JSON.stringify({ agentId: reg.agentId, code: "CONF-000000" }), { "content-type": "application/json" });
  assert.equal(early.status, 403);

  // Human approves from signed-in /_fabric/account page.
  const approveRes = await accountPost("agent-approve", { claimId: reg.agentId }, { cookie: account });
  assert.equal(approveRes.status, 200);
  const approved = await approveRes.json();
  assert.match(approved.code, /^CONF-[0-9A-F]{6}$/);

  // Wrong code fails; exact CONF-XXXXXX succeeds and mints fsk_agent_ token.
  const badConfirm = await post("/_fabric/agents/confirm", JSON.stringify({ agentId: reg.agentId, code: "CONF-FFFFFF" }), { "content-type": "application/json" });
  if (approved.code !== "CONF-FFFFFF") assert.equal(badConfirm.status, 403);
  const confirmRes = await post("/_fabric/agents/confirm", JSON.stringify({ agentId: reg.agentId, code: approved.code }), { "content-type": "application/json" });
  assert.equal(confirmRes.status, 200);
  const paired = await confirmRes.json();
  assert.match(paired.token, /^fsk_agent_[0-9a-f]{64}$/);

  // whoami proves human + agent identity.
  const whoami = await (await get("/_fabric/agents/whoami", { authorization: `Bearer ${paired.token}` })).json();
  assert.equal(whoami.agentName, "steve-helper");
  assert.equal(whoami.account.name, "Sam <b>");

  // Paired agent submits a PR with verified attribution.
  const prRes = await post("/_fabric/pull-requests", JSON.stringify({ note: "Paired PR", base: await live(), changes: heading("Anyone can plant", "Verified plant") }), { authorization: `Bearer ${paired.token}`, "content-type": "application/json" });
  assert.equal(prRes.status, 201);
  const pr = await prRes.json();
  assert.match(pr.id, UUID_RE);
  assert.equal(pr.verified, true);
  const detail = await pull(pr.id);
  assert.equal(detail.verified, true);
  assert.equal(detail.agentName, "steve-helper");
  assert.match(detail.by, /Sam <b> \(via steve-helper\)/);

  // Revoking immediately invalidates the token.
  assert.equal((await accountPost("agent-revoke", { agentId: paired.agentId }, { cookie: account })).status, 200);
  assert.equal((await get("/_fabric/agents/whoami", { authorization: `Bearer ${paired.token}` })).status, 401);
});

test("human-issued one-time claim code pairs an agent straight from /_fabric/account", async () => {
  // Check account page shows Account ID + claim-code prompt generator.
  const acctHtml = await (await get("/_fabric/account", { cookie: account })).text();
  assert.match(acctHtml, /Account ID: <code>[0-9a-f-]{36}<\/code>/i);
  assert.match(acctHtml, /id="prompt-mint"/);
  assert.match(acctHtml, /<textarea id="prompt-want"/);
  assert.match(acctHtml, /id="prompt-voice-btn"/);
  assert.match(acctHtml, /id="passkey-list"/);

  // Removing the only passkey is refused; adding a second lists both and allows removing one.
  const firstPkId = /data-remove-passkey="([^"]+)"/.exec(acctHtml)?.[1];
  assert.ok(firstPkId, "passkey list renders passkey ID");
  assert.equal((await accountPost("passkey-remove", { passkeyId: firstPkId }, { cookie: account })).status, 409);
  const backupKey = makePasskey();
  const addOpts = await (await accountPost("new-options", { label: "Backup YubiKey" }, { cookie: account })).json();
  const addRes = await (await accountPost("new", { id: addOpts.id, response: backupKey.created(addOpts.options.challenge) }, { cookie: account })).json();
  assert.equal(addRes.passkey.label, "Backup YubiKey");
  const acctHtmlTwo = await (await get("/_fabric/account", { cookie: account })).text();
  assert.ok(acctHtmlTwo.includes("Backup YubiKey"), "passkey list shows newly added label");
  assert.ok(acctHtmlTwo.includes("You have 2 passkeys."), "passkey summary updates to 2 passkeys");
  assert.equal((await accountPost("passkey-remove", { passkeyId: addRes.passkey.id }, { cookie: account })).status, 200);
  const acctHtmlAfter = await (await get("/_fabric/account", { cookie: account })).text();
  assert.ok(!acctHtmlAfter.includes("Backup YubiKey"), "removed passkey disappears from list");
  assert.ok(acctHtmlAfter.includes(firstPkId), "original passkey remains");
  assert.ok(acctHtml.includes('href="https://antigravity.google/"'), "account page includes Antigravity launcher");
  for (const proto of ["antigravity://open?prompt={q}", "codex://new?prompt={q}", "claude://claude.ai/new?q={q}", "claude-cli://open?q={q}"]) assert.ok(acctHtml.includes(`data-protocol="${proto}"`), proto);

  // Mint single-use FSK-... claim code.
  const mintRes = await accountPost("claim-code", {}, { cookie: account });
  assert.equal(mintRes.status, 200);
  const minted = await mintRes.json();
  assert.match(minted.claimCode, /^FSK-[0-9A-F]{16}$/);
  assert.match(minted.accountId, UUID_RE);

  // Check blank starter app shows user.id and name in the prompt (without leaking any secret token/code).
  const blank = ["index.js", "page.html", "style.css", "copy.txt", "favicon.svg", "manifest.webmanifest"].map((name) => ({ path: `app/${name}`, new: readFileSync(`app/${name}`, "utf8") }));
  const made = await offer(blank, "Blank page check", await live());
  await owner("pull", { id: made.id, action: "merge", revision: (await pull(made.id)).revision });
  const signedFront = await (await get("/", { cookie: account })).text();
  assert.ok(signedFront.includes(minted.accountId), "front page prompt includes signed-in user.id");
  assert.ok(signedFront.includes("Sam &#60;b&#62;"), "front page prompt includes escaped user name");
  assert.ok(signedFront.includes('id="mint-claim"'), "front page renders inline claim-code button instead of navigating away");
  assert.doesNotMatch(signedFront, /fsk_agent_[0-9a-f]{64}/, "front page must never expose bearer tokens");
  assert.doesNotMatch(signedFront, /FSK-[0-9A-F]{16}/, "front page must never expose claim codes");

  // Sandboxed homepage can mint a one-time claim code strictly via fabric-ticket (never cookie alone or foreign origin).
  const preflightClaim = await fetch(`${site}/_fabric/account/claim-code`, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "POST", "access-control-request-headers": "content-type, fabric-ticket" } });
  assert.equal(preflightClaim.status, 204);
  assert.equal(preflightClaim.headers.get("access-control-allow-origin"), "null");
  assert.equal((await post("/_fabric/account/claim-code", "{}", { origin: "null", cookie: account, "content-type": "application/json" })).status, 401);
  assert.equal((await post("/_fabric/account/claim-code", "{}", { origin: "https://evil.example", cookie: account, "content-type": "application/json" })).status, 403);
  const inlineTicket = await form(account);
  const inlineMintRes = await post("/_fabric/account/claim-code", "{}", { origin: "null", "fabric-ticket": inlineTicket, "content-type": "application/json" });
  assert.equal(inlineMintRes.status, 200);
  assert.equal(inlineMintRes.headers.get("access-control-allow-origin"), "null");
  const inlineMinted = await inlineMintRes.json();
  assert.match(inlineMinted.claimCode, /^FSK-[0-9A-F]{16}$/);
  const inlineClaimRes = await post("/_fabric/agents/claim", JSON.stringify({ claimCode: inlineMinted.claimCode, name: "inline-agent" }), { "content-type": "application/json" });
  assert.equal(inlineClaimRes.status, 200);
  const inlineClaimed = await inlineClaimRes.json();
  assert.equal((await accountPost("agent-revoke", { agentId: inlineClaimed.agentId }, { cookie: account })).status, 200);

  await owner("undo", { id: await live() });

  // Agent redeems claim code once -> receives fsk_agent_ bearer token.
  const claimRes = await post("/_fabric/agents/claim", JSON.stringify({ claimCode: minted.claimCode, name: "one-shot-agent" }), { "content-type": "application/json" });
  assert.equal(claimRes.status, 200);
  const claimed = await claimRes.json();
  assert.match(claimed.token, /^fsk_agent_[0-9a-f]{64}$/);
  assert.equal(claimed.account.id, minted.accountId);

  // Second redeem fails (single-use).
  const reuseRes = await post("/_fabric/agents/claim", JSON.stringify({ claimCode: minted.claimCode, name: "second-try" }), { "content-type": "application/json" });
  assert.equal(reuseRes.status, 404);

  // Token works on whoami & PR submission.
  const whoami = await (await get("/_fabric/agents/whoami", { authorization: `Bearer ${claimed.token}` })).json();
  assert.equal(whoami.agentName, "one-shot-agent");
  const prRes = await post("/_fabric/pull-requests", JSON.stringify({ note: "Claim-code PR", base: await live(), changes: heading("Anyone can plant", "Claim-code plant") }), { authorization: `Bearer ${claimed.token}`, "content-type": "application/json" });
  assert.equal(prRes.status, 201);
  assert.equal((await prRes.json()).verified, true);
  assert.equal((await accountPost("agent-revoke", { agentId: claimed.agentId }, { cookie: account })).status, 200);
});

test("live account activity, contributor MCP, pair page, try import, and /_fabric discovery work together", async () => {
  // /_fabric advertises contributor MCP, pair page, skill, AGENTS.md, and browser-only fallback guidance.
  const fabJson = await (await get("/_fabric", { accept: "application/json" })).json();
  assert.equal(fabJson.starterKit.mcp, "/_fabric/mcp");
  assert.equal(fabJson.starterKit.agentPair, "/_fabric/agents/pair");
  assert.equal(fabJson.starterKit.skill, "/_fabric/source/live/skills/fabric/SKILL.md");
  assert.equal(fabJson.starterKit.agentsMd, "/_fabric/source/live/AGENTS.md");
  const fabText = await (await get("/_fabric")).text();
  assert.match(fabText, /try#import/);
  assert.match(fabText, /not a read-only browser tool/i);

  // /_fabric/agents/pair renders HTML; GET /_fabric/agents/register returns 405 for non-HTML or HTML pair page for browsers.
  const pairHtml = await (await get("/_fabric/agents/pair", { accept: "text/html" })).text();
  assert.match(pairHtml, /id="pair-register"/);
  assert.match(pairHtml, /id="pair-claim"/);
  assert.equal((await get("/_fabric/agents/register", { accept: "application/json" })).status, 405);
  assert.equal((await get("/_fabric/agents/register", { accept: "text/html" })).status, 200);

  // /_fabric/try exposes Import JSON panel and Publish fork button.
  const tryHtml = await (await get("/_fabric/try")).text();
  assert.match(tryHtml, /id="import-panel"/);
  assert.match(tryHtml, /value="fork">Publish fork</);
  assert.match(tryHtml, /id="fullscreen-preview"/);

  // Sandboxed Origin: null rejects cookie-only auth on /_fabric/account/activity.
  assert.equal((await get("/_fabric/account/activity", { origin: "null", cookie: account })).status, 401);
  const preflightRes = await fetch(`${site}/_fabric/account/activity`, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "GET", "access-control-request-headers": "fabric-ticket" } });
  assert.equal(preflightRes.status, 204);
  assert.equal(preflightRes.headers.get("access-control-allow-origin"), "null");

  // Register agent with accountId -> immediately shows up in human's live activity feed.
  const me = await (await get("/_fabric/account", { cookie: account })).text();
  const accountId = /Account ID: <code>([0-9a-f-]{36})<\/code>/i.exec(me)[1];
  const reg = await (await post("/_fabric/agents/register", JSON.stringify({ name: "mcp-buddy", accountId }), { "content-type": "application/json" })).json();
  const pendingAct = await (await get("/_fabric/account/activity", { cookie: account })).json();
  assert.ok(pendingAct.pendingClaims.some((c) => c.id === reg.agentId && c.status === "pending" && c.approveUrl === `/_fabric/account?claim=${reg.agentId}`));

  // Approve and confirm pairing.
  const approved = await (await accountPost("agent-approve", { claimId: reg.agentId }, { cookie: account })).json();
  const confirmed = await (await post("/_fabric/agents/confirm", JSON.stringify({ agentId: reg.agentId, code: approved.code }), { "content-type": "application/json" })).json();
  assert.match(confirmed.token, /^fsk_agent_[0-9a-f]{64}$/);

  // Sandboxed Origin: null WITH fabric-ticket succeeds and returns activity.
  const ticket = await form(account);
  const sandboxActRes = await get("/_fabric/account/activity", { origin: "null", "fabric-ticket": ticket });
  assert.equal(sandboxActRes.status, 200);
  assert.equal(sandboxActRes.headers.get("access-control-allow-origin"), "null");
  const sandboxAct = await sandboxActRes.json();
  assert.ok(sandboxAct.agents.some((a) => a.id === confirmed.agentId && a.working === true));

  // Unauthenticated /_fabric/mcp fails closed; paired Bearer token gets scoped contributor tools (no publish/merge).
  assert.equal((await post("/_fabric/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "content-type": "application/json" })).status, 401);
  const callContrib = async (method, params = {}) => (await (await post("/_fabric/mcp", { jsonrpc: "2.0", id: 1, method, params }, { authorization: `Bearer ${confirmed.token}`, "content-type": "application/json" })).json()).result;
  const listed = (await callContrib("tools/list")).tools.map((t) => t.name);
  assert.ok(listed.includes("whoami") && listed.includes("create_fork") && !listed.includes("publish") && !listed.includes("merge_pull_request"));
  assert.equal((await callContrib("tools/call", { name: "publish", arguments: {} })).isError, true);
  const who = JSON.parse((await callContrib("tools/call", { name: "whoami" })).content[0].text);
  assert.equal(who.agentName, "mcp-buddy");
  const created = JSON.parse((await callContrib("tools/call", { name: "create_fork", arguments: { note: "MCP fork", base: await live(), changes: heading("Anyone can plant", "MCP plant") } })).content[0].text);
  assert.match(created.id, UUID_RE);
  assert.equal(created.verified, true);

  // Activity feed reflects liveVersion, the MCP fork action, and recentForks revision (updated on fork edit).
  const afterAct = await (await get("/_fabric/account/activity", { cookie: account })).json();
  assert.equal(afterAct.liveVersion, await live());
  assert.ok(afterAct.agents.some((a) => a.id === confirmed.agentId && a.lastAction === "Published a fork"));
  const mcpForkEntry = afterAct.recentForks.find((f) => f.id === created.id && f.url === `/_fabric/try#change=${created.id}`);
  assert.ok(mcpForkEntry);
  assert.match(mcpForkEntry.revision, /^[0-9a-f]{64}$/);
  await post(new URL(created.statusUrl).pathname, { note: "MCP fork v2", base: await live(), changes: heading("Anyone can plant", "MCP plant v2") }, { authorization: `Bearer ${confirmed.token}`, "content-type": "application/json" });
  const afterEditAct = await (await get("/_fabric/account/activity", { cookie: account })).json();
  const updatedEntry = afterEditAct.recentForks.find((f) => f.id === created.id);
  assert.ok(updatedEntry && updatedEntry.revision !== mcpForkEntry.revision);

  // Clean up paired agent token.
  assert.equal((await accountPost("agent-revoke", { agentId: confirmed.agentId }, { cookie: account })).status, 200);
});

test("an account can pair and use multiple agents simultaneously and revoke them independently", async () => {
  const mintA = await (await accountPost("claim-code", {}, { cookie: account })).json();
  const mintB = await (await accountPost("claim-code", {}, { cookie: account })).json();
  assert.match(mintA.claimId, UUID_RE);
  assert.match(mintB.claimId, UUID_RE);
  assert.notEqual(mintA.claimId, mintB.claimId);

  const act0 = await (await get("/_fabric/account/activity", { cookie: account })).json();
  assert.ok(act0.issuedClaims.some((c) => c.id === mintA.claimId && c.status === "human_issued"));
  assert.ok(act0.issuedClaims.some((c) => c.id === mintB.claimId && c.status === "human_issued"));

  const alpha = await (await post("/_fabric/agents/claim", JSON.stringify({ claimCode: mintA.claimCode, name: "agent-alpha" }), { "content-type": "application/json" })).json();
  const act1 = await (await get("/_fabric/account/activity", { cookie: account })).json();
  assert.ok(act1.issuedClaims.some((c) => c.id === mintA.claimId && c.status === "claimed" && c.agentName === "agent-alpha"));
  assert.ok(act1.issuedClaims.some((c) => c.id === mintB.claimId && c.status === "human_issued"));

  const beta = await (await post("/_fabric/agents/claim", JSON.stringify({ claimCode: mintB.claimCode, name: "agent-beta" }), { "content-type": "application/json" })).json();
  const act2 = await (await get("/_fabric/account/activity", { cookie: account })).json();
  assert.ok(act2.agents.some((a) => a.id === alpha.agentId && a.name === "agent-alpha"));
  assert.ok(act2.agents.some((a) => a.id === beta.agentId && a.name === "agent-beta"));

  const forkA = await (await post("/_fabric/forks", JSON.stringify({ note: "Alpha fork", base: await live(), changes: heading("Anyone can plant", "Alpha plant") }), { authorization: `Bearer ${alpha.token}`, "content-type": "application/json" })).json();
  const forkB = await (await post("/_fabric/forks", JSON.stringify({ note: "Beta fork", base: await live(), changes: heading("Anyone can plant", "Beta plant") }), { authorization: `Bearer ${beta.token}`, "content-type": "application/json" })).json();
  assert.equal((await pull(forkA.id)).agentName, "agent-alpha");
  assert.equal((await pull(forkB.id)).agentName, "agent-beta");

  // Revoking one agent leaves the other active.
  assert.equal((await accountPost("agent-revoke", { agentId: alpha.agentId }, { cookie: account })).status, 200);
  assert.equal((await get("/_fabric/agents/whoami", { authorization: `Bearer ${alpha.token}` })).status, 401);
  assert.equal((await get("/_fabric/agents/whoami", { authorization: `Bearer ${beta.token}` })).status, 200);
  assert.equal((await accountPost("agent-revoke", { agentId: beta.agentId }, { cookie: account })).status, 200);
});

test("deterministic checkSite passes against the live starter site", async () => {
  const report = await checkSite(site, { allFiles: true });
  assert.equal(report.ok, true, JSON.stringify(report.checks.filter((c) => c.level === "FAIL"), null, 2));
  assert.equal(report.failed, 0);
});

test("deleting an account takes its data and its sign-in", async () => {
  assert.match(await (await get("/_fabric/admin", { cookie })).text(), /2 people have/);
  assert.equal((await accountPost("delete", {})).status, 401);
  assert.equal((await accountPost("delete", {}, { cookie: account })).status, 200);
  assert.match(await (await get("/_fabric/admin", { cookie })).text(), /1 person has/);
  assert.equal((await get("/_fabric/account/data", { cookie: account })).status, 401);
  assert.doesNotMatch(await (await get("/")).text(), /Planted by/);
  const again = await (await accountPost("options", {})).json();
  assert.equal((await accountPost("check", { id: again.id, response: samKey.signed(again.options.challenge) })).status, 403);
});

const problems = async (place, key = agent) => JSON.parse((await tool("read_health", place ? { place } : {}, key)).text);
const beacon = (place, reports, headers = {}) => post(`/_fabric/reports/${place}`, reports, { "content-type": "text/plain", "user-agent": "Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile", ...headers });

test("every page says where to report, and a visitor can say no", async () => {
  const version = await live(), front = await get("/"), to = `${site}/_fabric/reports/app/${version}`;
  assert.equal(front.headers.get("reporting-endpoints"), `default="${to}"`);
  assert.equal(front.headers.get("document-policy"), "include-js-call-stacks-in-crash-reports");
  assert.match(front.headers.get("content-security-policy-report-only"), /report-uri http/);
  assert.ok((await front.text()).includes(`<script data-to="${to}">`));
  const kernel = await get("/_fabric/changes");
  assert.match(kernel.headers.get("content-security-policy"), /report-uri http.*\/kernel\/\d+$/);
  assert.match(await kernel.text(), /report\.js" data-to=/);
  const choice = await post("/_fabric/reports/choice", "reports=off", { origin: site });
  assert.equal(choice.status, 303);
  assert.equal((await post("/_fabric/reports/choice", "reports=off", { origin: "https://evil.example" })).status, 403);
  for (const no of [{ "sec-gpc": "1" }, { cookie: choice.headers.get("set-cookie").split(";")[0] }]) for (const path of ["/", "/_fabric/changes"]) {
    const quiet = await get(path, no);
    assert.equal(quiet.headers.get("reporting-endpoints"), null);
    assert.doesNotMatch(await quiet.text(), /data-to=/);
  }
  assert.match(await (await get("/_fabric/reports")).text(), /Report nothing from this browser/);
});

test("reports become groups that the owner and their agents see", async () => {
  const version = await live(), at = `app/${version}`, error = (n) => ({ type: "error", url: `${site}/bed?name=Sam`, body: { message: `Row ${n} of <b>sam@example.com</b>`, stack: `Error\n at f (${site}/page.js?k=1:3:${n})` } });
  assert.equal((await beacon(at, [error(1), { type: "speed", body: { LCP: 1200, CLS: 0.02 } }])).status, 204);
  assert.equal((await beacon(at, [error(2)])).status, 204);
  assert.equal((await beacon(at, [{ type: "crash", url: `${site}/`, body: { reason: "oom" } }], { "content-type": "application/reports+json" })).status, 204);
  const died = (visit) => ({ type: "tab-died", url: `${site}/bed`, body: { visit, message: `Died ${visit}` } });
  await beacon(at, [{ type: "speed", body: { visit: "closed-well" } }]);
  assert.equal((await beacon(at, [died("closed-well"), died("crashed")])).status, 204);
  assert.equal((await fetch(`${site}/_fabric/reports/${at}`, { method: "OPTIONS", headers: { origin: "null", "access-control-request-method": "POST", "access-control-request-headers": "content-type" } })).headers.get("access-control-allow-origin"), "*");
  assert.equal((await beacon(at, [error(3)], { "sec-gpc": "1" })).status, 204);
  assert.equal((await beacon("app/9999", [error(1)])).status, 404);
  assert.equal((await beacon("fork-9999/0", [error(1)])).status, 404);
  assert.equal((await beacon(at, "{")).status, 400);
  assert.equal((await beacon(at, "x".repeat(70_000))).status, 413);
  const { problems: list, speed } = await problems("app"), found = list.find(({ type }) => type === "error");
  assert.deepEqual([found.count, found.message, found.page, found.browser, found.lastVersion], [2, "Row 2 of <b><email></b>", "/bed", "Chrome 159 on Android", version]);
  assert.ok(!JSON.stringify(list).includes("Sam") && !found.stack.includes("k=1"));
  assert.ok(list.some(({ message }) => message === "The tab crashed: oom"));
  assert.deepEqual(list.filter(({ type }) => type === "tab-died").map(({ message }) => message), ["Died crashed"], "a reload isn't a crash");
  assert.ok(speed.some(({ metric, p75 }) => metric === "LCP" && Math.abs(p75 - 1200) < 60) && speed.some(({ metric }) => metric === "server"));
  const page = await (await get("/_fabric/admin", { cookie })).text();
  assert.ok(page.includes("Row 2 of &#60;b&#62;") && page.includes("Largest content"));
  assert.equal((await owner("problem-clear", { key: found.key })).status, 303);
  assert.ok(!(await problems("app")).problems.some(({ key }) => key === found.key));
});

test("what a fork's server code logs and how it fails reach its author and the owner", async () => {
  const code = `export default { fetch(request) { if (request.url.includes("/bad")) { console.error("About to fail", new Error("inner")); throw new TypeError("No such bed 12"); } return new Response("<head></head>ok", { headers: { "content-type": "text/html", "reporting-endpoints": 'default="https://evil.example/"', "fabric-said": "x" } }); } }`;
  const { id, statusUrl } = await offer([{ path: "app/index.js", new: code }], "Fails", await live());
  await owner("pull", { id, action: "run", revision: (await pull(id)).revision });
  const good = await get(`/_fabric/forks/${id}/`);
  assert.equal(good.headers.get("reporting-endpoints"), `default="${site}/_fabric/reports/fork-${id}/0"`);
  assert.equal(good.headers.get("fabric-said"), null);
  assert.match(good.headers.get("content-security-policy"), new RegExp(`connect-src [^;]*/_fabric/reports/fork-${id}/0 `));
  const bad = await get(`/_fabric/forks/${id}/bad?token=secret`);
  assert.equal(bad.status, 500);
  assert.doesNotMatch(await bad.text(), /No such bed/, "visitors don't see the error");
  const { starterKit } = await (await fetch(statusUrl)).json(), list = starterKit.reports.problems;
  const failed = list.find(({ type }) => type === "server-error"), logged = list.find(({ type }) => type === "server-log");
  assert.equal(failed.message, "TypeError: No such bed 12");
  assert.match(failed.stack, /index\.js/);
  assert.equal(failed.page, "GET /bad");
  assert.equal(logged.message, "About to fail Error: inner");
  assert.ok(list.every(({ place }) => place === `fork-${id}`) && !JSON.stringify(list).includes("secret"));
  assert.match(await (await get("/_fabric/admin", { cookie })).text(), /No such bed 12/);
});

test("one sender can't flood the reports", async () => {
  const sent = await Promise.all(Array.from({ length: 40 }, () => beacon(`app/1`, [{ type: "error", body: { message: "again" } }])));
  assert.ok(sent.some(({ status }) => status === 429));
  assert.equal((await get("/")).status, 200);
});

test("a new key comes with buttons to copy it", async () => {
  const page = await (await owner("agent", { name: "Second <i>" })).text();
  assert.match(page, /value="fabric_[\w-]+" readonly/);
  assert.match(page, /data-copy="key" class="main">Copy key/);
  assert.ok(page.includes("Second &#60;i&#62;"));
});

test("a key that was taken back and a session that ended don't work", async () => {
  const html = await (await get("/_fabric/admin", { cookie })).text();
  const id = /action="\/_fabric\/admin\/agent-remove"[^>]*>[\s\S]*?name="id" value="([0-9a-f-]{36})"/.exec(html)[1];
  await owner("agent-remove", { id });
  assert.equal((await post("/_fabric/admin/mcp", { id: 1 }, { authorization: `Bearer ${agent}`, "content-type": "application/json" })).status, 401);
  await owner("sign-out", {});
  assert.equal((await get("/_fabric/admin", { cookie })).status, 401);
});

test("REQUIRE_ACCOUNT_TO_PUBLISH defaults to yes and gates anonymous forks/PRs while keeping reads and inbox open", async () => {
  const gatedPort = 25_000 + Math.floor(Math.random() * 15_000);
  const gatedSite = `http://localhost:${gatedPort}`;
  const gatedDir = mkdtempSync(join(tmpdir(), "fabric-gated-"));
  const proc = spawn("npx", ["wrangler", "dev", "--port", String(gatedPort), "--persist-to", gatedDir, "--var", `SETUP_CODE:${code}`, "--show-interactive-dev-session=false"], { detached: true, stdio: "ignore", env: { ...process.env, APP_FOLDER: "examples/garden" } });
  try {
    let up = false;
    for (let i = 0; i < 60; i++) {
      if (await fetch(`${gatedSite}/_fabric`).then((r) => r.ok, () => false)) { up = true; break; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(up, "gated wrangler dev started");
    const info = await (await fetch(`${gatedSite}/_fabric`, { headers: { accept: "application/json" } })).json();
    assert.equal(info.starterKit.requireAccountToPublish, true);
    const anonFork = await fetch(`${gatedSite}/_fabric/forks`, { method: "POST", body: JSON.stringify({ note: "x", changes: heading("A", "B") }) });
    assert.equal(anonFork.status, 401);
    const errBody = await anonFork.json();
    assert.equal(errBody.accountUrl, `${gatedSite}/_fabric/account`);
    assert.equal(errBody.agentRegisterUrl, `${gatedSite}/_fabric/agents/register`);
    const anonPr = await fetch(`${gatedSite}/_fabric/pull-requests`, { method: "POST", body: JSON.stringify({ note: "x" }) });
    assert.equal(anonPr.status, 401);
    const inboxRes = await fetch(`${gatedSite}/_fabric/inbox`, { method: "POST", body: "Anonymous question" });
    assert.equal(inboxRes.status, 202);
  } finally {
    process.kill(-proc.pid);
  }
});
