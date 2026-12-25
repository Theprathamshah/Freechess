// Builds src/data/puzzles.json from the Lichess puzzle database (CC0).
//
// 1. Download https://database.lichess.org/lichess_db_puzzle.csv.zst
//    (the first few MB are enough: puzzles are not ordered by rating)
// 2. zstd -dc lichess_db_puzzle.csv.zst > puzzles.csv
// 3. node scripts/buildPuzzles.mjs puzzles.csv
import { readFileSync, writeFileSync } from "node:fs";
import { Chess } from "chess.js";

const MIN_RATING = 400;
const MAX_RATING = 2800;
const BUCKET_SIZE = 100;
const PER_BUCKET = { Tactics: 45, Mate: 15, Endgame: 15 };

const csvPath = process.argv[2];
if (!csvPath) throw new Error("Usage: node scripts/buildPuzzles.mjs <csv>");

const getGoal = (themes) => {
  const mate = themes.find((theme) => /^mateIn\d$/.test(theme));
  if (mate) return mate;
  return ["crushing", "advantage", "equality"].find((g) => themes.includes(g));
};

const isValid = ({ fen, moves, goal }) => {
  // The opponent plays first and the player last, so the count must be even
  const uciMoves = moves.split(" ");
  if (uciMoves.length % 2 !== 0) return false;
  try {
    const game = new Chess(fen);
    for (const move of uciMoves) game.move(move);
    return !goal.startsWith("mateIn") || game.isCheckmate();
  } catch {
    return false;
  }
};

const candidates = readFileSync(csvPath, "utf8")
  .split("\n")
  .slice(1, -1) // header, and a last line that may be cut off
  .map((line) => line.split(","))
  .filter(
    ([, , , rating, deviation, popularity, plays]) =>
      Number(rating) >= MIN_RATING &&
      Number(rating) < MAX_RATING &&
      Number(deviation) <= 90 &&
      Number(popularity) >= 90 &&
      Number(plays) >= 500
  )
  .sort((a, b) => Number(b[6]) - Number(a[6]));

const counts = {};
const puzzles = [];
for (const [id, fen, moves, rating, , , , themeList] of candidates) {
  const themes = themeList.split(" ");
  const theme = themes.includes("mate")
    ? "Mate"
    : themes.includes("endgame")
      ? "Endgame"
      : "Tactics";
  const key = `${Math.floor(Number(rating) / BUCKET_SIZE)}-${theme}`;
  if ((counts[key] ?? 0) >= PER_BUCKET[theme]) continue;

  const puzzle = {
    id,
    fen,
    moves,
    rating: Number(rating),
    theme,
    goal: getGoal(themes),
  };
  if (!puzzle.goal || !isValid(puzzle)) continue;

  counts[key] = (counts[key] ?? 0) + 1;
  puzzles.push(puzzle);
}

puzzles.sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id));
writeFileSync(
  new URL("../src/data/puzzles.json", import.meta.url),
  `[\n${puzzles.map((p) => JSON.stringify(p)).join(",\n")}\n]\n`
);
console.log(`Wrote ${puzzles.length} puzzles`);
