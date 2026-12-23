// "Install app" button for every page, and the offline shell.
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const safariMac = !ios && /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
let ready = null;

const steps = ios
  ? ["Open this page in Safari.", "Tap the Share button.", "Choose Add to Home Screen, then Add."]
  : safariMac
    ? ["In the menu bar, choose File.", "Choose Add to Dock, then Add."]
    : /Android/.test(ua)
      ? ["Open your browser's menu.", "Choose Install app or Add to Home screen."]
      : ["In Chrome or Edge, look for the install icon at the right end of the address bar.", "Or open the browser menu and choose Install Bkjr."];

function showSteps() {
  let d = document.getElementById("install-steps");
  if (!d) {
    d = document.createElement("dialog");
    d.id = "install-steps";
    d.className = "sheet";
    d.setAttribute("aria-labelledby", "install-title");
    const h = document.createElement("h2");
    h.id = "install-title";
    h.textContent = "Install Bkjr";
    const ol = document.createElement("ol");
    ol.append(...steps.map((s) => Object.assign(document.createElement("li"), { textContent: s })));
    const b = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Done" });
    b.onclick = () => d.close();
    d.append(h, ol, b);
    document.body.append(d);
  }
  d.showModal();
}

const buttons = () => document.querySelectorAll("[data-install]");
if (standalone) buttons().forEach((b) => (b.hidden = true));
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); ready = e; });
addEventListener("appinstalled", () => { ready = null; buttons().forEach((b) => (b.hidden = true)); });
document.addEventListener("click", async (e) => {
  if (!e.target.closest?.("[data-install]")) return;
  if (!ready) return showSteps();
  const p = ready;
  ready = null; // a prompt can be used once
  await p.prompt();
});

if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("/sw.js").catch(() => {});
