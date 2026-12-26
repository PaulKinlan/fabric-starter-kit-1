// Buttons that copy a field. `data-copy` is the id of the field.
for (const button of document.querySelectorAll("[data-copy]")) {
  const field = document.getElementById(button.dataset.copy), name = button.textContent;
  let timer;
  button.setAttribute("aria-live", "polite");
  button.addEventListener("click", async () => {
    const copied = await navigator.clipboard.writeText(field.value).then(() => true, () => false);
    if (!copied) field.select(); // Some browsers refuse. Then the words are ready to be copied by hand.
    button.textContent = copied ? "Copied" : "Copy the selected text";
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = name; }, 2500);
  });
}
