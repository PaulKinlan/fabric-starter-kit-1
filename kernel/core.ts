// Functions with no storage and no network: hashes, paths, changes, merges and Git objects. The tests run these directly.

export type Files = Record<string, string>; // path -> SHA-256 of the text
export interface Change { path: string; old?: string | null; new: string | null }

export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
export const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

export const isPath = (path: unknown): path is string =>
  typeof path === "string" && path.length <= 200 && /^[\w.-]+(\/[\w.-]+)*$/.test(path) && !path.split("/").some((part) => part === "." || part === ".." || part === ".git" || part === "__proto__");

// The app owns this folder and can change it while it runs. Everything else only changes with a deploy.
export const APP = "app/";
export const inApp = (path: string) => path.startsWith(APP);

export function readChanges(value: unknown): Change[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new Refused(400, "`changes` is a list of 1 to 100 changes");
  return value.map((change) => {
    const { path, old = null, new: text } = (change ?? {}) as Record<string, unknown>;
    if (!isPath(path)) throw new Refused(400, "Each change needs a `path` such as app/index.js");
    if (!(old === null || typeof old === "string") || !(text === null || typeof text === "string")) throw new Refused(400, `${path}: \`old\` and \`new\` are text, and \`new\` can be null`);
    return { path, old: old as string | null, new: text as string | null };
  });
}

// `texts` has the text of each file that is changed. The result has the new text, or null where a file goes.
export function applyChanges(changes: Change[], texts: Map<string, string>): Map<string, string | null> {
  const after = new Map<string, string | null>(texts);
  const touched = new Set<string>();
  for (const { path, old, new: text } of changes) {
    touched.add(path);
    if (text === null) {
      if (after.get(path) == null) throw new Refused(409, `${path} doesn't exist`);
      after.set(path, null);
    } else if (old == null) after.set(path, text);
    else {
      const parts = old ? (after.get(path) ?? "").split(old) : [];
      if (parts.length !== 2) throw new Refused(409, `${path}: \`old\` is in the file ${Math.max(0, parts.length - 1)} times, and has to be there once`);
      after.set(path, parts.join(text));
    }
  }
  return new Map([...after].filter(([path]) => touched.has(path)));
}

interface Edit { from: number; to: number; lines: string[] }

// The edits that turn lines `a` into lines `b`.
export function edits(a: string[], b: string[]): Edit[] {
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end), y = b.slice(start, b.length - end);
  if (!x.length && !y.length) return [];
  if (x.length * y.length > 2e6) return [{ from: start, to: a.length - end, lines: y }]; // Too big to compare line by line.
  const width = y.length + 1, common = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
    common[i * width + j] = x[i] === y[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  const found: Edit[] = [];
  let current: Edit | null = null;
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; current = null; continue; }
    if (!current) found.push(current = { from: start + i, to: start + i, lines: [] });
    if (i < x.length && (j === y.length || common[(i + 1) * width + j] >= common[i * width + j + 1])) { i++; current.to++; } else current.lines.push(y[j++]);
  }
  return found;
}

// Both sides started from `base`. Null means that they changed the same place in different ways.
export function mergeText(base: string, ours: string, theirs: string): string | null {
  if (ours === theirs || theirs === base) return ours;
  if (ours === base) return theirs;
  const lines = base.split("\n"), mine = edits(lines, ours.split("\n")), all = [...mine];
  for (const edit of edits(lines, theirs.split("\n"))) {
    const near = mine.filter((other) => other.from <= edit.to && edit.from <= other.to);
    if (near.some((other) => JSON.stringify(other) !== JSON.stringify(edit))) return null;
    if (!near.length) all.push(edit);
  }
  for (const { from, to, lines: added } of all.sort((a, b) => b.from - a.from)) lines.splice(from, to - from, ...added);
  return lines.join("\n");
}

// Characters that hide, or turn the text around them, spelled out so that a reviewer sees them.
export const visible = (text: string) => text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

export function diffText(before: string | null, after: string | null): string {
  const a = before === null ? [] : before.split("\n"), b = after === null ? [] : after.split("\n");
  return edits(a, b).flatMap(({ from, to, lines }) => [
    `@@ line ${from + 1} @@`,
    ...a.slice(Math.max(0, from - 2), from).map((line) => `  ${visible(line)}`),
    ...a.slice(from, to).map((line) => `- ${visible(line)}`),
    ...lines.map((line) => `+ ${visible(line)}`),
    ...a.slice(to, to + 2).map((line) => `  ${visible(line)}`),
  ]).join("\n");
}

