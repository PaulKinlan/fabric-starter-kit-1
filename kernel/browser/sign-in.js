// Passkeys on the owner page.
const problem = document.querySelector("#problem");
// From the link that `npm run claim` makes.
const given = new URLSearchParams(location.hash.slice(1)).get("code"), field = document.querySelector("#set-up [name=code]");
if (given && field) {
  field.value = given;
  field.closest("label").hidden = true;
  history.replaceState(null, "", location.pathname);
}
const step = async (name, body) => {
  const response = await fetch(`/_fabric/admin/sign-in/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
};
const trying = (work) => async (event) => {
  event.preventDefault();
  problem.textContent = "";
  try { await work(event); location.assign("/_fabric/admin"); } catch (error) { problem.textContent = error.message; }
};

document.querySelector("#sign-in")?.addEventListener("click", trying(async () => {
  const { options, id } = await step("options", {});
  const passkey = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
  await step("check", { id, response: passkey.toJSON() });
}));

document.querySelector("#set-up")?.addEventListener("submit", trying(async (event) => {
  const { code, name } = Object.fromEntries(new FormData(event.target));
  const { options, id } = await step("new-options", { code, name });
  const passkey = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
  await step("new", { code, id, response: passkey.toJSON() });
}));
