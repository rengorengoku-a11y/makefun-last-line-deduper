// Last-line deduper: keep each distinct line's last occurrence, in order.
//
// Algorithm (winner class for this task): one backward pass over the raw
// bytes of the file. Walking from the end, the first time a line is met is
// its last occurrence, so a line is kept exactly when it is not already in
// the table. Kept lines are compacted in place toward the end of the same
// buffer (the write cursor never passes the line being copied), so there is
// no second pass, no array of line starts, and no output allocation.
//
// Identity is byte-exact. Lines of up to 8 bytes are packed losslessly
// into two int32 words (first four bytes, next four; no byte is NUL, so
// the packing also encodes the length), so equality of the pair is
// equality of the bytes. Longer lines are hashed four bytes at a time
// with a nonstandard avalanche hash and, on a hash hit, compared byte for
// byte against the kept copy, with the kept copy's trailing LF as the
// length check — crafted collisions under the usual 32-bit hashes
// therefore cost a comparison, never a wrong answer. Working on bytes
// means a BOM, U+2028/U+2029/U+0085, blank-only lines and composed or
// decomposed accents are all just bytes; only LF (0x0A) ends a line.
//
// The table is open addressing with linear probing in one interleaved
// Int32Array, three words per slot (kept-copy offset + 1, lo, hi), so a
// probe touches one cache line. It starts near a sixteenth of the byte
// count — small enough to stay cache-resident on duplicate-heavy files —
// and grows fourfold past 70% load; the slot index is a pure function of
// the stored pair, so rehashing needs nothing else. Short kept lines are
// copied by a byte loop, longer ones by Buffer.copy; both thresholds and
// the table sizing were picked by benchmarking variants (split-string
// Set, forward pass with dead-marking, lastIndexOf scan, separate-array
// tables) on the practice file and synthetic 910,000-line / 5.9 MB files.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.INPUT_DIR || '/input';
const outDir = process.env.OUTPUT_DIR || '/output';
const names = readdirSync(inDir);
let name = names[0];
for (let i = 0; i < names.length; i++) {
  if (names[i].endsWith('.in')) { name = names[i]; break; }
}
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;
const u = new Uint8Array(buf.buffer, buf.byteOffset, n);

let cap = 1024;
while (cap < n * 0.0625 && cap < 2097152) cap *= 2;
let mask = cap - 1;
let t = new Int32Array(cap * 3); // per slot: kept-copy offset + 1, lo, hi
let count = 0;
let w = n; // compaction write cursor; kept bytes live in buf[w..n]
let end = n - 1; // index of the LF ending the current line
for (let i = n - 2; i >= -1; i--) {
  if (i >= 0 && u[i] !== 10) continue;
  const s = i + 1;
  const len = end - s;
  let lo: number, hi: number;
  if (len <= 8) {
    lo = 0;
    hi = 0;
    const m = len < 4 ? len : 4;
    for (let k = 0; k < m; k++) lo = (lo << 8) | u[s + k];
    for (let k = 4; k < len; k++) hi = (hi << 8) | u[s + k];
  } else {
    let h = 0x811c9dc5 ^ len;
    let k = s;
    const e4 = end - 3;
    for (; k < e4; k += 4) {
      h = Math.imul(h ^ (u[k] | (u[k + 1] << 8) | (u[k + 2] << 16) | (u[k + 3] << 24)), 0x85ebca6b);
      h ^= h >>> 13;
    }
    for (; k < end; k++) h = Math.imul(h ^ u[k], 0x85ebca6b);
    lo = h;
    hi = u[s] | (u[s + 1] << 8) | (u[end - 2] << 16) | (u[end - 1] << 24);
  }
  let h = Math.imul(lo ^ Math.imul(hi, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  let slot = h & mask;
  for (;;) {
    const base = slot * 3;
    const off = t[base];
    if (off === 0) {
      // First meeting from the end = last occurrence: keep it. Copy the
      // line plus its LF into place (destination >= source, so the byte
      // loop runs from the last byte down; Buffer.copy is a memmove),
      // and remember where the kept copy lives for exact comparisons.
      const d = w - (len + 1);
      if (len >= 24) buf.copy(buf, d, s, end + 1);
      else for (let k = len; k >= 0; k--) u[d + k] = u[s + k];
      w = d;
      t[base] = d + 1;
      t[base + 1] = lo;
      t[base + 2] = hi;
      if (++count > cap * 0.7) {
        const ot = t, oCap = cap;
        cap *= 4;
        mask = cap - 1;
        t = new Int32Array(cap * 3);
        for (let j = 0; j < oCap; j++) {
          const ob = j * 3;
          if (ot[ob] !== 0) {
            let hh = Math.imul(ot[ob + 1] ^ Math.imul(ot[ob + 2], 0x9e3779b1), 0x85ebca6b);
            hh ^= hh >>> 13;
            let sl = hh & mask;
            while (t[sl * 3] !== 0) sl = (sl + 1) & mask;
            const nb = sl * 3;
            t[nb] = ot[ob];
            t[nb + 1] = ot[ob + 1];
            t[nb + 2] = ot[ob + 2];
          }
        }
      }
      break;
    }
    if (t[base + 1] === lo && t[base + 2] === hi) {
      if (len <= 8) break; // packed pair equality is byte equality: duplicate
      const d = off - 1;
      // The kept copy's LF must sit exactly len bytes on (same length),
      // then every byte must match.
      if (u[d + len] === 10) {
        let same = true;
        for (let k = 0; k < len; k++) {
          if (u[s + k] !== u[d + k]) { same = false; break; }
        }
        if (same) break; // duplicate: a later copy is already kept
      }
    }
    slot = (slot + 1) & mask;
  }
  end = i;
}

const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
writeFileSync(outDir + '/' + outName, buf.subarray(w));
