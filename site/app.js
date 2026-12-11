// Keystone, the page. No framework: one file, views switched by the address after "#/".
// The Bitcoin proof of a coin is replayed here, in the browser, with the same code the server uses (ots.mjs).
import * as OTS from "./ots.mjs";

const HOST = location.hostname, LOCAL = HOST === "localhost" || HOST === "127.0.0.1";
const API = LOCAL ? "http://localhost:8797" : "/api";
const SOLSCAN = "https://solscan.io", MEMPOOL = "https://mempool.space";

/* ---------- small tools ---------- */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const https = (u) => (typeof u === "string" && /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : "");
const img = (u) => (typeof u === "string" && (/^https:\/\/[^\s"'<>]+$/i.test(u) || (LOCAL && u.startsWith(API + "/i/"))) ? u : "");
const isKey = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s || "");
const nf = (v, d = 0) => Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const sig = (v, n = 3) => { if (!isFinite(v) || v === 0) return "0"; const d = Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(v)))); return Number(v).toLocaleString("en-US", { maximumFractionDigits: Math.min(8, d) }); };
const sats = (v) => (v == null || !isFinite(v) ? "…" : (v >= 100 ? nf(v) : sig(v)) + " sats");
const btc = (v) => (v == null || !isFinite(v) ? "…" : "₿" + (v >= 100 ? nf(v, 1) : v >= 1 ? nf(v, 3) : v >= 0.001 ? nf(v, 4) : sig(v, 2)));
const usd = (v) => (v == null || !isFinite(v) ? "" : "$" + (v >= 1e6 ? sig(v / 1e6) + "M" : v >= 1e3 ? sig(v / 1e3) + "K" : sig(v)));
const cmp = (v) => (v >= 1e9 ? sig(v / 1e9) + "B" : v >= 1e6 ? sig(v / 1e6) + "M" : v >= 1e3 ? sig(v / 1e3) + "K" : sig(v));
const sol = (v) => (v == null ? "…" : sig(v, 4) + " SOL");
const short = (a, n = 4) => (a ? a.slice(0, n) + "…" + a.slice(-n) : "");
const ago = (t) => { if (!t) return ""; const s = Math.max(0, Date.now() / 1000 - (t > 2e10 ? t / 1000 : t)); return s < 50 ? "now" : s < 3600 ? Math.round(s / 60) + " min" : s < 86400 ? Math.round(s / 3600) + " h" : Math.round(s / 86400) + " d"; };
const when = (t) => new Date((t > 2e10 ? t : t * 1000)).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const pct = (v) => (v >= 0.995 ? "100" : v >= 0.1 ? nf(v * 100) : nf(v * 100, 1)) + " %";
const toast = (m, ms = 4200) => { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), ms); };
const copy = async (text, what = "Copied") => { try { await navigator.clipboard.writeText(text); toast(what); } catch { toast(text, 8000); } };
// Coins launched here have 21 million units and are priced per coin; LaunchLab's usual billion is priced per million.
const per = (m) => (m && m.supply && m.supply <= 1e8 ? 1 : 1e6);
const blockLink = (b, text) => '<a class="lk ext" target="_blank" rel="noopener" href="' + MEMPOOL + "/block/" + esc(b.hash) + '">' + text + "</a>";
const b64bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function api(path, body) {
  let r, j = null;
  try { r = await fetch(API + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined); j = await r.json(); }
  catch { throw Object.assign(new Error(navigator.onLine === false ? "You are offline." : "The server did not answer."), { code: "away" }); }
  if (!r.ok) throw Object.assign(new Error((j && j.error && j.error.message) || "The server refused the request."), (j && j.error) || {}, { status: r.status });
  return j;
}

/* ---------- state, timers, router ---------- */
const S = { m: null, health: null, wallet: null, provider: null, view: null, coin: null };
let timers = [];
const every = (ms, fn, now = true) => { const run = () => { if (!document.hidden) Promise.resolve().then(fn).catch(() => {}); }; timers.push(setInterval(run, ms)); if (now) run(); };
const VIEWS = { home: enterHome, coins: enterCoins, launch: enterLaunch, coin: enterCoin, verify: enterVerify, api: enterApi };

function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/"); let name = parts[0] || "home", jump = null;
  if (name === "how" || name === "token") { jump = name; name = "home"; }
  if (!VIEWS[name]) name = "home";
  timers.forEach(clearInterval); timers = [];
  const changed = S.view !== name || name === "coin";
  S.view = name;
  $$("[data-view]").forEach((v) => { v.hidden = v.dataset.view !== name; });
  $$("[data-nav]").forEach((a) => { const on = a.dataset.nav === (jump || name) || (name === "coin" && a.dataset.nav === "coins"); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  VIEWS[name](parts[1]);
  if (jump) requestAnimationFrame(() => $("#" + jump).scrollIntoView());
  else if (changed) scrollTo(0, 0);
  document.title = name === "home" ? "Keystone · The Bitcoin-anchored launchpad on Raydium" : { coins: "Coins", launch: "Launch a coin", verify: "Verify a record", coin: "Coin", api: "API" }[name] + " · Keystone";
}
addEventListener("hashchange", route);

/* ---------- Bitcoin, read every half minute ---------- */
async function bitcoin() {
  const m = await api("/v1/bitcoin"); const old = S.m && S.m.tip ? S.m.tip.height : null; S.m = m;
  if (m.tip) {
    $("#s-tip").innerHTML = nf(m.tip.height) + "<small>" + esc(ago(m.tip.time)) + (ago(m.tip.time) === "now" ? "" : " ago") + "</small>";
    heights(m.blocks, old !== null && old !== m.tip.height);
  } else { $("#s-tip").textContent = "no answer"; }
  $("#s-sats").innerHTML = m.satsPerSol ? nf(m.satsPerSol) + "<small>sats</small>" : "no answer";
  const g = $("#p-grad"); if (g && m.satsPerSol) g.textContent = "85 SOL · " + btc((85 * m.satsPerSol) / 1e8);
  const pb = $("#p-born"); if (pb && !pb.dataset.set && m.tip) pb.textContent = "block " + nf(m.tip.height) + ", if now";
  buyHint();
}
// The seven blocks of the picture carry the heights of the seven latest Bitcoin blocks. The orange one is the newest.
const TOPS = [[1265, 300], [877, 452], [642, 527], [484, 577], [374, 605], [298, 628], [243, 644]];
function heights(blocks, fresh) {
  const ol = $("#heights"); if (!blocks || !blocks.length) return;
  ol.innerHTML = TOPS.map(([x, y], i) => {
    const b = blocks[i]; if (!b) return "";
    const far = i > 3, t = far ? "·" + String(b.height).slice(-3) : nf(b.height);
    const inner = "<b>" + t + "</b>" + (far ? "" : "<span>" + esc(ago(b.time)) + (ago(b.time) === "now" ? "" : " ago") + "</span>");
    return '<li class="' + (i === 0 ? "new" : far ? "far" : "") + (fresh ? " swap" : "") + '" style="left:' + (x / 16).toFixed(2) + "%;top:" + (y / 9.05).toFixed(2) + '%">' + (i === 0 ? '<a href="' + MEMPOOL + "/block/" + esc(b.hash) + '" target="_blank" rel="noopener" aria-label="Bitcoin block ' + b.height + ', newest">' + inner + "</a>" : inner) + "</li>";
  }).join("");
  if (fresh) { requestAnimationFrame(() => requestAnimationFrame(() => $$("li", ol).forEach((li) => li.classList.remove("swap")))); fx.pulse(); }
}

/* ---------- the picture: a cloud shadow that crosses the plain, and a ring when a block arrives ---------- */
const fx = (() => {
  const cv = $("#fx"), ctx = cv.getContext("2d"), still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  let W = 0, H = 0, last = 0, seen = false, rings = [], raf = 0, lastRing = 0;
  const size = () => { const r = cv.getBoundingClientRect(); W = cv.width = Math.round(r.width); H = cv.height = Math.round(r.height); };
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (!seen || document.hidden || S.view !== "home" || t - last < 1000 / 24) return;
    last = t; if (!W) size(); ctx.clearRect(0, 0, W, H);
    const step = Math.max(5, W / 250), ground = H * 0.735;
    // cloud shadow: ink dots whose size follows the distance to the centre of the shadow
    for (const c of [{ p: (t / 64000) % 1, y: 0.86, rx: 0.2, ry: 0.07 }, { p: (t / 91000 + 0.55) % 1, y: 0.95, rx: 0.26, ry: 0.06 }]) {
      const cx = (c.p * 1.7 - 0.35) * W, cy = c.y * H, rx = c.rx * W, ry = c.ry * H;
      ctx.fillStyle = "rgba(27,23,18,.5)";
      for (let y = Math.max(ground, cy - ry); y < Math.min(H, cy + ry); y += step) {
        const off = (Math.round(y / step) % 2) * step * 0.5;
        for (let x = Math.max(0, cx - rx) - ((cx - rx) % step) + off; x < Math.min(W, cx + rx); x += step) {
          const f = 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2; if (f <= 0.04) continue;
          const r = step * 0.3 * Math.min(1, f * 1.5); ctx.fillRect(x - r, y - r, r * 2, r * 2);
        }
      }
    }
    // rings out of the coin pressed in the orange block
    if (t - lastRing > 7000) { lastRing = t; rings.push({ t, big: false }); }
    const ox = (1176 / 1600) * W, oy = (545 / 905) * H, base = (112 / 1600) * W;
    rings = rings.filter((g) => t - g.t < 2600);
    for (const g of rings) {
      const k = (t - g.t) / 2600, rad = base * (1 + k * (g.big ? 1.5 : 0.55)), n = Math.round((rad * 6.283) / (step * 1.15)), a = (1 - k) * (g.big ? 0.9 : 0.5);
      ctx.fillStyle = "rgba(27,23,18," + a.toFixed(3) + ")";
      for (let i = 0; i < n; i++) { const q = (i / n) * 6.283, r = step * 0.24; ctx.fillRect(ox + Math.cos(q) * rad - r, oy + Math.sin(q) * rad * 0.97 - r, r * 2, r * 2); }
    }
  }
  if (!still) {
    new IntersectionObserver((e) => { seen = e[0].isIntersecting; }).observe(cv);
    addEventListener("resize", () => { W = 0; });
    raf = requestAnimationFrame(frame);
  }
  return { pulse: () => { rings.push({ t: performance.now(), big: true }); } };
})();

