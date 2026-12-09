// Checks a deployed site and its API from the outside.   node scripts/check-live.mjs https://<site>
// Nothing is sent to Solana and nothing is stored: the trade below is built and simulated only.
const site = (process.argv[2] || process.env.PAD_SITE_URL || "").replace(/\/+$/, "");
if (!/^https?:\/\//.test(site)) { console.error("usage: node scripts/check-live.mjs https://<site>"); process.exit(2); }
const api = site + "/api", PAYER = "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9"; // a large public account, used only as the payer of a simulation
let bad = 0;
const ok = (name, pass, note = "") => { console.log((pass ? "ok   " : "FAIL ") + name + (note ? "  · " + note : "")); if (!pass) bad++; };
const get = async (u, as = "json") => { const r = await fetch(u); return { status: r.status, body: as === "json" ? await r.json().catch(() => null) : await r.text() }; };

const page = await get(site + "/", "text");
ok("the page loads", page.status === 200 && page.body.includes("The Bitcoin-anchored launchpad on Raydium."));
for (const f of ["app.js", "grind.js", "ots.mjs", "web3.min.js", "hero.jpg", "logo.png", "icon.png"]) { const r = await fetch(site + "/assets/" + f, { method: "HEAD" }); ok("asset " + f, r.status === 200); }

const h = (await get(api + "/v1/health")).body;
ok("health answers", !!h && h.product === "Keystone", h ? h.summary : "");
if (h) {
  ok("Solana answers", h.solana.ok, "slot " + h.solana.slot);
  ok("transactions are relayed", h.launchpad.broadcast === true, h.launchpad.broadcastNote);
  ok("Bitcoin tip is read", !!h.bitcoin.tip, h.bitcoin.tip ? "block " + h.bitcoin.tip.height + " from " + h.bitcoin.source : "");
  ok("prices are read", h.prices.satsPerSol > 0, Math.round(h.prices.satsPerSol) + " sats per SOL");
}
if (h) ok("Bitcoin rules: 21 million, address ending in BTC", !!h.rules && h.rules.supply === 21000000 && h.rules.addressSuffix === "BTC");
// A launch whose coin address does not end in BTC is refused before anything is built or stored.
const png = "data:image/png;base64," + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(80, 7)]).toString("base64");
const no = await fetch(api + "/v1/launch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ creator: PAYER, name: "Check", symbol: "CHK", image: png, mint: PAYER }) });
const noj = await no.json().catch(() => null);
ok("a coin address that does not end in BTC is refused", no.status === 400 && !!noj && noj.error.field === "mint", noj && noj.error ? noj.error.message : "");
const b = (await get(api + "/v1/board?sort=trade&limit=12")).body;
ok("LaunchLab board", !!b && b.coins.length > 0, b ? b.coins.length + " coins" : "");
const c = (await get(api + "/v1/coins")).body;
ok("coins launched here", !!c && Array.isArray(c.coins), c ? c.total + " launched" : "");
// A coin whose price is running can move past the 3 % tolerance between the quote and the simulation: that is the
// tolerance doing its work, so the buy is tried on up to four live coins and one passing simulation is enough.
const lives = b ? b.coins.filter((x) => !x.graduated).slice(0, 4) : [];
let tj = null, tried = [];
for (const live of lives) {
  const q = await get(api + "/v1/quote?mint=" + live.mint + "&side=buy&amount=0.1");
  if (!tried.length) ok("quote on a live curve", q.status === 200 && q.body.outTokens > 0, q.body && q.body.outTokens ? Math.round(q.body.outTokens) + " " + live.symbol + " for 0.1 SOL, " + Math.round(q.body.sats) + " sats" : JSON.stringify(q.body));
  const t = await fetch(api + "/v1/trade", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner: PAYER, mint: live.mint, side: "buy", amount: "0.1" }) });
  const j = await t.json().catch(() => null);
  tried.push(live.symbol + (t.status === 200 ? "" : ": " + (j && j.error ? j.error.message : t.status)));
  if (t.status === 200 && j.simulation.ok) { tj = j; break; }
}
if (lives.length) {
  ok("a buy builds and passes simulation on mainnet", !!tj, tj ? "cost " + tj.simulation.costSol + " SOL, not sent (" + tried.join("; ") + ")" : tried.join("; "));
  const s = await fetch(api + "/v1/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tx: tj ? tj.tx : "" }) });
  const sj = await s.json().catch(() => null);
  ok("an unsigned transaction is refused", s.status === 400 && sj.error.code === "unsigned", sj && sj.error ? sj.error.code : "");
}
const m = await get(api + "/m/" + "0".repeat(64) + ".json");
ok("an unknown record is a 404", m.status === 404);
console.log(bad ? bad + " check(s) failed" : "all checks passed, nothing was sent");
process.exit(bad ? 1 : 0);
