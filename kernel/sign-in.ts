// Who the owner is. There are two ways, and the first that is set up wins:
//
// 1. Cloudflare Access, with ACCESS_TEAM_DOMAIN and ACCESS_AUD. One sign-in and one agent key for many sites. See access.ts.
// 2. A passkey on this site. SETUP_CODE lets the owner make the first one, so that nobody else can be quicker. A code works once.
//    Setting a new one lets an owner who lost their passkey make another. Agents get a key each, which the owner can take back.
//
// This is only asked about addresses under /_fabric/admin, and the session cookie is only sent there.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { passkeysFor, random, startAccountSession, toBytes, toText } from "./accounts.ts";
import { identify, isAccessConfigured } from "./access.ts";
import { readBody, Refused, senderOf, sha256 } from "./core.ts";
import type { Env, Kernel } from "./store.ts";

export type Who = { role: "owner" | "agent"; name: string };
type Store = DurableObjectStub<Kernel>;
interface Passkey { id: string; publicKey: string; counter: number }
interface Owner { name: string; userId: string; passkeys: Passkey[] }
interface AgentKey { id: string; name: string; hash: string; at: number }

const COOKIE = "fabric_session", WEEK = 7 * 86_400_000, MINUTES = 5 * 60_000;
const get = async <T>(store: Store, key: string) => JSON.parse((await store.getSetting(key)) ?? "null") as T | null;
const take = async <T>(store: Store, key: string) => JSON.parse((await store.takeSetting(key)) ?? "null") as T | null;
const put = (store: Store, key: string, value: unknown) => store.putSetting(key, JSON.stringify(value));

const cookieOf = (request: Request) => request.headers.get("cookie")?.split(/;\s*/).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

export const signInMode = (env: Env): "access" | "passkey" => (isAccessConfigured(env) ? "access" : "passkey");

export async function whoIs(request: Request, env: Env, store: Store): Promise<Who | null> {
  if (signInMode(env) === "access") {
    const found = await identify(request, env);
    return found && { role: found.role === "owner" ? "owner" : "agent", name: found.role === "owner" ? "The owner" : "The owner's agent" };
  }
  const key = /^Bearer (\S{20,200})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (key) {
    const hash = await sha256(key), found = ((await get<AgentKey[]>(store, "agents")) ?? []).find((agent) => agent.hash === hash);
    return found ? { role: "agent", name: found.name } : null;
  }
  const cookie = cookieOf(request);
  if (!cookie) return null;
  const session = await get<{ name: string; until: number }>(store, `session:${await sha256(cookie)}`);
  return session && session.until > Date.now() ? { role: "owner", name: session.name } : null;
}

export async function ownerPasskey(store: Store, credentialId: string): Promise<{ owner: { userId: string; name: string }; passkey: Passkey } | null> {
  const owner = await get<Owner>(store, "owner");
  const passkey = owner?.passkeys.find(({ id }) => id === credentialId);
  return owner && passkey ? { owner: { userId: owner.userId, name: owner.name }, passkey } : null;
}
export async function usedOwnerPasskey(store: Store, credentialId: string, counter: number): Promise<void> {
  const owner = await get<Owner>(store, "owner");
  const passkey = owner?.passkeys.find(({ id }) => id === credentialId);
  if (!owner || !passkey || counter <= passkey.counter) return;
  passkey.counter = counter;
  await put(store, "owner", owner);
}

export async function signInState(env: Env, store: Store) {
  const owner = await get<Owner>(store, "owner"), used = await get<string>(store, "used-code");
  const fresh = Boolean(env.SETUP_CODE && env.SETUP_CODE.length >= 12 && (await sha256(env.SETUP_CODE)) !== used);
  const tooShort = Boolean(!owner && env.SETUP_CODE && env.SETUP_CODE.length > 0 && env.SETUP_CODE.length < 12);
  return { hasOwner: Boolean(owner), canSetUp: fresh, tooShort };
}

// Agents' keys are shown once, and only their hashes are kept.
export async function addAgent(store: Store, name: string): Promise<string> {
  const agents = (await get<AgentKey[]>(store, "agents")) ?? [], key = `fabric_${random()}`;
  if (!name.trim() || agents.length >= 20) throw new Refused(400, "Give it a name. There can be 20 at most");
  await put(store, "agents", [...agents, { id: crypto.randomUUID(), name: name.trim().slice(0, 60), hash: await sha256(key), at: Date.now() }]);
  return key;
}
export async function listAgents(store: Store) { return ((await get<AgentKey[]>(store, "agents")) ?? []).map(({ id, name, at }) => ({ id, name, at })); }
export async function removeAgent(store: Store, id: string) {
  await put(store, "agents", ((await get<AgentKey[]>(store, "agents")) ?? []).filter((agent) => agent.id !== id));
}