/* ---------- lists ---------- */
function anchorTag(a) {
  if (!a) return "";
  return a.state === "anchored" ? '<span class="tag in">sealed · block ' + nf(a.height) + "</span>" : '<span class="tag wait">seal waiting for a block</span>';
}
// The official token, once its address is written in the page (data-ca on <html>, from site/links.json). It leads every
// list of coins, whatever the sort, marked "Official token" and shown with the Keystone logo. If it was launched here it keeps its Bitcoin tags; if it
// is not on a LaunchLab curve at all, the card only opens its address on Solscan.
const PIN = document.documentElement.dataset.ca || "";
async function pinned(list) {
  if (!PIN) return list;
  let own = list.find((c) => c.mint === PIN);
  if (!own) { const c = await api("/v1/coins/" + PIN).catch(() => null); own = c && !c.draft ? c : { mint: PIN, name: "Keystone", symbol: "KEYSTONE", off: true }; }
  return [own, ...list.filter((c) => c.mint !== PIN)];
}
function cards(list) {
  return '<div class="cards">' + list.map((c) => {
    const m = c.market, pin = c.mint === PIN, src = pin ? "assets/avatar.png" : img(c.image);
    const fig = (k, v) => '<div class="fig"><span>' + k + "</span><b>" + v + "</b></div>";
    return '<a class="card' + (pin ? " pin" : "") + '" ' + (c.off ? 'target="_blank" rel="noopener" href="' + SOLSCAN + "/token/" + esc(c.mint) + '"' : 'href="#/coin/' + esc(c.mint) + '"') + '><div class="pic">' + (src ? '<img loading="lazy" src="' + esc(src) + '" alt="" onerror="this.remove()">' : "") + (pin ? '<span class="tag own">Official token</span>' : "") + (c.here ? anchorTag(c.anchor) : "") + '</div><div class="bd"><div class="nm"><b>' + esc(c.name) + "</b><span>$" + esc(c.symbol) + "</span></div>" +
      (c.off ? fig("address", short(c.mint)) + fig("open on", "Solscan ↗")
        : (c.here ? fig("born at block", c.born ? nf(c.born.height) : "…") : "") + fig("market cap", m ? btc(m.capBtc) : "…") + '<div class="bar' + (m && m.status !== "curve" ? " done" : "") + '"><i style="width:' + (m ? Math.round(m.progress * 100) : 0) + '%"></i></div>' + fig(m && m.status !== "curve" ? "graduated" : "curve", m ? pct(m.progress) : "…")) + "</div></a>";
  }).join("") + "</div>";
}
const EMPTY = '<div class="empty"><h3>No coin has been launched here yet.</h3><p>The first one will appear here with the Bitcoin block it was born at, then, a few hours later, the block that seals its record.</p><a class="btn or" href="#/launch">Launch the first coin</a></div>';
async function mine(el, sort = "new", limit = 12) {
  try { const r = await api("/v1/coins?sort=" + sort + "&limit=" + limit); r.coins = await pinned(r.coins); el.innerHTML = r.coins.length ? cards(r.coins) : EMPTY; return r; }
  catch (e) { if (!el.innerHTML) el.innerHTML = '<div class="empty"><p>' + esc(e.message) + "</p></div>"; return null; }
}
async function board(table, sort, limit) {
  try {
    const r = await api("/v1/board?sort=" + sort + "&limit=" + limit);
    table.innerHTML = '<thead><tr><th>Coin</th><th class="r">Market cap</th><th class="r">In dollars</th><th>Curve</th><th class="r">Age</th></tr></thead><tbody>' + r.coins.map((c) => {
      const src = https(c.image);
      return '<tr data-go="#/coin/' + esc(c.mint) + '"><td><a class="who" href="#/coin/' + esc(c.mint) + '">' + (src ? '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(src) + '" alt="" onerror="this.style.visibility=\'hidden\'">' : '<span class="ph"></span>') + "<b>" + esc(c.name) + "</b><span>$" + esc(c.symbol) + "</span>" + (c.here ? '<span class="tag in">proof</span>' : "") + '</a></td><td class="r">' + btc(c.capBtc) + '</td><td class="r">' + usd(c.capUsd) + '</td><td><span class="bar' + (c.graduated ? " done" : "") + '"><i style="width:' + Math.round(c.progress * 100) + '%"></i></span><span class="mono">' + (c.graduated ? "graduated" : pct(c.progress)) + '</span></td><td class="r">' + esc(ago(c.created)) + "</td></tr>";
    }).join("") + "</tbody>";
  } catch (e) { if (!table.innerHTML) table.innerHTML = '<tbody><tr><td class="mut">' + esc(e.message) + "</td></tr></tbody>"; }
}
document.addEventListener("click", (e) => {
  const row = e.target.closest("tr[data-go]"); if (row && !e.target.closest("a")) location.hash = row.dataset.go;
  const c = e.target.closest("[data-copy]"); if (c) copy(c.dataset.copy, "Address copied");
});
function tabs(group, fn) {
  group.addEventListener("click", (e) => { const b = e.target.closest("button[data-sort]"); if (!b) return; $$("button", group).forEach((x) => x.setAttribute("aria-pressed", String(x === b))); fn(b.dataset.sort); });
  return () => $('button[aria-pressed="true"]', group).dataset.sort;
}

/* ---------- home ---------- */
const EXAMPLE = '{\n "name": "Your coin",\n "symbol": "COIN",\n "description": "What it is, in your words.",\n "image": "https://…/i/<sha-256 of the image>.png",\n "record": {\n  "version": 2,\n  "chain": "solana-mainnet",\n  "mint": "<the coin\'s address>",\n  "creator": "<your wallet>",\n  "supply": "21000000",\n  "decimals": 6,\n  "launchpad": "raydium-launchlab",\n  "image_sha256": "<sha-256 of the image>",\n  "created": "<time of launch>",\n  "bitcoin_block": {\n   "height": <latest Bitcoin block at launch>,\n   "hash": "<that block\'s hash>"\n  },\n  "anchor": "Made after the Bitcoin block named above. The SHA-256 of this file is timestamped into a later Bitcoin block with OpenTimestamps."\n }\n}';
const pretty = (t) => esc(t).replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="s">$1</span>$2');
const homeSort = tabs($('[data-board="home"]'), (s) => board($("#board-home"), s, 12));
function enterHome() {
  every(20000, async () => {
    const r = await mine($("#mine"), "new", 6); if (!r) return;
    $("#s-coins").textContent = nf(r.total);
    if (r.coins[0] && $("#ex-tag").dataset.mint !== r.coins[0].mint) {
      const c = await api("/v1/coins/" + r.coins[0].mint).catch(() => null);
      if (c && c.recordText) { $("#ex-rec").innerHTML = pretty(c.recordText); $("#ex-tag").textContent = "$" + c.symbol + " · " + c.hash.slice(0, 10) + "…"; $("#ex-tag").dataset.mint = c.mint; }
    }
  });
  every(15000, feed);
  every(20000, () => board($("#board-home"), homeSort(), 12));
  every(60000, status);
  every(300000, () => api("/v1/tick"), false); // asks the calendars again for coins still waiting for their block
  if (!$("#ex-rec").innerHTML) $("#ex-rec").innerHTML = pretty(EXAMPLE);
}
async function feed() {
  const r = await api("/v1/activity"), ol = $("#feed");
  ol.innerHTML = r.rows.map((x) => {
    const coin = x.symbol ? "$" + esc(x.symbol) : "", t = "<time>" + esc(ago(x.time)) + "</time>";
    if (x.kind === "block") return '<li class="block"><a href="' + MEMPOOL + "/block/" + esc(x.blockHash) + '" target="_blank" rel="noopener"><i></i><span>Bitcoin block ' + nf(x.height) + " · " + nf(x.txs) + " tx</span>" + t + "</a></li>";
    if (x.kind === "anchor") return '<li class="anchor"><a href="' + MEMPOOL + "/block/" + esc(x.blockHash) + '" target="_blank" rel="noopener"><i></i><span>' + coin + " record in block " + nf(x.height) + "</span>" + t + "</a></li>";
    const href = x.sig ? SOLSCAN + "/tx/" + esc(x.sig) : "#/coin/" + esc(x.mint), ext = x.sig ? ' target="_blank" rel="noopener"' : "";
    if (x.kind === "launch") return '<li class="launch"><a href="' + href + '"' + ext + "><i></i><span>" + coin + (x.born ? " born at block " + nf(x.born) : " launched on LaunchLab") + "</span>" + t + "</a></li>";
    return '<li class="' + (x.kind === "sell" ? "sell" : "buy") + '"><a href="' + href + '"' + ext + "><i></i><span>" + (x.kind === "sell" ? "Sell " : "Buy ") + coin + " · " + sats(x.sats) + "</span>" + t + "</a></li>";
  }).join("");
  $("#feednote").textContent = r.coins ? "Each line opens its transaction on Solscan or its block on mempool.space." : "No coin launched here yet, so only Bitcoin blocks show. Each line opens its block on mempool.space.";
}
async function status() {
  const h = (S.health = await api("/v1/health"));
  $("#s-anch").innerHTML = nf(h.coins.anchored) + (h.coins.pending ? "<small>" + nf(h.coins.pending) + " waiting</small>" : "");
  $("#st-line").textContent = h.summary;
  $("#st-next").innerHTML = h.notLive.map((x) => "<li>" + esc(x) + "</li>").join("");
  $("#local-note").hidden = h.launchpad.broadcast;
}

