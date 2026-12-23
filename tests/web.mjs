// Checks the site in a real browser against a real bridge with a throwaway home folder.
// Run: BRIDGE_BIN=<path to bkjr-bridge> node tests/web.mjs   (needs the playwright package and tmux)
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const pw = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const root = path.resolve(import.meta.dirname, "..");
const bin = path.resolve(process.env.BRIDGE_BIN ?? "");
const shots = process.env.SHOTS;
const types = { html: "text/html", css: "text/css", js: "text/javascript", json: "application/json", webmanifest: "application/manifest+json", png: "image/png", webp: "image/webp", woff2: "font/woff2" };
const site = createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(new URL(q.url, "http://x").pathname));
  if (p.endsWith("/")) p += "index.html";
  if (!p.startsWith(root) || !existsSync(p)) return r.writeHead(404).end();
  r.writeHead(200, { "content-type": types[p.split(".").pop()] ?? "text/plain" }).end(readFileSync(p));
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const origin = "http://localhost:" + site.address().port;

const home = realpathSync(mkdtempSync(path.join(tmpdir(), "bkjr-web-")));
mkdirSync(path.join(home, "store"));
const fake = path.join(home, "fake-tool");
writeFileSync(fake, '#!/bin/sh\necho "TASK $*"\nprintf "Do you want to proceed?\\n❯ 1. Yes\\n  2. No\\n"\nstty -icanon -echo\na=$(dd bs=1 count=1 2>/dev/null)\nclear\necho "ANSWER[$a]"\nsleep 60\n');
chmodSync(fake, 0o755);
const socket = "bkjr-web-" + process.pid;
const env = { HOME: home, PATH: process.env.PATH, SHELL: "/bin/sh", BKJR_BRIDGE_NAME: "Test Mac" };
const cli = (...a) => spawnSync(bin, a, { env, encoding: "utf8" });
const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
assert.equal(cli("setup", "--yes", "--reach", "local", "--port", String(port), "--with-apps").status, 0);
const cfgFile = path.join(home, ".bkjr-bridge/config.json");
const cfg = JSON.parse(readFileSync(cfgFile, "utf8"));
Object.assign(cfg, { tmux_socket: socket, web_origins: [...cfg.web_origins, origin], apps: [{ id: "muse", command: ["~/fake-tool"] }] });
writeFileSync(cfgFile, JSON.stringify(cfg));
let bridge;
const start = async () => { bridge = spawn(bin, ["serve"], { env, stdio: ["ignore", "ignore", "inherit"] }); for (let i = 0; i < 60 && !(await fetch("http://127.0.0.1:" + port + "/healthz").then((r) => r.ok, () => false)); i++) await sleep(100); };
await start();
process.on("exit", () => { bridge?.kill(); spawnSync("tmux", ["-L", socket, "kill-server"]); });
const shortCode = () => /\b[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}\b/.exec(cli("pair", "--text").stdout)[0];

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log("ok  " + name); };
const problems = [];
const open = async (engine, opts) => {
  const b = await pw[engine].launch();
  const c = await b.newContext(opts);
  c.on("page", (p) => { p.on("pageerror", (e) => problems.push(e.message)); p.on("console", (m) => { if (/Content Security|Refused/.test(m.text())) problems.push(m.text() + " " + p.url() + " " + JSON.stringify(m.location())); }); });
  return { b, c, p: await c.newPage() };
};
const snap = (p, n) => shots && p.screenshot({ path: path.join(shots, n + ".png") });
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

await check("no em dashes, no outside addresses, offline list is current", () => {
  const own = ["index.html", "landing.js", "install.js", "manifest.webmanifest", ...readdirSync(path.join(root, "app")).map((f) => "app/" + f)];
  for (const f of own) assert.ok(!/\u2014|&mdash;/.test(readFileSync(path.join(root, f), "utf8")), f);
  execFileSync("node", ["scripts/stamp.mjs", "--check"], { cwd: root });
});

