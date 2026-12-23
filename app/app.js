import { Bridge, BridgeError, computers, normalizeAddress, normalizeCode, pair, readInvite } from "./bridge.js";

const $ = (id) => document.getElementById(id);
const main = $("main");

/** el("button", { class: "btn", onclick }, "Text", child). Text is always text, never HTML. */
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) n[k] = v;
    else if (k === "class") n.className = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((x) => x != null && x !== false));
  return n;
}
const button = (label, onclick, cls = "btn") => el("button", { type: "button", class: cls, onclick }, label);
const field = (label, input, hint) => el("label", { class: "field" }, el("span", {}, label), input, hint && el("small", {}, hint));

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 4500);
}
/** Run a button's work once at a time, and say plainly what went wrong. */
const act = (fn) => async (e) => {
  e?.preventDefault?.();
  const b = e?.submitter ?? e?.currentTarget;
  if (b?.disabled) return;
  if (b) b.disabled = true;
  try { await fn(e); } catch (x) { toast(x instanceof BridgeError ? x.message : "That did not work. Try again."); console.error(x); }
  finally { if (b) b.disabled = false; }
};

function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return !Number.isFinite(m) ? "" : m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " hr ago" : Math.round(m / 1440) + " days ago";
}
function until(iso) {
  const m = Math.ceil((Date.parse(iso) - Date.now()) / 60000);
  if (!Number.isFinite(m)) return "";
  if (m <= 0) return "Reset due";
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return "Resets in " + (d ? d + "d " + h + "h" : h ? h + "h " + (m % 60) + "m" : m + "m");
}

// ---------- state ----------
let bridge = null;      // Bridge or DemoBridge
let leave = () => {};   // stops the current view's timers and streams
let epoch = 0;          // changes on every view switch, so late answers are dropped

function lamp(state, note = "") {
  $("lamp").dataset.state = state;
  $("computer-name").textContent = bridge ? bridge.name : "No computer";
  $("computer").setAttribute("aria-label", bridge ? bridge.name + ", " + (state === "on" ? "connected" : state === "off" ? "not answering" : "connecting") : "No computer paired");
  $("notice").textContent = note;
  $("notice").hidden = !note;
}

/** Ask the bridge something. Keeps the status light honest. */
async function ask(p) {
  try {
    const v = await p;
    lamp("on", bridge?.demo ? "Sample data. Nothing here is connected to a computer." : "");
    return v;
  } catch (e) {
    if (e.status === 401 && !bridge?.demo) lamp("off", "This browser is no longer paired with " + bridge.name + ", or its clock is wrong. Pair again to reconnect.");
    else if (!e.status) lamp("off", navigator.onLine ? e.message : "This device is offline.");
    throw e;
  }
}

/** Repeat fn while the page is visible. Slower after failures. */
function poll(fn, ms) {
  let stop = false, timer, fails = 0, turn = 0;
  const tick = async () => {
    clearTimeout(timer);
    if (stop) return;
    const mine = ++turn;
    if (!document.hidden) { try { await fn(); fails = 0; } catch (e) { fails++; if (!(e instanceof BridgeError)) console.error(e); } }
    if (!stop && mine === turn) timer = setTimeout(tick, Math.min(ms * 2 ** Math.min(fails, 4), 60000));
  };
  const wake = () => { if (!document.hidden) tick(); };
  document.addEventListener("visibilitychange", wake);
  tick();
  return { now: tick, stop() { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); } };
}

// ---------- pairing ----------
function deviceName() {
  const ua = navigator.userAgent;
  const what = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "Computer";
  const how = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return what + " " + how;
}

