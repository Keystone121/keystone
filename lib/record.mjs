// A coin's record: the one file that says what the coin is. It is the token's metadata (the address written in the
// coin's Solana metadata account ends with the record's own hash) and it is what gets timestamped into Bitcoin.
// So three things point at the same 32 bytes: the file, the Solana account, the Bitcoin proof.
// The record also names the latest Bitcoin block at the moment it was made (height and hash). Nobody can know a block's
// hash before it is mined, so the record cannot be older than that block; the timestamp shows it is not newer than a
// later one. The coin's creation sits between two Bitcoin blocks.
import { sha256, hex } from "./ots.mjs";

// Bitcoin's supply, for every coin. The address of a coin launched here ends with these three letters.
export const SUPPLY = "21000000", SUFFIX = "BTC";
export const LIMITS = { name: 32, symbol: 10, description: 512, link: 120, image: 400 * 1024 };
const fail = (field, why) => Object.assign(new Error(why), { code: "bad-" + field, field, status: 400 });
const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
const bytes = (s) => new TextEncoder().encode(s).length;

function link(field, v, hosts) {
  v = clean(v); if (!v) return "";
  let u; try { u = new URL(v); } catch { throw fail(field, "This link is not a web address."); }
  if (u.protocol !== "https:" || v.length > LIMITS.link) throw fail(field, "Links must start with https:// and stay under " + LIMITS.link + " characters.");
  if (hosts && !hosts.some((h) => u.hostname === h || u.hostname.endsWith("." + h))) throw fail(field, "This link should be on " + hosts[0] + ".");
  return u.toString();
}

// The image arrives as a data URL made by the page. Its first bytes must say what it claims to be.
export function readImage(dataUrl) {
  const m = /^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw fail("image", "The image must be a PNG, JPEG, WebP or GIF.");
  const b = Uint8Array.from(Buffer.from(m[3], "base64"));
  if (b.length < 64) throw fail("image", "The image is empty.");
  if (b.length > LIMITS.image) throw fail("image", "The image is over " + Math.round(LIMITS.image / 1024) + " kB.");
  const sig = hex(b.slice(0, 12)), kind = m[2];
  const ok = kind === "png" ? sig.startsWith("89504e470d0a1a0a") : kind === "jpeg" ? sig.startsWith("ffd8ff") : kind === "gif" ? sig.startsWith("474946383761") || sig.startsWith("474946383961") : sig.startsWith("52494646") && sig.slice(16) === "57454250";
  if (!ok) throw fail("image", "The file is not the image it says it is.");
  const ext = kind === "jpeg" ? "jpg" : kind, sha = hex(sha256(b));
  return { bytes: b, ext, sha, key: "img/" + sha + "." + ext };
}

export function validate(input) {
  const name = clean(input.name), symbol = clean(input.symbol).toUpperCase(), description = clean(input.description);
  if (!name) throw fail("name", "Give the coin a name.");
  if (bytes(name) > LIMITS.name) throw fail("name", "The name is over " + LIMITS.name + " characters.");
  if (!/^[A-Z0-9]{1,10}$/.test(symbol)) throw fail("symbol", "The ticker is 1 to 10 letters or digits.");
  if (description.length > LIMITS.description) throw fail("description", "The description is over " + LIMITS.description + " characters.");
  return { name, symbol, description, x: link("x", input.x, ["x.com", "twitter.com"]), telegram: link("telegram", input.telegram, ["t.me"]), website: link("website", input.website) };
}

// The exact bytes that are stored, served and hashed. Field order is fixed here; nothing re-serialises them later.
export function build({ fields, image, mint, creator, base, created, born }) {
  const record = {
    name: fields.name, symbol: fields.symbol, description: fields.description,
    image: base + "/i/" + image.sha + "." + image.ext,
    ...(fields.website ? { external_url: fields.website } : {}),
    ...(fields.x ? { twitter: fields.x } : {}), ...(fields.telegram ? { telegram: fields.telegram } : {}), ...(fields.website ? { website: fields.website } : {}),
    record: {
      version: 2, chain: "solana-mainnet", mint, creator, supply: SUPPLY, decimals: 6,
      launchpad: "raydium-launchlab", image_sha256: image.sha, created,
      bitcoin_block: { height: born.height, hash: born.hash },
      anchor: "Made after the Bitcoin block named above. The SHA-256 of this file is timestamped into a later Bitcoin block with OpenTimestamps.",
    },
  };
  const body = new TextEncoder().encode(JSON.stringify(record, null, 1) + "\n"), hash = hex(sha256(body));
  return { record, bytes: body, hash, key: "rec/" + hash + ".json", uri: base + "/m/" + hash + ".json" };
}
