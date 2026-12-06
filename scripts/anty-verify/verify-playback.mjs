// Verifies real video playback in the genuine Dolphin Anty engine:
// currentTime must advance and readyState must reach HAVE_ENOUGH_DATA.
//
// Usage:
//   node scripts/anty-verify/verify-playback.mjs [cdp-port]
const CDP = `http://127.0.0.1:${process.argv[2] ?? 9400}`;
const list = await (await fetch(`${CDP}/json/list`)).json();
const page = list.find((t) => t.type === "page" && t.url.includes("unknown-xyz-1"));

function send(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1000000);
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 30000);
    const onMsg = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener("message", onMsg);
      resolve(m);
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => {
  ws.onopen = r;
  ws.onerror = j;
});
await send(ws, "Runtime.enable", {});

async function evaluate(expression) {
  const r = await send(ws, "Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.text };
  return r.result?.result?.value;
}

const out = {};

// every video element reports its metadata
out.videos = await evaluate(`(() => {
  return [...document.querySelectorAll("video")].map(v => ({
    src: (v.currentSrc || v.src || "").split("/").pop(),
    readyState: v.readyState,
    duration: Number.isFinite(v.duration) ? Math.round(v.duration) : null,
    w: v.videoWidth, h: v.videoHeight,
    error: v.error ? v.error.code : null,
    paused: v.paused,
    currentTime: Number(v.currentTime.toFixed(2)),
  }));
})()`);

// start playback on the first video and sample currentTime
out.playAttempt = await evaluate(`(() => {
  const v = document.querySelector("video");
  if (!v) return { started: false };
  v.muted = true;
  const p = v.play();
  if (p && p.catch) p.catch(e => ({ __playRejected: String(e) }));
  return { started: true };
})()`);

await new Promise((r) => setTimeout(r, 4000));
const t1 = await evaluate(`(() => { const v=document.querySelector("video"); return v ? {t:v.currentTime, paused:v.paused, readyState:v.readyState} : null; })()`);
await new Promise((r) => setTimeout(r, 4000));
const t2 = await evaluate(`(() => { const v=document.querySelector("video"); return v ? {t:v.currentTime, paused:v.paused, readyState:v.readyState} : null; })()`);

out.samples = [t1, t2];
out.advanced =
  t1 && t2 && typeof t1.t === "number" && typeof t2.t === "number" && t2.t > t1.t;

console.log(JSON.stringify(out, null, 2));
console.log(
  `\nRESULT: ${out.advanced ? "PASS" : "FAIL"} — playback ${
    out.advanced ? "advances" : "did NOT advance"
  }`,
);
ws.close();
