document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-copy]");
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; }
  setTimeout(() => (b.textContent = "Copy"), 2000);
});
// release.json says what is really published, so this page never offers an install that does not exist.
try {
  const r = await (await fetch("/release.json", { cache: "no-cache" })).json();
  const pkg = typeof r.pkg === "string" && r.pkg.startsWith("https://") ? r.pkg : null;
  if (r.npm === true) {
    document.getElementById("ready").hidden = false;
    document.getElementById("soon").hidden = true;
    if (pkg) { document.getElementById("pkg-link").href = pkg; document.getElementById("pkg").hidden = false; }
  }
} catch { /* the page already says early access */ }
