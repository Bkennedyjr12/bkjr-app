// Sample data for "Try it first". Nothing here talks to a computer.
const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const ago = (m) => new Date(Date.now() - m * 60e3).toISOString();
const question = {
  id: "demo", text: "Bash command\n\n  npm test -- checkout\n\nDo you want to proceed?\n❯ 1. Yes\n  2. No",
  choices: [{ label: "Yes", key: "1" }, { label: "No", key: "2" }],
};
const terminals = [
  { id: "demo-1", title: "Fix the checkout tax total", app: "claude", state: "waiting", folder: "~/store", activeAt: ago(0), prompt: question },
  { id: "demo-2", title: "Shell in store", app: "shell", state: "idle", folder: "~/store", activeAt: ago(12) },
  { id: "demo-3", title: "Summarize this week's orders", app: "codex", state: "ended", folder: "~/reports", activeAt: ago(48) },
];
const app = (id, name, percentUsed, usedLabel, limitLabel, tier, resetAt, stale = false, openUrl = null) =>
  ({ id, name, percentUsed, usedLabel, limitLabel, tier, stale, status: tier === "none" ? "unavailable" : stale ? "stale" : "ok", resetAt, updatedAt: tier === "none" ? null : ago(stale ? 190 : 4), openUrl });
const usage = [
  app("claude", "Claude", null, "Claude Code: 1.4M tokens, 7 days", "Limit not reported", "exact", null),
  app("claude-duet", "Claude Duet", 71, null, "Plan limit", "cached", soon(3.2), true),
  app("chatgpt", "ChatGPT", 38, "Codex: 820K tokens, 7 days", "Weekly limit", "exact", soon(61)),
  app("gemini", "Gemini", 12, "Antigravity: 96K tokens, 7 days", "Weekly limit", "exact", soon(118)),
  app("grok-bot", "Grok Bot", null, "Grok CLI: 410K tokens, 7 days", "Limit not reported", "exact", null),
  app("muse", "Muse", null, "Muse CLI: 55K tokens, 7 days", "Limit not reported", "exact", null),
  app("copilot", "Copilot", 9, null, "Monthly limit", "cached", soon(200)),
  app("perplexity", "Perplexity", null, null, null, "none", null),
  app("bkjr", "Bkjr", null, "2 tasks started today", "No limit", "exact", null),
];
const tools = [["claude", "Claude"], ["codex", "ChatGPT Codex"], ["gemini", "Gemini"], ["grok", "Grok"], ["muse", "Muse"], ["copilot", "GitHub Copilot"]]
  .map(([id, name]) => ({ id, name, kind: "bridge", installed: id !== "copilot" }));
const links = [["chatgpt", "ChatGPT", "https://chatgpt.com/"], ["claude", "Claude", "https://claude.ai/new"], ["perplexity", "Perplexity", "https://www.perplexity.ai/"]]
  .map(([id, name, openUrl]) => ({ id: id + "-app", name, kind: "link", openUrl }));
const screens = {
  "demo-1": "\x1b[1mFix the checkout tax total\x1b[0m\r\n\r\nTax was added before the discount, so\r\ndiscounted orders cost too much. I fixed\r\nthe order of the two in cart.js.\r\n\r\n" + question.text.replace(/\n/g, "\r\n"),
  "demo-2": "\x1b[94m~/store\x1b[0m $ ls\r\ncart.js   checkout.js   orders   package.json\r\n\x1b[94m~/store\x1b[0m $ ",
  "demo-3": "41 orders this week, up 6 from last week.\r\nFull summary saved to orders.md\r\n",
};

export class DemoBridge {
  name = "Sample Mac";
  demo = true;
  async get(p) {
    if (p === "terminals") return { terminals: structuredClone(terminals) };
    if (p === "apps") return { enabled: true, apps: [...tools, ...links] };
    if (p === "usage/summary") return { bridge: { online: true, name: this.name, activeTerminals: terminals.length, device: "This browser" }, generatedAt: ago(0), apps: usage };
    if (p.endsWith("/screen")) return { screen: (screens[p.split("/")[1]] ?? "").replace(/\x1b\[\d+m/g, "").replace(/\r/g, "") };
    return {};
  }
  async post(p, body) {
    const [, id, verb] = p.split("/");
    const t = terminals.find((x) => x.id === id);
    if (p === "terminals") {
      const n = "demo-" + (terminals.length + 1) + "-" + Date.now();
      terminals.push({ id: n, title: body.task?.slice(0, 40) || "Shell", app: body.app ?? "shell", state: "idle", folder: "~", activeAt: ago(0) });
      screens[n] = "This is a sample. Pair your own computer to run this for real.\r\n\r\n$ ";
      return { id: n };
    }
    if (verb === "answer" && t) { delete t.prompt; t.state = "working"; screens[id] = (screens[id] ?? "") + "\r\n\r\nSample answer received.\r\n"; }
    if (verb === "close") terminals.splice(terminals.indexOf(t), 1);
    if (verb === "rename" && t) t.title = body.title;
    if (p === "usage/snapshots") for (const s of body.apps) Object.assign(usage.find((u) => u.id === s.id), { ...s, tier: "cached", stale: false, status: "ok", limitLabel: "Plan limit", updatedAt: ago(0) });
    return { ok: true };
  }
  async stream(id, { onData }) {
    const say = (s) => onData(new TextEncoder().encode(s));
    setTimeout(() => say(screens[id] ?? ""), 30);
    return { send: (d) => say(d === "\r" ? "\r\n$ " : d === "\x7f" ? "\b \b" : /^[\x20-\x7e]+$/.test(d) ? d : ""), resize() {}, close() {} };
  }
}
