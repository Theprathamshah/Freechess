import { useState, useEffect, useCallback, useRef } from "react";
import { Chess } from "chess.js";
import { Puzzle, PUZZLES } from "../data/puzzles";
import { useLocalStorage } from "./useLocalStorage";

export type PuzzleStatus =
  "playing" | "correct_step" | "solved" | "revealed" | "failed";

export interface RatingHistoryEntry {
  puzzleId: string;
  rating: number;
  date: string;
  success: boolean;
}

const OPPONENT_MOVE_DELAY_MS = 600;
const NB_CLOSEST_PUZZLES = 50;

// Stable references: useLocalStorage re-reads storage when its default changes
const DEFAULT_SOLVED: string[] = [];
const DEFAULT_HISTORY: RatingHistoryEntry[] = [];

export const usePuzzleTrainer = () => {
  // --- Local Storage state ---
  // "v2": progress saved before is invalid, as every attempt was marked failed
  const [userRating, setUserRating] = useLocalStorage<number>(
    "puzzle_user_rating_v2",
    1200
  );
  const [solvedPuzzles, setSolvedPuzzles] = useLocalStorage<string[]>(
    "puzzle_solved_list_v2",
    DEFAULT_SOLVED
  );
  const [history, setHistory] = useLocalStorage<RatingHistoryEntry[]>(
    "puzzle_rating_history_v2",
    DEFAULT_HISTORY
  );

  // --- Live hook state ---
  const [currentPuzzle, setCurrentPuzzle] = useState<Puzzle | null>(null);
  const [chessGame, setChessGame] = useState<Chess | null>(null);
  const [moveIndex, setMoveIndex] = useState<number>(0);
  const [status, setStatus] = useState<PuzzleStatus>("playing");
  const [ratingChange, setRatingChange] = useState<number | null>(null);
  const [isClientReady, setIsClientReady] = useState(false);

  // Use a ref to keep track of current values in callbacks without re-binding
  const solvedPuzzlesRef = useRef<string[]>([]);
  const userRatingRef = useRef<number>(1200);
  const historyRef = useRef<RatingHistoryEntry[]>([]);
  const currentPuzzleIdRef = useRef<string | null>(null);
  // Only the first result on a puzzle counts for the rating
  const isScoredRef = useRef(false);
  const opponentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelOpponentMove = useCallback(() => {
    if (opponentTimerRef.current) clearTimeout(opponentTimerRef.current);
    opponentTimerRef.current = null;
  }, []);

  useEffect(() => cancelOpponentMove, [cancelOpponentMove]);

  useEffect(() => {
    if (solvedPuzzles !== null) solvedPuzzlesRef.current = solvedPuzzles;
  }, [solvedPuzzles]);

  useEffect(() => {
    if (userRating !== null) userRatingRef.current = userRating;
  }, [userRating]);

  useEffect(() => {
    if (history !== null) historyRef.current = history;
  }, [history]);

  useEffect(() => {
    setIsClientReady(true);
  }, []);

  // Select next puzzle based on current rating and solve list
  const selectNextPuzzle = useCallback(() => {
    if (PUZZLES.length === 0) return;
    cancelOpponentMove();

    const currentRating = userRatingRef.current;
    const solved = solvedPuzzlesRef.current;

    // Filter unsolved puzzles, and never repeat the current one
    const others = PUZZLES.filter((p) => p.id !== currentPuzzleIdRef.current);
    const unsolved = others.filter((p) => !solved.includes(p.id));

    // If all solved, choose from all puzzles
    const pool = unsolved.length > 0 ? unsolved : others;

    // Sort by rating closeness to user rating
    pool.sort(
      (a, b) =>
        Math.abs(a.rating - currentRating) - Math.abs(b.rating - currentRating)
    );

    // Pick among the closest to User Rating to add variety
    const selectionRange = Math.min(pool.length, NB_CLOSEST_PUZZLES);
    const chosenIndex = Math.floor(Math.random() * selectionRange);
    const puzzle = pool[chosenIndex];

    if (puzzle) {
      const game = new Chess(puzzle.fen);
      // Play the first move automatically (opponent's setup move)
      const firstMove = puzzle.moves[0];
      try {
        game.move(firstMove);
      } catch (err) {
        // Fallback if move is invalid in SAN/UCI
        console.error("Failed to execute setup move", firstMove, err);
      }

      currentPuzzleIdRef.current = puzzle.id;
      isScoredRef.current = false;
      setCurrentPuzzle(puzzle);
      setChessGame(game);
      setMoveIndex(1); // Solution starts at index 1
      setStatus("playing");
      setRatingChange(null);
    }
  }, [cancelOpponentMove]);

  // Set initial puzzle once client is ready and local storage is resolved
  useEffect(() => {
    if (
      isClientReady &&
      userRating !== null &&
      solvedPuzzles !== null &&
      !currentPuzzle
    ) {
      selectNextPuzzle();
    }
  }, [
    isClientReady,
    userRating,
    solvedPuzzles,
    currentPuzzle,
    selectNextPuzzle,
  ]);

  // Handle rating adjustment on success/fail
  const adjustRating = useCallback(
    (success: boolean, puzzle: Puzzle) => {
      if (userRating === null || isScoredRef.current) return;
      isScoredRef.current = true;

      const currentRating = userRatingRef.current;
      const K = 32;
      const expected =
        1 / (1 + Math.pow(10, (puzzle.rating - currentRating) / 400));
      const actual = success ? 1 : 0;
      const change = Math.round(K * (actual - expected));

      // Cap minimum change for reward / penalty
      const finalChange = change === 0 ? (success ? 2 : -2) : change;
      const newRating = Math.max(100, currentRating + finalChange);

      setUserRating(newRating);
      setRatingChange(finalChange);

      // Save history
      const historyEntry: RatingHistoryEntry = {
        puzzleId: puzzle.id,
        rating: newRating,
        date: new Date().toLocaleDateString(),
        success,
      };
      if (history !== null) {
        setHistory([...historyRef.current, historyEntry]);
      } else {
        setHistory([historyEntry]);
      }

      // Save to solved list on success
      if (success && solvedPuzzles !== null) {
        if (!solvedPuzzlesRef.current.includes(puzzle.id)) {
          setSolvedPuzzles([...solvedPuzzlesRef.current, puzzle.id]);
        }
      }
    },
    [
      userRating,
      history,
      solvedPuzzles,
      setHistory,
      setSolvedPuzzles,
      setUserRating,
    ]
  );

  // Attempt a move
  const makeMove = useCallback(
    (from: string, to: string, promotion?: string): boolean => {
      if (
        !chessGame ||
        !currentPuzzle ||
        status === "solved" ||
        status === "revealed"
      )
        return false;

      if (opponentTimerRef.current) return false;

      const gameCopy = new Chess(chessGame.fen());
      let uciMove: string;
      try {
        // chess.js ignores the promotion piece when the move isn't a promotion
        uciMove = gameCopy.move({
          from,
          to,
          promotion: promotion?.toLowerCase(),
        }).lan;
      } catch {
        return false; // Illegal moves are not wrong answers
      }

      // Any checkmate is a valid answer, even if it isn't the expected one
      const isCheckmate = gameCopy.isCheckmate();
      if (uciMove !== currentPuzzle.moves[moveIndex] && !isCheckmate) {
        setStatus("failed");
        adjustRating(false, currentPuzzle);
        return false;
      }

      setChessGame(gameCopy);

      const nextIndex = moveIndex + 1;
      if (isCheckmate || nextIndex >= currentPuzzle.moves.length) {
        setStatus("solved");
        adjustRating(true, currentPuzzle);
        return true;
      }

      // Play opponent response automatically
      setStatus("correct_step");
      opponentTimerRef.current = setTimeout(() => {
        opponentTimerRef.current = null;
        const nextGame = new Chess(gameCopy.fen());
        nextGame.move(currentPuzzle.moves[nextIndex]);
        setChessGame(nextGame);
        setMoveIndex(nextIndex + 1);
        setStatus("playing");
      }, OPPONENT_MOVE_DELAY_MS);
      return true;
    },
    [chessGame, currentPuzzle, moveIndex, status, adjustRating]
  );

  const showSolution = useCallback(() => {
    if (!currentPuzzle) return;

    cancelOpponentMove();
    // Solving it after seeing the solution doesn't count
    isScoredRef.current = true;

    // Replay from the start, as an opponent response may have been pending
    const gameCopy = new Chess(currentPuzzle.fen);
    let index = 0;
    while (index < currentPuzzle.moves.length) {
      try {
        gameCopy.move(currentPuzzle.moves[index]);
        index++;
      } catch (err) {
        console.error(
          "Failed to execute solution move step",
          currentPuzzle.moves[index],
          err
        );
        break;
      }
    }
    setChessGame(new Chess(gameCopy.fen()));
    setMoveIndex(currentPuzzle.moves.length);
    setStatus("revealed");
  }, [currentPuzzle, cancelOpponentMove]);

  const resetPuzzle = useCallback(() => {
    if (!currentPuzzle) return;
    cancelOpponentMove();
    const game = new Chess(currentPuzzle.fen);
    try {
      game.move(currentPuzzle.moves[0]);
    } catch (err) {
      console.error(
        "Failed to execute setup move on reset",
        currentPuzzle.moves[0],
        err
      );
    }
    setChessGame(game);
    setMoveIndex(1);
    setStatus("playing");
    setRatingChange(null);
  }, [currentPuzzle, cancelOpponentMove]);

  const skipPuzzle = useCallback(() => {
    selectNextPuzzle();
  }, [selectNextPuzzle]);

  return {
    isReady: isClientReady && userRating !== null && solvedPuzzles !== null,
    currentPuzzle,
    chessGame,
    status,
    ratingChange,
    userRating: userRating ?? 1200,
    solvedCount: solvedPuzzles?.length ?? 0,
    history: history ?? [],
    makeMove,
    showSolution,
    resetPuzzle,
    skipPuzzle,
  };
};