/* ---------- coins ---------- */
const allSort = tabs($('[data-board="all"]'), (s) => board($("#board-all"), s, 40));
const mineSort = tabs($("#mine-sort"), (s) => mine($("#mine-all"), s, 60));
function enterCoins() {
  every(20000, () => mine($("#mine-all"), mineSort(), 60));
  every(20000, () => board($("#board-all"), allSort(), 40));
}
$("#find").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#find-i").value.trim(); if (isKey(v)) location.hash = "#/coin/" + v; else { toast("This is not a Solana address."); $("#find-i").focus(); } });

/* ---------- wallet ---------- */
/* Wallets announce themselves through the Wallet Standard (Phantom, Jupiter, Solflare, Backpack and the others).
   The older injected objects are kept for wallets that have not moved to it. */
const WS = [];
(() => {
  const reg = Object.freeze({ register: (...ws) => { ws.forEach((w) => { if (w && w.features && !WS.includes(w)) WS.push(w); }); return () => {}; } });
  try {
    window.addEventListener("wallet-standard:register-wallet", (e) => { try { e.detail(reg); } catch { /* a broken wallet is skipped */ } });
    window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: reg }));
  } catch { /* no events here: only injected wallets are seen */ }
})();
const MAINNET = "solana:mainnet", onSolana = (a) => !a.chains || a.chains.some((c) => String(c).startsWith("solana:"));
function standard(w) {
  const f = w.features; let acct = null;
  return {
    name: String(w.name || "Wallet"), icon: typeof w.icon === "string" && w.icon.startsWith("data:image/") ? w.icon : "",
    async connect(quiet) {
      const r = await f["standard:connect"].connect(quiet ? { silent: true } : undefined);
      acct = ((r && r.accounts) || []).find(onSolana) || (w.accounts || []).find(onSolana) || null;
      if (!acct) throw new Error("The wallet gave no Solana account.");
      return acct.address;
    },
    async sign(bytes) { const out = await f["solana:signTransaction"].signTransaction({ account: acct, transaction: bytes, chain: MAINNET }); return out[0].signedTransaction; },
    async disconnect() { if (f["standard:disconnect"]) await f["standard:disconnect"].disconnect(); },
    watch(cb) { if (f["standard:events"]) f["standard:events"].on("change", (p) => { if (!p || !p.accounts) return; acct = p.accounts.find(onSolana) || null; cb(acct ? acct.address : null); }); },
  };
}
function injected(name, p) {
  return {
    name, icon: "",
    async connect(quiet) { const r = await p.connect(quiet ? { onlyIfTrusted: true } : undefined); return ((r && r.publicKey) || p.publicKey).toString(); },
    async sign(bytes) { const W = await web3(); return (await p.signTransaction(W.VersionedTransaction.deserialize(bytes))).serialize(); },
    async disconnect() { if (p.disconnect) await p.disconnect(); },
    watch(cb) { if (p.on) p.on("accountChanged", (k) => cb(k ? k.toString() : null)); },
  };
}
function wallets() {
  const out = WS.filter((w) => w.features["standard:connect"] && w.features["solana:signTransaction"] && (w.chains || []).includes(MAINNET)).map(standard);
  const w = window, add = (n, p) => { if (p && typeof p.connect === "function" && typeof p.signTransaction === "function" && !out.some((x) => x.name.toLowerCase().startsWith(n.toLowerCase()))) out.push(injected(n, p)); };
  add("Phantom", w.phantom && w.phantom.solana); add("Solflare", w.solflare && w.solflare.isSolflare ? w.solflare : null); add("Backpack", w.backpack && (w.backpack.solana || w.backpack));
  if (!out.length && w.solana && typeof w.solana.connect === "function") out.push(injected("Wallet", w.solana));
  return out;
}
function choose(list) {
  return new Promise((ok) => {
    const d = document.createElement("dialog"); d.className = "wpick"; d.setAttribute("aria-labelledby", "wpick-h");
    d.innerHTML = '<div class="in-w"><h2 id="wpick-h">Connect a wallet</h2><ul>' + list.map((x, i) => '<li><button type="button" data-i="' + i + '">' + (x.icon ? '<img src="' + esc(x.icon) + '" alt="" width="28" height="28">' : '<span class="ph" aria-hidden="true"></span>') + "<b>" + esc(x.name) + "</b><span>Found in this browser</span></button></li>").join("") + '</ul><p class="fine">The site only reads your address. Every transaction is shown in your wallet before you sign.</p><button type="button" class="btn sm line" data-x>Cancel</button></div>';
    let pick = null;
    d.addEventListener("click", (e) => { const b = e.target.closest("button"); if (e.target === d || (b && b.hasAttribute("data-x"))) d.close(); else if (b) { pick = list[+b.dataset.i]; d.close(); } });
    d.addEventListener("close", () => { d.remove(); ok(pick); });
    document.body.append(d); d.showModal();
  });
}
async function connect(quiet = false) {
  const list = wallets();
  if (!list.length) { if (!quiet) toast("No Solana wallet found in this browser. Install Phantom, Jupiter, Solflare or Backpack, then reload.", 7000); return null; }
  const want = localStorage.getItem("proof.wallet");
  const pick = quiet ? list.find((x) => x.name === want) : list.length === 1 ? list[0] : await choose(list);
  if (!pick) return null;
  try {
    const key = await pick.connect(quiet);
    S.provider = pick; S.wallet = key; localStorage.setItem("proof.wallet", pick.name);
    pick.watch((k) => { if (S.provider !== pick) return; S.wallet = k; if (!k) S.provider = null; walletUi(); });
  } catch (e) { if (!quiet) toast(pick.name + " did not connect."); return null; }
  walletUi(); return S.wallet;
}
function walletUi() {
  const b = $("#wallet"); b.textContent = S.wallet ? short(S.wallet) : "Connect wallet"; b.title = S.wallet ? "Connected with " + S.provider.name + ": " + S.wallet + ". Click to disconnect." : "";
  $("#l-go").textContent = S.wallet ? "Check and launch" : "Connect wallet";
  if (S.coin) S.coin.wallet();
}
$("#wallet").addEventListener("click", async () => {
  if (!S.wallet) return connect();
  try { await S.provider.disconnect(); } catch { /* the wallet keeps its own state */ }
  S.wallet = null; S.provider = null; localStorage.removeItem("proof.wallet"); walletUi();
});

/* ---------- signing: the wallet signs first, then the coin's own key, then the server relays ---------- */
function web3() {
  if (window.solanaWeb3) return Promise.resolve(window.solanaWeb3);
  return (web3.p = web3.p || new Promise((ok, no) => { const s = document.createElement("script"); s.src = "assets/web3.min.js"; s.onload = () => ok(window.solanaWeb3); s.onerror = () => { web3.p = null; no(new Error("The signing library did not load.")); }; document.head.append(s); }));
}
async function signAndSend(txB64, { mintKey = null, mint = null } = {}) {
  const W = await web3();
  if (!S.provider) throw new Error("Connect a wallet first.");
  // a wallet's own error never carries a server code: callers tell "not signed" from "not sent" by that
  const signed = await S.provider.sign(b64bytes(txB64)).catch((x) => { throw new Error((x && x.message) || "The wallet did not sign."); });
  const tx = W.VersionedTransaction.deserialize(signed);
  if (mintKey) tx.sign([mintKey]);
  return (await api("/v1/send", { tx: OTS.b64(tx.serialize()), ...(mint ? { mint } : {}) })).signature;
}
async function confirmed(signature, tries = 40) {
  for (let i = 0; i < tries; i++) {
    await new Promise((ok) => setTimeout(ok, 1800));
    const s = await api("/v1/tx/" + signature).catch(() => null);
    if (s && s.state === "failed") throw new Error("Solana ran the transaction and it failed.");
    if (s && (s.state === "confirmed" || s.state === "finalized")) return s;
  }
  throw new Error("Solana has not confirmed it yet. Check the transaction on Solscan.");
}

