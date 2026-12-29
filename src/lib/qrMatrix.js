/**
 * Self-contained ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction M, Versions 1–10).
 * Zero external dependencies — supports URLs up to 213 UTF-8 bytes cleanly and scans reliably
 * on iOS & Android cameras.
 */

// Version 1..10 EC-M tables: [totalCodewords, ecCodewordsPerBlock, group1Blocks, group1Data, group2Blocks, group2Data]
const VERSION_TABLE_M = [
  null,
  [26, 10, 1, 16, 0, 0],     // V1  (21x21, max 14 bytes)
  [44, 16, 1, 28, 0, 0],     // V2  (25x25, max 26 bytes)
  [70, 26, 1, 44, 0, 0],     // V3  (29x29, max 42 bytes)
  [100, 18, 2, 32, 0, 0],    // V4  (33x33, max 62 bytes)
  [134, 24, 2, 43, 0, 0],    // V5  (37x37, max 84 bytes)
  [172, 16, 4, 27, 0, 0],    // V6  (41x41, max 106 bytes)
  [196, 18, 4, 31, 0, 0],    // V7  (45x45, max 122 bytes)
  [242, 22, 2, 38, 2, 39],   // V8  (49x49, max 152 bytes)
  [292, 22, 3, 36, 2, 37],   // V9  (53x53, max 180 bytes)
  [346, 26, 4, 43, 1, 44],   // V10 (57x57, max 213 bytes)
];

const ALIGNMENT_CENTERS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// Precomputed 18-bit version info strings for versions 7..10
const VERSION_INFO_BITS = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j += 1) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function encodeFormatInfo(maskId) {
  // EC Level M = 00 (binary)
  const data = (0b00 << 3) | (maskId & 7);
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function buildDataCodewords(bytes, version) {
  const [, , g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_TABLE_M[version];
  const totalDataBytes = g1Blocks * g1Data + g2Blocks * g2Data;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };

  // Byte mode indicator (0100) + character count (8 bits for V1-9, 16 bits for V10)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (let i = 0; i < bytes.length; i += 1) pushBits(bytes[i], 8);

  // Terminator + byte alignment
  const maxBits = totalDataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b];
    codewords.push(byte);
  }

  let padToggle = true;
  while (codewords.length < totalDataBytes) {
    codewords.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }
  return codewords;
}

function interleaveBlocks(dataCodewords, version) {
  const [, ecLen, g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_TABLE_M[version];
  const blocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1Blocks; i += 1) {
    const slice = dataCodewords.slice(offset, offset + g1Data);
    offset += g1Data;
    blocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecLen));
  }
  for (let i = 0; i < g2Blocks; i += 1) {
    const slice = dataCodewords.slice(offset, offset + g2Data);
    offset += g2Data;
    blocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecLen));
  }

  const out = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of blocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < ecLen; i += 1) {
    for (const ec of ecBlocks) out.push(ec[i]);
  }
  return out;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let version = 0;
  for (let v = 1; v <= 10; v += 1) {
    const [, , g1B, g1D, g2B, g2D] = VERSION_TABLE_M[v];
    const capacityBits = (g1B * g1D + g2B * g2D) * 8;
    const neededBits = 4 + (v >= 10 ? 16 : 8) + bytes.length * 8;
    if (neededBits <= capacityBits) {
      version = v;
      break;
    }
  }
  if (!version) {
    // Truncate gracefully to V10 max if an unusually long URL is passed
    return generateQrMatrix(String(text).slice(0, 200));
  }

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (isBorder || isCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = ALIGNMENT_CENTERS[version] || [];
  for (const r of centers) {
    for (const c of centers) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = size - 8; i < size; i += 1) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info (V7+)
  if (version >= 7 && VERSION_INFO_BITS[version]) {
    const vBits = VERSION_INFO_BITS[version];
    for (let i = 0; i < 18; i += 1) {
      const bit = Boolean((vBits >> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place interleaved data bits in standard zig-zag order
  const dataBytes = interleaveBlocks(buildDataCodewords(bytes, version), version);
  const allBits = [];
  for (const byte of dataBytes) {
    for (let b = 7; b >= 0; b -= 1) allBits.push((byte >> b) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < size; i += 1) {
      const row = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = col - dx;
        if (!isFunc[row][c]) {
          const bit = bitIdx < allBits.length ? allBits[bitIdx] : 0;
          bitIdx += 1;
          modules[row][c] = bit;
        }
      }
    }
    upward = !upward;
  }

  // Apply Mask 0 ((r + c) % 2 === 0) — crisp, reliable, well-balanced for URLs
  const maskId = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!isFunc[r][c] && (r + c) % 2 === 0) {
        modules[r][c] ^= 1;
      }
    }
  }

  // Write format bits
  const fmt = encodeFormatInfo(maskId);
  for (let i = 0; i <= 5; i += 1) setFunc(8, i, Boolean((fmt >> (14 - i)) & 1));
  setFunc(8, 7, Boolean((fmt >> 8) & 1));
  setFunc(8, 8, Boolean((fmt >> 7) & 1));
  setFunc(7, 8, Boolean((fmt >> 6) & 1));
  for (let i = 9; i < 15; i += 1) setFunc(14 - i, 8, Boolean((fmt >> (14 - i)) & 1));

  for (let i = 0; i < 8; i += 1) setFunc(8, size - 1 - i, Boolean((fmt >> i) & 1));
  for (let i = 8; i < 15; i += 1) setFunc(size - 15 + i, 8, Boolean((fmt >> i) & 1));
  setFunc(size - 8, 8, true);

  return modules;
}

export function drawQrToCanvas(ctx, text, x, y, pixelSize, { fg = 'black', bg = 'white', quietZone = 3 } = {}) {
  const matrix = generateQrMatrix(text);
  const count = matrix.length;
  const totalCells = count + quietZone * 2;
  const cell = pixelSize / totalCells;

  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, pixelSize, pixelSize);
  ctx.fillStyle = fg;
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (matrix[r][c]) {
        ctx.fillRect(
          Math.floor(x + (c + quietZone) * cell),
          Math.floor(y + (r + quietZone) * cell),
          Math.ceil(cell),
          Math.ceil(cell),
        );
      }
    }
  }
  ctx.restore();
}