// Git objects, so that a version is also a commit and `git clone` works. Git names an object by the SHA-1 of its header and body,
// and reads it compressed with zlib, which CompressionStream calls "deflate".
export interface GitObject { id: string; bytes: Uint8Array }

export async function gitObject(type: "blob" | "tree" | "commit", body: Uint8Array): Promise<GitObject> {
  const header = encoder.encode(`${type} ${body.length}\0`), raw = new Uint8Array(header.length + body.length);
  raw.set(header);
  raw.set(body, header.length);
  const id = hex(await crypto.subtle.digest("SHA-1", raw));
  const packed = new Response(raw).body!.pipeThrough(new CompressionStream("deflate"));
  return { id, bytes: new Uint8Array(await new Response(packed).arrayBuffer()) };
}

// `blobs` is path -> Git's name for that file. Gives every folder as a tree, the root last.
export async function gitTrees(blobs: Record<string, string>): Promise<GitObject[]> {
  const made: GitObject[] = [];
  const folder = async (prefix: string): Promise<string> => {
    const entries = new Map<string, { mode: string; id: string }>();
    for (const path of Object.keys(blobs)) {
      if (!path.startsWith(prefix)) continue;
      const [name, ...rest] = path.slice(prefix.length).split("/");
      if (!rest.length) entries.set(name, { mode: "100644", id: blobs[path] });
      else if (!entries.has(name)) entries.set(name, { mode: "40000", id: await folder(`${prefix}${name}/`) });
    }
    // Git sorts a folder as if its name ended in a slash.
    const key = ([name, { mode }]: [string, { mode: string }]) => (mode === "40000" ? `${name}/` : name);
    const sorted = [...entries].sort((a, b) => (key(a) < key(b) ? -1 : 1));
    const parts = sorted.flatMap(([name, { mode, id }]) => [encoder.encode(`${mode} ${name}\0`), Uint8Array.from(id.match(/../g)!, (byte) => parseInt(byte, 16))]);
    const body = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
    let at = 0;
    for (const part of parts) { body.set(part, at); at += part.length; }
    const tree = await gitObject("tree", body);
    made.push(tree);
    return tree.id;
  };
  await folder("");
  return made;
}

export function gitCommit(about: { tree: string; parent: string | null; by: string; note: string; at: number }): Promise<GitObject> {
  const by = about.by.replace(/[<>\n\0]/g, "").trim() || "someone", who = `${by} <fabric@localhost> ${Math.floor(about.at / 1000)} +0000`;
  return gitObject("commit", encoder.encode(`tree ${about.tree}\n${about.parent ? `parent ${about.parent}\n` : ""}author ${who}\ncommitter ${who}\n\n${about.note}\n`));
}

// --- Git Smart HTTP (pkt-line + v2 packfile, read-only) ---

const decoder = new TextDecoder();
export const PKT_FLUSH = encoder.encode("0000");

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export function pktLine(data: string | Uint8Array): Uint8Array {
  const payload = typeof data === "string" ? encoder.encode(data) : data;
  const len = (4 + payload.length).toString(16).padStart(4, "0");
  return concatBytes([encoder.encode(len), payload]);
}

export function parsePktLines(bytes: Uint8Array): string[] {
  const lines: string[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (at + 4 > bytes.length) throw new Refused(400, "Malformed pkt-line header");
    const lenHex = decoder.decode(bytes.subarray(at, at + 4));
    if (!/^[0-9a-f]{4}$/i.test(lenHex)) throw new Refused(400, "Invalid pkt-line length");
    const len = parseInt(lenHex, 16);
    at += 4;
    if (len === 0 || len === 1 || len === 2) continue;
    if (len < 4 || at + len - 4 > bytes.length) throw new Refused(400, "Truncated pkt-line");
    const text = decoder.decode(bytes.subarray(at, at + len - 4)).replace(/\r?\n$/, "");
    lines.push(text);
    at += len - 4;
  }
  return lines;
}

