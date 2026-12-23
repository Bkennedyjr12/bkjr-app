// Talks to one Bkjr bridge: pairing, signed requests, live terminals. No server of ours is involved.
// Same request signing as the iPhone app: HMAC-SHA256(token, METHOD, path, time, nonce, sha256(body)).

const LIST = "bkjr.computers.v1";
const CODE_LETTERS = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/;
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export class BridgeError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

/** "ABCD-2345" in any case, with or without the dash. Null when it cannot be a code. */
export function normalizeCode(s) {
  const c = s.toUpperCase().replace(/[\s-]/g, "");
  return CODE_LETTERS.test(c) ? c : null;
}

/** An https origin. Plain http is only for this same computer, where traffic never leaves it. */
export function normalizeAddress(s) {
  let t = s.trim();
  if (!t) return null;
  if (!t.includes("://")) t = (/^(localhost|127\.0\.0\.1)(:|$)/.test(t) ? "http://" : "https://") + t;
  let u;
  try { u = new URL(t); } catch { return null; }
  if (u.username || u.password || !u.hostname) return null;
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  return u.protocol === "https:" || (u.protocol === "http:" && local) ? u.origin : null;
}

/** Read a bkjr2: QR or pasted invite. Null when it is not one. */
export function readInvite(s) {
  const m = /^bkjr2:([A-Za-z0-9_-]+)=*$/.exec(s.trim().replace(/\s/g, ""));
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    const url = p.v === 2 && typeof p.url === "string" && p.url.startsWith("https://") ? normalizeAddress(p.url) : null;
    return url && typeof p.secret === "string" && p.secret.length >= 32 ? { url, secret: p.secret } : null;
  } catch { return null; }
}

export async function sign(token, method, path, ts, nonce, body) {
  const digest = hex(await crypto.subtle.digest("SHA-256", enc.encode(body)));
  const key = await crypto.subtle.importKey("raw", enc.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode([method, path, ts, nonce, digest].join("\n"))));
}

async function send(url, init) {
  let r;
  try {
    r = await fetch(url, { ...init, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000) });
  } catch {
    throw new BridgeError("Your computer did not answer. Check that it is awake and that Tailscale is on for both devices.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new BridgeError(data.error || "Your computer answered with an error (" + r.status + ").", r.status);
  return data;
}

/** Trade a one-time code for this browser's own key. */
export async function pair({ url, secret, code }, deviceName) {
  const body = JSON.stringify(secret ? { secret, name: deviceName } : { code, name: deviceName });
  const r = await send(url + "/pair/claim", { method: "POST", headers: { "content-type": "application/json" }, body });
  if (typeof r.token !== "string" || typeof r.deviceId !== "string") throw new BridgeError("That address is not a Bkjr bridge.");
  return { url, deviceId: r.deviceId, token: r.token, name: String(r.name || "My computer").slice(0, 40) };
}

export class Bridge {
  constructor(c) { this.c = c; }
  get name() { return this.c.name; }

  async call(method, path, obj) {
    const body = obj === undefined ? "" : JSON.stringify(obj);
    const ts = String(Math.floor(Date.now() / 1000)), nonce = crypto.randomUUID();
    const headers = {
      authorization: "Bearer " + this.c.token, "x-bkjr-device": this.c.deviceId, "x-bkjr-timestamp": ts, "x-bkjr-nonce": nonce,
      "x-bkjr-signature": await sign(this.c.token, method, path, ts, nonce, body),
    };
    if (body) headers["content-type"] = "application/json";
    return send(this.c.url + path, { method, headers, body: method === "GET" ? undefined : body });
  }
  get(p) { return this.call("GET", "/api/v1/" + p); }
  post(p, obj = {}) { return this.call("POST", "/api/v1/" + p, obj); }

  /** Live view of one terminal. Returns { send(bytes|string), resize(cols, rows), close() }. */
  async stream(id, { onData, onEnd }) {
    const { ticket, protocol } = await this.post("ws-ticket", { terminal: id });
    const ws = new WebSocket(this.c.url.replace(/^http/, "ws") + "/api/v1/terminals/" + encodeURIComponent(id) + "/stream", [protocol, "ticket." + ticket]);
    ws.binaryType = "arraybuffer";
    let ended = false;
    const end = (gone) => { if (!ended) { ended = true; clearInterval(beat); onEnd(gone); } };
    const text = (o) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); };
    const beat = setInterval(() => text({ type: "ping" }), 25000);
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return onData(new Uint8Array(e.data));
      if (JSON.parse(e.data).type === "exit") end(true);
    };
    ws.onclose = () => end(false);
    await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new BridgeError("The live view could not open.")); });
    return {
      send(d) {
        if (ws.readyState !== WebSocket.OPEN) return;
        const b = typeof d === "string" ? enc.encode(d) : d;
        for (let i = 0; i < b.length; i += 32768) ws.send(b.subarray(i, i + 32768)); // stay under the bridge's message limit
      },
      resize: (cols, rows) => text({ type: "resize", cols, rows }),
      close() { ended = true; clearInterval(beat); ws.close(); },
    };
  }
}

// Paired computers live in this browser only.
export const computers = {
  read() {
    try {
      const v = JSON.parse(localStorage.getItem(LIST));
      const list = (v?.list ?? []).filter((c) => c && normalizeAddress(c.url) === c.url && c.token && c.deviceId);
      return { list, active: list.some((c) => c.deviceId === v.active) ? v.active : list[0]?.deviceId ?? null };
    } catch { return { list: [], active: null }; }
  },
  write(list, active) { localStorage.setItem(LIST, JSON.stringify({ list, active })); },
  add(c) { this.write([...this.read().list.filter((x) => x.url !== c.url), c], c.deviceId); },
  use(id) { this.write(this.read().list, id); },
  remove(id) { this.write(this.read().list.filter((c) => c.deviceId !== id), null); },
  current() { const { list, active } = this.read(); return list.find((c) => c.deviceId === active) ?? null; },
};
