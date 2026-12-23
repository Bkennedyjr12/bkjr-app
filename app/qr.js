// Reads a QR code from the camera. Frames are looked at on this device and thrown away.
let lib;
const load = () => (lib ??= new Promise((ok, bad) => {
  const s = document.createElement("script");
  s.src = "/vendor/jsqr.js";
  s.onload = () => ok(window.jsQR);
  s.onerror = () => { lib = undefined; bad(new Error("QR reader did not load")); };
  document.head.append(s);
}));

/** Calls onText for each code seen until it returns true. Returns a function that turns the camera off. */
export async function startScan(video, onText) {
  const jsQR = await load();
  const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  let on = true, timer;
  const stop = () => { on = false; clearTimeout(timer); media.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  video.srcObject = media;
  await video.play();
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  const look = () => {
    if (!on) return;
    if (!video.isConnected) return stop();
    const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight, 1));
    canvas.width = video.videoWidth * k; canvas.height = video.videoHeight * k;
    if (canvas.width && canvas.height) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const f = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const hit = jsQR(f.data, f.width, f.height, { inversionAttempts: "attemptBoth" });
      if (hit?.data && onText(hit.data)) return stop();
    }
    timer = setTimeout(look, 150);
  };
  look();
  return stop;
}
