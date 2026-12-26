// Browser-drivable pairing helper for /_fabric/agents/pair.
const problem = document.querySelector("#pair-problem");
const registerForm = document.querySelector("#pair-register");
const registerResult = document.querySelector("#pair-register-result");
const confirmForm = document.querySelector("#pair-confirm");
const confirmResult = document.querySelector("#pair-confirm-result");
const claimForm = document.querySelector("#pair-claim");
const claimResult = document.querySelector("#pair-claim-result");

let pendingAgentId = "";

const showToken = (container, label, token) => {
  container.hidden = false;
  const codeEl = document.createElement("code");
  codeEl.textContent = token;
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "ide-btn";
  copyBtn.textContent = "Copy token";
  copyBtn.addEventListener("click", async () => {
    const ok = await navigator.clipboard.writeText(token).then(() => true, () => false);
    copyBtn.textContent = ok ? "Copied" : "Select & copy";
  });
  container.replaceChildren(`${label} (shown once — pass as Authorization: Bearer or at /_fabric/mcp): `, codeEl, " ", copyBtn);
};

registerForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  problem.textContent = "";
  const data = Object.fromEntries(new FormData(registerForm));
  const payload = { name: String(data.name || "").trim() };
  if (String(data.accountId || "").trim()) payload.accountId = String(data.accountId).trim();
  try {
    const res = await fetch("/_fabric/agents/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || "Registration failed");
    pendingAgentId = body.agentId;
    registerResult.hidden = false;
    const link = document.createElement("a");
    link.href = body.verifyUrl;
    link.textContent = body.verifyUrl;
    const idEl = document.createElement("code");
    idEl.textContent = body.agentId;
    registerResult.replaceChildren("Registered! agentId: ", idEl, ". Send this link to your human to approve: ", link);
    confirmForm.hidden = false;
    confirmForm.elements.code.focus();
  } catch (error) {
    problem.textContent = error.message;
  }
});

confirmForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  problem.textContent = "";
  const code = String(new FormData(confirmForm).get("code") || "").trim();
  try {
    const res = await fetch("/_fabric/agents/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agentId: pendingAgentId, code }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || "Confirmation failed");
    showToken(confirmResult, `Paired ${body.agentName} with ${body.account.name}`, body.token);
  } catch (error) {
    problem.textContent = error.message;
  }
});

claimForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  problem.textContent = "";
  const data = Object.fromEntries(new FormData(claimForm));
  try {
    const res = await fetch("/_fabric/agents/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ claimCode: String(data.claimCode || "").trim(), name: String(data.name || "").trim() }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || "Claim failed");
    showToken(claimResult, `Paired ${body.agentName} with ${body.account.name}`, body.token);
  } catch (error) {
    problem.textContent = error.message;
  }
});