export function smartRefsAdvertisement(refs: { id: string; name: string }[], headId: string): Uint8Array {
  const caps = "side-band-64k side-band no-progress symref=HEAD:refs/heads/main agent=fabric-starter-kit/1";
  const parts: Uint8Array[] = [
    pktLine("# service=git-upload-pack\n"),
    PKT_FLUSH,
    pktLine(`${headId} HEAD\0${caps}\n`),
    ...refs.map(({ id, name }) => pktLine(`${id} ${name}\n`)),
    PKT_FLUSH,
  ];
  return concatBytes(parts);
}

export async function inflateLooseGitObject(compressed: Uint8Array): Promise<{ type: "commit" | "tree" | "blob"; body: Uint8Array }> {
  const raw = new Uint8Array(await new Response(new Response(compressed).body!.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  const nul = raw.indexOf(0);
  if (nul === -1) throw new Error("Corrupt Git object (missing NUL header)");
  const [type] = decoder.decode(raw.subarray(0, nul)).split(" ");
  if (type !== "commit" && type !== "tree" && type !== "blob") throw new Error(`Unsupported Git object type: ${type}`);
  return { type, body: raw.subarray(nul + 1) };
}

export function parseCommitRefs(body: Uint8Array): string[] {
  const text = decoder.decode(body);
  const headerEnd = text.indexOf("\n\n");
  const header = headerEnd === -1 ? text : text.slice(0, headerEnd);
  const refs: string[] = [];
  for (const line of header.split("\n")) {
    const m = /^(?:tree|parent) ([0-9a-f]{40})$/.exec(line);
    if (m) refs.push(m[1]);
  }
  return refs;
}

export function parseTreeRefs(body: Uint8Array): string[] {
  const refs: string[] = [];
  let i = 0;
  while (i < body.length) {
    const nul = body.indexOf(0, i);
    if (nul === -1 || nul + 21 > body.length) break;
    refs.push(Array.from(body.subarray(nul + 1, nul + 21), (b) => b.toString(16).padStart(2, "0")).join(""));
    i = nul + 21;
  }
  return refs;
}

const PACK_TYPE: Record<"commit" | "tree" | "blob", number> = { commit: 1, tree: 2, blob: 3 };

function packEntryHeader(type: "commit" | "tree" | "blob", size: number): Uint8Array {
  const out: number[] = [];
  let byte = (PACK_TYPE[type] << 4) | (size & 0x0f);
  let rest = Math.floor(size / 16);
  while (rest > 0) {
    out.push(byte | 0x80);
    byte = rest & 0x7f;
    rest = Math.floor(rest / 128);
  }
  out.push(byte);
  return Uint8Array.from(out);
}

export async function buildPackfile(entries: { type: "commit" | "tree" | "blob"; body: Uint8Array }[]): Promise<Uint8Array> {
  const header = new Uint8Array(12);
  header.set(encoder.encode("PACK"), 0);
  const view = new DataView(header.buffer);
  view.setUint32(4, 2, false);
  view.setUint32(8, entries.length, false);
  const parts: Uint8Array[] = [header];
  for (const entry of entries) {
    parts.push(packEntryHeader(entry.type, entry.body.length));
    const deflated = new Uint8Array(await new Response(new Response(entry.body).body!.pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    parts.push(deflated);
  }
  const withoutTrailer = concatBytes(parts);
  const checksum = new Uint8Array(await crypto.subtle.digest("SHA-1", withoutTrailer));
  return concatBytes([withoutTrailer, checksum]);
}

export function frameSideband(pack: Uint8Array, chunkSize: number): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let at = 0; at < pack.length; at += chunkSize) {
    const slice = pack.subarray(at, Math.min(pack.length, at + chunkSize));
    const framed = new Uint8Array(1 + slice.length);
    framed[0] = 0x01;
    framed.set(slice, 1);
    parts.push(pktLine(framed));
  }
  parts.push(PKT_FLUSH);
  return concatBytes(parts);
}

// An address counts as one sender. For IPv6 that is the network, since one person has all of it.
export const senderOf = (ip: string | null) => (ip ?? "local").split(":").slice(0, 4).join(":");

export async function readBody(request: Request, most: number): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > most) throw new Refused(413, `That's more than ${Math.floor(most / 1024)} KB`);
    parts.push(part);
  }
  return new Blob(parts).text();
}