/* ---------- the coin's address: keys are made in this browser until one has an address that ends in BTC ---------- */
const SUFFIX = "BTC", B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const G = { p: null, key: null, tries: 0 };
function addrUi() {
  const el = $("#p-addr"); if (!el) return;
  if (G.key) { const a = G.key.publicKey.toBase58(); el.innerHTML = '<span class="mono">' + esc(a.slice(0, 4)) + "…" + esc(a.slice(-7, -3)) + "<b>" + SUFFIX + "</b></span>"; }
  else el.textContent = G.p ? "searching · " + cmp(G.tries) + " keys tried" : "will end in " + SUFFIX;
}
// Without workers the same search runs here, in short slices, so the page stays usable.
async function grindHere() {
  const W = await web3(), want = (B58.indexOf(SUFFIX[0]) * 58 + B58.indexOf(SUFFIX[1])) * 58 + B58.indexOf(SUFFIX[2]);
  for (;;) {
    const end = performance.now() + 14;
    while (performance.now() < end) {
      const k = W.Keypair.generate(), b = k.secretKey; let r = 0;
      for (let i = 32; i < 64; i++) r = (r * 256 + b[i]) % 195112;
      G.tries++; if (r === want) return k.secretKey;
    }
    addrUi(); await new Promise((ok) => setTimeout(ok));
  }
}
function grind() {
  if (G.p) return G.p;
  G.tries = 0; G.key = null;
  G.p = new Promise((ok, no) => {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)), ws = []; let dead = 0, done = false;
    const finish = async (secret) => { if (done) return; done = true; ws.forEach((w) => w.terminate()); try { const W = await web3(), k = W.Keypair.fromSecretKey(Uint8Array.from(secret)); if (!k.publicKey.toBase58().endsWith(SUFFIX)) throw new Error("The address search went wrong. Try again."); ok(k); } catch (x) { no(x); } };
    const fallback = () => { ws.forEach((w) => w.terminate()); grindHere().then(finish, no); };
    for (let i = 0; i < n; i++) {
      let w; try { w = new Worker("assets/grind.js"); } catch { break; }
      w.onmessage = (e) => { G.tries += e.data.tries || 0; if (e.data.secret) finish(e.data.secret); else addrUi(); };
      w.onerror = () => { if (++dead === ws.length && !done) fallback(); };
      w.postMessage({ suffix: SUFFIX }); ws.push(w);
    }
    if (!ws.length) fallback();
  });
  G.p.then((k) => { G.key = k; addrUi(); }, () => { G.p = null; addrUi(); });
  addrUi(); return G.p;
}

/* ---------- launch ---------- */
const L = { image: null, busy: false };
function fieldError(field, msg) {
  const e = $("#e-" + field) || $("#e-form"); e.textContent = msg || "";
  const input = $('#lf [name="' + field + '"]') || (field === "image" ? $("#l-img") : null);
  if (input) { if (msg) { input.setAttribute("aria-invalid", "true"); input.focus(); } else input.removeAttribute("aria-invalid"); }
}
function preview() {
  const f = $("#lf"), name = f.name.value.trim(), symbol = f.symbol.value.trim().toUpperCase();
  $("#p-name").textContent = name || "Your coin"; $("#p-sym").textContent = "$" + (symbol || "COIN");
  $("#c-name").textContent = new TextEncoder().encode(name).length + "/32"; $("#c-desc").textContent = f.description.value.length + "/512";
  const b = Number(f.devBuySol.value) || 0;
  $("#p-buy").textContent = b > 0 ? sig(b, 4) + " SOL" : "none";
  $("#p-cost").textContent = "about " + sig(0.0206 + b, 4) + " SOL";
  $$("#lf [data-buy]").forEach((x) => x.setAttribute("aria-pressed", String(Number(x.dataset.buy) === b)));
  buyHint();
}
function buyHint() { const el = $("#l-buy-sats"); if (!el) return; const b = Number($("#l-buy").value) || 0; el.textContent = b > 0 && S.m && S.m.satsPerSol ? "≈ " + sats(b * S.m.satsPerSol) : ""; }
// The image is cropped to a square and resized in the page, so what is hashed is what was chosen.
async function pickImage(file) {
  fieldError("image", "");
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return fieldError("image", "The image must be a PNG, JPEG, WebP or GIF.");
  let url;
  if (file.type === "image/gif" && file.size <= 400 * 1024) url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); });
  else {
    const bmp = await createImageBitmap(file).catch(() => null); if (!bmp) return fieldError("image", "This image could not be read.");
    const side = Math.min(bmp.width, bmp.height), c = document.createElement("canvas"); c.width = c.height = Math.min(512, side);
    c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, c.width, c.height);
    for (const q of [0.9, 0.8, 0.65, 0.5]) { url = c.toDataURL("image/webp", q); if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", q); if (url.length * 0.75 < 390 * 1024) break; }
  }
  L.image = url;
  $("#l-box").classList.add("has"); $("#l-box span").textContent = ""; let i = $("#l-box img"); if (!i) { i = document.createElement("img"); i.alt = "Chosen image"; $("#l-box").prepend(i); } i.src = url;
  $("#p-pic").innerHTML = '<img alt="" src="' + url + '">';
}
function step(name, state, note) {
  const li = $('#l-steps [data-s="' + name + '"]'); li.className = state || ""; if (note !== undefined) $("small", li).textContent = note;
}
async function launch(e) {
  e.preventDefault(); if (L.busy) return;
  if (!S.wallet) { await connect(); return; }
  const f = $("#lf"), body = { creator: S.wallet, name: f.name.value, symbol: f.symbol.value.toUpperCase(), description: f.description.value, x: f.x.value, telegram: f.telegram.value, website: f.website.value, devBuySol: f.devBuySol.value.trim() || "0", image: L.image };
  ["name", "symbol", "description", "x", "telegram", "website", "devBuySol", "image", "form"].forEach((k) => fieldError(k, ""));
  if (!L.image) return fieldError("image", "Add an image for the coin.");
  if (!body.name.trim()) return fieldError("name", "Give the coin a name.");
  if (!/^[A-Z0-9]{1,10}$/.test(body.symbol.trim())) return fieldError("symbol", "The ticker is 1 to 10 letters or digits.");
  if (!/^\d+(\.\d+)?$/.test(body.devBuySol)) return fieldError("devBuySol", "The amount is not a number.");
  const go = $("#l-go"); L.busy = true; go.setAttribute("aria-busy", "true"); go.disabled = true;
  $("#l-steps").hidden = false; $("#l-done").hidden = true; ["build", "stamp", "sign", "send", "live"].forEach((s) => step(s, "", "")); step("build", "on", "");
  let at = "build";
  try {
    if (!G.key) step("build", "on", "Making keys in this browser until an address ends in " + SUFFIX + "…");
    const mintKey = await grind(); body.mint = mintKey.publicKey.toBase58();
    step("build", "on", "");
    const r = await api("/v1/launch", body);
    G.p = null; G.key = null; // this address now belongs to this coin; the next launch looks for another
    step("build", "ok", "Passed. Cost " + sol(r.simulation.costSol) + (r.firstBuy ? ", first buy ≈ " + cmp(r.firstBuy.outTokens) + " " + body.symbol : "") + ".");
    $("#p-cost").textContent = sol(r.simulation.costSol); $("#p-hash").innerHTML = '<span class="hash">' + r.hash.slice(0, 16) + "…</span>";
    $("#p-born").dataset.set = "1"; $("#p-born").innerHTML = blockLink(r.born, "block " + nf(r.born.height));
    $("#l-rec").hidden = false; $("#l-rec-t").innerHTML = pretty(JSON.stringify(r.record, null, 1)); $("#l-rec-h").textContent = "sha-256 " + r.hash.slice(0, 12) + "…";
    step("stamp", r.anchor.calendars.length ? "ok" : "bad", r.anchor.calendars.length ? r.anchor.calendars.length + " calendar" + (r.anchor.calendars.length > 1 ? "s" : "") + " answered. A Bitcoin block follows in a few hours." : "No calendar answered. It is tried again when the coin page is opened.");
    const done = $("#l-done");
    if (!r.broadcast) {
      ["sign", "send", "live"].forEach((s) => step(s, "", "Not done: this local server does not send."));
      done.hidden = false; done.innerHTML = '<a class="btn sm line" href="#/coin/' + esc(r.mint) + '">Open the draft</a>';
      toast("Simulation passed on Solana mainnet. Nothing was sent."); return;
    }
    at = "sign"; step("sign", "on", "Waiting for your wallet.");
    const txSig = await signAndSend(r.tx, { mintKey, mint: r.mint }).catch((x) => { if (x.code) { at = "send"; step("sign", "ok", ""); } throw x; });
    step("sign", "ok", ""); at = "send"; step("send", "ok", short(txSig, 8)); at = "live"; step("live", "on", "Waiting for Solana to confirm.");
    await confirmed(txSig);
    step("live", "ok", r.mint);
    done.hidden = false; done.innerHTML = '<a class="btn sm" href="#/coin/' + esc(r.mint) + '">Open the coin</a><a class="btn sm line ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/tx/" + esc(txSig) + '">Transaction</a>';
    location.hash = "#/coin/" + r.mint;
  } catch (x) {
    const msg = x && x.message ? x.message : "Something went wrong.";
    step(at, "bad", /reject|denied|cancel/i.test(msg) ? "You declined in the wallet. Nothing was sent." : msg);
    if (x.field) fieldError(x.field, msg); else fieldError("form", /reject|denied|cancel/i.test(msg) ? "You declined in the wallet. Nothing was sent." : msg);
  } finally { L.busy = false; go.removeAttribute("aria-busy"); go.disabled = false; }
}
$("#lf").addEventListener("submit", launch);
$("#lf").addEventListener("input", preview);
$("#lf").addEventListener("focusin", () => { grind().catch(() => {}); }, { once: true }); // the search starts while the form is filled in
$("#l-img").addEventListener("change", (e) => pickImage(e.target.files[0]));
$("#lf").addEventListener("click", (e) => { const b = e.target.closest("[data-buy]"); if (b) { $("#l-buy").value = b.dataset.buy; preview(); } });
function enterLaunch() { preview(); walletUi(); addrUi(); if (!S.health) status().catch(() => {}); }

