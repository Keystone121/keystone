// Keystone, the address grinder. This worker makes Solana keys until one has an address that ends with the three
// letters asked for (BTC), then hands that key back to the page. It runs in the visitor's browser and nowhere else:
// the key never leaves it. The last three letters of a base-58 address are the key's number modulo 58 x 58 x 58,
// so no address has to be written out to test a key. About 195,000 keys are tried on average.
importScripts("web3.min.js");
const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz", M = 58 * 58 * 58;
onmessage = (e) => {
  const s = String(e.data.suffix), want = (A.indexOf(s[0]) * 58 + A.indexOf(s[1])) * 58 + A.indexOf(s[2]);
  let n = 0;
  for (;;) {
    const k = solanaWeb3.Keypair.generate(), b = k.secretKey; // 64 bytes: the seed, then the public key
    let r = 0;
    for (let i = 32; i < 64; i++) r = (r * 256 + b[i]) % M;
    n++;
    if (r === want) { postMessage({ secret: b, tries: n % 2000 }); return; }
    if (n % 2000 === 0) postMessage({ tries: 2000 });
  }
};
