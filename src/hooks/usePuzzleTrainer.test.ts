// @vitest-environment jsdom
import { Puzzle, PUZZLES } from "@/data/puzzles";
import { act, cleanup, renderHook } from "@testing-library/react";
import { Chess } from "chess.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePuzzleTrainer } from "./usePuzzleTrainer";

const getStart = ({ fen, moves }: Puzzle): Chess => {
  const game = new Chess(fen);
  game.move(moves[0]);
  return game;
};

const findPuzzle = (predicate: (puzzle: Puzzle) => boolean): Puzzle => {
  const puzzle = PUZZLES.find(predicate);
  if (!puzzle) throw new Error("No puzzle to run this test");
  return puzzle;
};

const longPuzzle = findPuzzle(({ moves }) => moves.length >= 4);

/** Starts the trainer on a given puzzle, by marking the others as solved */
const startTrainer = (puzzle: Puzzle) => {
  const others = PUZZLES.filter(({ id }) => id !== puzzle.id);
  localStorage.setItem(
    "puzzle_solved_list_v2",
    JSON.stringify(others.map(({ id }) => id))
  );
  const { result } = renderHook(() => usePuzzleTrainer());
  expect(result.current.currentPuzzle?.id).toBe(puzzle.id);

  // The board gives the letter of the dragged piece, even without promotion
  const play = (uciMove: string) => {
    const from = uciMove.slice(0, 2);
    const piece = result.current.chessGame
      ?.board()
      .flat()
      .find((square) => square?.square === from)?.type;
    let isAccepted = false;
    act(() => {
      isAccepted = result.current.makeMove(
        from,
        uciMove.slice(2, 4),
        uciMove[4] ?? piece
      );
    });
    return isAccepted;
  };
  const waitForOpponent = () => act(() => vi.advanceTimersByTime(1000));

  const solve = () => {
    for (let i = 1; i < puzzle.moves.length; i += 2) {
      expect(play(puzzle.moves[i])).toBe(true);
      waitForOpponent();
    }
  };

  return { trainer: result, play, solve, waitForOpponent };
};

const getWrongMove = (puzzle: Puzzle): string => {
  const wrongMove = getStart(puzzle)
    .moves({ verbose: true })
    .find(({ lan, after, promotion }) => {
      const isMate = new Chess(after).isCheckmate();
      return lan !== puzzle.moves[1] && !isMate && !promotion;
    });
  if (!wrongMove) throw new Error("Every move is right");
  return wrongMove.lan;
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePuzzleTrainer", () => {
  it("solves a puzzle in several moves and raises the rating", () => {
    const { trainer, solve } = startTrainer(longPuzzle);
    solve();

    expect(trainer.current.status).toBe("solved");
    expect(trainer.current.userRating).toBeGreaterThan(1200);
    expect(trainer.current.history).toMatchObject([
      { puzzleId: longPuzzle.id, success: true },
    ]);
  });

  it("accepts promotions", () => {
    const puzzle = findPuzzle(({ moves }) => moves[1].length === 5);
    const { trainer, solve } = startTrainer(puzzle);
    solve();

    expect(trainer.current.status).toBe("solved");
  });

  it("accepts any checkmate", () => {
    const getOtherMate = (puzzle: Puzzle) =>
      getStart(puzzle)
        .moves({ verbose: true })
        .find(
          ({ lan, after }) =>
            lan !== puzzle.moves[1] && new Chess(after).isCheckmate()
        );
    const puzzle = findPuzzle(
      (candidate) => candidate.theme === "Mate" && !!getOtherMate(candidate)
    );
    const { trainer, play } = startTrainer(puzzle);
    play(getOtherMate(puzzle)?.lan ?? "");

    expect(trainer.current.status).toBe("solved");
  });

  it("doesn't count illegal moves as wrong answers", () => {
    const { trainer, play } = startTrainer(longPuzzle);
    const from = longPuzzle.moves[1].slice(0, 2);

    expect(play(from + from)).toBe(false);
    expect(trainer.current.status).toBe("playing");
    expect(trainer.current.history).toEqual([]);
  });

  it("only counts the first result", () => {
    const { trainer, play, solve } = startTrainer(longPuzzle);
    play(getWrongMove(longPuzzle));
    expect(trainer.current.status).toBe("failed");
    const { userRating } = trainer.current;
    expect(userRating).toBeLessThan(1200);

    play(getWrongMove(longPuzzle));
    act(() => trainer.current.resetPuzzle());
    solve();

    expect(trainer.current.status).toBe("solved");
    expect(trainer.current.userRating).toBe(userRating);
    expect(trainer.current.history).toHaveLength(1);
  });

  it("doesn't count or call solved a puzzle whose solution was shown", () => {
    const { trainer, solve } = startTrainer(longPuzzle);
    act(() => trainer.current.showSolution());
    expect(trainer.current.status).toBe("revealed");

    act(() => trainer.current.resetPuzzle());
    solve();
    expect(trainer.current.userRating).toBe(1200);
    expect(trainer.current.history).toEqual([]);
  });

  it("cancels the opponent's reply when skipping", () => {
    const { trainer, play, waitForOpponent } = startTrainer(longPuzzle);
    play(longPuzzle.moves[1]);
    act(() => trainer.current.skipPuzzle());
    const { currentPuzzle } = trainer.current;
    waitForOpponent();

    if (!currentPuzzle) throw new Error("No puzzle after skipping");
    expect(currentPuzzle.id).not.toBe(longPuzzle.id);
    expect(trainer.current.chessGame?.fen()).toBe(
      getStart(currentPuzzle).fen()
    );
  });

  it("keeps progress after a reload", () => {
    const { trainer, solve } = startTrainer(longPuzzle);
    solve();
    const { userRating } = trainer.current;
    cleanup();

    const { result } = renderHook(() => usePuzzleTrainer());
    expect(result.current.userRating).toBe(userRating);
    expect(result.current.history).toHaveLength(1);
  });
});
