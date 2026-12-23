// Writes the offline file list and version into sw.js. Run before every commit: node scripts/stamp.mjs (add --check to only verify).
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
process.chdir(new URL("..", import.meta.url).pathname);
const dir = (d) => readdirSync(d).filter((f) => !f.startsWith(".") && !f.endsWith(".txt")).map((f) => d + "/" + f);
const files = ["index.html", "base.css", "landing.css", "landing.js", "install.js", "manifest.webmanifest", "release.json", "icon-192.png", "icon-512.png", "apple-touch-icon.png", ...dir("app"), ...dir("vendor")].sort();
const h = createHash("sha256");
for (const f of files) h.update(f).update(readFileSync(f));
const urls = files.map((f) => "/" + f.replace(/(^|\/)index\.html$/, "$1"));
const old = readFileSync("sw.js", "utf8");
h.update(old.replace(/const (VERSION|FILES) = .*;/g, ""));
const now = old.replace(/const VERSION = .*;/, 'const VERSION = "' + h.digest("hex").slice(0, 12) + '";').replace(/const FILES = .*;/, "const FILES = " + JSON.stringify(urls) + ";");
if (process.argv.includes("--check")) { if (now !== old) { console.error("sw.js is out of date. Run node scripts/stamp.mjs"); process.exit(1); } }
else writeFileSync("sw.js", now);
console.log(files.length + " files in the offline shell");
