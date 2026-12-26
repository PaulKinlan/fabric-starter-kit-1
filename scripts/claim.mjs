// Makes a one-time setup code, stores it as the site's secret and prints a link that makes whoever opens it the owner:
// npm run claim -- https://my-site.example/
// It also lets an owner who lost their passkey make another one.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

const site = URL.parse(process.argv[2] ?? "");
if (!site) { console.error("Say which site: npm run claim -- https://my-site.example/"); process.exit(1); }
const code = randomBytes(24).toString("base64url");
execFileSync("npx", ["wrangler", "secret", "put", "SETUP_CODE"], { input: code, stdio: ["pipe", "inherit", "inherit"] });
// Browsers don't send what is after the #, so the code stays out of the logs.
console.log(`\nOpen this to become the owner. It works once, so send it to nobody else:\n\n${new URL("/_fabric/admin", site)}#code=${code}\n`);
