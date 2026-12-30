# Last-Line Deduper: backward packed-key table, byte-verified

[![make.fun bounty](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/fynix39/last-line-deduper-packed-key/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/fynix39/last-line-deduper-packed-key/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Entry for the make.fun bounty "Last-Line Deduper: fastest Node 22 dedup":
collapse duplicate lines of a text file, keeping each distinct line once,
at its last occurrence, in the order of those last occurrences, with as
little CPU time as possible.

## How it works

`main.ts` (Node 22, built-in modules only) makes one backward pass over the
raw input bytes. Lines are met from the end of the file, so the first time
a line is met is its last occurrence: that copy is kept and every later
meeting is a duplicate. Kept lines are compacted into the suffix of the
same buffer, which ends up holding exactly the output.

Seen lines live in an open-addressing hash table backed by one `Int32Array`
(four slots per entry). A line's last eight bytes are packed exactly into
two 32-bit words while scanning, so for lines of at most eight bytes the
packed key plus the length is the whole line and a table match is an exact
duplicate. Longer lines hash their remaining prefix bytes (FNV-1a) for the
bucket choice, and any candidate match is verified by comparing every
prefix byte against the kept copy before it is called a duplicate — hash
collisions can only cost time, never correctness. The table starts near
one entry per twelve input bytes and doubles with a rehash if it fills
past 70%.

Comparison is byte-exact throughout: LF is the only line separator, and
blank lines, trailing tabs or spaces, case, leading zeros, accent
composition, byte-order marks and characters such as U+2028 are all
ordinary line content.

## Run

The grader places one file in `/input` and expects the answer in
`/output` under the same id with a `.out` suffix:

```
node main.ts
```

`INPUT_DIR` / `OUTPUT_DIR` environment variables override those locations
for local testing.