/* ---------- one coin ---------- */
function candles(cv, rows, k, hover = null) {
  const dpr = Math.min(2, devicePixelRatio || 1), box = cv.getBoundingClientRect(), W = box.width, H = box.height, ctx = cv.getContext("2d");
  cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const padR = 70, padT = 24, padB = 24, step = 8, data = rows.slice(-Math.max(10, Math.floor((W - padR - 8) / step))).map((d) => ({ ...d, h: Math.max(d.o, d.h, d.l, d.c), l: Math.min(d.o, d.h, d.l, d.c) }));
  let lo = Math.min(...data.map((d) => d.l)), hi = Math.max(...data.map((d) => d.h)); if (hi === lo) { hi *= 1.05; lo *= 0.95; } const span = hi - lo; hi += span * 0.06; lo = Math.max(0, lo - span * 0.06);
  const y = (v) => padT + ((hi - v) / (hi - lo)) * (H - padT - padB), ink = "#1B1712";
  ctx.font = '11.5px "DM Mono",monospace'; ctx.textBaseline = "middle";
  for (let i = 0; i <= 4; i++) { const v = lo + ((hi - lo) * i) / 4, yy = Math.round(y(v)) + 0.5; ctx.strokeStyle = "rgba(27,23,18,.14)"; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W - padR, yy); ctx.stroke(); ctx.fillStyle = "#75674F"; ctx.fillText(sig(v * k), W - padR + 8, yy); }
  data.forEach((d, i) => {
    const x = 6 + i * step + step / 2, up = d.c >= d.o, top = y(Math.max(d.o, d.c)), bot = y(Math.min(d.o, d.c)), h = Math.max(1, bot - top);
    ctx.strokeStyle = ink; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, y(d.h)); ctx.lineTo(Math.round(x) + 0.5, y(d.l)); ctx.stroke();
    ctx.fillStyle = up ? "#F9EAD3" : ink; ctx.fillRect(Math.round(x - 2.5), Math.round(top), 6, h); ctx.strokeRect(Math.round(x - 2.5) + 0.5, Math.round(top) + 0.5, 5, Math.max(0, h - 1));
  });
  const lastC = data[data.length - 1].c, ly = Math.round(y(lastC)) + 0.5;
  ctx.setLineDash([3, 3]); ctx.strokeStyle = ink; ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(W - padR, ly); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = "#F7931A"; ctx.fillRect(W - padR + 2, ly - 10, padR - 4, 20); ctx.strokeStyle = ink; ctx.strokeRect(W - padR + 2.5, ly - 9.5, padR - 5, 19); ctx.fillStyle = ink; ctx.fillText(sig(lastC * k), W - padR + 8, ly);
  ctx.fillStyle = "#75674F"; ctx.textBaseline = "alphabetic"; ctx.fillText(when(data[0].t).slice(5, 16), 6, H - 6); const e = when(data[data.length - 1].t).slice(5, 16); ctx.fillText(e, W - padR - ctx.measureText(e).width - 4, H - 6);
  // The candle under the pointer: a line, and its four prices on the top band.
  const hv = hover != null ? data[Math.max(0, Math.min(data.length - 1, hover))] : null;
  if (hv) {
    const i = data.indexOf(hv), x = Math.round(6 + i * step + step / 2) + 0.5;
    ctx.strokeStyle = "rgba(27,23,18,.5)"; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = ink; ctx.fillText(when(hv.t).slice(5, 16) + "   O " + sig(hv.o * k) + "   H " + sig(hv.h * k) + "   L " + sig(hv.l * k) + "   C " + sig(hv.c * k), 6, 14);
  }
  return { n: data.length, step, x: 6 + (data.length - 1) * step + step / 2, y: y(lastC) };
}

