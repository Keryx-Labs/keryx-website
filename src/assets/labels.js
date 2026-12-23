'use strict';
// Names of known addresses: pools, exchanges and protocol allocations.
const addressLabels = {
  'keryx:qp67j4t50hsr55c4y26e64r74g45uluc3xrp4ukmd97rsuqqcmjjv39qlct79': 'NonKYC',
  'keryx:qrex3vcp66dt037653dzexs2rr70jy6ysqwaj9qs9vr7lu657jzv7dtj6kkny': 'Baikalmine',
  'keryx:qp0vrxc0k5w0pcyem6vau2pjgztje880tsm239rywtm7l7uv2pcxzq55n8khs': 'Suprnova',
  'keryx:qzgh4r0pvmykl60wr90600wz8ga3tu37ks6fu808ksqj2zcggsydkx7lu6dra': 'Suprnova',
  'keryx:qpdqlgxjxjey6xzga9nzesyrvr7uj0vlph4vqlcy0jsyn43ghrm0yg3m3hxrz': 'Suprnova',
  'keryx:qqkq0antc882vt9dmazqfrdane5mh46eant4hhllgz8hm4zr9s0u6k620px3g': 'Neuropool',
  'keryx:qqe8z6e2td0myqgy95e9e6mrzee26dmcjtaz9jx0c2kujdjaxuuqswnn58vn0': 'multipooldd',
  'keryx:qrp9h7yfvglfk8r354k5ptz23e98dcwhrademu30mtht9a3zflw9uwep4feyx': 'Mining Crib Pool',
  'keryx:qqyjj6jedjzsy40xhdsfcdtwg2pkhre8xrgup325wzslgxmn9rr42vmjwlsjx': 'keryxpool (unofficial)',
  'keryx:qp72w23yf56hy0y7v0tsehzsmaytgdnum5pfq998qkxnwjsmdzpa2rf4wt5wl': 'CRYOPOOL',
  'keryx:qrqun66ymkylp7hrgjzrrhdfjvsq0ndwvlw9lcxq5mnfaje7vvmggr6575thv': 'CRYOPOOL (payouts)',
  'keryx:qz5eg2pcmz6q8dcut50vq6qcrprg9u9gad5skvdmkrqkjkmnl2zruwjzq9wp4': 'NODVEXA (SOLO)',
  'keryx:qqes6nm0vvmkgf2d52mqdcfx2aa9rrn0vhaq9986qu9sp3y3auzxjelds75cx': 'NODVEXA',
  'keryx:qzuyt7tkaywekk785xr2rylmn9u9pck5l85kgrequs95fz9wg75sqzcdnraxw': 'COMMUNISTPOOL',
  'keryx:qzd4uqnjjmngqyx9yk5j3zz2tynzkx7fd5j8g3tc9ygejrd89xxl525jrpf0d': 'COMMUNISTPOOL',
  'keryx:qzjp8s4d7tnlr8xjz2w37szqv5szjd9nqnfz47tz24y3pfwg6yu6zvxye4fnq': 'NushyPool',
  'keryx:qp8zp9wnpqhgygpsv25px8whw0ee7md72s0tgy78x5wt7ryk6w525aqm045zv': 'R&D Allocation',
  'keryx:qqjjd7ny5ajmvstund85wrkc6f7yewjutkamd3g9xu62w4ym2dufzqzqcfle8': 'Burn Address',
};
const addressLabel = (address) => (Object.hasOwn(addressLabels, address) ? addressLabels[address] : '');
// Address paid by a standard output script, or null.
function scriptAddress(script) {
  const [, key, ecdsa, hash] = /^(?:20(.{64})ac|21(.{66})ab|aa20(.{64})87)$/.exec(script || '') || [];
  const payload = key || ecdsa || hash;
  if (!payload || /[^0-9a-f]/.test(payload)) return null;
  const fives = (bytes) => {
    const out = [];
    let buffer = 0,
      bits = 0;
    for (const b of bytes) {
      buffer = ((buffer << 8) | b) & 0xfff;
      for (bits += 8; bits >= 5;) out.push((buffer >> (bits -= 5)) & 31);
    }
    if (bits) out.push((buffer << (5 - bits)) & 31);
    return out;
  };
  const data = fives([key ? 0 : ecdsa ? 1 : 8, ...payload.match(/../g).map((h) => parseInt(h, 16))]);
  let sum = 1n;
  const generator = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];
  for (const d of [...'keryx'].map((c) => c.charCodeAt(0) & 31).concat(0, data, Array(8).fill(0))) {
    const top = sum >> 35n;
    sum = ((sum & 0x07ffffffffn) << 5n) ^ BigInt(d);
    generator.forEach((g, i) => {
      if ((top >> BigInt(i)) & 1n) sum ^= g;
    });
  }
  sum ^= 1n;
  const check = fives([32n, 24n, 16n, 8n, 0n].map((s) => Number((sum >> s) & 255n)));
  return 'keryx:' + [...data, ...check].map((v) => 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'[v]).join('');
}
