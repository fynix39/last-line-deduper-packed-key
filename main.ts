// Last-Line Deduper: keep each distinct line once, at its last occurrence.
//
// One backward pass over the raw bytes. Lines are met from the end of the
// file, so the first time a line is met is its last occurrence: that copy
// is kept, later meetings (earlier in the file) are duplicates. Kept lines
// are compacted into the suffix of the same buffer, which ends up holding
// exactly the output, in order.
//
// Seen lines live in an open-addressing table of 4 int32 slots per entry:
//   [0] last 4 bytes of the line, packed (first of them in the low byte)
//   [1] the 4 bytes before those, packed the same way
//   [2] line length + 1 (0 marks an empty slot)
//   [3] offset of the kept copy in the output suffix
// For a line of at most 8 bytes the two packed words plus the length are
// the whole line (no NUL bytes occur, so zero padding is unambiguous) and
// a table match is an exact duplicate. For a longer line the packed words
// cover its last 8 bytes; the remaining prefix is hashed byte by byte
// (FNV-1a) to choose the bucket, and a candidate match is always verified
// by comparing every prefix byte against the kept copy, so hash collisions
// can only cost time, never correctness. The kept copy's offset is stored
// rather than the original position because compaction overwrites the
// original bytes, while bytes already in the output suffix never move.

import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.INPUT_DIR || '/input';
const outDir = process.env.OUTPUT_DIR || '/output';
const name = readdirSync(inDir)[0];
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

// Capacity: a power of two near n/12 entries, at least 1024. The table
// doubles (rehashing from the stored keys) if it ever fills past 70%.
let cap = 1024;
while (cap * 12 < n && cap < 4194304) cap <<= 1;
let mask = cap - 1;
let shift = 32 - Math.log2(cap); // bucket = top bits of the mixed hash
let tab = new Int32Array(cap * 4);
let count = 0;
let growAt = (cap * 0.7) | 0;

// Recompute the bucket hash of a stored entry when the table grows. The
// prefix hash is rebuilt from the kept copy, which compaction never moves.
function storedHash(off: number, len: number, lo: number, hi: number): number {
  let ph = 0;
  if (len > 8) {
    ph = 0x811c9dc5 | 0;
    for (let i = off + len - 9; i >= off; i--) {
      ph = Math.imul(ph ^ buf[i], 0x01000193);
    }
  }
  return Math.imul((lo ^ hi ^ len ^ ph) | 0, 0x9e3779b1);
}

function grow(): void {
  const old = tab;
  const oldCap = cap;
  cap <<= 1;
  mask = cap - 1;
  shift = 32 - Math.log2(cap);
  tab = new Int32Array(cap * 4);
  growAt = (cap * 0.7) | 0;
  for (let i = 0; i < oldCap; i++) {
    const b = i * 4;
    const len1 = old[b + 2];
    if (len1 === 0) continue;
    const lo = old[b];
    const hi = old[b + 1];
    const off = old[b + 3];
    let idx = storedHash(off, len1 - 1, lo, hi) >>> shift;
    while (tab[idx * 4 + 2] !== 0) idx = (idx + 1) & mask;
    const nb = idx * 4;
    tab[nb] = lo;
    tab[nb + 1] = hi;
    tab[nb + 2] = len1;
    tab[nb + 3] = off;
  }
}

let writePos = n; // output suffix is buf[writePos..n)
let e = n - 1;    // index of the LF ending the current line
while (e >= 0) {
  // Walk back over the line, packing its last 8 bytes (unrolled, since
  // most lines are short) and hashing any prefix bytes before them.
  let i = e - 1;
  let lo = 0;
  let hi = 0;
  let ph = 0x811c9dc5 | 0;
  let len = 0;
  scan: {
    let b = buf[i];
    if (b === 10 || b === undefined) { len = 0; break scan; }
    lo = b; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 1; break scan; }
    lo |= b << 8; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 2; break scan; }
    lo |= b << 16; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 3; break scan; }
    lo |= b << 24; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 4; break scan; }
    hi = b; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 5; break scan; }
    hi |= b << 8; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 6; break scan; }
    hi |= b << 16; i--;
    b = buf[i];
    if (b === 10 || b === undefined) { len = 7; break scan; }
    hi |= b << 24; i--;
    len = 8;
    while (i >= 0) {
      b = buf[i];
      if (b === 10) break;
      ph = Math.imul(ph ^ b, 0x01000193);
      i--;
      len++;
    }
  }
  const s = i + 1; // first byte of the line
  if (len <= 8) ph = 0;

  const h = Math.imul((lo ^ hi ^ len ^ ph) | 0, 0x9e3779b1);
  let idx = h >>> shift;
  for (;;) {
    const b = idx * 4;
    const len1 = tab[b + 2];
    if (len1 === 0) {
      // First meeting from the end = last occurrence: keep this copy.
      // writePos stays >= e + 1, so the destination is at or after s and
      // a backward copy is overlap-safe.
      writePos -= len + 1;
      if (len > 64) buf.copy(buf, writePos, s, e + 1);
      else for (let j = len; j >= 0; j--) buf[writePos + j] = buf[s + j];
      tab[b] = lo;
      tab[b + 1] = hi;
      tab[b + 2] = len + 1;
      tab[b + 3] = writePos;
      if (++count > growAt && cap < 4194304) grow();
      break;
    }
    if (len1 === len + 1 && tab[b] === lo && tab[b + 1] === hi) {
      if (len <= 8) break; // packed words are the whole line: duplicate
      // Verify every prefix byte against the kept copy before deciding.
      const off = tab[b + 3];
      const plen = len - 8;
      let same = true;
      for (let j = 0; j < plen; j++) {
        if (buf[off + j] !== buf[s + j]) { same = false; break; }
      }
      if (same) break; // duplicate
    }
    idx = (idx + 1) & mask;
  }
  e = s - 1;
}

const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name + '.out';
const outPath = outDir + '/' + outName;
writeFileSync(outPath, buf.subarray(writePos));
chmodSync(outPath, 0o644); // umask must not narrow the output mode