function enterCoin(mint) {
  const root = $("#coin"); S.coin = null;
  if (!isKey(mint)) { root.innerHTML = '<div class="empty"><h3>This is not a coin address.</h3><a class="btn line" href="#/coins">See the coins</a></div>'; return; }
  root.innerHTML = '<p class="mut">Reading the coin from Solana…</p>';
  const C = { mint, d: null, side: "buy", unit: "sats", u: 1e6, interval: "5m", q: null, bal: null, built: false, busy: false, qt: 0 };
  S.coin = C;
  const el = (id) => $("#c-" + id, root);

  function build(d) {
    C.built = true; const own = d.mint === PIN, src = own ? "assets/avatar.png" : img(d.image) || https(d.image), links = d.links || {};
    C.u = d.market ? per(d.market) : d.here ? 1 : 1e6; const one = C.u === 1 ? "1 coin" : "1M coins";
    document.title = "$" + d.symbol + " · Keystone";
    root.innerHTML =
      '<div class="chead"><div class="pic">' + (src ? '<img referrerpolicy="no-referrer" src="' + esc(src) + '" alt="" onerror="this.remove()">' : "") + "</div><div><h1>" + esc(d.name) + ' <span class="mut">$' + esc(d.symbol) + '</span></h1><p class="sub"><button type="button" class="mono" data-copy="' + esc(d.mint) + '" title="Copy the coin address">' + short(d.mint, 6) + ' ⧉</button><span>by <a class="lk ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/account/" + esc(d.creator) + '">' + short(d.creator) + "</a></span>" + (d.born ? "<span>" + blockLink(d.born, "born at block " + nf(d.born.height)) + "</span>" : "") + '<span id="c-age"></span></p><p class="tags" id="c-tags"></p></div></div>' +
      (d.draft ? '<p class="note"><b>Draft.</b> This coin was built and simulated here, and its record was stamped, but its transaction was never sent. It is not on Solana.</p>' : "") +
      '<dl class="kpis"><div><dt>Price, ' + one + '</dt><dd id="c-price">…</dd></div><div><dt>Market cap</dt><dd id="c-cap">…</dd></div><div><dt>Raised on the curve</dt><dd id="c-raised">…</dd></div><div><dt>Bitcoin</dt><dd id="c-btc">…</dd></div></dl>' +
      '<div class="cgrid"><div>' +
      '<section class="panel"><header><h2>Price, in sats per ' + one + '</h2><span class="tag livemark" id="c-live" title="The price is read every 3 seconds">Live</span><div class="tabs" id="c-int" role="group" aria-label="Interval"><button type="button" data-sort="1m" aria-pressed="false">1m</button><button type="button" data-sort="5m" aria-pressed="true">5m</button><button type="button" data-sort="1h" aria-pressed="false">1h</button></div></header><div class="in"><div class="chart"><canvas id="c-chart" role="img" aria-label="Price chart, updated live"></canvas><i class="dot" id="c-dot" hidden></i><p class="msg" id="c-chartmsg">Reading trades…</p></div></div></section>' +
      '<section class="panel"><header><h2>Bonding curve</h2><span class="tag" id="c-status"></span></header><div class="in curvebox"><div class="bar" id="c-bar"><i></i></div><p><span id="c-curve1"></span><span id="c-curve2"></span></p></div></section>' +
      '<section class="panel"><header><h2>Trades</h2><span class="k">from Raydium</span></header><ol class="trades" id="c-trades"><li class="mut">Reading…</li></ol></section>' +
      (d.description ? '<section class="panel"><header><h2>About</h2></header><div class="in about">' + esc(d.description) + "</div></section>" : "") +
      "</div><div>" +
      '<section class="panel trade" id="c-trade"><div class="sides" role="group" aria-label="Side"><button type="button" data-side="buy" aria-pressed="true">Buy</button><button type="button" data-side="sell" aria-pressed="false">Sell</button></div><div class="in">' +
      '<div class="fld"><label for="c-amt"><span id="c-amtl">You pay</span><small id="c-bal"></small></label><div class="amt sw"><input class="inp" id="c-amt" inputmode="decimal" autocomplete="off" placeholder="0"><button type="button" id="c-unit" title="Switch between sats and SOL">sats</button></div><div class="chips" id="c-chips"></div></div>' +
      '<div class="got" aria-live="polite"><small id="c-gotl">You get</small><b id="c-got">…</b><small id="c-gots"></small></div>' +
      '<button class="btn or wide" id="c-go" type="button">Connect wallet</button><p class="fine" id="c-msg" role="status"></p></div></section>' +
      '<section class="panel" id="c-proof"><header><h2>Bitcoin proof</h2><button class="btn sm line" id="c-recheck" type="button">Check again</button></header><ol class="checks" id="c-checks"></ol><div class="pacts" id="c-files"></div></section>' +
      "</div></div>";
    el("tags").innerHTML = (own ? '<span class="tag in">Official token</span>' : "") + (d.here ? anchorTag(d.anchor) : own ? "" : '<span class="tag">not launched here · no Bitcoin proof</span>') +
      ["x", "telegram", "website"].map((k) => (https(links[k]) ? '<a class="tag ext" target="_blank" rel="noopener nofollow" href="' + esc(links[k]) + '">' + (k === "x" ? "X" : k) + "</a>" : "")).join("") +
      '<a class="tag ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/token/" + esc(d.mint) + '">Solscan</a>';
    $(".sides", root).addEventListener("click", (e) => { const b = e.target.closest("[data-side]"); if (b) { C.side = b.dataset.side; el("amt").value = ""; sideUi(); } });
    el("amt").addEventListener("input", () => { clearTimeout(C.qt); C.qt = setTimeout(quote, 320); });
    el("chips").addEventListener("click", (e) => { const b = e.target.closest("[data-v]"); if (!b) return; el("amt").value = C.side === "buy" ? b.dataset.v : sig(((C.bal ? C.bal.tokensUi : 0) * Number(b.dataset.v)) / 100, 12).replace(/,/g, ""); quote(); });
    el("unit").addEventListener("click", () => { if (C.side !== "buy" || !C.d.satsPerSol) return; C.unit = C.unit === "sats" ? "SOL" : "sats"; el("amt").value = ""; sideUi(); });
    el("go").addEventListener("click", trade);
    el("recheck").addEventListener("click", () => proof(true));
    tabs(el("int"), (s) => { C.interval = s; C.rows = null; C.shown = null; chart(); });
    const cv = el("chart"), at = (e) => { if (!C.geo) return; const i = Math.max(0, Math.min(C.geo.n - 1, Math.floor((e.clientX - cv.getBoundingClientRect().left - 6) / C.geo.step))); if (i !== C.hover) { C.hover = i; paint(); } };
    cv.addEventListener("pointermove", at); cv.addEventListener("pointerdown", at);
    cv.addEventListener("pointerleave", () => { if (C.hover != null) { C.hover = null; paint(); } });
    sideUi(); proof(false);
  }
  function sideUi() {
    const buy = C.side === "buy", d = C.d; if (!d.satsPerSol) C.unit = "SOL"; const inSats = buy && C.unit === "sats";
    $$("[data-side]", root).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.side === C.side)));
    el("amtl").textContent = buy ? "You pay" : "You sell"; el("unit").textContent = buy ? (inSats ? "sats ⇄" : "SOL ⇄") : d.symbol.slice(0, 6); el("unit").disabled = !buy; el("unit").setAttribute("aria-label", buy ? "Amount in " + C.unit + ". Switch unit." : d.symbol); el("gotl").textContent = buy ? "You get" : "You receive";
    el("chips").innerHTML = (inSats ? [["10000", "10k"], ["50000", "50k"], ["250000", "250k"]] : buy ? [["0.1", "0.1"], ["0.5", "0.5"], ["1", "1"]] : [["25", "25 %"], ["50", "50 %"], ["100", "All"]]).map(([v, t]) => '<button type="button" data-v="' + v + '">' + t + "</button>").join("");
    el("got").textContent = "…"; el("gots").textContent = ""; el("msg").textContent = ""; C.q = null; walletLine(); goUi();
  }
  function walletLine() { const k = C.d.satsPerSol; el("bal").textContent = C.bal ? (C.side === "buy" ? (C.unit === "sats" && k ? sats(C.bal.sol * k) + " (" + sig(C.bal.sol, 4) + " SOL)" : sig(C.bal.sol, 4) + " SOL") : cmp(C.bal.tokensUi) + " " + C.d.symbol) + " in wallet" : ""; }
  // What the API is asked for: SOL on a buy (sats typed here are converted at the current rate), coins on a sell.
  function amount() {
    const v = el("amt").value.trim(); if (!/^\d*\.?\d+$/.test(v) || Number(v) <= 0) return null;
    if (C.side === "buy" && C.unit === "sats") { const s = (Number(v) / C.d.satsPerSol).toFixed(9); return Number(s) > 0 ? s : null; }
    return v;
  }
  function goUi() {
    const m = C.d.market, go = el("go"), open = m && m.status === "curve";
    go.disabled = !open || C.busy;
    go.textContent = !m ? "Not on Solana" : !open ? "Left the curve" : !S.wallet ? "Connect wallet" : (C.side === "buy" ? "Buy $" : "Sell $") + C.d.symbol;
    if (m && !open) el("msg").innerHTML = 'This coin left its bonding curve. It trades in its Raydium pool: <a class="lk ext" target="_blank" rel="noopener" href="https://raydium.io/swap/?inputMint=sol&outputMint=' + esc(C.mint) + '">open it on Raydium</a>.';
  }
  async function quote() {
    const typed = el("amt").value.trim(), v = amount(); if (!C.d.market || C.d.market.status !== "curve") return;
    if (!v) { el("got").textContent = "…"; el("gots").textContent = ""; C.q = null; return; }
    try {
      const q = (C.q = await api("/v1/quote?mint=" + C.mint + "&side=" + C.side + "&amount=" + encodeURIComponent(v)));
      if (el("amt").value.trim() !== typed) return;
      el("got").textContent = C.side === "buy" ? nf(q.outTokens, q.outTokens < 100 ? 2 : 0) + " " + C.d.symbol : sig(q.outSol, 5) + " SOL";
      el("gots").textContent = (C.side === "buy" && C.unit === "sats" ? "paid in SOL: " + sig(q.inSol, 5) + " SOL" : sats(q.sats)) + (q.usd ? " · " + usd(q.usd) : "") + " · fee " + nf(q.feeRate * 100, 2) + " %" + (q.capped ? " · capped by the end of the curve" : "");
      el("msg").textContent = "";
    } catch (e) { el("got").textContent = "…"; el("gots").textContent = ""; el("msg").textContent = e.message; }
  }
  async function trade() {
    if (C.busy) return; if (!S.wallet) { await connect(); return; }
    const v = amount(), go = el("go"), msg = el("msg");
    if (!v) { msg.textContent = "Enter an amount."; el("amt").focus(); return; }
    C.busy = true; go.setAttribute("aria-busy", "true"); go.disabled = true; msg.textContent = "Building and simulating on Solana mainnet…";
    try {
      const r = await api("/v1/trade", { owner: S.wallet, mint: C.mint, side: C.side, amount: v, slippageBps: 300 });
      if (!r.broadcast) { msg.textContent = "Simulation passed on Solana mainnet (" + (r.simulation.costSol >= 0 ? "cost " : "returns ") + sol(Math.abs(r.simulation.costSol)) + "). This local server does not send, so nothing was traded."; return; }
      msg.textContent = "Simulation passed. Waiting for your wallet.";
      const s = await signAndSend(r.tx); msg.innerHTML = 'Sent. Waiting for Solana: <a class="lk ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/tx/" + esc(s) + '">' + short(s, 6) + "</a>";
      await confirmed(s); msg.innerHTML = 'Done: <a class="lk ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/tx/" + esc(s) + '">' + short(s, 6) + "</a>"; el("amt").value = ""; C.wallet(); read();
    } catch (e) { msg.textContent = /reject|denied|cancel/i.test(e.message) ? "You declined in the wallet. Nothing was sent." : e.message; }
    finally { C.busy = false; go.removeAttribute("aria-busy"); goUi(); }
  }
  C.wallet = async () => { if (!C.built) return; C.bal = S.wallet ? await api("/v1/wallet?owner=" + S.wallet + "&mint=" + C.mint).catch(() => null) : null; walletLine(); goUi(); };

  async function read() {
    let d;
    try { d = await api("/v1/coins/" + mint); } catch (e) { if (!C.built) root.innerHTML = '<div class="empty"><h3>' + esc(e.status === 404 ? "No LaunchLab coin at this address." : e.message) + '</h3><a class="btn line" href="#/coins">See the coins</a></div>'; return; }
    if (S.coin !== C) return;
    const first = !C.built; C.d = d; if (first) { build(d); C.wallet(); chart(); trades(); }
    const m = d.market;
    if (!C.live || !m) el("price").innerHTML = m ? sats(m.satsPerCoin != null ? m.satsPerCoin * C.u : m.satsPerMillion) : "not on Solana";
    const tip = S.m && S.m.tip ? S.m.tip.height : null;
    el("age").textContent = d.launched ? ago(d.launched) + " old" + (d.born && tip ? " · " + nf(Math.max(0, tip - d.born.height)) + " block" + (tip - d.born.height === 1 ? "" : "s") : "") : "";
    el("cap").innerHTML = m ? btc(m.capBtc) + "<small>" + usd(m.capUsd) + "</small>" : "…";
    el("raised").innerHTML = m ? sig(m.raisedSol, 4) + " SOL<small>" + btc(m.raisedBtc) + " of " + btc(m.targetBtc) + "</small>" : "…";
    const a = d.anchor;
    el("btc").innerHTML = !d.here ? "no proof<small>" + (d.mint === PIN ? "official token" : "not launched here") + "</small>" : (d.born ? "born " + nf(d.born.height) : "block …") + "<small>" + (a.state === "anchored" ? "sealed in block " + nf(a.height) : a.state === "pending" ? "seal waiting for a block" : "seal queued") + "</small>";
    if (m) {
      el("bar").className = "bar" + (m.status !== "curve" ? " done" : ""); $("i", el("bar")).style.width = Math.round(m.progress * 100) + "%";
      el("status").textContent = m.status === "curve" ? "on the curve" : m.status === "migrating" ? "moving to its pool" : "graduated";
      el("curve1").textContent = pct(m.progress) + " · " + sig(m.raisedSol, 4) + " of " + nf(m.targetSol) + " SOL"; el("curve2").textContent = cmp(m.soldTokens) + " coins sold";
    } else { el("status").textContent = "no pool"; el("curve1").textContent = "No pool on Solana."; }
    if (first) goUi(); else if (!C.busy) goUi();
    if (d.here && C.lastState && C.lastState !== a.state) proof(false);
    C.lastState = a ? a.state : null;
  }
  async function chart() {
    const msg = el("chartmsg"), cv = el("chart"); if (!cv) return;
    const r = await api("/v1/coins/" + mint + "/candles?interval=" + C.interval + "&limit=200").catch(() => null);
    if (S.coin !== C) return;
    if (!r || !r.candles.length || !r.satsPerSol) { cv.getContext("2d").clearRect(0, 0, cv.width, cv.height); msg.hidden = false; msg.textContent = !r ? "The price history did not load." : !r.candles.length ? "No trade yet. The chart starts with the first one." : "The SOL and BTC prices did not load."; return; }
    msg.hidden = true; C.rows = r.candles; C.k = r.satsPerSol * C.u; fold(C.live); if (C.shown == null) C.shown = C.rows[C.rows.length - 1].c; paint();
  }
  // The live price goes into the candle of the current interval; a new interval opens a new candle at the last close.
  function fold(v) {
    const rows = C.rows; if (!rows || !rows.length || !(v > 0)) return;
    const sec = { "1m": 60, "5m": 300, "1h": 3600 }[C.interval] || 300, b = Math.floor(Date.now() / 1000 / sec) * sec, last = rows[rows.length - 1];
    if (b > last.t) rows.push({ t: b, o: last.c, h: Math.max(last.c, v), l: Math.min(last.c, v), c: v });
    else { last.c = v; last.h = Math.max(last.h, v); last.l = Math.min(last.l, v); }
  }
  function paint() {
    const cv = el("chart"), dot = el("dot"); if (!cv || !C.rows || !C.rows.length) { if (dot) dot.hidden = true; return; }
    const rows = C.rows.slice(), last = { ...rows[rows.length - 1] };
    if (C.shown > 0) { last.c = C.shown; last.h = Math.max(last.h, C.shown); last.l = Math.min(last.l, C.shown); }
    rows[rows.length - 1] = last; C.geo = candles(cv, rows, C.k, C.hover);
    dot.hidden = false; dot.style.transform = "translate(" + C.geo.x + "px," + C.geo.y + "px)";
  }
  // The last price slides to its new place instead of jumping.
  function glide(to) {
    const from = C.shown > 0 ? C.shown : to, t0 = performance.now(); cancelAnimationFrame(C.raf);
    if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) { C.shown = to; paint(); return; }
    const step = (t) => { if (S.coin !== C) return; const p = Math.min(1, (t - t0) / 450); C.shown = from + (to - from) * (1 - Math.pow(1 - p, 3)); paint(); if (p < 1) C.raf = requestAnimationFrame(step); };
    C.raf = requestAnimationFrame(step);
  }
  async function tick() {
    const mark = el("live"); if (!mark) return;
    const r = await api("/v1/coins/" + mint + "/price").catch(() => null); if (S.coin !== C) return;
    if (!r || !(r.priceSol > 0)) { if (Date.now() - (C.liveAt || 0) > 12000) { mark.classList.remove("on"); mark.textContent = "Reconnecting"; } return; }
    C.liveAt = Date.now(); mark.classList.add("on"); mark.textContent = "Live";
    const before = C.live; C.live = r.priceSol;
    if (r.satsPerSol) { C.k = r.satsPerSol * C.u; const p = el("price"); p.innerHTML = sats(r.satsPerCoin * C.u); if (before && before !== r.priceSol) { p.classList.remove("up", "down"); void p.offsetWidth; p.classList.add(r.priceSol > before ? "up" : "down"); } }
    if (C.rows && C.rows.length) { fold(r.priceSol); glide(r.priceSol); }
    if (before && before !== r.priceSol) trades();
  }
  async function trades() {
    const ol = el("trades"); if (!ol) return;
    const r = await api("/v1/coins/" + mint + "/trades?limit=14").catch(() => null); if (S.coin !== C || !r) return;
    const seen = C.seen; C.seen = new Set(r.trades.map((t) => t.sig));
    ol.innerHTML = r.trades.length ? r.trades.map((t) => '<li' + (seen && !seen.has(t.sig) ? ' class="new"' : "") + '><span class="' + (t.side === "sell" ? "sell" : "buy") + '">' + (t.side === "sell" ? "sell" : "buy") + "</span><span>" + cmp(t.tokens) + " · " + sats(t.sats) + '</span><a class="lk ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/tx/" + esc(t.sig) + '">' + short(t.owner) + "</a><time>" + esc(ago(t.time)) + "</time></li>").join("") : '<li class="mut" style="grid-template-columns:1fr">No trade yet.</li>';
  }
  // The four checks. The record's hash, its birth block and the Bitcoin proof are computed here, in the page; Solana is read by the API.
  async function proof(loud) {
    const d = C.d, ol = el("checks"), files = el("files");
    if (!d.here) { ol.innerHTML = '<li><i></i><div><b>No Bitcoin proof</b><p>This coin was not launched here, so no record of it was timestamped. It can still be traded on its LaunchLab curve.</p></div></li>'; files.innerHTML = ""; el("recheck").hidden = true; return; }
    const line = (cls, title, text) => '<li class="' + cls + '"><i></i><div><b>' + title + "</b><p>" + text + "</p></div></li>";
    ol.innerHTML = line("wait", "Record", "Hashing the file…") + line("wait", "Solana", "Reading the coin's metadata…") + line("wait", "Birth block", "Reading the block the record names…") + line("wait", "Bitcoin seal", "Replaying the proof…");
    files.innerHTML = '<a class="btn sm line" href="' + API + "/v1/coins/" + esc(mint) + '/record.json">Record (.json)</a><a class="btn sm line" href="' + API + "/v1/coins/" + esc(mint) + '/proof.ots">Proof (.ots)</a><a class="btn sm line ext" target="_blank" rel="noopener" href="https://opentimestamps.org">Check elsewhere</a>';
    const set = (i, html) => { const li = $$("li", ol)[i]; if (li) li.outerHTML = html; };
    const rec = (async () => {
      try { const b = new Uint8Array(await (await fetch(API + "/m/" + d.hash + ".json")).arrayBuffer()), h = OTS.hex(OTS.sha256(b)); born(b).then((html) => set(2, html)); set(0, h === d.hash ? line("ok", "Record matches its hash", 'SHA-256, computed in this page: <code>' + h + "</code>") : line("bad", "Record does not match", "The file served hashes to <code>" + h + "</code>, not to <code>" + esc(d.hash) + "</code>.")); }
      catch { set(0, line("bad", "Record not read", "The file did not load.")); set(2, line("bad", "Birth block not read", "The record did not load.")); }
    })();
    const solana = (async () => {
      const v = await api("/v1/coins/" + mint + "/verify").catch(() => null);
      if (!v) return set(1, line("bad", "Solana not read", "The API did not answer."));
      set(1, v.solana.ok ? line("ok", "Solana points to this record", 'The coin\'s metadata account stores an address ending with this hash. <a class="lk ext" target="_blank" rel="noopener" href="' + SOLSCAN + "/account/" + esc(v.solana.account) + '">See the account</a>')
        : v.solana.uri ? line("bad", "Solana points elsewhere", "The metadata account stores <code>" + esc(v.solana.uri) + "</code>.") : line("wait", "Not on Solana yet", esc(v.solana.why || "")));
    })();
    const bitcoin = (async () => {
      try {
        const r = await fetch(API + "/v1/coins/" + mint + "/proof.ots"); if (!r.ok) return set(3, line("wait", "No calendar has answered yet", "The hash is sent again each time this page is opened."));
        const v = await OTS.verify(new Uint8Array(await r.arrayBuffer()), d.hash);
        set(3, v.state === "anchored" ? line("ok btc", "Sealed in Bitcoin block " + nf(v.height), (d.born ? "Made after block " + nf(d.born.height) + ", before block " + nf(v.height) + ". " : "") + "The proof ends at this block's Merkle root, read from " + esc(new URL(v.source).hostname) + ". Mined " + esc(when(v.time)) + '. <a class="lk ext" target="_blank" rel="noopener" href="' + MEMPOOL + "/block/" + esc(v.blockHash) + '">See the block</a>')
          : v.state === "pending" ? line("wait", "Waiting for a Bitcoin block", "Held by " + v.calendars.map((u) => esc(new URL(u).hostname.split(".")[0])).join(", ") + ". Calendars write to Bitcoin every few hours; until then this is their promise, not a proof.")
          : v.state === "unreachable" ? line("wait", "Bitcoin explorers did not answer", "The proof names block " + nf(v.height) + " but its header could not be read. Try again.")
          : line("bad", "Proof refused", esc(v.why || v.state)));
      } catch { set(3, line("bad", "Proof not read", "The file did not load.")); }
    })();
    await Promise.all([rec, solana, bitcoin]); if (loud) toast("Checked again.");
  }
  addEventListener("resize", () => { if (S.coin === C && C.rows) paint(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.coin === C && C.built) { tick(); chart(); } });
  every(8000, read); every(10000, chart); every(5000, trades); every(3000, tick);
}

