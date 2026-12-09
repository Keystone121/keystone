# Keystone

The Bitcoin-anchored launchpad on Raydium.

Site: https://www.keystoned.xyz · X: https://x.com/Keystone__btc

A coin is launched on Raydium LaunchLab in one transaction. Its record, a small JSON file, is stored under its own
SHA-256, and that hash is timestamped into a Bitcoin block with OpenTimestamps. Prices are shown in sats.

There is no token on Bitcoin: no Rune, no inscription, no bridge. Five things tie every coin to Bitcoin:

- **21,000,000.** Every coin has bitcoin's supply (`SUPPLY` in `lib/record.mjs`). The curve keeps LaunchLab's usual
  proportions: 79.31 % sold on the curve, graduation at 85 SOL.
- **An address ending in BTC.** The browser makes Solana keys until one has such an address (`site/grind.js`, about
  195,000 tries, a few seconds). `POST /v1/launch` refuses any other address, and never makes a coin's key itself.
- **A birth block.** The record carries the height and hash of the latest Bitcoin block at launch (`bitcoin_block`).
  A block's hash cannot be known before the block, so the record cannot be older. No block read, no launch.
- **A seal block.** The record's hash is timestamped into a later block with OpenTimestamps. The record sits between
  the two blocks.
- **Sats.** Prices are shown in sats, and a buy can be typed in sats (converted and paid in SOL).

## What runs today

- **Launch.** `POST /v1/launch` builds one LaunchLab transaction (mint, metadata, bonding curve, optional first buy),
  simulates it on Solana mainnet and returns it unsigned. The wallet signs in the browser; the new coin's key is made
  in the browser, signs once and is discarded. `POST /v1/send` relays the signed transaction. The caller sends the
  coin's address in `mint`; it must end in BTC.
- **Trade.** `GET /v1/quote` and `POST /v1/trade` price and build a buy or a sell on the curve, for any coin on
  LaunchLab's public SOL curve. Every transaction is simulated before it is returned.
- **Record.** The record is the coin's metadata. The address stored in the coin's Solana metadata account ends with
  the record's hash (`/m/<sha256>.json`), so the file cannot change without the address changing.
- **Bitcoin.** The hash is sent to three OpenTimestamps calendars at launch. A few hours later their proof ends at the
  Merkle root of a Bitcoin block. `lib/ots.mjs` parses, upgrades and verifies that proof with no dependency; the site
  runs the same file in the visitor's browser.
- **Sats.** The curve is quoted in SOL (LaunchLab has no public curve quoted in bitcoin). Figures are converted with
  the current SOL and BTC prices, each read from two public sources.

## What does not

- BTC payouts to holders.
- A LaunchLab platform account of its own: coins launch under Raydium's default platform, and this site adds no fee.
- Trading after graduation from this site (the coin page links to the Raydium pool).
- No audit. The back-end holds no key that can spend, but it does choose what the wallet is asked to sign: read the
  transaction in your wallet.

## Check a coin yourself

1. Download the record and the proof from the coin page (`record.json`, `proof.ots`).
2. `sha256sum record.json` must give the hash shown on the page.
3. The coin's metadata account on Solana must store an address ending with that hash.
4. `ots verify proof.ots` (the OpenTimestamps client) or opentimestamps.org must name the same Bitcoin block.

The Verify page of the site does 2 and 4 in the browser, from the two files alone.

## Limits worth knowing

- Until the calendars' Bitcoin transaction confirms, the proof is only their promise. The site says "waiting for a
  block" during that time.
- A timestamp proves that the record existed before a block. It says nothing about the coin's worth.
- `lib/ots.mjs` replays SHA-256, append and prepend, which is everything the calendars emit for Bitcoin. Proofs from
  2015 that use RIPEMD-160 or other operations are refused, not misread.
- The default Solana RPC endpoints are public and rate-limited. Set `SOLANA_RPC` to a dedicated endpoint.
- Records and images are stored by this service. If it disappears, the proof still verifies for anyone who kept the
  record file, but the coin's metadata address stops answering.

## Run it

    npm install
    npm test                         # 28 tests, no network
    node scripts/check-mainnet.mjs   # builds and simulates a launch and trades on mainnet; sends nothing
    npm run dev                      # API on http://localhost:8797 (builds and simulates, never sends)
    node scripts/build-site.mjs      # the site, into ../proof/
    node scripts/check-live.mjs https://<site>

Settings (none is a secret): `PAD_PUBLIC_URL`, `SOLANA_RPC`, `PAD_PLATFORM_ID`, `PAD_FEE_WALLET`, `PAD_SHARE_BPS`,
`PAD_BROADCAST`. See `lib/config.mjs`.

## Files

- `lib/ots.mjs` OpenTimestamps: stamp, upgrade, verify.
- `lib/record.mjs` the record and its hash.
- `lib/chain.mjs` Solana and Raydium LaunchLab: pools, quotes, transactions, simulation.
- `lib/btc.mjs` Bitcoin blocks, fees and the two prices.
- `lib/raydium-api.mjs` Raydium's public index: board, trades, candles.
- `lib/app.mjs` the API routes. `lib/store.mjs`, `lib/store-blob.mjs` where files are kept.
- `site/` the page, its style and its script.
