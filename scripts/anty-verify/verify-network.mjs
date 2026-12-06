// Full end-to-end network audit inside the genuine Dolphin Anty engine:
// reload -> accept age gate -> let the app fetch likes/comments ->
// report every response so we can prove no *asset* fails.
//
// Usage:
//   node scripts/anty-verify/verify-network.mjs [cdp-port]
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

const failures = [];
const successes = [];
const requests = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Network.requestWillBeSent") {
    requests.push(m.params.request.url);
  }
  if (m.method === "Network.responseReceived") {
    const { status, url, type } = m.params.response;
    (status >= 400 ? failures : successes).push(`${status} ${type ?? "-"} ${url}`);
  }
});

await send(ws, "Network.enable", {});
await send(ws, "Page.enable", {});
await send(ws, "Runtime.enable", {});
await send(ws, "Page.reload", { ignoreCache: true });
await new Promise((r) => setTimeout(r, 6000));

// accept the age gate
await send(ws, "Runtime.evaluate", {
  expression: `(() => {
    const btn = [...document.querySelectorAll("button")].find(b => /agree/i.test(b.textContent || ""));
    if (btn) btn.click();
    return !!btn;
  })()`,
  returnByValue: true,
});
await new Promise((r) => setTimeout(r, 9000));

console.log("=== REQUESTED URLS ===");
console.log([...new Set(requests)].join("\n"));
console.log("\n=== FAILED (>=400) ===");
console.log(failures.length ? failures.join("\n") : "(none)");
console.log("\n=== OK responses ===");
console.log(successes.join("\n"));

const assetFailures = failures.filter((f) => !f.includes("/api/"));
console.log(
  `\nRESULT: ${assetFailures.length === 0 ? "PASS" : "FAIL"} — ${assetFailures.length} asset failures, ${
    failures.length - assetFailures.length
  } api failures`,
);
ws.close();
