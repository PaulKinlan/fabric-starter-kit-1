// The kernel's own pages. They hold no script but the files in kernel/browser/, and all that others wrote is escaped.
import { METRICS, type Health, type ProblemGroup } from "./reports.ts";
import type { AccountPasskeyInfo, Message, Pull, Version, VisitorAgentClaim, VisitorAgentInfo } from "./store.ts";
import type { Who } from "./sign-in.ts";

export const PROTOCOL = "https://fabric.stevekrouse.com/protocol";
export const escape = (value: unknown) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (at: number) => `<time>${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC</time>`;

const NAV = [["/", "Back to the app", "-"], ["/_fabric/try", "Try a change"], ["/_fabric/fork", "Fork / Clone", "Fork this app"], ["/_fabric/changes", "Changes"], ["/_fabric/forks", "Forks"], ["/_fabric/account", "Your account"], ["/_fabric/admin", "Owner"]];

export function page(title: string, body: string, options: { status?: number; script?: string; connect?: string; headers?: HeadersInit } = {}): Response {
  const headers = new Headers(options.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "same-origin"); // Not no-referrer: forms would then say that they come from nowhere.
  headers.set("content-security-policy", `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'${options.connect ? ` ${options.connect}` : ""}; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`);
  return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#2f3f9e" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#131a2b" media="(prefers-color-scheme: dark)">
<title>${escape(title)}</title>
<link rel="icon" href="/_fabric/browser/favicon.svg" type="image/svg+xml">
<link rel="fabric" href="/_fabric">
<link rel="stylesheet" href="/_fabric/browser/style.css">
${options.script ? `<script type="module" src="/_fabric/browser/${options.script}"></script>` : ""}
</head>
<body>
<header><nav aria-label="This site">${NAV.map(([to, name, titles = name]) => `<a href="${to}"${titles === title ? ' aria-current="page"' : ""}>${name}</a>`).join(" ")}</nav></header>
<main>
${body}
</main>
</body>
</html>`, { status: options.status ?? 200, headers });
}

const privacy = `<ul>
<li>This site keeps your name, the public half of your passkey, and what you put into the app.</li>
<li>It has no email address for you. When you make an account or sign in, it counts tries by network address, and uses each count for one day.</li>
<li>The app learns your name and a number for you that is different on every site.</li>
<li>The site's owner can read what you keep here. So can the app's code, and the owner decides what that code is.</li>
<li>What you share with others in the app is theirs to see. The app decides what that is.</li>
<li>Its pages <a href="/_fabric/reports">report errors and speed</a>, without your name. You can turn that off.</li>
</ul>`;

const state = (pull: Pull) => (pull.status === "merged" ? `merged in version ${pull.version}` : pull.status);
const title = (note: string) => escape(note.trim().split("\n")[0].slice(0, 120) || "No note");

const shortId = (id: string) => id.slice(0, 8);
export const changesPage = (pulls: Pull[], versions: Version[]) => page("Changes", `<h1>Changes and forks</h1>
<p>Anyone can offer a change. Each one is also a fork: open it in your browser without asking anyone. If the owner agrees, it runs here with data of its own.</p>
<ul class="list">${pulls.map((pull) => `<li><a href="/_fabric/changes/${escape(pull.id)}">#${escape(shortId(pull.id))} ${title(pull.note)}</a> <span>${escape(pull.by)}${pull.verified ? " (verified)" : ""}, ${state(pull)}${pull.running ? ", running" : ""}</span></li>`).join("") || "<li>Nobody has offered a change yet.</li>"}</ul>
<h2>Versions</h2>
<p>This app keeps its own history. To take all of it with you: <code>git clone</code> this site's address.</p>
<ul class="list">${versions.map((version) => `<li>${version.id}. ${escape(version.note)} <span>${escape(version.by)}, ${when(version.at)}</span></li>`).join("")}</ul>`);

export const forksPage = (forks: Pull[]) => page("Forks", `<h1>Apps made from this one</h1>
<p>Open any fork fullscreen or fork &amp; edit its code in your browser, or run <code>git clone</code> to copy a fork or this whole site to your own server. See <a href="/_fabric/try">Try a change</a> or <a href="/_fabric/fork">Fork / Clone</a>. Strangers made these, so don't type anything private there.</p>
<ul class="cloths">${forks.filter((fork) => fork.status !== "closed").map((fork) => `<li><a href="/_fabric/run/${encodeURIComponent(fork.id)}"><canvas data-weave="${title(fork.note)}" aria-hidden="true"></canvas>${title(fork.note)}</a> <span>${when(fork.at)}, ${fork.verified ? `${escape(fork.by)} (verified), ` : ""}<a href="/_fabric/try#change=${encodeURIComponent(fork.id)}">edit</a> · <a href="/_fabric/changes/${escape(fork.id)}">code</a> · <a href="/_fabric/fork?from=${escape(fork.id)}">deploy</a></span></li>`).join("") || `<li class="none">Nobody has made one yet. <a href="/">Make the first</a>.</li>`}</ul>`, { script: "weave.js" });

const diffs = (diff: Record<string, string>) => Object.entries(diff).map(([path, text]) => `<h3><code>${escape(path)}</code></h3><pre>${text.split("\n").map((line) => `<span class="${line[0] === "+" ? "added" : line[0] === "-" ? "removed" : ""}">${escape(line)}</span>`).join("\n")}</pre>`).join("");

// On the owner page a long diff waits behind a line, so that the next request is in sight.
const code = (diff: Record<string, string>) => {
  const paths = Object.keys(diff), lines = Object.values(diff).join("\n").split("\n").length;
  return paths.length ? `<details class="code"${lines <= 30 ? " open" : ""}><summary>The code: ${paths.length === 1 ? escape(paths[0]) : `${paths.length} files`}</summary>${diffs(diff)}</details>` : "";
};
const rest = (note: string) => (note.trim().includes("\n") || note.trim().length > 120 ? `<div class="words">${escape(note.trim())}</div>` : "");

export const changePage = (pull: Pull & { diff: Record<string, string> }, origin = "") => page(`Change ${shortId(pull.id)}`, `<h1>#${escape(shortId(pull.id))} ${title(pull.note)}</h1>
<p>${state(pull)}. From ${escape(pull.by)}${pull.verified ? " (verified)" : " (unverified)"}, ${when(pull.at)}, for version ${pull.base}.</p>
${pull.answer ? `<blockquote>${escape(pull.answer)}</blockquote>` : ""}
${rest(pull.note)}
${pull.words ? "" : `<p class="actions"><a class="button main" href="/_fabric/run/${escape(pull.id)}">Run fullscreen</a> <a class="button" href="/_fabric/try#change=${encodeURIComponent(pull.id)}">Fork &amp; edit in browser</a> <a class="button quiet" href="/_fabric/fork?from=${escape(pull.id)}">Clone / Deploy</a>${pull.running ? ` <a class="button quiet" href="/_fabric/forks/${escape(pull.id)}/">Open server fork</a>` : ""}</p>
<p>Clone this fork with Git:</p><pre>git clone ${escape(origin)}/_fabric/git/forks/${escape(pull.id)}</pre>
${pull.deployOnly.length ? "<p>Part of this is outside <code>app/</code>, so it only takes effect with a deploy.</p>" : ""}`}
${diffs(pull.diff)}`);

export const reportsPage = (on: boolean, asked: boolean, off: boolean) => page("What pages report", `<h1>What pages report</h1>
${on ? `<p>Pages on this site, and forks that run on it, tell the owner when something goes wrong and how fast they were.</p>
<ul>
<li>Errors in a page, crashes, and things that the browser blocked or warned about: the words of the error, where in the code it was, and which page it was on.</li>
<li>How long the page took to load and to answer a tap.</li>
<li>The name and version of your browser, such as "Chrome 159 on Android".</li>
</ul>
<p>Your name, your account and your network address aren't kept with it. Email addresses, long numbers, and what comes after ? or # in an address are taken out. An error's own words can still hold something that you typed. All of it is deleted after 30 days without a repeat.</p>
<p>The owner and their agents can read this. Whoever made a fork can read what comes from that fork.</p>
<p>An app that runs only inside your browser, from <a href="/_fabric/forks">Forks</a>, sends nothing by itself. If it breaks, you see the words first, and choose.</p>
<h2>Your choice</h2>
${asked ? "<p>Your browser asks sites not to share data about you (Global Privacy Control), so your pages report nothing.</p>" : `<form method="post" action="/_fabric/reports/choice"><p>${off ? "This browser reports nothing." : "This browser reports."}</p><button name="reports" value="${off ? "on" : "off"}">${off ? "Report again" : "Report nothing from this browser"}</button></form>`}` : "<p>Nothing. The owner turned it off.</p>"}`);

const placeName = (place: string) => (place === "app" ? "The app" : place === "kernel" ? "The kernel's own pages" : `Fork ${place.slice("fork-".length)}`);
const KINDS: Record<string, string> = { "server-error": "failed on the server", "server-log": "logged by the server code", "server-warning": "warned by the server code", error: "error in the page", "unhandled-rejection": "failed promise in the page", "load-error": "didn't load", "csp-violation": "security policy", crash: "crash", "tab-died": "crash", deprecation: "outdated code", intervention: "stopped by the browser", "slow-frame": "slow", told: "sent by a visitor" };
const problemItem = (problem: ProblemGroup) => `<details><summary>${escape(problem.message)} <span>${escape(KINDS[problem.type] ?? problem.type)}, ${problem.count === 1 ? "once" : `${problem.count} times`}, last ${when(problem.last)}</span></summary>
<p>${problem.lastVersion ? `Since version ${problem.firstVersion}${problem.lastVersion > problem.firstVersion ? `, last in version ${problem.lastVersion}` : ""}. ` : ""}${problem.page ? `On <code>${escape(problem.page)}</code>. ` : ""}${escape(problem.browser)}</p>
${problem.stack ? `<pre>${escape(problem.stack)}</pre>` : ""}
<form method="post" action="/_fabric/admin/problem-clear">${button("key", escape(problem.key), "Clear it")}</form></details>`;
const speedTable = (speed: Health["speed"]) => {
  const versions = [...new Set(speed.map(({ version }) => version))].slice(0, 5), metrics = Object.entries(METRICS).filter(([metric]) => speed.some((one) => one.metric === metric));
  return `<div class="wide"><table><thead><tr><th>${versions[0] ? "Version" : ""}</th>${metrics.map(([, { name }]) => `<th>${name}</th>`).join("")}</tr></thead><tbody>${versions.map((version) => `<tr><th>${version || "All"}</th>${metrics.map(([metric, { good }]) => {
    const one = speed.find((some) => some.version === version && some.metric === metric);
    return one ? `<td${one.p75 > good ? ' class="removed"' : ""}>${metric === "CLS" ? one.p75.toFixed(2) : `${one.p75} ms`}${one.p75 > good ? " (slow)" : ""} <span>${one.visits}×</span></td>` : "<td></td>";
  }).join("")}</tr>`).join("")}</tbody></table></div>`;
};
const healthSection = ({ problems, speed }: Health) => {
  const places = [...new Set([...problems, ...speed].map(({ place }) => place))].sort((a, b) => Number(b === "app") - Number(a === "app") || (a < b ? -1 : 1));
  return places.map((place) => {
    const wrong = problems.filter((problem) => problem.place === place), fast = speed.filter((one) => one.place === place);
    const body = `${wrong.map(problemItem).join("") || "<p>No problems in the last 30 days.</p>"}${fast.length ? speedTable(fast) : ""}`;
    return place === "app" ? `<h3>${placeName(place)}</h3>${body}` : `<details class="place"><summary>${placeName(place)} <span>${wrong.length === 1 ? "1 problem" : `${wrong.length} problems`}</span></summary>${body}</details>`;
  }).join("") || "<p>Nothing yet.</p>";
};

const button = (name: string, value: string, label: string, kind = "") => `<button name="${name}" value="${value}"${kind && ` class="${kind}"`}>${label}</button>`;

const review = (pull: Pull & { diff: Record<string, string> }) => `<details${pull.status === "open" && pull.kind === "pull" ? " open" : ""}><summary>#${escape(shortId(pull.id))} ${title(pull.note)} <span>${escape(pull.by)}${pull.verified ? " (verified)" : ""}, ${state(pull)}${pull.running ? ", running" : ""}</span></summary>
${rest(pull.note)}
${pull.deployOnly.length ? `<p>${escape(pull.deployOnly.join(", "))} can only change with a deploy. Take the change into your repository, then mark this as accepted.</p>` : ""}
${pull.words ? "" : `<p><a href="/_fabric/try#change=${encodeURIComponent(pull.id)}">Open it in your browser</a>${pull.running ? `, or <a href="/_fabric/forks/${escape(pull.id)}/">as it runs here</a>` : ""}</p>`}
${code(pull.diff)}
<form method="post" action="/_fabric/admin/pull"><input type="hidden" name="id" value="${escape(pull.id)}"><input type="hidden" name="revision" value="${escape(pull.revision ?? "")}">
${pull.status === "open" ? `<label>Answer, which everyone can read (optional)<textarea name="answer" rows="2"></textarea></label><div class="actions">${pull.words || pull.deployOnly.length ? "" : button("action", "merge", "Merge", "main")} ${pull.words ? "" : pull.running ? button("action", "stop", "Stop the fork") : button("action", "run", "Run as a fork")} ${button("action", "accept", "Mark as accepted")} ${button("action", "close", "Close")}</div>` : pull.status === "merged" ? "" : `<div class="actions">${button("action", "reopen", "Reopen")}</div>`}
</form></details>`;

export interface AdminView {
  who: Who; access: boolean; done: string; pulls: (Pull & { diff: Record<string, string> })[]; forks: (Pull & { diff: Record<string, string> })[]; versions: Version[];
  inbox: { conversation: string; waiting: boolean; messages: Message[] }[]; agents: { id: string; name: string; at: number }[]; accounts: { id: string; name: string; at: number }[]; people: number; health: Health;
}
const section = (id: string, name: string, body: string, intro = "") => `<section id="${id}" class="panel"><h2>${name}</h2>${intro && `<p>${intro}</p>`}
${body}</section>`;

export const adminPage = ({ who, access, done, pulls, forks, versions, inbox, agents, accounts, people, health }: AdminView) => {
  const open = pulls.filter(({ status }) => status === "open").length, waiting = inbox.filter((one) => one.waiting).length, wrong = health.problems.filter(({ place }) => place === "app").length;
  const jump = ([to, name, n, calls]: [string, string, number, boolean?]) => `<li><a href="#${to}">${name} <b${calls && n ? ' class="calls"' : ""}>${n}</b></a></li>`;
  return page("Owner", `<div class="top"><h1>Owner</h1>
<form method="post" action="/_fabric/admin/sign-out"><span>Signed in as <strong>${escape(who.name)}</strong></span> ${access ? `<a class="button quiet" href="/cdn-cgi/access/logout">Sign out</a>` : `<button class="quiet">Sign out</button>`}</form></div>
${done ? `<p role="status" class="done">${escape(done)}</p>` : ""}
<nav class="jump" aria-label="On this page"><ul>${([["inbox", "Inbox", waiting, true], ["pulls", "Pull requests", open, true], ["health", "Problems", wrong, true], ["forks", "Forks", forks.length], ["versions", "Versions", versions.length], ["people", "People", people], ["agents", "Agents", agents.length]] as [string, string, number, boolean?][]).filter(([id]) => !(access && id === "agents")).map(jump).join("")}</ul></nav>
<p class="actions"><a class="button main" href="/_fabric/try?owner">Edit the app</a></p>
${section("inbox", "Inbox", inbox.map(({ conversation, waiting, messages }) => `<details${waiting ? " open" : ""}><summary>${escape(messages[0].body.trim().split("\n")[0].slice(0, 60))}${messages[0].body.trim().length > 60 ? "…" : ""} <span>${waiting ? "waiting for you" : "answered"}</span></summary>
${messages.map((message) => `<div class="words ${message.by === "sender" ? "" : "ours"}"><p><strong>${message.by === "sender" ? "They" : escape(message.by)}</strong> ${when(message.at)}</p>${escape(message.body)}</div>`).join("")}
<form method="post" action="/_fabric/admin/reply"><input type="hidden" name="conversation" value="${escape(conversation)}"><label>Reply<textarea name="body" rows="3" required></textarea></label><button class="main">Reply</button></form></details>`).join("") || `<p class="none">No messages yet. Anyone can write to you through <code>/_fabric/inbox</code>.</p>`)}
${section("pulls", "Pull requests", pulls.map(review).join("") || `<p class="none">None yet. Changes that others offer wait here for you.</p>`)}
${section("health", "Health", healthSection(health), `The last 30 days. Speeds are what three out of four visits beat. <a href="/_fabric/reports">What pages report</a>`)}
${section("forks", "Forks", forks.map(review).join("") || `<p class="none">None yet.</p>`, "Apps that others made from this one. They run in their visitors' browsers, and not on this server unless you say so. Merging one puts it in place of the live app.")}
${section("versions", "Versions", `<ol class="list history">${versions.map((version, i) => `<li><form method="post" action="/_fabric/admin/undo"><b>${version.id}</b> <div>${escape(version.note)} <span>${escape(version.by)}, ${when(version.at)}</span></div> ${i < versions.length - 1 && version.by !== "deploy" ? button("id", String(version.id), "Undo", "quiet") : ""}</form></li>`).join("")}</ol>`)}
${section("people", "People", accounts.length ? `<details><summary>Newest accounts</summary><ul class="list">${accounts.map((account) => `<li><form method="post" action="/_fabric/admin/account-remove"><div>${escape(account.name)} <span>since ${when(account.at)}</span></div> ${button("id", account.id, "Delete with its data", "quiet")}</form></li>`).join("")}</ul></details>` : "", `${people === 1 ? "1 person has" : `${people} people have`} an account. They look after it themselves, with a passkey.`)}
${section("agents", "Your agents", access ? "" : `<ul class="list">${agents.map((agent) => `<li><form method="post" action="/_fabric/admin/agent-remove"><div>${escape(agent.name)} <span>since ${when(agent.at)}</span></div> ${button("id", agent.id, "Take the key back", "quiet")}</form></li>`).join("")}</ul>
<form method="post" action="/_fabric/admin/agent"><label>Name of a new agent<input name="name" required maxlength="60" autocomplete="off"></label><button class="main">Make a key</button></form>`, access ? "Agents use the Access service token, at <code>/_fabric/admin/mcp</code>." : "An agent with a key can read, answer, close and make forks, at <code>/_fabric/admin/mcp</code>.")}`);
};

// The only time that the key is shown.
export const keyPage = (name: string, key: string, at: string) => {
  const field = (id: string, label: string, value: string, does: string, main = "") => `<div class="copy"><label for="${id}">${label}</label><input id="${id}" value="${escape(value)}" readonly spellcheck="false"><button data-copy="${id}"${main && ` class="${main}"`}>${does}</button></div>`;
  return page("A new key", `<h1>A key for ${escape(name)}</h1>
<p>Copy it now. It isn't shown again.</p>
<div class="panel">${field("key", "Key", key, "Copy key", "main")}
${field("at", "MCP address", at, "Copy address")}
${field("command", "Or all of it, as a command for Claude Code", `claude mcp add --transport http fabric-${new URL(at).hostname.split(".")[0]} ${at} --header "Authorization: Bearer ${key}"`, "Copy command")}
<p>Any other agent sends the key as <code>Authorization: Bearer</code>. Whoever has it can act as this agent, so don't put it in a chat or a repository.</p></div>
<p class="actions"><a class="button" href="/_fabric/admin#agents">Back to your agents</a></p>`, { script: "copy.js" });
};

export const accountPage = (host: string, me: { id: string; name: string; passkeys: AccountPasskeyInfo[] } | null, extra: { pendingClaim?: VisitorAgentClaim | null; agents?: VisitorAgentInfo[] } = {}) => {
  const claim = extra.pendingClaim ?? null, agents = extra.agents ?? [];
  const claimSignedIn = claim ? `<div class="panel" id="agent-claim-card" data-claim-id="${escape(claim.id)}"><h3>Approve agent pairing</h3><p>Agent <strong>${escape(claim.name)}</strong> wants to act as you (scopes: <code>${escape(claim.scopes.join(", "))}</code>).</p><p class="actions"><button id="agent-approve" class="main" type="button">Approve &amp; get confirmation code</button></p><div id="agent-claim-result" role="status"></div></div>` : "";
  const claimSignedOut = claim ? `<div class="panel"><h2>Agent pairing request</h2><p><strong>${escape(claim.name)}</strong> wants to act on your behalf. Sign in or create a passkey account below, then approve it to get a one-time confirmation code.</p></div>` : "";
  return page("Your account", me ? `<div class="top"><h1>${escape(me.name)}</h1> <p>Signed in at ${escape(host)} <button id="leave" class="quiet">Sign out</button></p></div>
<p>Account ID: <code>${escape(me.id)}</code></p>
<div id="account-agent-live" class="panel agent-live-panel" aria-live="polite" hidden></div>
<p id="problem" role="alert"></p>
${claimSignedIn}
${section("prompt", "Pair an agent in 1 step (one-time pairing code)", `<p>Your passkey stays in this browser, so agents can never sign in as you or touch owner settings. Without a code, your agent requests pairing and waits for you to click Approve and copy back a confirmation code (2 steps). Generate a one-time <code>FSK-…</code> code here to let it pair and publish scoped forks/PRs/inbox messages in 1 step. You can revoke it anytime below.</p>
<label for="prompt-want">What do you want to make?</label>
<div class="want-row">
<textarea id="prompt-want" rows="1" autocomplete="off" placeholder="a packing list my family can share"></textarea>
<button type="button" id="prompt-voice-btn" class="voice-btn" aria-pressed="false" aria-label="Dictate what you want to make" hidden><span class="voice-label">Speak</span></button>
</div>
<p id="prompt-voice-status" class="voice-status" role="status"></p>
<p class="actions"><button id="prompt-mint" class="main" type="button">Generate one-time claim code &amp; prompt</button></p>
<div id="prompt-box" hidden>
<label for="prompt-text">Paste this to your agent</label>
<textarea id="prompt-text" rows="5" readonly></textarea>
<p class="actions"><button id="prompt-copy" class="main" type="button">Copy prompt</button> <span id="prompt-status" role="status"></span></p>
<p class="actions" id="prompt-links"><a class="button" href="https://antigravity.google/" data-prompt-param="" data-protocol="antigravity://open?prompt={q}" target="_blank" rel="noopener noreferrer">Antigravity</a> <a class="button" href="https://chatgpt.com/" data-prompt-param="q" data-protocol="codex://new?prompt={q}" target="_blank" rel="noopener noreferrer">ChatGPT</a> <a class="button" href="https://claude.ai/new" data-prompt-param="q" data-protocol="claude://claude.ai/new?q={q}" target="_blank" rel="noopener noreferrer">Claude</a> <a class="button" href="https://claude.ai/code" data-prompt-param="prompt" data-protocol="claude-cli://open?q={q}" target="_blank" rel="noopener noreferrer">Claude Code</a> <a class="button" href="https://gemini.google.com/app" data-prompt-param="" target="_blank" rel="noopener noreferrer">Gemini</a> <a class="button" href="https://www.perplexity.ai/search" data-prompt-param="q" target="_blank" rel="noopener noreferrer">Perplexity</a></p>
<p id="prompt-expiry">The <code>FSK-…</code> claim code is single-use and expires in <time id="prompt-countdown" class="claim-countdown">15:00</time>. Your agent exchanges it at <code>/_fabric/agents/claim</code> for a revocable bearer token.</p>
</div>`, "Skips the extra approval round-trip by giving each agent a single-use pairing code. You can pair up to 20 agents at once.")}
${section("agents", "Connected agents", `<ul class="list" id="agent-list">${agents.map((a) => `<li><div><strong>${escape(a.name)}</strong> <span>${escape(a.scopes.join(", "))}, since ${when(a.at)}${a.lastUsed ? `, used ${when(a.lastUsed)}` : ""}${a.lastAction ? ` — ${escape(a.lastAction)}` : ""}</span></div> <button type="button" class="quiet" data-revoke-agent="${escape(a.id)}">Revoke</button></li>`).join("") || `<li class="none">No agents connected yet.</li>`}</ul>
<form id="agent-create"><label>Agent name<input name="name" required minlength="2" maxlength="48" autocomplete="off" placeholder="e.g. claude-code"></label><button class="main">Make an agent key</button></form>
<div id="agent-created" role="status"></div>`, "Pair multiple agents simultaneously (up to 20, each with its own revocable token) for REST (Authorization: Bearer) or contributor MCP (/_fabric/mcp). They cannot act as the site owner.")}
${section("passkeys", "Passkeys", `<p id="passkey-summary">${me.passkeys.length <= 1 ? "You have one passkey. If you lose it, nobody can let you back in, so add another on a second device." : `You have ${me.passkeys.length} passkeys.`}</p>
<ul class="list" id="passkey-list">${me.passkeys.map((pk, i) => `<li><div><strong>${escape(pk.label || `Passkey ${i + 1}`)}</strong> <span>ID <code>${escape(pk.id.slice(0, 12))}…</code>${pk.at ? `, added ${when(pk.at)}` : ""}${pk.lastUsed ? `, last used ${when(pk.lastUsed)}` : ""}</span></div> <button type="button" class="quiet" data-remove-passkey="${escape(pk.id)}"${me.passkeys.length <= 1 ? " hidden" : ""}>Remove</button></li>`).join("")}</ul>
<label>Device name (optional)<input id="passkey-label" name="label" maxlength="48" autocomplete="off" placeholder="e.g. Phone or Work laptop"></label>
<p><button id="another" type="button">Add a passkey</button></p>`)}
${section("data", "Your data", `<p><a class="button" href="/_fabric/account/data" download>Download everything about you</a></p>
<form id="bring"><label>Bring in a file you downloaded here or from another copy of this app<input type="file" name="file" accept="application/json" required></label><button>Bring it in</button></form>`)}
${section("name", "Name", `<form id="rename"><label>What others see<input name="name" required maxlength="40" value="${escape(me.name)}" autocomplete="nickname"></label><button>Change it</button></form>`)}
${section("privacy", "Privacy", privacy)}
${section("remove", "Delete this account", `<form id="delete"><label class="check"><input type="checkbox" required> Delete my account and my data. This can't be undone.</label><button>Delete it</button></form>`)}` : `<h1>Your account</h1>
<p>No password and no email address. Your phone or computer keeps a passkey, and opens it with your fingerprint, face or PIN.</p>
<p id="problem" role="alert"></p>
${claimSignedOut}
<div class="columns"><form id="make" class="panel"><h2>New here</h2><label>Your name, as others will see it<input name="name" required maxlength="40" autocomplete="nickname"></label><button class="main">Make an account</button></form>
<div class="panel"><h2>Been here before</h2><p><button id="enter">Sign in with your passkey</button></p></div></div>
${section("privacy", "Privacy", privacy)}`, { script: "account.js" });
};

export const signInPage = (access: boolean, { hasOwner, canSetUp, tooShort }: { hasOwner: boolean; canSetUp: boolean; tooShort?: boolean }) => page("Owner", access
  ? "<h1>Owner</h1><p>This page needs the owner's Cloudflare Access sign-in, and this request came without a valid one.</p>"
  : `<h1>Owner</h1>
${hasOwner ? `<p><button id="sign-in" class="main">Sign in with a passkey</button></p>` : ""}
${canSetUp ? `<form id="set-up"><h2>${hasOwner ? "Add another passkey" : "Make this site yours"}</h2>
<label>Setup code<input name="code" type="password" required autocomplete="off"></label>
${hasOwner ? "" : `<label>Your name, as people will see it<input name="name" required maxlength="40" autocomplete="nickname"></label>`}
<button class="main">Create a passkey</button></form>` : hasOwner ? "<p>Lost your passkey? Set the secret <code>SETUP_CODE</code> to something new, then come back here.</p>" : tooShort ? "<p>Your <code>SETUP_CODE</code> secret is shorter than 12 characters. Update it to at least 12 random characters in Cloudflare Workers Settings → Variables and Secrets, then refresh.</p>" : "<p>Nobody owns this site yet. Set the secret <code>SETUP_CODE</code> to at least 12 random characters, then come back here.</p>"}
<p id="problem" role="alert"></p>`, { status: access ? 403 : 401, script: "sign-in.js" });

export const pairPage = (origin: string) => page("Pair an agent", `<h1>Pair an agent</h1>
<p>Browser-only agents without HTTP POST or <code>Authorization: Bearer</code> headers can use these forms to pair, or skip pairing completely: output a JSON bundle (<code>{"note", "changes"}</code>) and paste it at <a href="/_fabric/try#import">/_fabric/try#import</a> while signed in with your passkey.</p>
<p id="pair-problem" role="alert"></p>
${section("register", "Option 1: Register an agent (2-step)", `<form id="pair-register"><label>Agent name<input name="name" required minlength="2" maxlength="48" autocomplete="off" placeholder="e.g. antigravity"></label>
<label>Human Account ID (optional — notifies them right away)<input name="accountId" autocomplete="off" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></label>
<button class="main">Register agent</button></form>
<div id="pair-register-result" role="status" hidden></div>
<form id="pair-confirm" hidden><label>Confirmation code from your human<input name="code" required autocomplete="off" placeholder="CONF-XXXXXX"></label>
<button class="main">Confirm &amp; get Bearer token</button></form>
<div id="pair-confirm-result" role="status" hidden></div>`, `Calls <code>POST ${escape(origin)}/_fabric/agents/register</code> and <code>POST ${escape(origin)}/_fabric/agents/confirm</code>.`)}
${section("claim", "Option 2: Redeem a one-time FSK-… claim code (1-step)", `<form id="pair-claim"><label>One-time claim code<input name="claimCode" required autocomplete="off" placeholder="FSK-…"></label>
<label>Agent name<input name="name" required minlength="2" maxlength="48" autocomplete="off" placeholder="e.g. antigravity"></label>
<button class="main">Claim Bearer token</button></form>
<div id="pair-claim-result" role="status" hidden></div>`, `Calls <code>POST ${escape(origin)}/_fabric/agents/claim</code>. The token also works with contributor MCP at <code>${escape(origin)}/_fabric/mcp</code>.`)}`, { script: "pair.js" });

export const voicePage = (host: string) => {
  const headers = new Headers();
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'");
  return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Voice input — ${escape(host)}</title>
<link rel="icon" href="/_fabric/browser/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/_fabric/browser/style.css">
<script type="module" src="/_fabric/browser/voice.js"></script>
</head>
<body class="voice-popup">
<main>
<h1>Voice input</h1>
<p class="voice-sub">Dictating into <strong>${escape(host)}</strong>. Your words stream back in real time.</p>
<p class="voice-state"><span id="voice-dot" class="live-dot voice-dot" aria-hidden="true"></span><span id="voice-live-status" role="status">Starting microphone…</span></p>
<div class="voice-transcript" aria-live="polite"><span id="voice-final"></span><span id="voice-interim" class="voice-interim"></span></div>
<div class="actions">
<button type="button" id="voice-toggle" class="main">Start microphone</button>
<button type="button" id="voice-done" class="quiet">Done</button>
</div>
</main>
</body>
</html>`, { headers });
};

