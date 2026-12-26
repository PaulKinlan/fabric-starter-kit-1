// Guided GitHub Importer -> live GitHub API detection -> Deploy to Cloudflare on /_fabric/fork.
const panel = document.querySelector("#gh-deploy-panel");
const gitUrlInput = document.querySelector("#gh-git-url");
const importOpenBtn = document.querySelector("#gh-import-open");
const copyStatus = document.querySelector("#gh-copy-status");
const watchForm = document.querySelector("#gh-watch-form");
const repoInput = document.querySelector("#gh-repo");
const autoCheck = document.querySelector("#gh-auto");
const statusEl = document.querySelector("#gh-status");
const deployLink = document.querySelector("#gh-cf-deploy");

const parseRepo = (raw) => {
  const value = String(raw || "").trim();
  if (!value) return null;
  const fromUrl = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/.*)?$/i.exec(value);
  if (fromUrl) return { owner: fromUrl[1], repo: fromUrl[2] };
  const fromShort = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(value);
  if (fromShort) return { owner: fromShort[1], repo: fromShort[2] };
  return null;
};

const SPLIT_FEATURES = "split,splitposition=right,splitsize=55,noopener,noreferrer";

importOpenBtn?.addEventListener("click", () => {
  const url = gitUrlInput?.value || panel?.dataset.gitUrl || "";
  if (gitUrlInput) gitUrlInput.select();
  const syncCopied = document.execCommand("copy");
  // Open synchronously inside the user gesture so Chrome Split Tabs and popup blockers allow it.
  window.open("https://github.com/new/import", "_blank", SPLIT_FEATURES);
  const finish = (copied) => {
    if (copyStatus) {
      copyStatus.textContent = copied
        ? "Copied Git URL and opened GitHub Importer side-by-side (or in a new tab). Paste it, pick a public repo name, then enter owner/repo below."
        : "Opened GitHub Importer side-by-side (or in a new tab). Copy the Git URL above, paste it there, then enter owner/repo below.";
    }
    repoInput?.focus({ preventScroll: true });
  };
  if (syncCopied) finish(true);
  else navigator.clipboard.writeText(url).then(() => finish(true), () => finish(false));
});

let pollTimer = 0;
let watchingKey = "";
let checking = false;

const stopWatch = () => {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; }
  watchingKey = "";
};

const checkRepo = async ({ owner, repo }) => {
  const key = `${owner}/${repo}`;
  if (checking || watchingKey !== key) return;
  checking = true;
  try {
    const repoRes = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { headers: { accept: "application/vnd.github+json" } });
    if (repoRes.status === 403 || repoRes.status === 429) {
      stopWatch();
      if (statusEl) statusEl.textContent = "GitHub API rate limit reached. Wait a moment or click Deploy once import completes.";
      return;
    }
    if (repoRes.status === 404) {
      if (statusEl) statusEl.textContent = `Waiting for GitHub to create/import ${owner}/${repo}… (make sure it's public)`;
      return;
    }
    if (!repoRes.ok) {
      if (statusEl) statusEl.textContent = `Waiting for ${owner}/${repo} (GitHub returned ${repoRes.status})…`;
      return;
    }
    const [wranglerRes, appRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/wrangler.jsonc`, { headers: { accept: "application/vnd.github+json" } }),
      fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/app/index.js`, { headers: { accept: "application/vnd.github+json" } }),
    ]);
    if (wranglerRes.ok && appRes.ok) {
      stopWatch();
      const deployUrl = `https://deploy.workers.cloudflare.com/?url=${encodeURIComponent(`https://github.com/${owner}/${repo}`)}&paid=true`;
      if (deployLink) {
        deployLink.href = deployUrl;
        deployLink.hidden = false;
      }
      if (autoCheck?.checked) {
        window.open(deployUrl, "_blank", SPLIT_FEATURES);
        if (statusEl) {
          statusEl.textContent = `Import complete! Opening Deploy to Cloudflare side-by-side for ${owner}/${repo} (or click Deploy to Cloudflare below).`;
        }
      } else if (statusEl) {
        statusEl.textContent = `Import complete! Ready to deploy ${owner}/${repo} to Cloudflare.`;
      }
      return;
    }
    if (statusEl) statusEl.textContent = `Repository ${owner}/${repo} found — waiting for files to finish importing…`;
  } catch {
    if (statusEl) statusEl.textContent = `Could not reach GitHub API right now — retrying for ${owner}/${repo}…`;
  } finally {
    checking = false;
  }
};

repoInput?.addEventListener("input", () => {
  stopWatch();
  if (deployLink) deployLink.hidden = true;
});

watchForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  stopWatch();
  if (deployLink) deployLink.hidden = true;
  const parsed = parseRepo(repoInput?.value);
  if (!parsed) {
    if (statusEl) statusEl.textContent = "Enter a valid GitHub repo like owner/repo or https://github.com/owner/repo.";
    repoInput?.focus();
    return;
  }
  watchingKey = `${parsed.owner}/${parsed.repo}`;
  if (statusEl) statusEl.textContent = `Checking ${watchingKey} on GitHub…`;
  checkRepo(parsed);
  pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") checkRepo(parsed);
  }, 3000);
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && watchingKey) {
    const parsed = parseRepo(watchingKey);
    if (parsed) checkRepo(parsed);
  }
});

// Client-side one-time SETUP_CODE generator so deployers never have to invent a passphrase.
const setupCodeInput = document.querySelector("#gh-setup-code");
const setupCopyBtn = document.querySelector("#gh-setup-copy");
const setupRegenBtn = document.querySelector("#gh-setup-regen");
const setupStatus = document.querySelector("#gh-setup-status");

const generateSetupCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `fsk-setup-${hex.match(/.{4}/g).join("-")}`;
};

if (setupCodeInput) setupCodeInput.value = generateSetupCode();

setupRegenBtn?.addEventListener("click", () => {
  if (setupCodeInput) setupCodeInput.value = generateSetupCode();
  if (setupStatus) setupStatus.textContent = "Generated a new setup code.";
});

setupCopyBtn?.addEventListener("click", async () => {
  const value = setupCodeInput?.value || "";
  if (!value) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(value);
    copied = true;
  } catch {
    if (setupCodeInput) {
      setupCodeInput.select();
      copied = document.execCommand("copy");
    }
  }
  if (setupStatus) {
    setupStatus.textContent = copied
      ? "Copied! Paste it into SETUP_CODE on Cloudflare, then once at /_fabric/admin."
      : "Select the code above and copy it manually.";
  }
});