function openPairing() {
  let stopCamera = () => {};
  const d = el("dialog", { class: "sheet pairing", "aria-labelledby": "pair-title" });
  const error = el("p", { class: "error", role: "alert" });
  const code = el("input", { name: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "ABCD-2345", maxlength: "4000", required: true, class: "mono" });
  const address = el("input", { name: "address", inputmode: "url", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "my-mac.tail1234.ts.net", class: "mono" });
  const finish = async (invite) => {
    error.textContent = "";
    try {
      const c = await pair(invite, deviceName());
      computers.add(c);
      connect();
      d.close();
      toast("Paired with " + c.name + ".");
      if (location.hash === "#terminals") route(); else location.hash = "#terminals";
    } catch (x) { error.textContent = x instanceof BridgeError ? x.message : "Pairing did not work. Try again."; }
  };
  const video = el("video", { playsinline: true, muted: true, "aria-label": "Camera view for scanning the QR code" });
  const frame = el("div", { class: "scan", hidden: true }, video);
  const scan = button("Scan the QR code", act(async () => {
    error.textContent = "";
    try {
      const { startScan } = await import("./qr.js");
      frame.hidden = false;
      stopCamera = await startScan(video, (text) => { const i = readInvite(text); if (!i) return false; frame.hidden = true; finish(i); return true; });
    } catch {
      frame.hidden = true;
      error.textContent = "The camera is not available. Type the code instead.";
    }
  }), "btn primary wide");
  const form = el("form", { onsubmit: act(async () => {
    const invite = readInvite(code.value);
    if (invite) return finish(invite);
    const c = normalizeCode(code.value), url = normalizeAddress(address.value);
    if (!c) { error.textContent = "The code is 8 letters and numbers, like ABCD-2345."; code.focus(); return; }
    if (!url) { error.textContent = "Enter the address shown next to the code. It starts with https."; address.focus(); return; }
    await finish({ url, code: c });
  }) },
    field("Code", code, "Shown on your computer. Works once, for 10 minutes."),
    field("Bridge address", address, "Shown next to the code."),
    el("div", { class: "row" }, el("button", { class: "btn", type: "submit" }, "Pair"), button("Cancel", () => d.close(), "btn quiet")));
  d.append(
    el("h2", { id: "pair-title" }, "Pair a computer"),
    el("p", {}, "On that computer, run this. It shows a QR code and a short code."),
    command("bkjr-bridge pair"),
    scan, frame, el("div", { class: "or" }, "or type it"), form, error,
    el("p", { class: "fine" }, "This browser gets its own key, kept in this browser only. You can unpair it at any time."));
  d.onclose = () => { stopCamera(); d.remove(); };
  document.body.append(d);
  d.showModal();
}

function command(text) {
  return el("div", { class: "command" }, el("code", {}, text), button("Copy", act(async () => { await navigator.clipboard.writeText(text); toast("Copied."); }), "btn quiet small"));
}

function openComputers() {
  if (!bridge) return openPairing();
  const { list, active } = computers.read();
  const d = el("dialog", { class: "sheet", "aria-labelledby": "comp-title" });
  const drop = (c, revoke) => act(async () => {
    if (revoke) await new Bridge(c).post("devices/self/revoke");
    computers.remove(c.deviceId);
    d.close(); connect(); route();
    toast(revoke ? "Unpaired from " + c.name + "." : c.name + " removed from this browser.");
  });
  d.append(el("h2", { id: "comp-title" }, "Computers"),
    el("ul", { class: "plain" }, list.map((c) => el("li", { class: "comp" },
      el("div", {}, el("strong", {}, c.name), el("small", { class: "mono" }, new URL(c.url).host)),
      c.deviceId === active && !bridge.demo ? el("span", { class: "badge" }, "In use") : button("Use", () => { computers.use(c.deviceId); d.close(); connect(); route(); }, "btn small"),
      el("details", {}, el("summary", {}, "Unpair"),
        el("p", { class: "fine" }, "Unpair cancels this browser's key on that computer. If the computer is off, forget it here and unpair it there later with bkjr-bridge devices."),
        el("div", { class: "row" }, button("Unpair", drop(c, true), "btn small"), button("Forget here only", drop(c, false), "btn quiet small")))))),
    list.length ? null : el("p", {}, "You are looking at sample data."),
    el("div", { class: "row" }, button("Pair a computer", () => { d.close(); openPairing(); }, "btn primary"), button("Close", () => d.close(), "btn quiet")));
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
}