const { b, c, p } = await open("chromium", { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
await check("landing page explains setup and offers the install button", async () => {
  await p.goto(origin + "/");
  assert.ok(await p.locator("header [data-install]").isVisible());
  assert.ok(await p.locator("#soon").isVisible() && !(await p.locator("#ready").isVisible()));
  await p.locator("header [data-install]").click();
  assert.ok(await p.locator("#install-steps").isVisible());
  await p.locator("#install-steps button").click();
  await snap(p, "landing");
});
await check("manifest and icons are valid and Chrome finds the app installable", async () => {
  const m = await (await fetch(origin + "/manifest.webmanifest")).json();
  for (const i of m.icons) assert.equal((await fetch(origin + i.src)).status, 200);
  await p.evaluate(() => navigator.serviceWorker.ready);
  const { installabilityErrors } = await (await c.newCDPSession(p)).send("Page.getInstallabilityErrors");
  assert.deepEqual(installabilityErrors.filter((e) => e.errorId !== "in-incognito"), []);
});
await check("a wrong code is explained and pairs nothing", async () => {
  await p.goto(origin + "/app/#pair");
  await p.locator("[name=code]").fill("ABCD-2345");
  await p.locator("[name=address]").fill("localhost:" + port);
  await p.locator(".pairing [type=submit]").click();
  await p.waitForFunction(() => document.querySelector(".pairing .error").textContent);
  assert.equal(await p.evaluate(() => localStorage.getItem("bkjr.computers.v1")), null);
});
await check("the short code pairs this browser", async () => {
  await p.locator("[name=code]").fill(shortCode().toLowerCase());
  await p.locator(".pairing [type=submit]").click();
  await p.locator(".lamp[data-state=on]").waitFor();
  assert.equal(await p.locator("#computer-name").textContent(), "Test Mac");
});
const text = (page) => page.locator(".xterm-rows").innerText();
const sees = async (page, s) => { for (let i = 0; i < 80; i++) { if ((await text(page)).includes(s)) return; await sleep(100); } assert.fail("never saw " + s + "\n" + (await text(page))); };
await check("new terminal streams live, keys and text both arrive", async () => {
  await p.getByRole("button", { name: "New", exact: true }).click();
  await p.getByLabel("Folder").fill("~/store");
  await p.getByRole("button", { name: "Open", exact: true }).click();
  await p.locator(".over").waitFor({ state: "hidden" });
  await p.locator(".xterm").click();
  await p.keyboard.type("echo live-$((40+2))\n");
  await sees(p, "live-42");
  await p.getByLabel("Text to send").fill("echo sent-$((50+1)); echo '; done'");
  await p.keyboard.press("Enter");
  await sees(p, "sent-51");
  await p.getByLabel("Text to send").fill("sleep 99");
  await p.keyboard.press("Enter");
  await sleep(500);
  await p.getByRole("button", { name: "Ctrl C" }).click();
  await p.keyboard.type("echo back-$((60+3))\n");
  await p.locator(".xterm").click();
  await p.keyboard.type("echo back-$((60+3))\n");
  await sees(p, "back-63");
});
await check("rename shows as text, never as markup", async () => {
  await p.getByRole("button", { name: "Rename" }).click();
  await p.getByLabel("Name").fill("<img src=x> notes");
  await p.getByRole("button", { name: "Save" }).click();
  await p.locator(".sessions strong", { hasText: "<img src=x> notes" }).waitFor();
  assert.equal(await p.locator("main img").count(), 0);
});
await check("a dropped connection offers a way back and recovers", async () => {
  bridge.kill();
  await p.getByRole("button", { name: "Reconnect" }).waitFor();
  await start();
  await p.getByRole("button", { name: "Reconnect" }).click();
  await p.locator(".over").waitFor({ state: "hidden" });
  await sees(p, "back-63");
});
await check("a task goes to the chosen tool and its question is answered from here", async () => {
  await p.locator(".tabs a", { hasText: "Apps" }).click();
  await p.getByLabel("Task").fill("check the store; then stop");
  await p.locator(".choice", { hasText: "Muse" }).first().click();
  await p.getByRole("button", { name: "Start in Muse" }).click();
  await p.locator(".job .approval").waitFor({ timeout: 15000 });
  await snap(p, "apps-live");
  await p.locator(".job .approval button", { hasText: "Yes" }).click();
  await p.locator(".job pre", { hasText: "ANSWER[" }).waitFor({ timeout: 15000 });
});
await check("usage shows readings, and a typed reading is marked cached", async () => {
  await p.locator(".tabs a", { hasText: "Usage" }).click();
  await p.locator("#app-perplexity").waitFor();
  assert.match(await p.locator("#app-perplexity .badge").textContent(), /No reading/);
  await p.locator("#app-perplexity").getByRole("button", { name: "Enter a reading" }).click();
  await p.getByLabel("Percent used").fill("64");
  await p.getByRole("button", { name: "Save" }).click();
  await p.locator("#app-perplexity .badge[data-tier=cached]").waitFor();
  assert.equal(await p.locator("#app-perplexity .pct").textContent(), "64%");
});
await check("the shell opens offline and says the computer is not answering", async () => {
  await c.setOffline(true);
  await p.reload();
  await p.locator(".lamp[data-state=off]").waitFor();
  await p.goto(origin + "/");
  assert.ok(await p.locator(".hero h1").isVisible());
  await c.setOffline(false);
  const kept = await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).origin)))).flat());
  assert.ok(kept.length && kept.every((o) => o === origin));
});
await check("unpair cancels the key on the computer too", async () => {
  await p.goto(origin + "/app/#usage");
  await p.locator(".lamp[data-state=on]").waitFor();
  await p.locator("#computer").click();
  await p.locator(".comp summary").click();
  await p.getByRole("button", { name: "Unpair", exact: true }).click();
  await p.locator(".welcome").waitFor();
  assert.ok(!/(Mac|Chrome)/.test(cli("devices").stdout.replace(/Test Mac/g, "")), cli("devices").stdout);
});
for (const [name, engine, w, h] of [["desktop", "chromium", 1280, 800], ["ipad", "webkit", 834, 1112], ["phone", "webkit", 390, 750]]) {
  await check(name + " (" + engine + ") sample mode fits on every view", async () => {
    const s = await open(engine, { viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: name !== "desktop" });
    await s.p.goto(origin + "/");
    assert.ok(await fits(s.p), "landing overflows");
    if (shots) await s.p.screenshot({ path: path.join(shots, "landing-" + name + ".png"), fullPage: true });
    await s.p.goto(origin + "/app/");
    await s.p.locator(".welcome").waitFor();
    await snap(s.p, "welcome-" + name);
    await s.p.goto(origin + "/app/#demo");
    await s.p.goto(origin + "/app/#terminals/demo-1");
    await s.p.locator(".sessions a").first().waitFor({ state: "attached" });
    if (!(await s.p.evaluate(() => document.querySelector(".terminals")?.hasAttribute("data-open")))) await s.p.locator(".sessions a").first().click();
    await s.p.locator(".ask .approval").waitFor();
    await sleep(500);
    assert.ok(await fits(s.p), "terminals overflow");
    await snap(s.p, "terminals-" + name);
    for (const v of ["apps", "usage"]) {
      await s.p.locator(".tabs a[href='#" + v + "']").click();
      await s.p.locator(v === "apps" ? ".job" : ".meter").first().waitFor();
      assert.ok(await s.p.locator("header [data-install]").isVisible());
      assert.ok(await fits(s.p), v + " overflows");
      await snap(s.p, v + "-" + name);
    }
    await s.b.close();
  });
}
await b.close();
// Taking a WebKit screenshot adds a style of Playwright's own, which the page rightly refuses.
assert.deepEqual(problems.filter((x) => !(shots && x.startsWith("Refused to apply a stylesheet"))), []);
console.log(passed + " checks passed");
process.exit(0);
