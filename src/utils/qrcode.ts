/**
 * Minimal QR code encoder (byte mode, error-correction level M, versions 1-10).
 *
 * Written in-house so the pay page can show a scannable code without pulling a
 * new npm dependency into the build. Output is an SVG path, so it stays sharp
 * on every screen and needs no canvas.
 */

export interface QrMatrix {
  size: number;
  modules: boolean[][];
}

// (version) -> [total codewords, blocks...] each block: [count, dataCodewords, ecCodewords]
const RS_BLOCKS: Record<number, { total: number; blocks: [number, number, number][] }> = {
  1: { total: 26, blocks: [[1, 16, 10]] },
  2: { total: 44, blocks: [[1, 28, 16]] },
  3: { total: 70, blocks: [[1, 44, 26]] },
  4: { total: 100, blocks: [[2, 32, 18]] },
  5: { total: 134, blocks: [[2, 43, 24]] },
  6: { total: 172, blocks: [[4, 27, 16]] },
  7: { total: 196, blocks: [[4, 31, 18]] },
  8: { total: 242, blocks: [[2, 38, 22], [2, 39, 22]] },
  9: { total: 292, blocks: [[3, 36, 22], [2, 37, 22]] },
  10: { total: 346, blocks: [[4, 43, 26], [1, 44, 26]] },
};

const ALIGNMENT_POS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const EC_LEVEL_M = 0; // 2 bits used in the format information

function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return out;
}

function dataCodewordCount(version: number): number {
  const spec = RS_BLOCKS[version];
  return spec.blocks.reduce((sum, [count, data]) => sum + count * data, 0);
}

function pickVersion(byteLength: number): number {
  for (let v = 1; v <= 10; v += 1) {
    const lenBits = v < 10 ? 8 : 16;
    const capacityBits = dataCodewordCount(v) * 8;
    if (4 + lenBits + byteLength * 8 <= capacityBits) return v;
  }
  throw new Error('QR content too long');
}

