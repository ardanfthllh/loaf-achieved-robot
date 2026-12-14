# Loaf Achieved: A Flour-Dusted Robot's First Sourdough

[![make.fun · u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7](https://make.fun/badge/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7.svg)](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7)
[![rank](https://make.fun/badge/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7/ardanfthllh/loaf-achieved-robot/rank.svg)](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7)
[![reward](https://make.fun/badge/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7/ardanfthllh/loaf-achieved-robot/reward.svg)](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7)

Bounty: https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7

## Concept

One picture, charm first: a tiny earnest kitchen robot — one big glowing
amber eye squinting with pride, rosy cheeks, a chef hat perched askew —
hoists its first sourdough overhead on a tilting wooden board. The loaf is
hilariously lopsided: a tall proud dome on one side, a sagging droop
spilling over the board's low edge on the other, scored, flour-dusted and
still steaming. The robot has clearly lost a fight with a bag of flour:
face, apron (complete with a flour handprint) and shoes are dusted white,
and a flour cloud bursts around the board. The warm kitchen — pendant
lamps, a morning window, jars, a flour sack, bunting — stays simple so
the robot and loaf read at thumbnail size.

## How it works

`main.ts` is a fully original, deterministic rasterizer using only the
Node.js standard library — no dependencies, no network, no embedded or
copied images. It draws the scene from vector-style primitives (rotated
ellipses, rounded rectangles, capsules, Catmull-Rom blobs, arcs) with
per-shape gradient shading, soft radial puffs for flour and glow, and
seeded speckles, rendered at 2x supersampling and box-downsampled for
clean edges. The PNG is encoded by hand (CRC32, per-row filter choice,
`node:zlib` deflate).

## Run

```sh
node main.ts                      # writes /output/entry.png
OUTPUT_DIR=/tmp/out node main.ts   # or choose an output directory
```

Output directory resolution: `OUTPUT_DIR` ?? `MAKEFUN_OUTPUT_DIR` ??
`/output`, created recursively. Two runs produce byte-identical files.

## Gate

The sealed scorer checks that `/output/entry.png` is a whole PNG or JPEG,
at most 1 MiB (1,048,576 bytes) and exactly 1024x1024 pixels. This entry
writes a 1024x1024 PNG well under the size limit.
