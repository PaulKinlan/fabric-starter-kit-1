// The one Durable Object. It keeps every version of the source, the pull requests, the inbox and the owner's sign-in, and it runs the
// app's code in facets: children of this object, each with a database of its own, that can reach nothing else.
import { DurableObject } from "cloudflare:workers";
import { applyChanges, buildPackfile, diffText, gitCommit, gitObject, gitTrees, inApp, inflateLooseGitObject, isUuid, APP, mergeText, parseCommitRefs, parseTreeRefs, readChanges, Refused, sha256, type Files } from "./core.ts";
import { groupOf, p75, scrub, stepOf, type Health, type Problem, type ProblemGroup, type Reports } from "./reports.ts";
import { SOURCE } from "./source.ts";

export interface Env {
  KERNEL: DurableObjectNamespace<Kernel>;
  LOADER: WorkerLoader;
  APP_SANDBOX?: string;
  AGENTS_MAY_PUBLISH?: string;
  REQUIRE_ACCOUNT_TO_PUBLISH?: string;
  SETUP_CODE?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  PASSKEY_HOME?: string;
  ADDRESSES?: string;
  REPORTS?: string;
}

export interface User { id: string; name: string }
export interface AccountPasskey { id: string; account: string; publicKey: string; counter: number }
export interface AccountPasskeyInfo { id: string; label: string; at: number | null; lastUsed: number | null }

export interface Actor { accountId: string; accountName: string; agentName?: string | null }
export interface Version { id: number; note: string; by: string; at: number; commit_id: string }
export interface Pull {
  id: string; kind: "pull" | "fork"; base: number; note: string; status: "open" | "merged" | "accepted" | "closed"; answer: string | null; version: number | null;
  by: string; at: number; words: boolean; revision: string | null; running: boolean; deployOnly: string[];
  accountId: string | null; agentName: string | null; verified: boolean;
}
type PullRow = Omit<Pull, "id" | "words" | "running" | "deployOnly" | "accountId" | "agentName" | "verified"> & {
  id: number; public_id: string; files: string | null; allowed: string | null; seeded: number; token: string;
  account_id: string | null; agent_name: string | null; verified: number; commit_id: string | null;
};
export interface Message { by: string; body: string; at: number; account_id?: string | null; agent_name?: string | null; verified?: number }
export interface VisitorAgentClaim { id: string; name: string; scopes: string[]; account: string | null; requestedAccount?: string | null; status: string; at: number; until: number }
export interface VisitorAgentInfo { id: string; name: string; scopes: string[]; at: number; lastUsed: number | null; lastAction?: string | null; lastActionAt?: number | null }
export interface AccountActivity {
  now: number;
  liveVersion: number;
  pendingClaims: { id: string; name: string; scopes: string[]; at: number; until: number; status: string }[];
  issuedClaims: { id: string; status: string; agentName: string; at: number; until: number }[];
  agents: { id: string; name: string; scopes: string[]; at: number; lastUsed: number | null; lastAction: string | null; lastActionAt: number | null }[];
  recentForks: { id: string; revision: string | null; note: string; kind: "fork" | "pull"; at: number; agentName: string | null }[];
}
export interface ResolvedVisitorAgent { agentId: string; agentName: string; scopes: string[]; accountId: string; accountName: string }
export interface Outcome { status: number; body: string }

const schema = `
  CREATE TABLE IF NOT EXISTS files (hash TEXT PRIMARY KEY, body TEXT NOT NULL, git TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS objects (id TEXT PRIMARY KEY, bytes BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY, files TEXT NOT NULL, note TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, commit_id TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pulls (id INTEGER PRIMARY KEY AUTOINCREMENT, public_id TEXT, base INTEGER NOT NULL, files TEXT, revision TEXT, note TEXT NOT NULL, by TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', answer TEXT, version INTEGER, allowed TEXT, seeded INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'pull', account_id TEXT, agent_name TEXT, verified INTEGER NOT NULL DEFAULT 0, commit_id TEXT);
  CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, conversation TEXT NOT NULL, by TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL,
    account_id TEXT, agent_name TEXT, verified INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation, id);
  CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS account_passkeys (id TEXT PRIMARY KEY, account TEXT NOT NULL, public_key TEXT NOT NULL, counter INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '', at INTEGER, last_used INTEGER);
  CREATE TABLE IF NOT EXISTS sessions (ticket TEXT PRIMARY KEY, account TEXT NOT NULL, until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS visitor_agent_claims (id TEXT PRIMARY KEY, name TEXT NOT NULL, scopes TEXT NOT NULL, account TEXT, requested_account TEXT, code_hash TEXT, status TEXT NOT NULL DEFAULT 'pending', at INTEGER NOT NULL, until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS visitor_agents (id TEXT PRIMARY KEY, account TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, at INTEGER NOT NULL, last_used INTEGER, last_action TEXT, last_action_at INTEGER, revoked INTEGER);
  CREATE INDEX IF NOT EXISTS visitor_agents_by_account ON visitor_agents (account, revoked);
  CREATE TABLE IF NOT EXISTS tries (what TEXT NOT NULL, sender TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS tries_by_time ON tries (what, at);
  CREATE TABLE IF NOT EXISTS problems (key TEXT PRIMARY KEY, place TEXT NOT NULL, type TEXT NOT NULL, message TEXT NOT NULL, stack TEXT NOT NULL, page TEXT NOT NULL, browser TEXT NOT NULL,
    first_version INTEGER NOT NULL, last_version INTEGER NOT NULL, count INTEGER NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS problems_by_time ON problems (place, last);
  CREATE TABLE IF NOT EXISTS speed (place TEXT NOT NULL, version INTEGER NOT NULL, metric TEXT NOT NULL, day INTEGER NOT NULL, step INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (place, version, metric, day, step));`;

// What runs around the app's code. Raise the number when this changes, or running copies keep the old one.
const HARNESS = 3;
const START = `import { DurableObject } from "cloudflare:workers";
import app from "./index.js";
const PEOPLE = "~people/";
// What the app logs as an error or a warning goes with its next answer, in a header that the kernel takes off.
const said = [], words = (value) => value instanceof Error ? String(value) : typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
const keep = (type, values) => { try { if (said.length < 10) said.push({ type, message: values.map(words).join(" ").slice(0, 500), stack: String(values.find((value) => value instanceof Error)?.stack ?? "").slice(0, 2000) }); } catch {} };
for (const [name, type] of [["error", "server-log"], ["warn", "server-warning"]]) { const log = console[name]; console[name] = (...values) => { log.apply(console, values); keep(type, values); }; }
export class App extends DurableObject {
  // What people keep for themselves is under a name that the shared store refuses, so share() can't publish it by accident.
  open(key) { if (String(key).startsWith(PEOPLE)) throw new Error("That is someone's own data. Use mine"); return String(key); }
  store = {
    get: async (key) => this.ctx.storage.kv.get(this.open(key)),
    put: async (key, value) => void this.ctx.storage.kv.put(this.open(key), value),
    delete: async (key) => void this.ctx.storage.kv.delete(this.open(key)),
    list: async (prefix = "") => [...this.ctx.storage.kv.list({ prefix: this.open(prefix) })].filter(([key]) => !key.startsWith(PEOPLE)),
  };
  mine({ id }) {
    const at = PEOPLE + id + "/", kv = this.ctx.storage.kv, list = (prefix = "") => [...kv.list({ prefix: at + prefix })].map(([key, value]) => [key.slice(at.length), value]);
    return {
      get: async (key) => kv.get(at + key),
      put: async (key, value) => {
        if (String(key).length > 200 || (JSON.stringify(value) ?? "").length > 100_000) throw new Error("One entry can hold up to 100 KB");
        if (kv.get(at + key) === undefined && list().length >= 1000) throw new Error("One person can keep up to 1000 entries");
        kv.put(at + key, value);
      },
      delete: async (key) => void kv.delete(at + key),
      list: async (prefix) => list(prefix),
    };
  }
  given(user) { return { store: this.store, user, mine: user && this.mine(user) }; }
  async fetch(request) {
    const headers = new Headers(request.headers), sent = headers.get("fabric-user");
    headers.delete("fabric-user");
    let answer, failed = "";
    try {
      const given = await app.fetch(new Request(request, { headers }), this.given(sent ? JSON.parse(decodeURIComponent(sent)) : null));
      answer = new Response(given.body, given);
    } catch (error) {
      failed = String(error?.message ?? error).slice(0, 500) || "It failed";
      if (said.length > 9) said.pop();
      keep("server-error", [error]);
      answer = new Response(null, { status: 500 });
    }
    answer.headers.set("fabric-said", encodeURIComponent(JSON.stringify({ failed, said: said.splice(0) })));
    return answer;
  }
  async take(user) { return JSON.stringify({ mine: Object.fromEntries(await this.mine(user).list()), shared: await app.about?.(this.given(user)) ?? null }); }
  async bring(user, data) { const entries = Object.entries(JSON.parse(data)); for (const [key, value] of entries) await this.mine(user).put(key, value); return entries.length; }
  async forget(user) {
    await app.forget?.(this.given(user));
    for (const [key] of this.ctx.storage.kv.list({ prefix: PEOPLE + user.id + "/" })) this.ctx.storage.kv.delete(key);
  }
  async share() { return JSON.stringify(await app.share?.({ store: this.store }) ?? {}); }
  async seed(data) { await app.seed?.(JSON.parse(data), { store: this.store }); }
}`;
type AppStub = Fetcher & { share(): Promise<string>; seed(data: string): Promise<void>; take(user: User): Promise<string>; bring(user: User, data: string): Promise<number>; forget(user: User): Promise<void> };