function welcome() {
  main.replaceChildren(el("section", { class: "welcome" },
    el("h1", {}, "Connect your computer"),
    el("ol", { class: "steps" },
      el("li", {}, el("h2", {}, "Install the bridge on your Mac"), el("p", {}, "It is a small program that runs on your own computer."), el("p", {}, el("a", { href: "/#install" }, "Install steps"))),
      el("li", {}, el("h2", {}, "Show a pairing code"), command("bkjr-bridge pair")),
      el("li", {}, el("h2", {}, "Pair this browser"), el("p", {}, "Scan the QR code, or type the short code."), button("Pair a computer", openPairing, "btn primary"))),
    el("p", {}, "Only looking? ", el("a", { href: "#demo" }, "Try it with sample data"), ".")));
}

// ---------- approvals ----------
/** The question a tool is asking, with its own answers as buttons. */
function approval(t, after) {
  const p = t.prompt;
  return el("div", { class: "approval", role: "group", "aria-label": "Question from " + t.title },
    el("strong", { class: "needs" }, "Waiting for your answer"),
    el("pre", {}, p.text),
    el("div", { class: "row" }, p.choices.map((c, i) => button(c.label, act(async () => {
      try { await bridge.post("terminals/" + t.id + "/answer", { promptId: p.id, key: c.key }); }
      finally { await after?.(); }
    }), i ? "btn" : "btn primary"))));
}

const STATE = { waiting: "Needs you", working: "Working", idle: "Idle", ended: "Ended" };
const appName = { shell: "Shell", claude: "Claude", codex: "ChatGPT Codex", gemini: "Gemini", agy: "Antigravity", grok: "Grok", muse: "Muse", copilot: "GitHub Copilot" };
const stateTag = (s) => el("span", { class: "state", "data-state": s }, STATE[s] ?? s);

// ---------- terminals ----------
const KEYS = [["Esc", "\x1b"], ["Tab", "\t"], ["Ctrl C", "\x03"], ["Ctrl D", "\x04"], ["Ctrl R", "\x12"], ["↑", "\x1b[A", "Up"], ["↓", "\x1b[B", "Down"], ["←", "\x1b[D", "Left"], ["→", "\x1b[C", "Right"], ["Enter", "\r"], ["y", "y"], ["n", "n"], ["/", "/"], ["|", "|"], ["~", "~"]];