// The birth block of a record: the hash it carries must be the hash Bitcoin has at that height. Checked in the page.
async function born(bytes) {
  const line = (cls, title, text) => '<li class="' + cls + '"><i></i><div><b>' + title + "</b><p>" + text + "</p></div></li>";
  let b = null; try { b = JSON.parse(new TextDecoder().decode(bytes)).record.bitcoin_block; } catch { /* not a record */ }
  if (!b || !Number.isInteger(b.height) || !/^[0-9a-f]{64}$/.test(b.hash || "")) return line("wait", "No birth block", "This record names no Bitcoin block.");
  const h = await OTS.header(b.height).catch(() => null);
  if (!h) return line("wait", "Bitcoin explorers did not answer", "The record names block " + nf(b.height) + ". Try again.");
  return h.hash === b.hash ? line("ok btc", "Born after Bitcoin block " + nf(b.height), "The record carries this block's hash, and Bitcoin has the same one at that height (read from " + esc(new URL(h.source).hostname) + "). A block's hash cannot be known before it is mined, so the record was made after " + esc(when(h.time)) + ". " + blockLink(h, "See the block"))
    : line("bad", "Birth block does not match", "The record names <code>" + esc(b.hash) + "</code> at height " + nf(b.height) + ", but Bitcoin has <code>" + esc(h.hash) + "</code> there.");
}