const DAY = 86_400_000, KEEP = 30 * DAY;
const biggestFile = 500_000;

export class Kernel extends DurableObject<Env> {
  private running = new Map<string, string>(); // facet -> the code it has

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(schema);
      // Safe idempotent migrations for databases created before GUIDs and visitor-linked agents.
      const ensureCol = (table: string, name: string, def: string) => {
        if (!this.rows(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`, name).length) {
          this.rows(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
        }
      };
      ensureCol("pulls", "kind", "TEXT NOT NULL DEFAULT 'pull'");
      ensureCol("pulls", "public_id", "TEXT");
      ensureCol("pulls", "account_id", "TEXT");
      ensureCol("pulls", "agent_name", "TEXT");
      ensureCol("pulls", "verified", "INTEGER NOT NULL DEFAULT 0");
      ensureCol("pulls", "commit_id", "TEXT");
      ensureCol("messages", "account_id", "TEXT");
      ensureCol("messages", "agent_name", "TEXT");
      ensureCol("messages", "verified", "INTEGER NOT NULL DEFAULT 0");
      ensureCol("visitor_agent_claims", "requested_account", "TEXT");
      ensureCol("visitor_agents", "last_action", "TEXT");
      ensureCol("visitor_agents", "last_action_at", "INTEGER");
      ensureCol("account_passkeys", "label", "TEXT NOT NULL DEFAULT ''");
      ensureCol("account_passkeys", "at", "INTEGER");
      ensureCol("account_passkeys", "last_used", "INTEGER");
      for (const row of this.rows<{ id: number }>("SELECT id FROM pulls WHERE public_id IS NULL OR public_id = ''")) {
        this.rows("UPDATE pulls SET public_id = ? WHERE id = ?", crypto.randomUUID(), row.id);
      }
      this.rows("CREATE UNIQUE INDEX IF NOT EXISTS pulls_by_public_id ON pulls (public_id)");
      await this.takeDeploy();
    });
  }

  private rows<T>(query: string, ...args: SqlStorageValue[]): T[] { return this.ctx.storage.sql.exec(query, ...args).toArray() as T[]; }

  // A deploy brings the app until someone changes it here, and after that only the files outside app/. Nobody's published work is
  // overwritten: what is live has to be exactly the app that a deploy brought last.
  private async takeDeploy() {
    const live = this.liveOrNone(), last = live && (this.ctx.storage.kv.get<string>("deployed-app") ?? (await codeOf(this.filesOf(1))));
    const ours = !live || (await codeOf(this.filesOf(live.id))) === last;
    const files: Files = ours ? {} : Object.fromEntries(Object.entries(this.filesOf(live.id)).filter(([path]) => inApp(path)));
    for (const [path, body] of Object.entries(SOURCE)) if (ours || !inApp(path)) files[path] = await this.keep(body);
    if (ours) this.ctx.storage.kv.put("deployed-app", await codeOf(files));
    if (!live || (await revisionOf(files)) !== (await revisionOf(this.filesOf(live.id)))) await this.add(files, live?.id ?? null, live ? "Deployed" : "The first version", "deploy");
  }

  // --- Source and versions ---

  private liveOrNone() { return this.rows<Version>("SELECT id, note, by, at, commit_id FROM versions ORDER BY id DESC LIMIT 1")[0]; }
  live(): Version { return this.liveOrNone(); }
  versions(): Version[] { return this.rows("SELECT id, note, by, at, commit_id FROM versions ORDER BY id DESC LIMIT 200"); }

  private filesOf(id: number): Files {
    const [row] = this.rows<{ files: string }>("SELECT files FROM versions WHERE id = ?", id);
    if (!row) throw new Refused(404, `There is no version ${id}`);
    return JSON.parse(row.files);
  }
  private text(hash: string): string { return this.rows<{ body: string }>("SELECT body FROM files WHERE hash = ?", hash)[0].body; }

  source(id: number): Files | null { try { return this.filesOf(id); } catch { return null; } }
  file(id: number, path: string): string | null {
    const files = this.source(id);
    return files && Object.hasOwn(files, path) ? this.text(files[path]) : null;
  }

  private async keep(body: string): Promise<string> {
    if (body.length > biggestFile) throw new Refused(413, "A file can be up to 500 KB");
    const hash = await sha256(body);
    if (!this.rows("SELECT 1 FROM files WHERE hash = ?", hash).length) {
      const blob = await gitObject("blob", new TextEncoder().encode(body));
      this.rows("INSERT OR IGNORE INTO objects VALUES (?, ?)", blob.id, blob.bytes as unknown as ArrayBuffer);
      this.rows("INSERT OR IGNORE INTO files VALUES (?, ?, ?)", hash, body, blob.id);
    }
    return hash;
  }

  // The only place that makes a version. `base` is the version its author saw, so nobody overwrites what they haven't seen.
  private async add(files: Files, base: number | null, note: string, by: string): Promise<number> {
    const live = this.liveOrNone(), at = Date.now();
    const sorted: Files = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
    const blobs = Object.fromEntries(Object.entries(sorted).map(([path, hash]) => [path, this.rows<{ git: string }>("SELECT git FROM files WHERE hash = ?", hash)[0].git]));
    const trees = await gitTrees(blobs), commit = await gitCommit({ tree: trees[trees.length - 1].id, parent: live?.commit_id ?? null, by, note, at });
    // Nothing below waits, so no other version can come in between.
    if ((this.liveOrNone()?.id ?? null) !== base) throw new Refused(409, "Someone published a newer version. Look at it, then try again");
    for (const { id, bytes } of [...trees, commit]) this.rows("INSERT OR IGNORE INTO objects VALUES (?, ?)", id, bytes as unknown as ArrayBuffer);
    const id = (base ?? 0) + 1;
    this.rows("INSERT INTO versions VALUES (?, ?, ?, ?, ?, ?)", id, JSON.stringify(sorted), note, by, at, commit.id);
    this.rows("UPDATE pulls SET commit_id = NULL WHERE commit_id IS NOT NULL");
    return id;
  }

  // Changes that the running site can take: only to app/, and only code that answers.
  private async publishFiles(files: Files, base: number, note: string, by: string): Promise<number> {
    const before = this.filesOf(base), changed = differing(before, files), fixed = changed.filter((path) => !inApp(path));
    if (!changed.length) throw new Refused(409, "That changes nothing in the live version");
    if (fixed.length) throw new Refused(409, `${fixed.join(", ")} can only change with a deploy. Put the change in the repository you deploy from, then mark this as accepted`);
    await this.tryOut(files);
    return this.add(files, base, note, by);
  }

  publish(input: { base: number; changes: unknown; note: string }, by: string): Promise<Outcome> {
    return outcome(async () => {
      const files = await this.withChanges(input.base, input.changes);
      return { version: await this.publishFiles(files, input.base, line(input.note) || "Edited", by) };
    });
  }

  undo(id: number, by: string): Promise<Outcome> {
    return outcome(async () => {
      if (!(id > 1)) throw new Refused(400, "The first version can't be undone");
      const live = this.live().id, files = await this.merged(this.filesOf(id), this.filesOf(live), this.filesOf(id - 1));
      return { version: await this.publishFiles(files, live, `Undid version ${id}`, by) };
    });
  }

  private async withChanges(base: number, value: unknown): Promise<Files> {
    const changes = readChanges(value), files = { ...this.filesOf(base) };
    const texts = new Map(changes.filter(({ path }) => Object.hasOwn(files, path)).map(({ path }) => [path, this.text(files[path])]));
    for (const [path, text] of applyChanges(changes, texts)) if (text === null) delete files[path]; else files[path] = await this.keep(text);
    return files;
  }

  // Three-way: what `theirs` did to `base`, done to `ours`.
  private async merged(base: Files, ours: Files, theirs: Files): Promise<Files> {
    const files = { ...ours }, conflicts: string[] = [];
    for (const path of differing(base, theirs)) {
      const [was, mine, other] = [base, ours, theirs].map((side) => (Object.hasOwn(side, path) ? side[path] : null));
      if (mine === other) continue;
      if (mine === was) { if (other === null) delete files[path]; else files[path] = other; continue; }
      const text = was && mine && other ? mergeText(this.text(was), this.text(mine), this.text(other)) : null;
      if (text === null) conflicts.push(path); else files[path] = await this.keep(text);
    }
    if (conflicts.length) throw new Refused(409, `The live version changed the same lines of ${conflicts.join(", ")}`);
    return files;
  }

  // --- Git, read only ---

  gitRefList(): { headId: string; refs: { id: string; name: string }[] } {
    const versions = this.versions();
    const headId = versions[0].commit_id;
    const refs = [{ id: headId, name: "refs/heads/main" }, ...versions.map(({ id, commit_id }) => ({ id: commit_id, name: `refs/tags/v${id}` }))]
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    return { headId, refs };
  }
  gitRefs(): string {
    return this.gitRefList().refs.map(({ id, name }) => `${id}\t${name}`).join("\n") + "\n";
  }
  gitObject(id: string): ArrayBuffer | null {
    // This has the text of open pull requests too. Those are public already.
    return this.rows<{ bytes: ArrayBuffer }>("SELECT bytes FROM objects WHERE id = ?", id)[0]?.bytes ?? null;
  }
  async gitForkRefList(id: string): Promise<{ headId: string; refs: { id: string; name: string }[] } | null> {
    let row: PullRow;
    try { row = this.pullRow(id); } catch { return null; }
    const commitId = await this.ensurePullCommit(row);
    if (!commitId) return null;
    const versions = this.versions();
    const refs = [{ id: commitId, name: "refs/heads/main" }, ...versions.map(({ id, commit_id }) => ({ id: commit_id, name: `refs/tags/v${id}` }))]
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    return { headId: commitId, refs };
  }
  async gitPack(wants: string[], haves: string[]): Promise<{ common: string | null; pack: Uint8Array }> {
    const shaRe = /^[0-9a-f]{40}$/;
    const cleanWants = [...new Set(wants.filter((s) => shaRe.test(s)))].slice(0, 256);
    const cleanHaves = [...new Set(haves.filter((s) => shaRe.test(s)))].slice(0, 256);
    const loadObject = async (id: string) => {
      const raw = this.gitObject(id);
      if (!raw) return null;
      return inflateLooseGitObject(new Uint8Array(raw));
    };
    const walk = async (starts: string[], skip: Set<string> | null) => {
      const seen = new Set<string>();
      const out: { type: "commit" | "tree" | "blob"; body: Uint8Array }[] = [];
      const queue = [...starts];
      while (queue.length && seen.size < 5000) {
        const id = queue.pop()!;
        if (seen.has(id) || skip?.has(id)) continue;
        const obj = await loadObject(id);
        if (!obj) continue;
        seen.add(id);
        out.push(obj);
        if (obj.type === "commit") queue.push(...parseCommitRefs(obj.body));
        else if (obj.type === "tree") queue.push(...parseTreeRefs(obj.body));
      }
      return { seen, out };
    };
    let common: string | null = null;
    for (const h of cleanHaves) {
      if (this.gitObject(h)) { common = h; break; }
    }
    const exclude = cleanHaves.length ? (await walk(cleanHaves, null)).seen : null;
    const { out } = await walk(cleanWants, exclude);
    return { common, pack: await buildPackfile(out) };
  }
  private async ensurePullCommit(row: PullRow): Promise<string | null> {
    if (!row.files) return null;
    if (row.commit_id) return row.commit_id;
    const live = this.liveOrNone();
    const liveFiles = live ? this.filesOf(live.id) : {};
    const baseFiles = this.filesOf(row.base);
    const pullFiles = JSON.parse(row.files) as Files;
    // Inherit the latest live kernel/config, overlay all app/ files from the fork verbatim,
    // and carry forward any explicit non-app/ edits or deletions made against the fork's base.
    const merged: Files = Object.fromEntries(Object.entries(liveFiles).filter(([path]) => !inApp(path)));
    for (const [path, hash] of Object.entries(pullFiles)) if (inApp(path)) merged[path] = hash;
    for (const path of differing(baseFiles, pullFiles)) {
      if (inApp(path)) continue;
      if (Object.hasOwn(pullFiles, path)) merged[path] = pullFiles[path];
      else delete merged[path];
    }
    const sorted = Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : 1));
    const blobs = Object.fromEntries(sorted.map(([path, hash]) => [path, this.rows<{ git: string }>("SELECT git FROM files WHERE hash = ?", hash)[0].git]));
    const parent = live?.commit_id ?? null;
    const trees = await gitTrees(blobs);
    const commit = await gitCommit({ tree: trees[trees.length - 1].id, parent, by: row.by, note: row.note || "Fork", at: row.at });
    for (const { id, bytes } of [...trees, commit]) this.rows("INSERT OR IGNORE INTO objects VALUES (?, ?)", id, bytes as unknown as ArrayBuffer);
    this.rows("UPDATE pulls SET commit_id = ? WHERE id = ?", commit.id, row.id);
    return commit.id;
  }
  async gitForkRefs(id: string): Promise<string | null> {
    let row: PullRow;
    try { row = this.pullRow(id); } catch { return null; }
    const commitId = await this.ensurePullCommit(row);
    if (!commitId) return null;
    const versions = this.versions();
    return [`${commitId}\trefs/heads/main`, ...versions.map(({ id, commit_id }) => `${commit_id}\trefs/tags/v${id}`)].sort((a, b) => (a.slice(41) < b.slice(41) ? -1 : 1)).join("\n") + "\n";
  }

  // --- Pull requests, which are also the forks that this server can run ---

  private pullRow(id: string): PullRow {
    if (!isUuid(id)) throw new Refused(404, "There is no such pull request");
    const [row] = this.rows<PullRow>("SELECT * FROM pulls WHERE public_id = ?", id);
    if (!row) throw new Refused(404, `There is no pull request ${id}`);
    return row;
  }
  private shown({ id: _rowId, public_id, files, allowed, seeded, token, account_id, agent_name, verified, commit_id: _commitId, ...row }: PullRow): Pull {
    const theirs = files && (JSON.parse(files) as Files);
    return {
      ...row,
      id: public_id,
      words: !files,
      running: row.status === "open" && Boolean(allowed) && allowed === row.revision,
      deployOnly: theirs ? differing(this.filesOf(row.base), theirs).filter((path) => !inApp(path)) : [],
      accountId: account_id ?? null,
      agentName: agent_name ?? null,
      verified: Boolean(verified),
    };
  }

  pulls(kind: Pull["kind"] = "pull"): Pull[] { return this.rows<PullRow>("SELECT * FROM pulls WHERE kind = ? ORDER BY status = 'open' DESC, id DESC LIMIT 100", kind).map((row) => this.shown(row)); }

  pull(id: string): (Pull & { diff: Record<string, string>; app: Record<string, string> | null }) | null {
    let row: PullRow;
    try { row = this.pullRow(id); } catch { return null; }
    const before = this.filesOf(row.base), after = row.files ? (JSON.parse(row.files) as Files) : before, read = (side: Files, path: string) => (Object.hasOwn(side, path) ? this.text(side[path]) : null);
    return {
      ...this.shown(row),
      diff: Object.fromEntries(differing(before, after).map((path) => [path, diffText(read(before, path), read(after, path))])),
      app: row.files ? this.appText(after) : null,
    };
  }

  private appText(files: Files) { return Object.fromEntries(Object.keys(files).filter(inApp).map((path) => [path, this.text(files[path])])); }
  // What /_fabric/try starts from.
  async liveApp() { const { id } = this.live(); return { version: id, files: this.appText(this.filesOf(id)), data: await this.share() }; }

  // `token` belongs to whoever sent it. With one, this replaces the change they sent before, and the new code waits for the owner again.
  offer(input: { base?: number; changes?: unknown; note: string; kind?: Pull["kind"] }, by: string, sender: string, token?: string, actor?: Actor | null): Promise<Outcome> {
    return outcome(async () => {
      const mine = token ? this.rows<PullRow>("SELECT * FROM pulls WHERE token = ?", token)[0] : undefined;
      if (token && !mine) throw new Refused(404, "No such pull request");
      if (mine && mine.status !== "open") throw new Refused(409, `This pull request is ${mine.status}`);
      this.limit("pull", sender, actor ? 60 : 20, 400);
      const note = input.note.trim().slice(0, 10_000), base = Number(input.base ?? this.live().id);
      if (input.kind === "fork" && !input.changes) throw new Refused(400, "A fork needs `changes`");
      if (!note && !input.changes) throw new Refused(400, "Say what should change");
      this.filesOf(base);
      const files = input.changes ? await this.withChanges(base, input.changes) : null, revision = files && (await revisionOf(files));
      const authorLabel = actor ? (actor.agentName ? `${actor.accountName} (via ${actor.agentName})` : actor.accountName) : by;
      const isVerified = actor ? 1 : 0;
      const isOwner = !actor && by !== "someone";
      // The owner's own forks need nobody's permission. They run in the same sandbox as any other.
      const allowed = isOwner ? revision : null;
      if (mine) {
        this.rows(
          "UPDATE pulls SET base = ?, files = ?, revision = ?, note = ?, allowed = ?, by = ?, account_id = COALESCE(?, account_id), agent_name = COALESCE(?, agent_name), verified = CASE WHEN ? = 1 THEN 1 ELSE verified END, commit_id = NULL WHERE id = ?",
          base, files && JSON.stringify(files), revision, note || mine.note, allowed, authorLabel, actor?.accountId ?? null, actor?.agentName ?? null, isVerified, mine.id,
        );
        return { id: mine.public_id, token };
      }
      const publicId = crypto.randomUUID(), secret = crypto.randomUUID();
      this.rows(
        "INSERT INTO pulls (public_id, base, files, revision, note, by, allowed, token, at, kind, account_id, agent_name, verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        publicId, base, files && JSON.stringify(files), revision, note, authorLabel, allowed, secret, Date.now(), input.kind ?? "pull", actor?.accountId ?? null, actor?.agentName ?? null, isVerified,
      );
      return { id: publicId, token: secret };
    }, 201);
  }

  status(token: string): Pull | null {
    const [row] = this.rows<PullRow>("SELECT * FROM pulls WHERE token = ?", token);
    return row ? this.shown(row) : null;
  }

  // `revision` is the code the owner looked at. If its author sent something else meanwhile, nothing happens.
  decide(id: string, action: string, input: { revision?: string | null; answer?: string }, by: string): Promise<Outcome> {
    return outcome(async () => {
      const row = this.pullRow(id), answer = input.answer?.trim().slice(0, 2000) || null;
      const same = () => { if ((input.revision ?? null) !== row.revision) throw new Refused(409, "The code changed since you looked at it. Look again"); };
      if (row.status !== "open" && action !== "reopen") throw new Refused(409, `This pull request is ${row.status}`);
      if (action === "merge") {
        same();
        if (!row.files) throw new Refused(409, "This one is only words, so there is nothing to merge");
        const live = this.live().id, files = await this.merged(this.filesOf(row.base), this.filesOf(live), JSON.parse(row.files));
        const version = await this.publishFiles(files, live, `Merged #${id.slice(0, 8)}: ${line(row.note)}`, by);
        this.rows("UPDATE pulls SET status = 'merged', version = ?, answer = ?, allowed = NULL WHERE public_id = ?", version, answer, id);
        this.drop(`fork-${id}`);
        return { version };
      }
      if (action === "run") {
        same();
        if (!row.files) throw new Refused(409, "This one is only words, so there is nothing to run");
        this.rows("UPDATE pulls SET allowed = revision WHERE public_id = ?", id);
      } else if (action === "stop") this.rows("UPDATE pulls SET allowed = NULL WHERE public_id = ?", id);
      else if (action === "close" || action === "accept") {
        this.rows("UPDATE pulls SET status = ?, answer = ?, allowed = NULL, seeded = 0 WHERE public_id = ?", action === "close" ? "closed" : "accepted", answer, id);
        this.drop(`fork-${id}`);
      } else if (action === "reopen" && row.status !== "merged") this.rows("UPDATE pulls SET status = 'open', answer = NULL WHERE public_id = ?", id);
      else throw new Refused(400, "That can't be done");
      return { ok: true };
    });
  }

  // --- Running the app's code ---

  // The code gets no bindings, no secrets and no network. Its only way to keep something is its own facet's database.
  private facet(name: string, files: Files, code: string, limits: { cpuMs: number; subRequests: number }): AppStub {
    const key = `${HARNESS}-${limits.cpuMs}-${code}`;
    if (this.running.get(name) !== key) {
      if (this.running.has(name)) this.ctx.facets.abort(name, new Error("The code changed"));
      this.running.set(name, key);
    }
    return this.ctx.facets.get(name, () => {
      const modules: Record<string, string | { text: string } | { js: string }> = { "__start.js": { js: START } };
      for (const path of Object.keys(files).filter(inApp)) modules[path.slice(APP.length)] = /\.js$/.test(path) ? { js: this.text(files[path]) } : { text: this.text(files[path]) };
      const worker = this.env.LOADER.get(key, () => ({ compatibilityDate: "2026-12-01", mainModule: "__start.js", modules, env: {}, globalOutbound: null, limits }) as never);
      return { class: worker.getDurableObjectClass("App") };
    }) as unknown as AppStub;
  }
  private drop(name: string) { this.running.delete(name); this.ctx.facets.delete(name); }

  private async liveFacet() {
    const files = this.filesOf(this.live().id);
    return this.facet("live", files, await codeOf(files), { cpuMs: 100, subRequests: 10 });
  }
  async runLive(request: Request): Promise<{ response: Response; version: number }> {
    const { id } = this.live();
    return { response: await this.answered("app", id, request, async () => (await this.liveFacet()).fetch(request)), version: id };
  }

  // Counts how long the app takes, and keeps what it logged and how it failed. A failure goes on to whoever asked.
  private async answered(place: string, version: number, request: Request, work: () => Promise<Response>): Promise<Response> {
    const start = Date.now(), page = scrub(new URL(request.url).pathname, 200), problems: Problem[] = [];
    const add = (type: string, message: string, stack = "") => problems.push({ type, message: scrub(message), stack: scrub(stack, 2000), page: `${request.method} ${page}`, browser: "" });
    try {
      const { response, failed, said } = heard(await work());
      for (const { type, message, stack } of said) add(type, message, stack);
      if (failed) throw new Error(failed, { cause: "said" });
      if (response.status >= 500) add("server-error", `The app answered ${response.status}`);
      return response;
    } catch (error) {
      if (!(error instanceof Error && error.cause === "said")) add("server-error", String(error instanceof Error ? error.message : error), error instanceof Error ? error.stack : "");
      throw error;
    } finally { await this.report(place, version, { problems, speed: [["server", Date.now() - start]] }); }
  }

  // What the app says a copy may have. The app decides, so this is public.
  async share(): Promise<string> {
    try { return await (await this.liveFacet()).share(); } catch (error) { await this.failed("share", error); return "{}"; }
  }
  private failed(what: string, error: unknown) {
    console.error(what, error);
    return this.report("app", this.live().id, { problems: [{ type: "server-error", message: scrub(`${what}(): ${error instanceof Error ? error.message : error}`), stack: "", page: "", browser: "" }], speed: [] });
  }

  async runFork(id: string, request: Request): Promise<Response | null> {
    let row: PullRow;
    try { row = this.pullRow(id); } catch { return null; }
    if (!this.shown(row).running) return null;
    const files = JSON.parse(row.files!) as Files, app = this.facet(`fork-${id}`, files, await codeOf(files), { cpuMs: 50, subRequests: 5 });
    if (!row.seeded) {
      this.rows("UPDATE pulls SET seeded = 1 WHERE public_id = ?", id); // First, so that two visitors at once don't both fill it.
      await app.seed(await this.share());
    }
    return this.answered(`fork-${id}`, 0, request, () => app.fetch(request));
  }

  // New code has to answer on a copy of the public data before it goes live. The copy goes afterwards.
  private async tryOut(files: Files) {
    if (!Object.hasOwn(files, `${APP}index.js`)) throw new Refused(422, "The app needs app/index.js");
    const name = `try-${crypto.randomUUID()}`;
    try {
      const app = this.facet(name, files, await codeOf(files), { cpuMs: 50, subRequests: 5 });
      await app.seed(await this.share());
      const { response: answer, failed } = heard(await app.fetch(new Request("https://try.invalid/")));
      if (failed) throw new Error(failed);
      await answer.arrayBuffer();
      if (answer.status >= 500) throw new Error(`its front page answers ${answer.status}`);
    } catch (error) {
      throw new Refused(422, `The new code doesn't work, so the live version stays: ${error instanceof Error ? error.message : error}`);
    } finally { this.drop(name); }
  }

  // --- Inbox ---

  ask(body: string, sender: string, conversation?: string, actor?: Actor | null): Promise<Outcome> {
    return outcome(async () => {
      if (!body.trim()) throw new Refused(400, "Write something");
      if (conversation && !this.rows("SELECT 1 FROM messages WHERE conversation = ?", conversation).length) throw new Refused(404, "No such conversation");
      this.limit("inbox", sender, actor ? 60 : 20, 400);
      const id = conversation ?? crypto.randomUUID();
      const by = actor ? (actor.agentName ? `${actor.accountName} (via ${actor.agentName})` : actor.accountName) : "sender";
      this.rows(
        "INSERT INTO messages (conversation, by, body, at, account_id, agent_name, verified) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id, by, body.trim(), Date.now(), actor?.accountId ?? null, actor?.agentName ?? null, actor ? 1 : 0,
      );
      return { conversation: id };
    }, 201);
  }
  conversation(id: string): Message[] { return this.rows("SELECT by, body, at, account_id, agent_name, verified FROM messages WHERE conversation = ? ORDER BY id", id); }
  inbox(): { conversation: string; waiting: boolean; messages: Message[] }[] {
    return this.rows<{ conversation: string }>("SELECT conversation FROM messages GROUP BY conversation ORDER BY max(id) DESC LIMIT 100").map(({ conversation }) => {
      const messages = this.conversation(conversation);
      return { conversation, waiting: messages[messages.length - 1].by === "sender", messages };
    });
  }
  reply(conversation: string, body: string, by: string): Promise<Outcome> {
    return outcome(async () => {
      if (!body.trim()) throw new Refused(400, "Write something");
      if (!this.conversation(conversation).length) throw new Refused(404, "No such conversation");
      this.rows("INSERT INTO messages (conversation, by, body, at) VALUES (?, ?, ?, ?)", conversation, by, body.trim().slice(0, 10_000), Date.now());
      return { ok: true };
    });
  }

  // --- Accounts, for kernel/accounts.ts ---

  // A session is kept by its ticket, which is a hash of the cookie. So a copy of this table can't be used as a cookie.
  sessionUser(ticket: string): User | null {
    return this.rows<{ id: string; name: string }>("SELECT accounts.id, name FROM sessions JOIN accounts ON accounts.id = account WHERE ticket = ? AND until > ?", ticket, Date.now())[0] ?? null;
  }
  startSession(ticket: string, account: string, until: number) {
    this.rows("DELETE FROM sessions WHERE until < ?", Date.now());
    this.rows("INSERT INTO sessions VALUES (?, ?, ?)", ticket, account, until);
  }
  endSession(ticket: string) { this.rows("DELETE FROM sessions WHERE ticket = ?", ticket); }
  passkey(id: string): AccountPasskey | null { return this.rows<AccountPasskey>("SELECT id, account, public_key AS publicKey, counter FROM account_passkeys WHERE id = ?", id)[0] ?? null; }
  passkeysOf(account: string): string[] { return this.rows<{ id: string }>("SELECT id FROM account_passkeys WHERE account = ?", account).map(({ id }) => id); }
  passkeyListOf(account: string): AccountPasskeyInfo[] {
    return this.rows<AccountPasskeyInfo>("SELECT id, label, at, last_used AS lastUsed FROM account_passkeys WHERE account = ? ORDER BY COALESCE(at, 0) ASC, rowid ASC", account);
  }
  usedPasskey(id: string, counter: number) { this.rows("UPDATE account_passkeys SET counter = ?, last_used = ? WHERE id = ?", counter, Date.now(), id); }
  addPasskey(user: User, passkey: { id: string; publicKey: string; counter: number; label?: string }, adding: boolean): Promise<Outcome> {
    return outcome(async () => {
      if (this.passkey(passkey.id)) throw new Refused(409, "That passkey is in use already");
      const there = this.rows("SELECT 1 FROM accounts WHERE id = ?", user.id).length > 0;
      if (adding !== there) throw new Refused(409, adding ? "That account is gone" : "That account exists already");
      if (this.passkeysOf(user.id).length >= 10) throw new Refused(409, "An account can have up to 10 passkeys");
      const now = Date.now(), label = passkey.label ?? "";
      if (!adding) this.rows("INSERT INTO accounts VALUES (?, ?, ?)", user.id, user.name, now);
      this.rows("INSERT INTO account_passkeys (id, account, public_key, counter, label, at, last_used) VALUES (?, ?, ?, ?, ?, ?, NULL)", passkey.id, user.id, passkey.publicKey, passkey.counter, label, now);
      return { ok: true, passkey: { id: passkey.id, label, at: now, lastUsed: null } };
    });
  }
  removePasskey(accountId: string, passkeyId: string): Promise<Outcome> {
    return outcome(async () => {
      if (this.passkeysOf(accountId).length <= 1) throw new Refused(409, "Keep at least one passkey so you don't lock yourself out");
      const deleted = this.rows("DELETE FROM account_passkeys WHERE id = ? AND account = ? RETURNING id", passkeyId, accountId);
      if (!deleted.length) throw new Refused(404, "No such passkey");
      return { ok: true };
    });
  }
  ensureOwnerAccount(user: User, passkey: { id: string; publicKey: string; counter: number }) {
    const now = Date.now();
    this.rows("INSERT OR IGNORE INTO accounts (id, name, at) VALUES (?, ?, ?)", user.id, user.name, now);
    const existing = this.passkey(passkey.id);
    if (!existing) {
      this.rows("INSERT INTO account_passkeys (id, account, public_key, counter, label, at, last_used) VALUES (?, ?, ?, ?, ?, ?, ?)", passkey.id, user.id, passkey.publicKey, passkey.counter, "Owner passkey", now, now);
    } else if (existing.account === user.id && passkey.counter > existing.counter) {
      this.rows("UPDATE account_passkeys SET counter = ?, last_used = ? WHERE id = ?", passkey.counter, now, passkey.id);
    }
  }
  renameAccount(id: string, name: string) { this.rows("UPDATE accounts SET name = ? WHERE id = ?", name, id); }
  accounts(): (User & { at: number })[] { return this.rows("SELECT id, name, at FROM accounts ORDER BY at DESC LIMIT 200"); }
  accountCount(): number { return this.rows<{ n: number }>("SELECT count(*) AS n FROM accounts")[0].n; }

  // --- Visitor-paired contributor agents (cds-for-agents claim + confirm handshake) ---

  registerVisitorAgentClaim(name: string, scopes: string[], sender: string, requestedAccountId?: string | null): Promise<Outcome> {
    return outcome(async () => {
      this.limit("visitor-agent-claim", sender, 20, 400);
      const cleanName = name.trim().replace(/[\p{C}]/gu, "").slice(0, 48);
      if (cleanName.length < 2) throw new Refused(400, "Give the agent a name (2 to 48 characters)");
      const now = Date.now(), until = now + 15 * 60_000, id = crypto.randomUUID();
      const requested = requestedAccountId && isUuid(requestedAccountId) ? requestedAccountId : null;
      this.rows("DELETE FROM visitor_agent_claims WHERE until < ?", now);
      this.rows(
        "INSERT INTO visitor_agent_claims (id, name, scopes, account, requested_account, code_hash, status, at, until) VALUES (?, ?, ?, NULL, ?, NULL, 'pending', ?, ?)",
        id, cleanName, JSON.stringify(scopes), requested, now, until,
      );
      return { agentId: id, name: cleanName, scopes, expiresAt: until };
    }, 201);
  }
  issueHumanClaimCode(accountId: string, codeHash: string, scopes: string[]): Promise<Outcome> {
    return outcome(async () => {
      const now = Date.now(), until = now + 15 * 60_000, id = crypto.randomUUID();
      this.rows("DELETE FROM visitor_agent_claims WHERE until < ?", now);
      this.rows(
        "INSERT INTO visitor_agent_claims (id, name, scopes, account, requested_account, code_hash, status, at, until) VALUES (?, '', ?, ?, NULL, ?, 'human_issued', ?, ?)",
        id, JSON.stringify(scopes), accountId, codeHash, now, until,
      );
      return { claimId: id, expiresAt: until, scopes };
    }, 201);
  }
  redeemHumanClaimCode(codeHash: string, agentName: string, tokenHash: string, sender: string): Promise<Outcome> {
    return outcome(async () => {
      this.limit("visitor-agent-claim", sender, 30, 500);
      const cleanName = agentName.trim().replace(/[\p{C}]/gu, "").slice(0, 48);
      if (cleanName.length < 2) throw new Refused(400, "Give the agent a name (2 to 48 characters)");
      const [row] = this.rows<{ id: string; scopes: string; account: string | null; status: string; until: number }>(
        "SELECT id, scopes, account, status, until FROM visitor_agent_claims WHERE code_hash = ? AND status = 'human_issued'",
        codeHash,
      );
      if (!row || row.until < Date.now() || !row.account) throw new Refused(404, "That claim code is invalid or expired");
      const [acct] = this.rows<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE id = ?", row.account);
      if (!acct) throw new Refused(404, "That account no longer exists");
      const [{ n }] = this.rows<{ n: number }>("SELECT count(*) AS n FROM visitor_agents WHERE account = ? AND revoked IS NULL", acct.id);
      if (n >= 20) throw new Refused(400, "An account can have up to 20 active agent tokens");
      const updated = this.rows(
        "UPDATE visitor_agent_claims SET status = 'claimed', code_hash = NULL, name = ? WHERE id = ? AND status = 'human_issued' RETURNING id",
        cleanName, row.id,
      );
      if (!updated.length) throw new Refused(409, "That claim code was already used");
      const agentId = crypto.randomUUID(), now = Date.now();
      this.rows(
        "INSERT INTO visitor_agents (id, account, name, token_hash, scopes, at, last_used, last_action, last_action_at, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        agentId, acct.id, cleanName, tokenHash, row.scopes, now, now, "Paired with your account", now,
      );
      return { agentId, agentName: cleanName, scopes: JSON.parse(row.scopes), account: { id: acct.id, name: acct.name } };
    });
  }
  getVisitorAgentClaim(id: string): VisitorAgentClaim | null {
    if (!isUuid(id)) return null;
    const [row] = this.rows<{ id: string; name: string; scopes: string; account: string | null; status: string; at: number; until: number }>(
      "SELECT id, name, scopes, account, status, at, until FROM visitor_agent_claims WHERE id = ?", id,
    );
    if (!row || row.until < Date.now() || row.status !== "pending") return null;
    return { ...row, scopes: JSON.parse(row.scopes) };
  }
  approveVisitorAgentClaim(claimId: string, accountId: string, codeHash: string): Promise<Outcome> {
    return outcome(async () => {
      if (!isUuid(claimId)) throw new Refused(404, "No such agent claim");
      const [row] = this.rows<{ id: string; name: string; scopes: string; status: string; until: number }>(
        "SELECT id, name, scopes, status, until FROM visitor_agent_claims WHERE id = ?", claimId,
      );
      if (!row || row.until < Date.now()) throw new Refused(404, "That pairing link expired or does not exist");
      if (row.status !== "pending") throw new Refused(409, "That pairing request was already used");
      const until = Date.now() + 10 * 60_000;
      this.rows("UPDATE visitor_agent_claims SET account = ?, code_hash = ?, status = 'approved', until = ? WHERE id = ?", accountId, codeHash, until, claimId);
      return { agentName: row.name, scopes: JSON.parse(row.scopes), expiresAt: until };
    });
  }
  confirmVisitorAgentClaim(claimId: string, codeHash: string, tokenHash: string): Promise<Outcome> {
    return outcome(async () => {
      if (!isUuid(claimId)) throw new Refused(404, "No such agent claim");
      const [row] = this.rows<{ id: string; name: string; scopes: string; account: string | null; code_hash: string | null; status: string; until: number }>(
        "SELECT id, name, scopes, account, code_hash, status, until FROM visitor_agent_claims WHERE id = ?", claimId,
      );
      if (!row || row.until < Date.now()) throw new Refused(404, "That pairing request expired or does not exist");
      if (row.status !== "approved" || !row.account || !row.code_hash) throw new Refused(403, "Ask your human to approve the link first");
      if (row.code_hash !== codeHash) throw new Refused(403, "That confirmation code does not match");
      const [acct] = this.rows<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE id = ?", row.account);
      if (!acct) throw new Refused(404, "That account no longer exists");
      const [{ n }] = this.rows<{ n: number }>("SELECT count(*) AS n FROM visitor_agents WHERE account = ? AND revoked IS NULL", acct.id);
      if (n >= 20) throw new Refused(400, "An account can have up to 20 active agent tokens");
      const agentId = crypto.randomUUID(), now = Date.now();
      this.rows("UPDATE visitor_agent_claims SET status = 'claimed', code_hash = NULL WHERE id = ?", claimId);
      this.rows(
        "INSERT INTO visitor_agents (id, account, name, token_hash, scopes, at, last_used, last_action, last_action_at, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        agentId, acct.id, row.name, tokenHash, row.scopes, now, now, "Paired with your account", now,
      );
      return { agentId, agentName: row.name, scopes: JSON.parse(row.scopes), account: { id: acct.id, name: acct.name } };
    });
  }
  createVisitorAgentToken(accountId: string, name: string, scopes: string[], tokenHash: string): Promise<Outcome> {
    return outcome(async () => {
      const cleanName = name.trim().replace(/[\p{C}]/gu, "").slice(0, 48);
      if (cleanName.length < 2) throw new Refused(400, "Give the agent a name (2 to 48 characters)");
      const [{ n }] = this.rows<{ n: number }>("SELECT count(*) AS n FROM visitor_agents WHERE account = ? AND revoked IS NULL", accountId);
      if (n >= 20) throw new Refused(400, "An account can have up to 20 active agent tokens");
      const agentId = crypto.randomUUID();
      this.rows(
        "INSERT INTO visitor_agents (id, account, name, token_hash, scopes, at, last_used, revoked) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)",
        agentId, accountId, cleanName, tokenHash, JSON.stringify(scopes), Date.now(),
      );
      return { agentId, agentName: cleanName, scopes };
    }, 201);
  }
  listVisitorAgents(accountId: string): VisitorAgentInfo[] {
    return this.rows<{ id: string; name: string; scopes: string; at: number; last_used: number | null; last_action: string | null; last_action_at: number | null }>(
      "SELECT id, name, scopes, at, last_used, last_action, last_action_at FROM visitor_agents WHERE account = ? AND revoked IS NULL ORDER BY at DESC", accountId,
    ).map((r) => ({ id: r.id, name: r.name, scopes: JSON.parse(r.scopes), at: r.at, lastUsed: r.last_used, lastAction: r.last_action, lastActionAt: r.last_action_at }));
  }
  noteVisitorAgentActivity(agentId: string, action: string) {
    const now = Date.now();
    this.rows("UPDATE visitor_agents SET last_used = ?, last_action = ?, last_action_at = ? WHERE id = ? AND revoked IS NULL", now, action.slice(0, 120), now, agentId);
  }
  accountActivity(accountId: string): AccountActivity {
    const now = Date.now();
    this.rows("DELETE FROM visitor_agent_claims WHERE until < ?", now);
    const pendingClaims = this.rows<{ id: string; name: string; scopes: string; at: number; until: number; status: string }>(
      "SELECT id, name, scopes, at, until, status FROM visitor_agent_claims WHERE until > ? AND ((status = 'pending' AND requested_account = ?) OR (status = 'approved' AND account = ?)) ORDER BY at DESC LIMIT 10",
      now, accountId, accountId,
    ).map((c) => ({ ...c, scopes: JSON.parse(c.scopes) }));
    const issuedClaims = this.rows<{ id: string; status: string; agentName: string; at: number; until: number }>(
      "SELECT id, status, name AS agentName, at, until FROM visitor_agent_claims WHERE account = ? AND until > ? AND status IN ('human_issued', 'claimed') ORDER BY at DESC LIMIT 10",
      accountId, now,
    );
    const agents = this.rows<{ id: string; name: string; scopes: string; at: number; last_used: number | null; last_action: string | null; last_action_at: number | null }>(
      "SELECT id, name, scopes, at, last_used, last_action, last_action_at FROM visitor_agents WHERE account = ? AND revoked IS NULL ORDER BY COALESCE(last_used, at) DESC LIMIT 20",
      accountId,
    ).map((a) => ({ id: a.id, name: a.name, scopes: JSON.parse(a.scopes), at: a.at, lastUsed: a.last_used, lastAction: a.last_action, lastActionAt: a.last_action_at }));
    const recentForks = this.rows<{ id: string; revision: string | null; note: string; kind: "fork" | "pull"; at: number; agentName: string | null }>(
      "SELECT public_id AS id, revision, note, kind, at, agent_name AS agentName FROM pulls WHERE account_id = ? ORDER BY id DESC LIMIT 5",
      accountId,
    );
    const liveVersion = this.live().id;
    return { now, liveVersion, pendingClaims, issuedClaims, agents, recentForks };
  }
  revokeVisitorAgent(accountId: string, agentId: string): Promise<Outcome> {
    return outcome(async () => {
      if (!isUuid(agentId)) throw new Refused(404, "No such agent token");
      const changed = this.rows("UPDATE visitor_agents SET revoked = ? WHERE id = ? AND account = ? AND revoked IS NULL RETURNING id", Date.now(), agentId, accountId);
      if (!changed.length) throw new Refused(404, "No such active agent token");
      return { ok: true };
    });
  }
  resolveVisitorAgentByHash(tokenHash: string): ResolvedVisitorAgent | null {
    const [row] = this.rows<{ id: string; name: string; scopes: string; account_id: string; account_name: string }>(
      `SELECT va.id, va.name, va.scopes, a.id AS account_id, a.name AS account_name
       FROM visitor_agents va JOIN accounts a ON a.id = va.account
       WHERE va.token_hash = ? AND va.revoked IS NULL`, tokenHash,
    );
    if (!row) return null;
    this.rows("UPDATE visitor_agents SET last_used = ? WHERE id = ?", Date.now(), row.id);
    return { agentId: row.id, agentName: row.name, scopes: JSON.parse(row.scopes), accountId: row.account_id, accountName: row.account_name };
  }

  // Everything this site has about someone, in a form that another copy of the app can take.
  async exportAccount(user: User): Promise<string> {
    const [{ at }] = this.rows<{ at: number }>("SELECT at FROM accounts WHERE id = ?", user.id), data = JSON.parse(await (await this.liveFacet()).take(user));
    return JSON.stringify({ format: "fabric-account-1", account: { ...user, since: new Date(at).toISOString(), passkeys: this.passkeysOf(user.id).length }, ...data }, null, 1);
  }
  importMine(user: User, text: string): Promise<Outcome> {
    return outcome(async () => {
      const mine = JSON.parse(text)?.mine;
      if (!mine || typeof mine !== "object" || Array.isArray(mine)) throw new Refused(400, "That file isn't data from an account page");
      return { kept: await (await this.liveFacet()).bring(user, JSON.stringify(mine)).catch((error: Error) => { throw new Refused(413, error.message); }) };
    });
  }
  // The app forgets first. If it fails, the account stays, so that its owner can try again.
  deleteAccount(id: string): Promise<Outcome> {
    return outcome(async () => {
      const [user] = this.rows<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE id = ?", id);
      if (!user) throw new Refused(404, "There is no such account");
      try { await (await this.liveFacet()).forget(user); } catch (error) {
        await this.failed("forget", error);
        throw new Refused(500, "The app couldn't delete the data, so the account is still there. Ask the site's owner");
      }
      for (const [table, column] of [["visitor_agents", "account"], ["visitor_agent_claims", "account"], ["sessions", "account"], ["account_passkeys", "account"], ["accounts", "id"]]) this.rows(`DELETE FROM ${table} WHERE ${column} = ?`, id);
      return { ok: true };
    });
  }

  // --- Health: what went wrong, and how fast it was. See kernel/reports.ts ---

  // A place is "app", "kernel" or "fork-<guid>". Whoever sends a report names it, so it has to be there.
  private isPlace(place: string, version: number): boolean {
    const fork = /^fork-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(place);
    if (fork) return version === 0 && this.rows("SELECT 1 FROM pulls WHERE public_id = ?", fork[1]).length > 0;
    return /^(app|kernel)$/.test(place) && this.rows("SELECT 1 FROM versions WHERE id = ?", version).length > 0;
  }

  // One sender's reports, counted in memory: 30 at once, then one every two seconds. So no address is kept for this.
  private senders = new Map<string, { left: number; at: number }>();
  private mayReport(sender: string, burst: number, each: number): boolean {
    const now = Date.now(), had = this.senders.get(sender), left = Math.min(burst, (had?.left ?? burst) + (now - (had?.at ?? now)) / each);
    if (this.senders.size > 5000) this.senders.clear();
    this.senders.set(sender, { left: Math.max(left - 1, 0), at: now });
    return left >= 1;
  }
  async takeReports(place: string, version: number, reports: Reports, sender: string): Promise<number> {
    if (!this.isPlace(place, version)) return 404;
    if (!this.mayReport(sender, 30, 2000) || !this.mayReport("everyone", 600, 100)) return 429;
    if (this.closed.size > 2000) this.closed.clear();
    for (const visit of reports.closed ?? []) this.closed.add(visit);
    await this.report(place, version, { ...reports, problems: reports.problems.filter(({ visit }) => !visit || !this.closed.has(visit)) });
    return 204;
  }

  // Reports never stop what they are about, so this doesn't throw.
  async report(place: string, version: number, { problems, speed }: Reports) {
    if (this.env.REPORTS === "off") return;
    try {
      const now = Date.now(), old = now - KEEP;
      for (const problem of problems) {
        const key = await groupOf(place, problem), { type, message, stack, page, browser } = problem;
        this.rows(`INSERT INTO problems VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT (key) DO UPDATE SET message = excluded.message, stack = excluded.stack, page = excluded.page, browser = excluded.browser, last_version = max(last_version, excluded.last_version), count = count + 1, last = excluded.last`,
          key, place, type, message, stack, page, browser, version, version, now, now);
      }
      if (problems.length) {
        this.rows("DELETE FROM problems WHERE last < ?", old);
        // Each place keeps its own newest, so nobody can push out the app's problems with a fork's.
        this.rows("DELETE FROM problems WHERE place = ?1 AND key NOT IN (SELECT key FROM problems WHERE place = ?1 ORDER BY last DESC LIMIT 200)", place);
      }
      const day = Math.floor(now / DAY);
      for (const [metric, value] of speed) this.rows("INSERT INTO speed VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1", place, version, metric, day, stepOf(metric, value));
      if (speed.length && this.cleaned !== day) { this.cleaned = day; this.rows("DELETE FROM speed WHERE day < ?", Math.floor(old / DAY)); }
    } catch (error) { console.error("report", error); }
  }
  private cleaned = 0;
  private closed = new Set<string>(); // A page that closed says so seconds before the next one asks, so memory is enough.

  // Of one place, or of all.
  health(place?: string): Health {
    const only = place ? "WHERE place = ?" : "", args = place ? [place] : [], after = Date.now() - KEEP;
    const problems = this.rows<ProblemGroup>(`SELECT key, place, type, message, stack, page, browser, first_version AS firstVersion, last_version AS lastVersion, count, first, last FROM problems ${only} ORDER BY last DESC LIMIT 200`, ...args).filter(({ last }) => last > after);
    const groups = new Map<string, { place: string; version: number; metric: string; steps: { step: number; n: number }[] }>();
    for (const { step, n, ...group } of this.rows<{ place: string; version: number; metric: string; step: number; n: number }>(`SELECT place, version, metric, step, sum(n) AS n FROM speed ${only} GROUP BY place, version, metric, step`, ...args)) {
      const key = Object.values(group).join(" ");
      if (!groups.has(key)) groups.set(key, { ...group, steps: [] });
      groups.get(key)!.steps.push({ step, n });
    }
    const speed = [...groups.values()].map(({ steps, ...group }) => ({ ...group, visits: steps.reduce((sum, { n }) => sum + n, 0), p75: p75(group.metric, steps) })).sort((a, b) => b.version - a.version);
    return { problems, speed };
  }
  // It comes back if it happens again.
  clearProblem(key: string): Promise<Outcome> {
    return outcome(async () => {
      if (!this.rows("DELETE FROM problems WHERE key = ? RETURNING key", key).length) throw new Refused(404, "There is no such problem");
      return { ok: true };
    });
  }

  // --- For kernel/sign-in.ts ---

  limit(what: string, sender: string, each: number, all: number) {
    const after = Date.now() - DAY;
    this.rows("DELETE FROM tries WHERE at < ?", after);
    const [{ mine, total }] = this.rows<{ mine: number; total: number }>("SELECT count(*) FILTER (WHERE sender = ?) AS mine, count(*) AS total FROM tries WHERE what = ?", sender, what);
    if (mine >= each || total >= all) throw new Refused(429, "That's enough for today. Try again tomorrow");
    this.rows("INSERT INTO tries VALUES (?, ?, ?)", what, sender, Date.now());
  }
  tryLimit(what: string, sender: string, each: number, all: number): boolean { try { this.limit(what, sender, each, all); return true; } catch { return false; } }
  async getSetting(key: string): Promise<string | null> { return (await this.ctx.storage.get<string>(`sign-in:${key}`)) ?? null; }
  async putSetting(key: string, value: string) { await this.ctx.storage.put(`sign-in:${key}`, value); }
  // Gives a value once, for challenges.
  async takeSetting(key: string): Promise<string | null> { const value = await this.getSetting(key); await this.ctx.storage.delete(`sign-in:${key}`); return value; }
}

const differing = (a: Files, b: Files) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((path) => (Object.hasOwn(a, path) ? a[path] : null) !== (Object.hasOwn(b, path) ? b[path] : null)).sort();
const revisionOf = (files: Files) => sha256(JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))));
const codeOf = (files: Files) => revisionOf(Object.fromEntries(Object.entries(files).filter(([path]) => inApp(path))));
const line = (text: string) => (text ?? "").trim().split("\n")[0].slice(0, 120);

// Takes off the header that START puts on an answer.
function heard(answer: Response): { response: Response; failed: string; said: { type: string; message: string; stack: string }[] } {
  const response = new Response(answer.body, answer), { failed, said } = JSON.parse(decodeURIComponent(answer.headers.get("fabric-said")!));
  response.headers.delete("fabric-said");
  return { response, failed, said };
}

// An error that crosses to the Worker loses its status, so results travel as values.
async function outcome(work: () => Promise<unknown>, good = 200): Promise<Outcome> {
  try { return { status: good, body: JSON.stringify(await work()) }; } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { status: error.status, body: JSON.stringify({ error: error.message }) };
  }
}