async function terminalsView(openId) {
  const mine = epoch;
  let list = [], open = null, term = null, live = null, stopped = false, opening = 0, promptShown = null;
  const { createTerminal } = await import("./terminal.js");
  if (mine !== epoch) return;

  const items = el("ul", { class: "plain sessions" });
  const title = el("h1", {}, "Terminal"), tag = el("span");
  const screen = el("div", { class: "screen" });
  const ask1 = el("div", { class: "ask" });
  const box = el("textarea", { rows: "1", placeholder: "Type or paste, then send", "aria-label": "Text to send", autocapitalize: "none", spellcheck: "false", enterkeyhint: "send" });
  const composer = el("form", { class: "composer", onsubmit: act(async () => {
    if (!open || !box.value) return;
    await bridge.post("terminals/" + open + "/input", { text: box.value, enter: true });
    box.value = "";
  }) }, box, el("button", { class: "btn", type: "submit" }, "Send"));
  box.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); composer.requestSubmit(); } };
  const keys = el("div", { class: "keys", role: "toolbar", "aria-label": "Quick keys" }, KEYS.map(([label, seq, name]) =>
    el("button", { type: "button", class: "key", "aria-label": name, onpointerdown: (e) => e.preventDefault(), onclick: () => live?.send(/^\x1b\[[A-D]$/.test(seq) && term?.appCursor() ? seq.replace("[", "O") : seq) }, label)));
  const over = el("div", { class: "over", hidden: true });
  const pane = el("section", { class: "pane" },
    el("header", {}, el("a", { class: "back", href: "#terminals", "aria-label": "All terminals" }, "Back"), title, tag,
      button("Rename", act(rename), "btn quiet small"), button("Close", act(close), "btn quiet small")),
    el("div", { class: "stage" }, screen, over), ask1, keys, composer);
  const root = el("div", { class: "terminals" },
    el("aside", {}, el("header", {}, el("h1", {}, "Terminals"), button("New", newTerminal, "btn small")), items), pane);
  main.replaceChildren(root);

  function paint() {
    items.replaceChildren(...list.map((t) => el("li", {}, el("a", { href: "#terminals/" + encodeURIComponent(t.id), "aria-current": t.id === open ? "true" : null },
      el("strong", {}, t.title), stateTag(t.state), el("small", {}, [appName[t.app] ?? t.app, t.folder, ago(t.activeAt)].filter(Boolean).join(", "))))));
    if (!list.length) items.append(el("li", { class: "empty" }, "No terminals are open."));
    const t = list.find((x) => x.id === open);
    if (t) {
      title.textContent = t.title;
      tag.replaceChildren(stateTag(t.state));
      if ((t.prompt?.id ?? null) !== promptShown) { // leave the buttons alone while the question is the same
        promptShown = t.prompt?.id ?? null;
        ask1.replaceChildren(...(t.prompt ? [approval(t, () => loop.now())] : []));
      }
    }
  }
  async function refresh() {
    const r = await ask(bridge.get("terminals"));
    if (mine !== epoch) return;
    list = r.terminals;
    if (!open && !openId && list.length && matchMedia("(min-width: 800px)").matches) return history.replaceState(null, "", "#terminals/" + encodeURIComponent(list[0].id)), show(list[0].id);
    paint();
  }
  function say(text, ...more) { over.hidden = !text; over.replaceChildren(...(text ? [el("p", {}, text), ...more] : [])); }

  async function attach(id) {
    const turn = ++opening;
    live?.close(); live = null;
    say("Connecting");
    try {
      const s = await bridge.stream(id, {
        onData: (b) => { if (turn === opening) term.write(b); },
        onEnd: (gone) => {
          if (turn !== opening || stopped) return;
          live = null;
          if (gone) say("This terminal has ended.");
          else say("Disconnected", button("Reconnect", () => attach(id)));
        },
      });
      if (turn !== opening || stopped) return s.close();
      live = s;
      term.reset();
      const { cols, rows } = term.fit();
      s.resize(cols, rows);
      say("");
    } catch (e) {
      if (turn !== opening || stopped) return;
      say(e instanceof BridgeError ? e.message : "The live view could not open.", button("Try again", () => attach(id)));
    }
  }
  function show(id) {
    open = id; openId = id;
    root.dataset.open = "";
    if (!term) {
      term = createTerminal(screen, { onInput: (d) => live?.send(d), onResize: (c, r) => live?.resize(c, r) });
    }
    promptShown = undefined;
    paint();
    if (!list.some((t) => t.id === id)) loop.now(); // just made, so not in the last list
    attach(id);
  }
  async function rename() {
    const t = list.find((x) => x.id === open);
    if (!t) return;
    const name = await askText("Rename terminal", "Name", t.title);
    if (name) { await bridge.post("terminals/" + open + "/rename", { title: name }); await loop.now(); }
  }
  async function close() {
    if (!open || !(await confirmBox("Close this terminal?", "Anything still running in it will stop.", "Close terminal"))) return;
    await bridge.post("terminals/" + open + "/close");
    location.hash = "#terminals";
  }
  async function newTerminal() {
    const r = await startForm();
    if (r) location.hash = "#terminals/" + encodeURIComponent(r);
  }

  const loop = poll(refresh, 4000);
  // A phone that slept comes back with a dead connection. Reopen it without being asked.
  const wake = () => { if (!document.hidden && open && !live) attach(open); };
  document.addEventListener("visibilitychange", wake);
  leave = () => { stopped = true; loop.stop(); live?.close(); term?.dispose(); document.removeEventListener("visibilitychange", wake); };
  if (openId) show(openId);
  return { show, home() { open = openId = null; opening++; live?.close(); live = null; delete root.dataset.open; paint(); loop.now(); } };
}

