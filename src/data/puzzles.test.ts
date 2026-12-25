import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { PUZZLES } from "./puzzles";
import rawPuzzles from "./puzzles.json";

describe("puzzles", () => {
  it("have unique ids", () => {
    expect(new Set(PUZZLES.map(({ id }) => id)).size).toBe(PUZZLES.length);
  });

  it("can all be solved", () => {
    const invalidPuzzles = rawPuzzles.filter(({ fen, moves, goal }) => {
      // The opponent plays first and the player last
      const uciMoves = moves.split(" ");
      if (uciMoves.length % 2 !== 0) return true;
      try {
        const game = new Chess(fen);
        for (const move of uciMoves) game.move(move);
        return goal.startsWith("mateIn") && !game.isCheckmate();
      } catch {
        return true;
      }
    });

    expect(invalidPuzzles.map(({ id }) => id)).toEqual([]);
  });

  it("cover every theme and level", () => {
    for (const theme of ["Tactics", "Mate", "Endgame"]) {
      expect(PUZZLES.some((puzzle) => puzzle.theme === theme)).toBe(true);
    }
    for (let rating = 500; rating < 2800; rating += 100) {
      const closePuzzles = PUZZLES.filter(
        (puzzle) => Math.abs(puzzle.rating - rating) <= 100
      );
      expect(closePuzzles.length).toBeGreaterThan(20);
    }
  });
});