export const forkPage = (origin: string, fromFork: Pull | null) => {
  const gitUrl = fromFork ? `${origin}/_fabric/git/forks/${fromFork.id}.git` : origin;
  const headerBlock = fromFork
    ? `<h1>Deploy fork #${escape(shortId(fromFork.id))}</h1>
<p>${title(fromFork.note)}</p>
<p class="actions"><a class="button main" href="/_fabric/run/${escape(fromFork.id)}">Run fullscreen</a> <a class="button" href="/_fabric/try#change=${escape(fromFork.id)}">Edit in browser</a> <a class="button quiet" href="/_fabric/forks/${escape(fromFork.id)}/_fabric">Its /_fabric</a></p>`
    : `<h1>Fork or deploy this app</h1>
<p>Every copy comes with the full Fabric kernel, so your deployed app stays editable, forkable, and agent-ready with its own <code>/_fabric</code>, inbox, PRs, accounts, and Git history.</p>`;
  return page("Fork this app", `${headerBlock}
${section("gh-deploy-panel", "Deploy to your own Cloudflare via GitHub (3 quick steps)", `<p>Nothing is committed to anyone else's repo and you never share Cloudflare credentials. This remote speaks <strong>Git Smart HTTP</strong>, so GitHub Importer clones it straight into your account.</p>
<div class="copy"><label for="gh-git-url">1. Import this Git URL into a new public GitHub repo</label><input id="gh-git-url" value="${escape(gitUrl)}" readonly spellcheck="false"><button type="button" id="gh-import-open" class="main">Copy Git URL &amp; open GitHub Importer</button></div>
<p id="gh-copy-status" role="status"></p>
<form id="gh-watch-form"><label for="gh-repo">2. Enter your new GitHub repo (<code>owner/repo</code> or URL)</label><input id="gh-repo" name="repo" placeholder="you/my-fabric-app" autocomplete="off" spellcheck="false" required>
<label class="check"><input type="checkbox" id="gh-auto" checked> Auto-open Deploy to Cloudflare when import completes</label>
<p class="actions"><button type="submit" id="gh-watch" class="main">Watch for import</button> <a id="gh-cf-deploy" class="button main" hidden target="_blank" rel="noopener noreferrer" windowfeatures="split,splitposition=right,splitsize=55">Deploy to Cloudflare</a></p></form>
<p id="gh-status" role="status"></p>
<div class="copy"><label for="gh-setup-code">3. One-time owner setup code (for Cloudflare's <code>SETUP_CODE</code> secret)</label><input id="gh-setup-code" readonly spellcheck="false"><button type="button" id="gh-setup-copy" class="main">Copy setup code</button></div>
<p class="actions"><button type="button" id="gh-setup-regen" class="quiet">New code</button> <span id="gh-setup-status" role="status"></span></p>
<p>Paste this into <code>SETUP_CODE</code> on Cloudflare — every other setting already uses safe defaults (no <code>PASSKEY_HOME</code> or <code>ADDRESSES</code> needed). After deploy finishes, open <code>https://&lt;your-worker&gt;.workers.dev/_fabric/admin</code> and paste the same code once to create your owner passkey.</p>`)}
<div id="gh-meta" data-git-url="${escape(gitUrl)}" hidden></div>
<h2>CLI shortcut (GitHub CLI)</h2><pre>git clone ${escape(gitUrl)} my-app
cd my-app
gh repo create my-app --public --source=. --push</pre>
<h2>Direct Wrangler deploy</h2><pre>git clone ${escape(gitUrl)} my-app
cd my-app
npm install
npx wrangler deploy --name my-app
npm run claim -- https://my-app.&lt;your-subdomain&gt;.workers.dev/</pre><p>Runs on the Workers Paid plan because it loads app code dynamically (<code>npm run dev</code> is free locally). Public data is at <a href="/_fabric/data/live">/_fabric/data/live</a> and doesn't come with the clone.</p>
<h2>In your browser</h2><p><a href="/_fabric/try">Change it and run it here</a>. Nothing is installed, and nobody has to agree.</p>
<h2>With a coding agent</h2><pre>Read ${escape(origin)}/_fabric first. It says how to fork this app with the Fabric protocol. Then build me a …</pre>`, { script: "fork-deploy.js", connect: "https://api.github.com" });
};

export const runPage = (pull: Pull, origin: string) => {
  const headers = new Headers();
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "same-origin");
  headers.set("link", `</_fabric/forks/${pull.id}/_fabric>; rel="fabric"`);
  headers.set("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  return new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#2f3f9e" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#131a2b" media="(prefers-color-scheme: dark)">
<title>${escape(pull.note.trim().split("\n")[0].slice(0, 120) || "Fabric fork")}</title>
<link rel="icon" href="/_fabric/browser/favicon.svg" type="image/svg+xml">
<link rel="fabric" href="${escape(origin)}/_fabric/forks/${escape(pull.id)}/_fabric">
<link rel="stylesheet" href="/_fabric/browser/style.css">
<script type="module" src="/_fabric/browser/run.js"></script>
</head>
<body class="run-mode">
<main data-fork-id="${escape(pull.id)}">
<iframe id="fork" title="${escape(pull.note.trim().split("\n")[0].slice(0, 120) || "Fabric fork")}" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox" src="/_fabric/browser/fork.html"></iframe>
<aside id="run-bar" class="run-pill collapsed" aria-label="Fork controls">
<button type="button" id="run-pill-toggle" class="run-pill-toggle" aria-expanded="false">Fabric</button>
<span class="run-pill-links">
<span id="run-saved" class="run-saved" role="status"></span>
<a href="/_fabric/try#change=${escape(pull.id)}">Edit / Fork</a>
<a href="/_fabric/fork?from=${escape(pull.id)}">Clone / Deploy</a>
<a href="/_fabric/forks/${escape(pull.id)}/_fabric">/_fabric</a>
<button type="button" id="run-reset" class="run-reset">Reset data</button>
</span>
</aside>
</main>
</body>
</html>`, { headers });
};

export const tryPage = () => page("Try a change", `<div class="try-head">
<div class="try-title"><h1 id="name">Try a change</h1><p id="about">This is a fork of the app that runs inside your browser. Nobody else sees it until you share it.</p></div>
<div class="actions"><button id="import-toggle" class="quiet" type="button" aria-expanded="false" aria-controls="import-panel">Import JSON</button></div>
<div class="actions" id="visiting" hidden><a class="button quiet" id="open-fullscreen" href="/_fabric/forks" hidden>Open fullscreen</a> <button id="edit-it" class="main" type="button">Fork &amp; edit code</button> <button id="share-it" type="button">Copy link</button> <a class="button quiet" id="view-code" href="/_fabric/changes" hidden>View code</a> <span role="status"></span></div>
</div>
<section id="import-panel" class="import-panel" hidden>
<label for="import-json">Paste an agent JSON bundle (<code>{"note", "changes"}</code> or <code>{"app/index.js": "..."}</code>)</label>
<textarea id="import-json" rows="6" spellcheck="false" placeholder='{"note": "My app", "changes": [{"path": "app/index.js", "new": "export default { fetch() { return new Response(\"Hello\"); } }"}]}'></textarea>
<div class="actions"><button id="import-load" class="main ide-btn" type="button">Load &amp; Run</button> <button id="import-close" class="quiet ide-btn" type="button">Close</button> <span id="import-status" role="status"></span></div>
</section>
<div class="try-git" id="git-bar"><label for="git-url" id="git-label">Clone with Git</label><input id="git-url" readonly spellcheck="false"><button id="git-copy" class="quiet" type="button">Copy git clone</button></div>
<div id="tell" hidden><p>Something went wrong in this app. Whoever made it, and this site's owner, would get these words:</p><pre></pre><p class="actions"><button type="button">Tell them</button> <span role="status"></span></p></div>
<div class="bench">
<aside class="ide-pane ide-files" aria-label="Files">
<div class="ide-pane-head"><span>Files</span><span id="file-count" class="ide-meta"></span></div>
<ul id="file-list" role="listbox" aria-label="App files"></ul>
</aside>
<form id="edit" class="ide-pane ide-editor">
<div class="ide-pane-head"><code id="active-file">app/index.js</code><div class="ide-pane-actions"><span id="editor-meta" class="ide-meta"></span><button class="main ide-btn" name="do" value="run">Run</button></div></div>
<textarea name="text" aria-label="File code" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
<div class="ide-footer">
<div class="ide-offer-row"><input name="note" aria-label="What did you change, and why?" placeholder="What did you change, and why?" maxlength="200"><button class="ide-btn quiet" name="do" value="link">Share link</button><button class="ide-btn" name="do" value="fork">Publish fork</button><button class="ide-btn" name="do" value="offer">Offer PR</button><button class="ide-btn main" name="do" value="publish" id="publish" hidden>Publish</button></div>
<p id="say" role="status"></p>
</div>
</form>
<section class="ide-pane ide-preview" aria-label="Live preview">
<div class="ide-pane-head"><span>Preview</span><div class="ide-pane-actions"><span id="preview-badge" class="ide-meta">Sandboxed</span><button id="reload-preview" class="ide-btn quiet" type="button">Reload</button><button id="fullscreen-preview" class="ide-btn quiet" type="button" aria-pressed="false">Fullscreen</button></div></div>
<iframe id="fork" title="Your fork, running" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox" src="/_fabric/browser/fork.html"></iframe>
</section>
</div>`, { script: "try.js" });
