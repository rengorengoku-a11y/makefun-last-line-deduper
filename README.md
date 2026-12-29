# Backward byte scan with an interleaved hash table keeps each distinct line's last occurrence in order — 6 of 6 public examples byte-exact, 6 algorithm variants benchmarked, 910,000-line synthetic files timed

[![make.fun · u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/rengorengoku-a11y/makefun-last-line-deduper/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/rengorengoku-a11y/makefun-last-line-deduper/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

## How it works

`main.ts` (Node 22, built-ins only, `node:fs` alone) makes one backward
pass over the raw bytes of the input. Walking from the end, the first time
a line is met is its last occurrence, so a line is kept exactly when it is
not already in the table. Kept lines are compacted in place toward the end
of the same buffer — the write cursor never passes the line being copied —
so there is no second pass, no array of line starts, and no output
allocation; the answer is the buffer's tail slice.

Identity is byte-exact:

- Lines of up to 8 bytes are packed losslessly into two int32 words (first
  four bytes, next four; no input byte is NUL, so the packing also encodes
  the length). Pair equality is byte equality.
- Longer lines are hashed four bytes at a time with a nonstandard
  avalanche hash; on a hash hit the candidate is compared byte for byte
  against the kept copy, whose trailing LF doubles as the length check.
  Crafted collisions under the usual 32-bit hashes cost a comparison,
  never a wrong byte.
- Only LF ends a line. A BOM, U+2028/U+2029/U+0085, blank-only lines, and
  composed vs decomposed accents are ordinary bytes, preserved as-is.

The table is open addressing with linear probing in one interleaved
`Int32Array`, three words per slot (kept-copy offset + 1, lo, hi), so a
probe touches one cache line. It starts near a sixteenth of the byte count
— small enough to stay cache-resident on duplicate-heavy files — and grows
fourfold past 70% load. Short kept lines are copied by a byte loop, lines
of 24+ bytes by `Buffer.copy` (a memmove).

## Requirement map

| Requirement | Where it is met |
|---|---|
| `main.ts` at repo root, run as `node main.ts`, built-ins only | `main.ts`, single `node:fs` import; no child process, cluster, or other program |
| Read the one `/input/<id>.in`, write `/output/<id>.out`, exit 0 | Directory listing picks the `.in` file; same id with `.out`; `INPUT_DIR`/`OUTPUT_DIR` env overrides exist only for local testing and default to `/input` and `/output` |
| Keep each distinct line's last occurrence, in order of last occurrence | Backward scan: first meeting from the end is the last occurrence; in-place compaction preserves order |
| Byte-exact lines, single trailing LF, no trimming or case-folding | Raw-byte scan and copy; kept line plus its own LF moved verbatim |
| LF is the only line terminator; BOM not dropped; blank-only lines kept | Scan splits on byte `0x0A` only; no decoding anywhere |
| Same-length/same-ends and 32-bit-hash-collision lines stay distinct | Exact packed pair up to 8 bytes; full byte comparison on every longer hash hit |
| Fastest: least CPU over the hidden tests | One pass, one table probe per line, no string decoding, no per-line allocation (see benchmarks) |

## Benchmarks

Variants benchmarked in-process (algorithm only, interleaved reps, median
of 9–11) on a shared local CPU, so absolute numbers are pessimistic and
noisy; the ordering is what was used: split-string reverse `Set` (slowest,
~5–10x), forward pass with dead-marking, backward `lastIndexOf` scan
(fast only on long lines), separate-array hash tables, inline rolling
hash, and the shipped interleaved-table backward scan (fastest or tied on
every dataset).

Shipped design, median ms per file:

| Dataset | Size | Lines | Median |
|---|---|---|---|
| Practice example `p1` | 4,104,137 B | 739,500 | 66–68 |
| Synthetic short codes, heavy duplication | 5,460,000 B | 910,000 | 37 |
| Synthetic all-distinct lines | 8,048,192 B | 910,000 | 152 |
| Synthetic long lines among short | 5,900,561 B | 6,223 | 27 |
| Synthetic mixed words/numbers | 5,900,007 B | 517,913 | 65 |
| Synthetic same-prefix identifiers | 5,900,004 B | 491,667 | 72 |
| Synthetic 1–3 char lines | 3,185,877 B | 910,000 | 25 |

Correctness: all 6 public examples byte-exact (including the 4.1 MB
practice file, 340,489 distinct lines), 12 targeted edge cases (BOM,
U+2028/U+2029/U+0085, blank-only lines, `constructor`/`__proto__`,
composed vs decomposed accents, a 200,000-byte single line, long lines
that are prefixes of other long lines), and 60 randomized files checked
against a naive oracle — all passing.