function dialog(titleText, body, okText) {
  return new Promise((done) => {
    let value = null;
    const d = el("dialog", { class: "sheet" },
      el("form", { onsubmit: act(async (e) => { value = await body.ok(e); if (value != null) d.close(); }) },
        el("h2", {}, titleText), body.nodes,
        el("div", { class: "row" }, el("button", { class: "btn primary", type: "submit" }, okText), button("Cancel", () => d.close(), "btn quiet"))));
    d.onclose = () => { d.remove(); done(value); };
    document.body.append(d);
    d.showModal();
  });
}
const confirmBox = (t, text, ok) => dialog(t, { nodes: [el("p", {}, text)], ok: async () => true }, ok);
const askText = (t, label, start) => {
  const i = el("input", { value: start, maxlength: "60", required: true });
  return dialog(t, { nodes: [field(label, i)], ok: async () => i.value.trim() || null }, "Save");
};

async function startForm() {
  const { apps, enabled } = await ask(bridge.get("apps"));
  const ready = enabled ? apps.filter((a) => a.kind === "bridge" && a.installed) : [];
  const pick = el("select", {}, el("option", { value: "shell" }, "Shell"), ready.map((a) => el("option", { value: a.id }, a.name)));
  const folder = el("input", { value: "~", class: "mono", autocapitalize: "none", spellcheck: "false" });
  return dialog("New terminal", { nodes: [field("Run", pick), field("Folder", folder)], ok: async () => (await bridge.post("terminals", { app: pick.value, folder: folder.value.trim() || "~" })).id }, "Open");
}

