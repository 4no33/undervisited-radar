// Undervisited Radar: rank the next Roblox breakout.
//
// Reads one snapshot JSON (a single .in file in MAKEFUN_INPUT_DIR, default
// /input) and writes {"ranked": [...]} to MAKEFUN_OUTPUT_DIR (default
// /output), named after the input file with a .out extension.
//
// Forecaster: for each eligible game (visits < 25,000) predict total visits
// 30 days after the snapshot from a robust recent level, a robust log-slope
// of daily visits, and a quality factor (favorites share x session length),
// then rank by predicted total. The number of picks adapts to the week:
// empty on a shrinking platform, more picks when many games grow strongly.

import * as fs from "node:fs";
import * as path from "node:path";

interface Game {
  id: string;
  name: string;
  creator: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

interface Snapshot {
  snapshot_date: string;
  games: Game[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

// Theil-Sen slope: median of all pairwise slopes of log(count) vs day index.
function theilSenSlope(points: { day: number; count: number }[]): number {
  if (points.length < 2) return 0;
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[j].day - points[i].day;
      if (dx === 0) continue;
      slopes.push(
        (Math.log(points[j].count) - Math.log(points[i].count)) / dx,
      );
    }
  }
  if (slopes.length === 0) return 0;
  return median(slopes);
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

  const inputFiles = fs
    .readdirSync(inputDir)
    .filter((f) => f.endsWith(".in"))
    .sort();
  if (inputFiles.length === 0) return;
  const inputName = inputFiles[0];
  const raw = fs.readFileSync(path.join(inputDir, inputName), "utf8");
  const snapshot: Snapshot = JSON.parse(raw);
  const games = snapshot.games ?? [];

  // Platform ratio over ALL games: daily visits on days 8-14 (indices 7..13)
  // divided by days 1-7 (indices 0..6). Snapshots with fewer than 14 days
  // of history (e.g. the brief's 7-day example) split their available days
  // into a first and a second half instead, so the gate still works there.
  const dayCount = Math.max(
    0,
    ...games.map((g) => (g.daily_visits ?? []).length),
  );
  const split = dayCount >= 14 ? 7 : Math.floor(dayCount / 2);
  let recentSum = 0;
  let earlySum = 0;
  for (const g of games) {
    const d = g.daily_visits ?? [];
    for (let i = 0; i < split && i < d.length; i++) earlySum += d[i] || 0;
    for (let i = split; i < d.length; i++) recentSum += d[i] || 0;
  }
  const platformRatio = earlySum > 0 ? recentSum / earlySum : 0;

  interface Scored {
    id: string;
    predicted: number;
    slope: number;
    level: number;
  }

  const scored: Scored[] = [];
  let strong = 0;

  for (const g of games) {
    if (!(g.visits < 25000)) continue; // eligible only
    const daily = g.daily_visits ?? [];

    // Nonzero days with their day indices (0 = oldest, 13 = most recent).
    const nonzero: { day: number; count: number }[] = [];
    for (let i = 0; i < daily.length; i++) {
      if (daily[i] > 0) nonzero.push({ day: i, count: daily[i] });
    }

    // Recent level L: median of the last up-to-5 nonzero daily counts.
    const lastFive = nonzero.slice(-5).map((p) => p.count);
    const level = median(lastFive);

    // Robust slope: last up-to-7 nonzero counts; drop the largest day if it
    // is more than 2.5x the median of the rest, then Theil-Sen on log counts.
    let window = nonzero.slice(-7);
    if (window.length >= 2) {
      const counts = window.map((p) => p.count);
      const maxCount = Math.max(...counts);
      const maxIdx = counts.indexOf(maxCount);
      const rest = counts.filter((_, i) => i !== maxIdx);
      if (rest.length > 0 && maxCount > 2.5 * median(rest)) {
        window = window.filter((_, i) => i !== maxIdx);
      }
    }
    const slope = theilSenSlope(window);

    // Quality: share of visits that became favorites, times session length.
    const q =
      g.visits > 0 ? (g.favorites / g.visits) * g.avg_session_min : 0;

    let predicted: number;
    if (nonzero.length <= 3) {
      // Launch case: few days of history; quality decides the runway.
      predicted = g.visits + level * (8 + 60 * Math.min(q, 2.5));
    } else {
      // Established case: exponential growth at clamped rate r for D days,
      // then flat at the reached level for the rest of the 30 days.
      const r = Math.min(Math.max(slope, 0), 0.18);
      const d = Math.min(6 + 14 * Math.min(q, 2), 30);
      let additional: number;
      if (r < 1e-12) {
        additional = level * 30;
      } else {
        const grown = Math.exp(r * d);
        additional =
          (level * (grown - 1)) / r + level * grown * (30 - d);
      }
      predicted = g.visits + additional;
    }

    scored.push({ id: g.id, predicted, slope, level });
    if (slope >= 0.1 && level >= 100) strong++;
  }

  // Rank by predicted total, descending; break ties by id for determinism.
  scored.sort((a, b) => {
    if (b.predicted !== a.predicted) return b.predicted - a.predicted;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  let k = 0;
  if (platformRatio >= 1.07) {
    if (strong >= 30) {
      k = 10;
    } else {
      k = Math.min(Math.max(Math.round(strong / 7), 2), 7);
    }
  }

  const ranked = scored.slice(0, k).map((s) => s.id);
  const outName = inputName.replace(/\.in$/, ".out");
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(
    path.join(outputDir, outName),
    JSON.stringify({ ranked }) + "\n",
    "utf8",
  );
}

main();
