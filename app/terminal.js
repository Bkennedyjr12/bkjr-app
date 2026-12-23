import { Terminal } from "/vendor/xterm.js";
import { FitAddon } from "/vendor/addon-fit.js";

export function createTerminal(host, { onInput, onResize }) {
  const t = new Terminal({
    fontFamily: '"IBM Plex Mono", ui-monospace, Menlo, monospace', fontSize: innerWidth < 800 ? 12 : 13.5, lineHeight: 1.15,
    cursorBlink: !matchMedia("(prefers-reduced-motion: reduce)").matches, scrollback: 5000, screenReaderMode: false, minimumContrastRatio: 4.5,
    theme: { background: "#000000", foreground: "#d6d6d6", cursor: "#7c96ff", selectionBackground: "#2b50e080", black: "#1d1d1d", brightBlack: "#828282", blue: "#7c96ff", brightBlue: "#a3b5ff" },
  });
  const fit = new FitAddon();
  t.loadAddon(fit);
  t.open(host);
  t.onData(onInput);
  let last = "";
  const doFit = () => {
    if (host.clientWidth > 40 && host.clientHeight > 40) fit.fit();
    const now = t.cols + "x" + t.rows;
    if (now !== last) { last = now; onResize(t.cols, t.rows); }
    return { cols: t.cols, rows: t.rows };
  };
  let timer;
  const watch = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(doFit, 80); });
  watch.observe(host);
  document.fonts?.ready.then(doFit);
  return {
    write: (b) => t.write(b), reset: () => t.reset(), fit: doFit, appCursor: () => t.modes.applicationCursorKeysMode,
    dispose() { clearTimeout(timer); watch.disconnect(); t.dispose(); },
  };
}
