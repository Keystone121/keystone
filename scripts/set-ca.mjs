// Writes the contract address of $KEYSTONE into the site, after checking it.
//   node scripts/set-ca.mjs <address>              a coin launched on Keystone: checks, then writes site/links.json
//   node scripts/set-ca.mjs <address> --external   a coin launched somewhere else, named here as the official token
//   node scripts/set-ca.mjs <address> --dry        checks only
//   node scripts/set-ca.mjs --clear                removes the address
//   --site https://...   the Keystone site to ask (default https://www.keystoned.xyz)
//   --rpc https://...    the Solana RPC used by --external (default: the public mainnet endpoint)
//   --force              write even if the ticker is not KEYSTONE
// A coin launched on Keystone ends in BTC, its record matches its hash, and Solana points to that record. An external
// coin is only checked to be a token mint on Solana mainnet; the site then says it was not launched here.
// Nothing is sent anywhere; the site shows the address after the next build and deploy.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "links.json");
const args = process.argv.slice(2), flag = (n) => args.includes(n);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const site = val("--site", "https://www.keystoned.xyz").replace(/\/+$/, ""), rpc = val("--rpc", "https://api.mainnet-beta.solana.com");
const taken = new Set(["--site", "--rpc"].map((n) => args.indexOf(n) + 1).filter((i) => i > 0));
const mint = args.find((a, i) => !a.startsWith("--") && !taken.has(i));
const stop = (m) => { console.error("refused: " + m); process.exit(1); };
const save = async (ca, external) => {
  const links = JSON.parse(await readFile(file, "utf8"));
  delete links.ca; delete links.caExternal;
  if (ca) { links.ca = ca; if (external) links.caExternal = true; }
  await writeFile(file, JSON.stringify(links, null, 2) + "\n");
};
const get = async (path, soft) => { const r = await fetch(site + "/api" + path, { headers: { accept: "application/json" } }); if (!r.ok) { if (soft) return null; stop(path + " answered " + r.status); } return r.json(); };

if (flag("--clear")) { await save(""); console.log("address removed from site/links.json"); process.exit(0); }
if (!mint) stop("give the address: node scripts/set-ca.mjs <address>");
if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) stop("this is not a Solana address");

if (flag("--external")) {
  const TOKEN = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
  const r = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [mint, { encoding: "jsonParsed" }] }) });
  const acc = r.ok ? (await r.json()).result?.value : null;
  if (!acc) stop("no account at this address on Solana mainnet");
  if (!TOKEN.includes(acc.owner) || acc.data?.parsed?.type !== "mint") stop("this address is not a token mint");
  const info = acc.data.parsed.info;
  console.log("mint      ok, " + (Number(info.supply) / 10 ** info.decimals).toLocaleString("en-US") + " units, " + info.decimals + " decimals");
  console.log("authority mint " + (info.mintAuthority || "none") + ", freeze " + (info.freezeAuthority || "none"));
  const coin = await get("/v1/coins/" + mint, true);
  if (coin && coin.here) stop("this coin was launched on Keystone: run the command without --external");
  console.log(coin ? "keystone  opens it as a LaunchLab coin: " + coin.name + " ($" + coin.symbol + "), tradable from the site" : "keystone  not a LaunchLab curve: the site only shows the address and a link to Solscan");
  if (coin && coin.symbol !== "KEYSTONE" && !flag("--force")) stop("its ticker is $" + coin.symbol + ", not $KEYSTONE (add --force to write it anyway)");
  if (flag("--dry")) { console.log("dry run, nothing written"); process.exit(0); }
  await save(mint, true);
  console.log("written to site/links.json as an external official token. Build and deploy the site to show it.");
  process.exit(0);
}

if (!mint.endsWith("BTC")) stop("the address of a coin launched on Keystone ends in BTC (for a coin launched elsewhere, add --external)");
const coin = await get("/v1/coins/" + mint);
if (!coin.here) stop("this coin was not launched on Keystone (for a coin launched elsewhere, add --external)");
console.log("coin      " + coin.name + " ($" + coin.symbol + ")");
console.log("creator   " + coin.creator);
if (coin.born) console.log("born at   Bitcoin block " + coin.born.height);
if (coin.symbol !== "KEYSTONE" && !flag("--force")) stop("its ticker is $" + coin.symbol + ", not $KEYSTONE (add --force to write it anyway)");
const v = await get("/v1/coins/" + mint + "/verify");
if (!v.record?.ok) stop("the record does not match its hash");
if (!v.solana?.ok) stop("Solana does not point to this record");
console.log("record    ok, sha256 " + v.hash);
console.log("solana    ok");
console.log("bitcoin   " + (v.bitcoin?.ok ? "sealed in block " + v.bitcoin.height : "seal pending (" + (v.bitcoin?.state || "unknown") + ")"));
if (flag("--dry")) { console.log("dry run, nothing written"); process.exit(0); }
await save(mint, false);
console.log("written to site/links.json. Build and deploy the site to show it.");
