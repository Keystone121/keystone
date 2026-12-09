// The hosted function: every /api/* request lands here (see vercel.json) and is answered by lib/app.mjs.
// It needs a Blob store (BLOB_READ_WRITE_TOKEN, set by Vercel when the store is linked). Without one it answers 503
// rather than keep coins in the memory of one instance and lose them.
import { loadConfig } from "../lib/config.mjs";
import { blobStore } from "../lib/store-blob.mjs";
import { createChain } from "../lib/chain.mjs";
import { createBtc } from "../lib/btc.mjs";
import { createRaydiumApi } from "../lib/raydium-api.mjs";
import { createApp } from "../lib/app.mjs";
import { listener } from "../lib/server.mjs";

let ready;
async function start() {
  const env = { ...process.env };
  // The address written into each coin's Solana metadata. Never taken from the request's Host header.
  if (!env.PAD_PUBLIC_URL && env.VERCEL_PROJECT_PRODUCTION_URL) env.PAD_PUBLIC_URL = "https://" + env.VERCEL_PROJECT_PRODUCTION_URL + "/api";
  if (!env.BLOB_READ_WRITE_TOKEN) return null;
  const cfg = loadConfig(env);
  return listener(createApp({ cfg, store: await blobStore(), chain: createChain(cfg), btc: createBtc(), ray: createRaydiumApi() }), { strip: "/api" });
}
export default async function handler(req, res) {
  ready ??= start().catch((e) => { ready = undefined; throw e; });
  const serve = await ready;
  if (!serve) { res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }); return res.end(JSON.stringify({ error: { code: "no-store", message: "The API has no storage yet. Nothing can be launched." } })); }
  return serve(req, res);
}
