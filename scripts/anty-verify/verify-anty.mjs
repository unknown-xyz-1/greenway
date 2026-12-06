// Verifies the live site inside the REAL Dolphin Anty engine
// (Anty 158.0.8127.88) launched with --disable-local-storage.
//
// This is the genuine article: a real anti-detect browser, a real
// fingerprint config, and Web Storage actually denied by the engine.
//
// Usage:
//   node scripts/anty-verify/verify-anty.mjs [cdp-port]
const CDP = `http://127.0.0.1:${process.argv[2] ?? 9400}`;

const res = await fetch(`${CDP}/json/list`);
const list = await res.json();
const page = list.find((t) => t.type === "page" && t.url.includes("unknown-xyz-1"));
if (!page) {
  console.error("no greenway page target:", list.map((t) => `${t.type} ${t.url}`));
  process.exit(1);
}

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
await send(ws, "Log.enable", {});
await send(ws, "Page.enable", {});

const consoleErrors = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Runtime.exceptionThrown") {
    consoleErrors.push(m.params.exceptionDetails?.text ?? "exception");
  }
  if (m.method === "Log.entryAdded" && m.params.entry.level === "error") {
    consoleErrors.push(m.params.entry.text);
  }
});

async function evaluate(expression) {
  const r = await send(ws, "Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.result?.exceptionDetails) {
    return { __error: r.result.exceptionDetails.text };
  }
  return r.result?.result?.value;
}

const results = {};

// 1. Is Web Storage genuinely denied by the engine?
results.storage = await evaluate(`(() => {
  try {
    const v = window.localStorage.getItem("probe");
    return { accessible: true, value: v };
  } catch (e) {
    return { accessible: false, errorName: e.name, message: String(e.message).slice(0, 120) };
  }
})()`);

// 2. Is the app actually rendered (not a blank page)?
results.render = await evaluate(`(() => {
  const root = document.getElementById("root");
  return {
    rootExists: !!root,
    htmlLength: root ? root.innerHTML.length : 0,
    title: document.title,
    dialog: !!document.querySelector('[role="dialog"]'),
    bodyText: (document.body.innerText || "").slice(0, 120),
  };
})()`);

// 3. Can the age gate be accepted with storage denied?
results.afterAgree = await evaluate(`(() => {
  const btn = [...document.querySelectorAll("button")].find(b => /agree/i.test(b.textContent || ""));
  if (!btn) return { agreed: false, reason: "no Agree button" };
  btn.click();
  return { agreed: true };
})()`);

await new Promise((r) => setTimeout(r, 2500));

results.media = await evaluate(`(() => {
  const tablist = document.querySelector('[role="tablist"]');
  const videos = document.querySelectorAll("video").length;
  const imgs = document.querySelectorAll("img").length;
  const bad = [...document.querySelectorAll("video,img")]
    .map(el => el.getAttribute("src"))
    .filter(s => s && !s.startsWith("/greenway/"));
  return {
    tablistVisible: !!tablist,
    videos, imgs,
    sourcesOutsideBasePath: bad,
    dialogGone: !document.querySelector('[role="dialog"]'),
  };
})()`);

// 4. Video playback still works with storage denied?
results.playback = await evaluate(`(() => {
  const v = document.querySelector("video");
  if (!v) return { hasVideo: false };
  return {
    hasVideo: true,
    readyState: v.readyState,
    duration: Number.isFinite(v.duration) ? Math.round(v.duration) : null,
    videoWidth: v.videoWidth,
    videoHeight: v.videoHeight,
    error: v.error ? { code: v.error.code, message: v.error.message } : null,
  };
})()`);

console.log(JSON.stringify(results, null, 2));
console.log("\nconsole errors:", consoleErrors.length ? consoleErrors : "(none)");
ws.close();
