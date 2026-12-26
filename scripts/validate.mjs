#!/usr/bin/env node
// Unified Fabric validation CLI for `npm run validate` and `npx`.
// Usage:
//   fabric-check [appDir] [--json] [--strict] [--no-repo]
//   fabric-check https://your-site.example/ [--json] [--strict] [--all-files]
import { checkSite, formatReport as formatSite } from "./check-site.mjs";
import { validateApp, formatReport as formatApp } from "./validate-app.mjs";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage:
  fabric-check [appDir] [--json] [--strict] [--no-repo]
  fabric-check https://your-site.example/ [--json] [--strict] [--all-files]

Checks a local Fabric app/ folder (static rules, circular imports, sandbox APIs,
runtime smoke test, wrangler.jsonc safety) or a live Fabric URL (read-only
protocol, hash, CSP sandbox, Git remote, and auth-boundary checks).`);
  process.exit(0);
}

const flags = new Set(args.filter((a) => a.startsWith("--")));
const target = args.find((a) => !a.startsWith("--"));
const isUrl = Boolean(target && /^https?:\/\//i.test(target));

const report = isUrl
  ? await checkSite(target, { strict: flags.has("--strict"), allFiles: flags.has("--all-files") })
  : await validateApp({ appDir: target ?? "app", repo: !flags.has("--no-repo"), strict: flags.has("--strict") });

console.log(flags.has("--json") ? JSON.stringify(report, null, 2) : (isUrl ? formatSite(report) : formatApp(report)));
process.exitCode = report.ok ? 0 : 1;