// ---------- apps ----------
function appsView() {
  const mine = epoch;
  const task = el("textarea", { rows: "4", placeholder: "Find out why the checkout page is slow and fix it", maxlength: "20000", required: true });
  const folder = el("input", { value: "~", class: "mono", autocapitalize: "none", spellcheck: "false" });
  const choices = el("div", { class: "choices" });
  const folderField = field("Folder", folder, "Where the tool starts working.");
  const go = el("button", { class: "btn primary", type: "submit" }, "Start");
  const hint = el("p", { class: "fine" });
  const running = el("div", { class: "running" });
  let apps = [], chosen = localStorage.getItem("bkjr.app") ?? "";
  const current = () => apps.find((a) => a.id === chosen);

  const form = el("form", { class: "send", onsubmit: act(async () => {
    const a = current();
    if (!a) return toast("Choose where to send it.");
    if (a.kind === "link") {
      const w = window.open(a.openUrl, "_blank");
      if (w) w.opener = null;
      await navigator.clipboard.writeText(task.value);
      return toast("Task copied. Paste it into " + a.name + ".");
    }
    await bridge.post("terminals", { app: a.id, task: task.value, folder: folder.value.trim() || "~" });
    task.value = "";
    toast("Started in " + a.name + ".");
    await loop.now();
  }) }, el("h1", {}, "Send a task"), field("Task", task), choices, folderField, hint, go);
  main.replaceChildren(el("div", { class: "apps" }, form, el("section", {}, el("h2", {}, "Running on this computer"), running)));

  function sync() {
    const a = current();
    folderField.hidden = a?.kind === "link";
    go.textContent = a?.kind === "link" ? "Copy and open " + a.name : a ? "Start in " + a.name : "Start";
    hint.textContent = a?.kind === "link" ? a.name + " has no way in from here, so this copies your task and opens its page." : "";
  }
  function paintChoices(enabled) {
    const radio = (a) => el("label", { class: "choice" }, el("input", { type: "radio", name: "app", value: a.id, checked: a.id === chosen, disabled: a.kind === "bridge" && (!enabled || !a.installed), onchange: () => { chosen = a.id; localStorage.setItem("bkjr.app", chosen); sync(); } }), el("span", {}, a.name), a.kind === "bridge" && !a.installed ? el("small", {}, "Not installed") : null);
    const here = apps.filter((a) => a.kind === "bridge").sort((a, b) => b.installed - a.installed), away = apps.filter((a) => a.kind === "link");
    choices.replaceChildren(
      el("fieldset", {}, el("legend", {}, "Runs on your computer"), here.map(radio), enabled ? null : el("p", { class: "fine" }, "Starting tools from other devices is turned off on this computer. Turn it on there with bkjr-bridge setup.")),
      el("fieldset", {}, el("legend", {}, "Opens the app's page"), away.map(radio)));
  }
  (async () => {
    try {
      const r = await ask(bridge.get("apps"));
      if (mine !== epoch) return;
      apps = r.apps;
      const usable = (a) => a.kind === "link" || (a.installed && r.enabled);
      if (!current() || !usable(current())) chosen = apps.find(usable)?.id ?? "";
      paintChoices(r.enabled); sync();
    } catch (e) { if (mine === epoch) choices.replaceChildren(el("p", { class: "error" }, e.message)); }
  })();

  const cards = new Map(); // terminal id -> { node, key }
  const loop = poll(async () => {
    const { terminals } = await ask(bridge.get("terminals"));
    const tools = terminals.filter((t) => t.app !== "shell" || t.state === "waiting").sort((a, b) => (b.state === "waiting") - (a.state === "waiting")).slice(0, 8);
    const shots = await Promise.all(tools.map((t) => bridge.get("terminals/" + t.id + "/screen").then((r) => r.screen, () => "")));
    if (mine !== epoch) return;
    tools.forEach((t, i) => {
      const tail = shots[i].trimEnd().split("\n").slice(-12).join("\n");
      const key = JSON.stringify([t.title, t.state, t.prompt?.id, t.prompt ? "" : tail]);
      if (cards.get(t.id)?.key === key) return;
      cards.set(t.id, { key, node: el("article", { class: "job" },
        el("header", {}, el("h3", {}, t.title), stateTag(t.state)),
        el("small", {}, [appName[t.app] ?? t.app, t.folder].filter(Boolean).join(", ")),
        t.prompt ? approval(t, () => loop.now()) : el("pre", {}, tail || "No output yet."),
        el("a", { href: "#terminals/" + encodeURIComponent(t.id) }, "Open terminal")) });
    });
    const nodes = tools.length ? tools.map((t) => cards.get(t.id).node) : [el("p", { class: "empty" }, "Tasks you start show up here, with their output and any questions they ask.")];
    if (nodes.length !== running.children.length || nodes.some((n, i) => n !== running.children[i])) running.replaceChildren(...nodes);
  }, 4000);
  leave = () => loop.stop();
}