// ------------------------------------------------------------------ GF(256)
const EXP: number[] = new Array(512);
const LOG: number[] = new Array(256);
(function buildTables() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(ecCount: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecCount: number): number[] {
  const gen = rsGenerator(ecCount);
  const res = new Array(ecCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < ecCount; i += 1) {
      res[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return res;
}

// --------------------------------------------------------------- data build
function buildCodewords(text: string, version: number): number[] {
  const bytes = utf8Bytes(text);
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };

  pushBits(4, 4); // byte mode
  pushBits(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const capacity = dataCodewordCount(version) * 8;
  const terminator = Math.min(4, capacity - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  let pad = 0;
  while (codewords.length < dataCodewordCount(version)) {
    codewords.push(pad % 2 === 0 ? 0xec : 0x11);
    pad += 1;
  }
  return codewords;
}

function interleave(codewords: number[], version: number): number[] {
  const spec = RS_BLOCKS[version];
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const [count, dataLen, ecLen] of spec.blocks) {
    for (let i = 0; i < count; i += 1) {
      const block = codewords.slice(offset, offset + dataLen);
      offset += dataLen;
      dataBlocks.push(block);
      ecBlocks.push(rsEncode(block, ecLen));
    }
  }
  const out: number[] = [];
  const maxData = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxData; i += 1) {
    for (const block of dataBlocks) if (i < block.length) out.push(block[i]);
  }
  const maxEc = Math.max(...ecBlocks.map((b) => b.length));
  for (let i = 0; i < maxEc; i += 1) {
    for (const block of ecBlocks) if (i < block.length) out.push(block[i]);
  }
  return out;
}

// ------------------------------------------------------------- BCH helpers
function bchTypeInfo(data: number): number {
  let d = data << 10;
  while (bitLength(d) - bitLength(0x537) >= 0) {
    d ^= 0x537 << (bitLength(d) - bitLength(0x537));
  }
  return ((data << 10) | d) ^ 0x5412;
}

function bchTypeNumber(version: number): number {
  let d = version << 12;
  while (bitLength(d) - bitLength(0x1f25) >= 0) {
    d ^= 0x1f25 << (bitLength(d) - bitLength(0x1f25));
  }
  return (version << 12) | d;
}

function bitLength(value: number): number {
  let n = 0;
  let v = value;
  while (v !== 0) {
    n += 1;
    v >>>= 1;
  }
  return n;
}

// ------------------------------------------------------------ matrix build
function makeMatrix(version: number, codewords: number[], mask: number): QrMatrix {
  const size = version * 4 + 17;
  const mods: (boolean | null)[][] = [];
  for (let r = 0; r < size; r += 1) mods.push(new Array(size).fill(null));

  const setFinder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark =
          inside && ((r === 0 || r === 6 || c === 0 || c === 6) || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        mods[rr][cc] = dark;
      }
    }
  };
  setFinder(0, 0);
  setFinder(size - 7, 0);
  setFinder(0, size - 7);

  // timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    if (mods[6][i] === null) mods[6][i] = dark;
    if (mods[i][6] === null) mods[i][6] = dark;
  }

  // alignment patterns
  const pos = ALIGNMENT_POS[version];
  for (const row of pos) {
    for (const col of pos) {
      if (mods[row][col] !== null) continue;
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          mods[row + r][col + c] = dark;
        }
      }
    }
  }

  // reserve format info areas
  for (let i = 0; i < 9; i += 1) {
    if (mods[8][i] === null) mods[8][i] = false;
    if (mods[i][8] === null) mods[i][8] = false;
  }
  for (let i = 0; i < 8; i += 1) {
    if (mods[8][size - 1 - i] === null) mods[8][size - 1 - i] = false;
    if (mods[size - 1 - i][8] === null) mods[size - 1 - i][8] = false;
  }
  mods[size - 8][8] = true; // dark module

  // reserve version info areas
  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const r = Math.floor(i / 3);
      const c = (i % 3) + size - 8 - 3;
      if (mods[r][c] === null) mods[r][c] = false;
      if (mods[c][r] === null) mods[c][r] = false;
    }
  }

  // place data
  let inc = -1;
  let row = size - 1;
  let bitIndex = 7;
  let byteIndex = 0;
  const maskFn = (r: number, c: number): boolean => {
    switch (mask) {
      case 0:
        return (r + c) % 2 === 0;
      case 1:
        return r % 2 === 0;
      case 2:
        return c % 3 === 0;
      case 3:
        return (r + c) % 3 === 0;
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default:
        return (((r * c) % 3) + ((r + c) % 2)) % 2 === 0;
    }
  };

  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (;;) {
      for (let c = 0; c < 2; c += 1) {
        const cc = col - c;
        if (mods[row][cc] === null) {
          let dark = false;
          if (byteIndex < codewords.length) {
            dark = ((codewords[byteIndex] >>> bitIndex) & 1) === 1;
          }
          if (maskFn(row, cc)) dark = !dark;
          mods[row][cc] = dark;
          bitIndex -= 1;
          if (bitIndex === -1) {
            byteIndex += 1;
            bitIndex = 7;
          }
        }
      }
      row += inc;
      if (row < 0 || row >= size) {
        row -= inc;
        inc = -inc;
        break;
      }
    }
  }

  // format information
  const format = bchTypeInfo((EC_LEVEL_M << 3) | mask);
  for (let i = 0; i < 15; i += 1) {
    const dark = ((format >> i) & 1) === 1;
    if (i < 6) mods[i][8] = dark;
    else if (i < 8) mods[i + 1][8] = dark;
    else mods[size - 15 + i][8] = dark;

    if (i < 8) mods[8][size - i - 1] = dark;
    else if (i < 9) mods[8][15 - i - 1 + 1] = dark;
    else mods[8][15 - i - 1] = dark;
  }
  mods[size - 8][8] = true;

  // version information
  if (version >= 7) {
    const vbits = bchTypeNumber(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((vbits >> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = (i % 3) + size - 8 - 3;
      mods[r][c] = dark;
      mods[c][r] = dark;
    }
  }

  const modules = mods.map((line) => line.map((cell) => cell === true));
  return { size, modules };
}

function penalty(matrix: QrMatrix): number {
  const { size, modules } = matrix;
  let score = 0;

  // rule 1: runs of 5+
  for (let r = 0; r < size; r += 1) {
    let run = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === modules[r][c - 1]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let run = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === modules[r - 1][c]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }

  // rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // rule 3: finder-like patterns
  const pattern = [true, false, true, true, true, false, true];
  const check = (get: (i: number) => boolean, length: number) => {
    for (let i = 0; i + 7 <= length; i += 1) {
      let match = true;
      for (let k = 0; k < 7; k += 1) {
        if (get(i + k) !== pattern[k]) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      let before = true;
      for (let k = 1; k <= 4; k += 1) {
        if (i - k < 0) continue;
        if (get(i - k)) {
          before = false;
          break;
        }
      }
      let after = true;
      for (let k = 7; k <= 10; k += 1) {
        if (i + k >= length) continue;
        if (get(i + k)) {
          after = false;
          break;
        }
      }
      if (before || after) score += 40;
    }
  };
  for (let r = 0; r < size; r += 1) check((i) => modules[r][i], size);
  for (let c = 0; c < size; c += 1) check((i) => modules[i][c], size);

  // rule 4: dark ratio
  let dark = 0;
  for (let r = 0; r < size; r += 1) for (let c = 0; c < size; c += 1) if (modules[r][c]) dark += 1;
  const ratio = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10;

  return score;
}

export function buildQrMatrix(text: string): QrMatrix {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Empty QR content');
  const version = pickVersion(utf8Bytes(trimmed).length);
  const codewords = interleave(buildCodewords(trimmed, version), version);

  let best: QrMatrix | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = makeMatrix(version, codewords, mask);
    const score = penalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best as QrMatrix;
}

/** SVG path covering every dark module, in a 1:1 module coordinate space. */
export function qrSvgPath(matrix: QrMatrix): string {
  const parts: string[] = [];
  for (let r = 0; r < matrix.size; r += 1) {
    let c = 0;
    while (c < matrix.size) {
      if (!matrix.modules[r][c]) {
        c += 1;
        continue;
      }
      let run = 1;
      while (c + run < matrix.size && matrix.modules[r][c + run]) run += 1;
      parts.push(`M${c} ${r}h${run}v1h-${run}z`);
      c += run;
    }
  }
  return parts.join('');
}
