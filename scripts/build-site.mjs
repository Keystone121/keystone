// Assembles the site: node scripts/build-site.mjs  ->  ../proof/index.html and ../proof/assets/
// The page is one HTML file with its style inlined; the script, the proof checker and the Solana signing library are
// separate files next to it. Pictures already in proof/assets/ are left alone.
//   PAD_SITE_URL   the public address of the site, used for the share picture (optional).
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), src = join(root, "site"), out = join(root, "..", "proof"), assets = join(out, "assets");
const site = (process.env.PAD_SITE_URL || "").replace(/\/+$/, "");
// The mark in the bar is the real logo, not a redrawing: proof/assets/logo.png is cut out of logos/proof/v2/logo-final.png
// with its paper removed, and proof/assets/icon.png is the same on paper for the favicon (node logos/proof/make-site-images.mjs).
const mark = '<img src="assets/logo.png" width="31" height="31" alt="">';

// X and GitHub in the bar and the footer. site/links.json holds the two addresses, and "ca", the contract address of
// $KEYSTONE once it is launched (node scripts/set-ca.mjs <address> checks it and writes it); without a repository the GitHub
// icon opens the sources published with the site, and without an account the X icon is shown but leads nowhere.
const links = JSON.parse(await readFile(join(src, "links.json"), "utf8"));
const XP = "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z";
const GP = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";
const svg = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
const okUrl = (u) => typeof u === "string" && u.startsWith("https://") && !/[\s"<>]/.test(u);
const social = (okUrl(links.x) ? '<a class="ico" href="' + links.x + '" target="_blank" rel="noopener" aria-label="Keystone on X" title="X">' + svg(XP) + "</a>" : '<span class="ico off" role="img" aria-label="X account, soon" title="X account, soon">' + svg(XP) + "</span>")
  + (okUrl(links.github) ? '<a class="ico" href="' + links.github + '" target="_blank" rel="noopener" aria-label="Keystone on GitHub" title="GitHub">' + svg(GP) + "</a>" : '<a class="ico" href="source/" aria-label="Source code" title="Source code">' + svg(GP) + "</a>");

// The contract address of $KEYSTONE. Empty until the coin is launched: the bar then shows nothing and the token section
// says so. Once set, the bar carries a box that copies the address, and the token section links to the coin's page.
const ca = typeof links.ca === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(links.ca) ? links.ca : "";
const CP = "M9 9V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-4v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Zm2 0h2a2 2 0 0 1 2 2v2h4V5h-8ZM5 11v8h8v-8Z";
const caBar = ca ? '<button class="ca" type="button" data-copy="' + ca + '" title="Copy the $KEYSTONE contract address: ' + ca + '" aria-label="Copy the $KEYSTONE contract address, ' + ca + '"><b>CA</b><span>' + ca.slice(0, 4) + "…" + ca.slice(-4) + "</span>" + svg(CP) + "</button>" : "";
// Three states: not launched yet; launched here (its own curve and Bitcoin record); or launched somewhere else and
// only named here as the official token ("caExternal": true), in which case nothing is said of its supply or its record.
const ext = !!ca && links.caExternal === true, row = (k, v, c) => "<div><dt>" + k + "</dt><dd" + (c ? ' class="num"' : "") + ">" + v + "</dd></div>";
const copyCa = '<button type="button" class="mono cabtn" data-copy="' + ca + '" title="Copy the contract address">' + ca + " ⧉</button>";
const tok = ext
  ? { note: "$KEYSTONE is the official token of Keystone. The address below is the only one; any other $KEYSTONE is not this one. It was not launched through this site, so it has no Bitcoin record here.", tag: '<span class="tag in">official token</span>', rows: "", ca: copyCa }
  : ca
    ? { note: "$KEYSTONE is live on its own LaunchLab curve, with its own record in Bitcoin. The address below is the only one; any other $KEYSTONE is not this one.", tag: '<a class="tag in" href="#/coin/' + ca + '">official token · open the coin</a>', rows: row("Market", "Raydium LaunchLab, then a Raydium pool") + row("Supply", "21,000,000", true) + row("Address", "Ends in BTC"), ca: copyCa }
    : { note: "$KEYSTONE is the official token of Keystone. It is not launched yet: until it is there is no contract address, and any $KEYSTONE you are offered is not this one.", tag: '<span class="tag">not launched yet</span>', rows: "", ca: "Not launched yet" };

await mkdir(assets, { recursive: true });
const [html, css] = await Promise.all([readFile(join(src, "index.html"), "utf8"), readFile(join(src, "style.css"), "utf8")]);
const page = html.replace("%%STYLE%%", () => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\n\s*/g, "\n").trim()).replaceAll("%%LOGO%%", mark).replaceAll("%%SOCIAL%%", social).replace("%%CA%%", caBar).replace("%%CAVAL%%", ca).replace("%%TOKNOTE%%", tok.note).replace("%%TOKTAG%%", tok.tag).replace("%%TOKROWS%%", tok.rows).replace("%%TOKCA%%", tok.ca).replace("%%OG%%", (site ? site + "/" : "") + "assets/banner.jpg");
if (/%%[A-Z]+%%/.test(page)) throw new Error("a placeholder was left in the page");
await writeFile(join(out, "index.html"), page);
await copyFile(join(src, "app.js"), join(assets, "app.js"));
await copyFile(join(src, "grind.js"), join(assets, "grind.js"));
await copyFile(join(root, "lib", "ots.mjs"), join(assets, "ots.mjs"));
await copyFile(join(root, "node_modules", "@solana", "web3.js", "lib", "index.iife.min.js"), join(assets, "web3.min.js"));
console.log("site built in " + out + " (" + Math.round(page.length / 1024) + " kB page)");