// ---------- usage ----------
function usageView(focus) {
  const mine = epoch;
  const health = el("p", { class: "health" }), rows = el("div", { class: "meters" });
  main.replaceChildren(el("div", { class: "usage" }, el("header", {}, el("h1", {}, "Usage"), health), rows,
    el("p", { class: "fine" }, "Exact comes straight from the app on your computer. Cached is the last reading someone saved. An app that does not report its limit shows what was used and no percentage.")));
  const loop = poll(async () => {
    const u = await ask(bridge.get("usage/summary"));
    if (mine !== epoch) return;
    const n = u.bridge.activeTerminals;
    health.textContent = u.bridge.name + " is online with " + n + (n === 1 ? " terminal" : " terminals") + ". Updated " + ago(u.generatedAt) + ".";
    if (rows.contains(document.activeElement)) return; // do not pull a control out from under someone
    rows.replaceChildren(...[...u.apps].sort((a, b) => (b.percentUsed ?? -1) - (a.percentUsed ?? -1) || (a.tier === "none") - (b.tier === "none")).map(meter));
    if (focus) { const f = focus; focus = null; document.getElementById("app-" + f)?.scrollIntoView({ block: "center" }); }
  }, 60000);
  const clock = setInterval(() => rows.querySelectorAll("[data-reset]").forEach((n) => (n.textContent = until(n.dataset.reset))), 30000);

  function meter(a) {
    const has = a.percentUsed != null, pct = has ? Math.max(0, Math.min(100, a.percentUsed)) : 0;
    const badge = a.tier === "exact" ? "Exact" : a.tier === "cached" ? "Cached" : "No reading";
    return el("section", { class: "meter", id: "app-" + a.id, "data-level": pct >= 90 ? "high" : pct >= 70 ? "mid" : null },
      el("h2", {}, a.name), el("span", { class: "badge", "data-tier": a.tier }, badge),
      el("strong", { class: "pct" }, has ? (pct > 0 && pct < 1 ? "<1" : Math.round(pct)) + "%" : ""),
      has ? el("div", { class: "bar", role: "progressbar", "aria-label": a.name + " used", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": Math.round(pct) }, el("i", { style: "width:" + pct + "%" })) : null,
      el("p", {}, [a.usedLabel, a.limitLabel].filter(Boolean).join(". ") || "This app does not share its usage."),
      el("p", { class: "when" }, a.resetAt ? el("span", { "data-reset": a.resetAt }, until(a.resetAt)) : null, a.updatedAt && a.tier === "cached" ? el("span", {}, "Read " + ago(a.updatedAt) + (a.stale ? ", may be out of date" : "")) : null,
        a.openUrl && /^https:\/\//.test(a.openUrl) ? el("a", { href: a.openUrl, target: "_blank", rel: "noopener noreferrer" }, "Open") : null,
        a.tier !== "exact" ? button("Enter a reading", act(() => reading(a)), "link") : null));
  }
  async function reading(a) {
    const pct = el("input", { type: "number", min: "0", max: "100", step: "1", inputmode: "numeric", required: true });
    const reset = el("input", { type: "datetime-local" });
    const ok = await dialog("Reading for " + a.name, { nodes: [el("p", {}, "Copy the number from the app's own usage page."), field("Percent used", pct), field("Resets (optional)", reset)], ok: async () => {
      await bridge.post("usage/snapshots", { apps: [{ id: a.id, percentUsed: Number(pct.value), resetAt: reset.value ? new Date(reset.value).toISOString().replace(/\.\d+/, "") : null }] });
      return true;
    } }, "Save");
    if (ok) { document.activeElement?.blur(); await loop.now(); }
  }
  leave = () => { loop.stop(); clearInterval(clock); };
}

// ---------- routing ----------
let view = null; // the open terminals view, so switching sessions does not rebuild it
let viewName = "";
async function route() {
  const [name = "", arg] = location.hash.slice(1).split("/").map((s) => { try { return decodeURIComponent(s); } catch { return ""; } });
  if (name === "demo") {
    const { DemoBridge } = await import("./demo.js");
    bridge = new DemoBridge();
    return location.replace("#terminals");
  }
  if (name === "pair") { history.replaceState(null, "", "#terminals"); route(); return openPairing(); }
  const which = ["terminals", "apps", "usage"].includes(name) ? name : "terminals";
  document.querySelectorAll(".tabs a").forEach((a) => (a.hash === "#" + which ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  if (bridge && which === "terminals" && viewName === "terminals" && view) return arg ? view.show(arg) : view.home();
  leave(); leave = () => {}; view = null; viewName = which; epoch++;
  document.title = { terminals: "Terminals", apps: "Apps", usage: "Usage" }[which] + " | Bkjr";
  document.body.classList.toggle("unpaired", !bridge);
  if (!bridge) { lamp("none"); return welcome(); }
  lamp("wait", bridge.demo ? "Sample data. Nothing here is connected to a computer." : "");
  if (which === "terminals") { const at = epoch, v = await terminalsView(arg); if (at === epoch) view = v; }
  else if (which === "apps") appsView();
  else usageView(arg);
}
function connect() {
  leave(); leave = () => {}; view = null; viewName = ""; epoch++;
  const c = computers.current();
  bridge = c ? new Bridge(c) : null;
}
$("computer").onclick = openComputers;
addEventListener("hashchange", route);
connect();
route();
