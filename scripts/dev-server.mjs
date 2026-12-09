// Local API: node scripts/dev-server.mjs  ->  http://localhost:8797
// It talks to Solana mainnet (reads and simulations) and to the real OpenTimestamps calendars, keeps its files in
// pad/data/, and never sends a transaction: a coin launched from here would carry a record address on this machine.
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../lib/config.mjs";
import { fileStore } from "../lib/store.mjs";
import { createChain } from "../lib/chain.mjs";
import { createBtc } from "../lib/btc.mjs";
import { createRaydiumApi } from "../lib/raydium-api.mjs";
import { createApp } from "../lib/app.mjs";
import { listener } from "../lib/server.mjs";

const port = Number(process.env.PORT) || 8797, root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = loadConfig(process.env, { port });
const app = createApp({ cfg, store: fileStore(join(root, "data", "store")), chain: createChain(cfg), btc: createBtc(), ray: createRaydiumApi() });
createServer(listener(app)).listen(port, () => console.log("launchpad API on http://localhost:" + port + (cfg.broadcast ? " (sends transactions)" : " (builds and simulates only)")));
