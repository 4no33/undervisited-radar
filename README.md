# Undervisited Radar: Rank the Next Roblox Breakout

A forecaster that reads one snapshot of Roblox games and ranks the under-25,000-visit games most likely to pass 100,000 visits within 30 days.

## Approach

For each eligible game it predicts total visits 30 days after the snapshot:

- **Recent level** — the median of the last up-to-5 nonzero daily visit counts (robust to one-day spikes).
- **Robust slope** — the Theil–Sen slope of the log of the last up-to-7 nonzero daily counts against day index, after dropping a day whose count is more than 2.5× the median of the rest (spike removal).
- **Quality** — favorites share × average session length, which stretches how long growth is projected to last.

New launches (3 or fewer nonzero days) are projected from level × a quality-scaled runway; established games grow exponentially at the clamped slope for a quality-scaled duration, then flat. Games are ranked by predicted total, descending.

## How many to list

- If the whole platform's recent-week visits are below 1.07× the prior week, the list is empty (a quiet week where nothing is likely to break out).
- Otherwise the count scales with how many games show strong growth (slope ≥ 0.10 and level ≥ 100): 10 picks when at least 30 such games exist, otherwise round(strong / 7) clamped to 2–7. Listing too many picks dilutes the score when few games break out.

## Running

Node.js 22, no dependencies. Reads the single `.in` file in `MAKEFUN_INPUT_DIR` (default `/input`) and writes the matching `.out` file to `MAKEFUN_OUTPUT_DIR` (default `/output`).
