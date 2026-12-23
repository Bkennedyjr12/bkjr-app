# bkjr.app

The public page and the Bkjr console. Plain files, no build step, no server. The console talks straight from the browser to the Bkjr bridge on the person's own computer.

- `index.html`, `landing.*`: public page
- `app/`: console (`bridge.js` pairing and signed requests, `terminal.js` live view, `demo.js` sample data)
- `install.js`: the Install app button on every page
- `sw.js`, `manifest.webmanifest`: installable app and offline shell
- `release.json`: set `npm` to true (and `pkg` to the download address) only once the installer is really published. The page shows the install command only then.
- `vendor/`: xterm.js, jsQR and fonts, with licenses

## Preview

```
python3 -m http.server 4173 --bind 127.0.0.1
```

Open http://localhost:4173/ or go straight to sample data at http://localhost:4173/app/#demo

To pair a real bridge from the preview, add `"http://localhost:4173"` to `web_origins` in `~/.bkjr-bridge/config.json` and restart the bridge.

## Before every commit

```
node scripts/stamp.mjs
BRIDGE_BIN=<path to bkjr-bridge> node tests/web.mjs
```

The second needs tmux and the `playwright` package with Chromium and WebKit. It uses a throwaway home folder and its own tmux socket.

Pushing to `main` publishes the site.