const sessionCookie = (value: string, url: URL, seconds: number) => `${COOKIE}=${value}; Path=/_fabric/admin; HttpOnly; SameSite=Strict; Max-Age=${seconds}${url.protocol === "https:" ? "; Secure" : ""}`;
// Ends the session here too, so that a copy of the cookie is no use.
export async function signOut(request: Request, store: Store): Promise<string> {
  const cookie = cookieOf(request);
  if (cookie) await store.takeSetting(`session:${await sha256(cookie)}`);
  return sessionCookie("", new URL(request.url), 0);
}

// POST /_fabric/admin/sign-in/<step>, all JSON. The caller has checked that they come from this site.
export async function signInStep(step: string, request: Request, env: Env, store: Store): Promise<Response> {
  if (signInMode(env) !== "passkey") throw new Refused(404, "This site signs in with Cloudflare Access");
  if (!(await store.tryLimit("sign-in", senderOf(request.headers.get("cf-connecting-ip")), 40, 1000))) throw new Refused(429, "Too many tries. Wait a day");
  const url = new URL(request.url), { rpID } = passkeysFor(url, env), body = JSON.parse(await readBody(request, 20_000));
  const remember = async (value: object) => {
    const id = random();
    await put(store, `challenge:${id}`, { ...value, until: Date.now() + MINUTES });
    return id;
  };
  const recall = async <T>(id: unknown) => {
    const kept = await take<T & { until: number }>(store, `challenge:${String(id)}`);
    if (!kept || kept.until < Date.now()) throw new Refused(400, "That took too long. Start again");
    return kept;
  };
  const start = async (owner: { userId: string; name: string }) => {
    const secret = random();
    await put(store, `session:${await sha256(secret)}`, { name: owner.name, until: Date.now() + WEEK });
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", sessionCookie(secret, url, WEEK / 1000));
    headers.append("set-cookie", await startAccountSession(owner.userId, url, store));
    return Response.json({ ok: true }, { headers });
  };
  const needCode = async (given: unknown) => {
    if (!(await signInState(env, store)).canSetUp || (await sha256(String(given))) !== (await sha256(env.SETUP_CODE!))) throw new Refused(403, "That setup code doesn't work here");
  };

  if (step === "new-options") {
    await needCode(body.code);
    const owner = await get<Owner>(store, "owner"), name = owner?.name ?? String(body.name ?? "").trim().slice(0, 40);
    if (!name) throw new Refused(400, "Choose a name");
    const userId = owner?.userId ?? crypto.randomUUID();
    const options = await generateRegistrationOptions({ rpName: url.host, rpID, userName: name, userID: new TextEncoder().encode(userId), attestationType: "none", authenticatorSelection: { residentKey: "required", userVerification: "preferred" } });
    return Response.json({ options, id: await remember({ challenge: options.challenge, name, userId }) });
  }
  if (step === "new") {
    await needCode(body.code);
    const kept = await recall<{ challenge: string; name: string; userId: string }>(body.id);
    const { verified, registrationInfo } = await verifyRegistrationResponse({ response: body.response, expectedChallenge: kept.challenge, expectedOrigin: url.origin, expectedRPID: rpID, requireUserVerification: false }).catch(() => { throw new Refused(400, "That passkey didn't check out"); });
    if (!verified || !registrationInfo) throw new Refused(400, "That passkey didn't check out");
    const { credential } = registrationInfo, owner = (await get<Owner>(store, "owner")) ?? { name: kept.name, userId: kept.userId, passkeys: [] };
    const newKey = { id: credential.id, publicKey: toText(credential.publicKey), counter: credential.counter };
    await put(store, "used-code", await sha256(env.SETUP_CODE!));
    await put(store, "owner", { ...owner, passkeys: [...owner.passkeys, newKey] });
    await store.ensureOwnerAccount({ id: owner.userId, name: owner.name }, newKey);
    return start(owner);
  }
  if (step === "options") {
    const options = await generateAuthenticationOptions({ rpID, allowCredentials: [], userVerification: "preferred" });
    return Response.json({ options, id: await remember({ challenge: options.challenge }) });
  }
  if (step === "check") {
    const kept = await recall<{ challenge: string }>(body.id), owner = await get<Owner>(store, "owner"), passkey = owner?.passkeys.find(({ id }) => id === body.response?.id);
    if (!owner || !passkey) throw new Refused(403, "This site doesn't know that passkey");
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({ response: body.response, expectedChallenge: kept.challenge, expectedOrigin: url.origin, expectedRPID: rpID, requireUserVerification: false, credential: { id: passkey.id, publicKey: toBytes(passkey.publicKey), counter: passkey.counter } }).catch(() => { throw new Refused(403, "That passkey didn't check out"); });
    if (!verified) throw new Refused(403, "That passkey didn't check out");
    passkey.counter = authenticationInfo.newCounter;
    await put(store, "owner", owner);
    await store.ensureOwnerAccount({ id: owner.userId, name: owner.name }, passkey);
    return start(owner);
  }
  throw new Refused(404, "Not found");
}