/* ---------- verify ---------- */
function enterVerify() {}

/* ---------- API page: the routes, and a box that runs real requests against them ---------- */
const BASE = LOCAL ? "https://www.keystoned.xyz/api" : location.origin + "/api";
let apiBuilt = false, apiPath = "";
async function enterApi() {
  const pick = $("#api-pick"), out = $("#api-out"), cmd = $("#api-cmd"), stat = $("#api-stat");
  const show = (p) => { apiPath = p; cmd.textContent = "curl " + BASE + p; $$("button", pick).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.p === p))); };
  const run = async () => {
    const p = apiPath, t = performance.now(); out.textContent = "Reading…"; stat.textContent = "…";
    try {
      const r = await fetch(API + p, { headers: { accept: "application/json" } }), text = await r.text(); if (p !== apiPath) return;
      let body = text; try { const j = JSON.parse(text); if (j && typeof j.recordText === "string") j.recordText = j.recordText.slice(0, 80) + "…"; body = JSON.stringify(j, null, 2); } catch {}
      const lines = body.split("\n"); out.textContent = lines.length > 70 ? lines.slice(0, 70).join("\n") + "\n… " + (lines.length - 70) + " more lines" : body;
      stat.textContent = r.status + " · " + Math.round(performance.now() - t) + " ms"; out.scrollTop = 0;
    } catch (e) { if (p === apiPath) { out.textContent = "No answer: " + (e.message || e); stat.textContent = "failed"; } }
  };
  if (!apiBuilt) {
    apiBuilt = true;
    const b = $("#api-base"); b.textContent = BASE + " ⧉"; b.dataset.copy = BASE;
    const gh = ($('a.ico[title="GitHub"]') || {}).href; if (gh && /^https:\/\/github\.com\//.test(gh)) $("#api-src").href = gh + "/blob/main/lib/app.mjs";
    // One real coin for the examples: the latest coin launched here, else the official token.
    const first = await api("/v1/coins?limit=1").then((r) => r.coins[0] && r.coins[0].mint).catch(() => null), mint = first || PIN;
    const ex = [["health", "/v1/health"], ["coins", "/v1/coins?limit=3"]];
    if (mint) ex.push(["one coin", "/v1/coins/" + mint], ["verify", "/v1/coins/" + mint + "/verify"], ["quote", "/v1/quote?mint=" + mint + "&side=buy&amount=0.1"]);
    ex.push(["bitcoin", "/v1/bitcoin"], ["activity", "/v1/activity"]);
    pick.innerHTML = ex.map(([n, p]) => '<button type="button" data-p="' + esc(p) + '" aria-pressed="false">' + esc(n) + "</button>").join("");
    pick.addEventListener("click", (e) => { const t = e.target.closest("[data-p]"); if (t) { show(t.dataset.p); run(); } });
    $("#api-run").addEventListener("click", run);
    $("#api-copy").addEventListener("click", () => { const t = cmd.textContent; (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast("Command copied"), () => toast(t)); });
    show(ex[0][1]);
  }
  run();
}

$("#vf").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#vf-i").value.trim(); $("#vf-e").textContent = ""; if (!isKey(v)) { $("#vf-e").textContent = "This is not a Solana address."; $("#vf-i").focus(); return; } location.hash = "#/coin/" + v; });
async function verifyFiles(list) {
  const out = $("#v-out"), ol = $("#v-checks"), line = (cls, title, text) => '<li class="' + cls + '"><i></i><div><b>' + title + "</b><p>" + text + "</p></div></li>";
  let ots = null, rec = null, bornLine = null;
  for (const f of [...list].slice(0, 4)) { const b = new Uint8Array(await f.arrayBuffer()); if (b[0] === 0 && b[1] === 0x4f && b[2] === 0x70) ots = b; else rec = { b, name: f.name }; }
  out.hidden = false; ol.innerHTML = "";
  if (!ots && !rec) return;
  const hash = rec ? OTS.hex(OTS.sha256(rec.b)) : null;
  if (rec) {
    let j = null; try { j = JSON.parse(new TextDecoder().decode(rec.b)); } catch { /* not a record */ }
    const r = j && j.record; bornLine = born(rec.b);
    ol.innerHTML += line("ok", esc(rec.name), "SHA-256: <code>" + hash + "</code>" + (r && isKey(r.mint) ? '<br>It describes the coin <a class="lk" href="#/coin/' + esc(r.mint) + '">' + esc(short(r.mint, 6)) + "</a>, created " + esc(String(r.created || "")) + "." : ""));
  }
  if (bornLine) ol.innerHTML += await bornLine;
  if (!ots) { ol.innerHTML += line("wait", "No proof file", "Add the .ots file to check this record against Bitcoin."); return; }
  ol.innerHTML += line("wait", "Bitcoin", "Replaying the proof…");
  const v = await OTS.verify(ots, hash || undefined), last = $$("li", ol).pop();
  last.outerHTML = v.state === "mismatch" ? line("bad", "The proof is about another file", "It timestamps <code>" + esc(v.digest) + "</code>.")
    : v.state === "anchored" ? line("ok btc", "In Bitcoin block " + nf(v.height), (hash ? "" : "The proof timestamps <code>" + esc(v.digest) + "</code>. ") + "It ends at this block's Merkle root. Mined " + esc(when(v.time)) + '. <a class="lk ext" target="_blank" rel="noopener" href="' + MEMPOOL + "/block/" + esc(v.blockHash) + '">See the block</a>')
    : v.state === "pending" ? line("wait", "Waiting for a Bitcoin block", "The proof holds only the promise of " + v.calendars.map((u) => esc(new URL(u).hostname)).join(", ") + ". Download it again from the coin page in a few hours.")
    : v.state === "unreachable" ? line("wait", "Bitcoin explorers did not answer", "The proof names block " + nf(v.height) + ". Try again.")
    : line("bad", "Proof refused", esc(v.why || v.state));
}
$("#vz-i").addEventListener("change", (e) => verifyFiles(e.target.files));
const vz = $("#vz");
["dragenter", "dragover"].forEach((n) => vz.addEventListener(n, (e) => { e.preventDefault(); vz.classList.add("over"); }));
["dragleave", "drop"].forEach((n) => vz.addEventListener(n, (e) => { e.preventDefault(); vz.classList.remove("over"); }));
vz.addEventListener("drop", (e) => verifyFiles(e.dataTransfer.files));

/* ---------- start ---------- */
setInterval(() => { if (!document.hidden) bitcoin().catch(() => {}); }, 30000);
bitcoin().catch(() => { $("#s-tip").textContent = "no answer"; });
status().catch(() => {});
route();
if (localStorage.getItem("proof.wallet")) setTimeout(() => connect(true), 400);
