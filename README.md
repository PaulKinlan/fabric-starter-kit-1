# Fabric starter kit

A blank page to start a shareable app from. The site holds its own source and history, anyone can fork it or send a change back, and the owner merges with a button. It follows the [Fabric protocol](https://fabric.stevekrouse.com/protocol) by Steve Krouse.

Sharing and forking are hard to add to an app later. So start with them, and put the app in second.

## Send your agent

Tell it what you want:

> Read https://fabric-starter-kit.kinlan-test.workers.dev/_fabric first. It says how to build and share an app with the Fabric protocol. Then build me …

It gives you a link where the app runs, without an account. When you want to keep the app, it takes a copy of the whole site to your own server: `git clone https://fabric-starter-kit.kinlan-test.workers.dev my-app`. That copy can do all of this too.

**[AGENTS.md](AGENTS.md)** is what the agent reads. It explains the ideas, the rules and the mistakes to avoid.

## Install as an agent skill

To give your coding agent the Fabric workflow in any workspace (not just inside this repo):

```sh
npx skills add PaulKinlan/fabric-starter-kit
```

The skill lives at [`skills/fabric/SKILL.md`](skills/fabric/SKILL.md). `AGENTS.md` stays the single repo-internal reference.

## Try it

On a computer with Node:

```
npm install
echo "SETUP_CODE=pick-something-long" > .dev.vars
npm run dev
```

On the web, connect this repository to Cloudflare under Workers & Pages, or run `npm run deploy`. It needs the Workers Paid plan, because it runs code that isn't part of the deploy. Then run `npm run claim -- https://<your site>/`, which prints a link that makes you the owner. Without a computer, add a secret named `SETUP_CODE` in the dashboard, with at least 12 random characters.

For a small app to try things on, start with `APP_FOLDER=examples/garden npm run dev`.

Then:

1. Open `/_fabric/try`, change something and run it. That fork is inside your browser, and nobody else sees it.
2. Copy its link and open it on another device.
3. Offer it as a pull request.
4. Open `/_fabric/admin` and make yourself the owner, with the setup code and a passkey.
5. Run the pull request as a fork, look at it, then merge it. The live site changes at once.
6. Undo it.
7. `git clone https://<your site>`. The history of the site is there, with your merge in it.

## Accounts & paired agents

Anyone can make an account at `/_fabric/account` with a name and a passkey. There are no passwords or email addresses. People can download their data, bring it to another copy and delete it. If your site will move to another address, read "One passkey at two addresses" in AGENTS.md first.

Agents can pair with a visitor's passkey account using a two-half handshake (no account sharing or cookies):

1. `POST /_fabric/agents/register` with `{"name": "your-agent"}` → returns `agentId` and `verifyUrl`.
2. Send `verifyUrl` to your human. They sign in at `/_fabric/account`, click **Approve**, and relay back a `CONF-XXXXXX` code.
3. `POST /_fabric/agents/confirm` with `{"agentId", "code"}` → returns a revocable `fsk_agent_...` bearer token for `POST /_fabric/forks`, `/_fabric/pull-requests`, and `/_fabric/inbox`.

All fork, pull request, change, account, and agent IDs are random UUIDv4 GUIDs (not sequential integers). `REQUIRE_ACCOUNT_TO_PUBLISH` defaults to `"yes"` in code (no `wrangler.jsonc` `vars` entry needed unless you override it to `"no"`), requiring a paired account before publishing server forks or pull requests while keeping reading and browser-only `/_fabric/try#fork=...` open.

## Clone & deploy your own copy

```sh
git clone https://<your-site>/ my-app
cd my-app
npm install
npx wrangler deploy --name my-app
npm run claim -- https://my-app.<your-subdomain>.workers.dev/
```

## When something breaks

Every app has this from the start, and every fork that runs on the site. The owner page shows errors, crashes, blocked requests and speed, for each version. Agents read the same with the tool `read_health`, and whoever made a fork gets theirs at the fork's private address. No names or network addresses are kept, and `/_fabric/reports` tells visitors what is and lets them say no. `REPORTS` in `wrangler.jsonc` turns it off.

## Where the code lives

`app/` lives in the site. A deploy brings it until someone changes the app on the site. From then on, change it there: a commit to `app/` here does nothing. Everything else lives in this repository, and changes with a deploy.

## Check it

Validate your local `app/` folder and `wrangler.jsonc` before deploying, or check any live Fabric site (read-only):

```sh
npm run validate                                        # local app/ + repo safety checks
npm run validate:app -- examples/garden                 # validate any app folder
npm run check -- https://example.com/                   # live site protocol & security checks
npm run check -- https://example.com/ --all-files --json
npx --yes github:PaulKinlan/fabric-starter-kit          # run via npx in any project
npx --yes github:PaulKinlan/fabric-starter-kit https://example.com/
```

`npm test` runs the whole site on an empty database, including validator tests.
