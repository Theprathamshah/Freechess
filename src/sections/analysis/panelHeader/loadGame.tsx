import LoadGameButton from "../../loadGame/loadGameButton";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Snackbar } from "@mui/material";
import { useChessActions } from "@/hooks/useChessActions";
import {
  boardAtom,
  boardOrientationAtom,
  evaluationProgressAtom,
  gameAtom,
  gameEvalAtom,
} from "../states";
import { useGameDatabase } from "@/hooks/useGameDatabase";
import { useAtomValue, useSetAtom } from "jotai";
import { Chess } from "chess.js";
import { useRouter } from "next/router";
import { GameEval } from "@/types/eval";
import { fetchLichessGame } from "@/lib/lichess";
import { isShareHash, parseShareHash } from "@/lib/shareLink";

type ShareLinkIssue = "invalid" | "damagedAnalysis";

export default function LoadGame() {
  const router = useRouter();
  const game = useAtomValue(gameAtom);
  const { setPgn: setGamePgn } = useChessActions(gameAtom);
  const { resetToStartingPosition: resetBoard } = useChessActions(boardAtom);
  const { gameFromUrl } = useGameDatabase();
  const setEval = useSetAtom(gameEvalAtom);
  const setBoardOrientation = useSetAtom(boardOrientationAtom);
  const evaluationProgress = useAtomValue(evaluationProgressAtom);

  const [shareLinkIssue, setShareLinkIssue] = useState<ShareLinkIssue>();

  const joinedGameHistory = useMemo(() => game.history().join(), [game]);

  const resetAndSetGamePgn = useCallback(
    (pgn: string, orientation?: boolean, gameEval?: GameEval) => {
      const gameFromPgn = new Chess();
      gameFromPgn.loadPgn(pgn);
      if (joinedGameHistory === gameFromPgn.history().join()) return;

      resetBoard(pgn);
      setEval(gameEval);
      setGamePgn(pgn);
      setBoardOrientation(orientation ?? true);
    },
    [joinedGameHistory, resetBoard, setGamePgn, setEval, setBoardOrientation]
  );

  const { lichessGameId, orientation: orientationParam } = router.query;

  useEffect(() => {
    const handleLichess = async (id: string) => {
      const res = await fetchLichessGame(id);
      if (typeof res === "string") {
        resetAndSetGamePgn(res, orientationParam !== "black");
      }
    };

    if (gameFromUrl) {
      const orientation = !(
        gameFromUrl.site === "Freechess.org" && gameFromUrl.black.name === "You"
      );
      resetAndSetGamePgn(gameFromUrl.pgn, orientation, gameFromUrl.eval);
    } else if (typeof lichessGameId === "string" && !!lichessGameId) {
      handleLichess(lichessGameId);
    }
  }, [gameFromUrl, lichessGameId, orientationParam, resetAndSetGamePgn]);

  useEffect(() => {
    let isCancelled = false;

    const loadSharedGame = async () => {
      const { hash } = window.location;
      if (!isShareHash(hash)) return;
      setShareLinkIssue(undefined);

      try {
        const shared = await parseShareHash(hash);
        // Another game may have been loaded in the meantime
        if (isCancelled || window.location.hash !== hash) return;
        resetAndSetGamePgn(
          shared.pgn,
          shared.boardOrientation,
          shared.gameEval
        );
        if (shared.isEvalDamaged) setShareLinkIssue("damagedAnalysis");
      } catch (error) {
        console.warn("Failed to load share link", error);
        if (!isCancelled) setShareLinkIssue("invalid");
      }
    };

    loadSharedGame();
    window.addEventListener("hashchange", loadSharedGame);

    return () => {
      isCancelled = true;
      window.removeEventListener("hashchange", loadSharedGame);
    };
  }, [resetAndSetGamePgn]);

  useEffect(() => {
    const eventHandler = (event: MessageEvent) => {
      try {
        if (!event?.data?.pgn) return;
        const { pgn, orientation } = event.data as {
          pgn: string;
          orientation?: "white" | "black";
        };
        resetAndSetGamePgn(pgn, orientation !== "black");
      } catch (error) {
        console.error("Error processing message event:", error);
      }
    };
    window.addEventListener("message", eventHandler);

    return () => {
      window.removeEventListener("message", eventHandler);
    };
  }, [resetAndSetGamePgn]);

  const isGameLoaded =
    gameFromUrl !== undefined ||
    (!!game.getHeaders().White && game.getHeaders().White !== "?") ||
    game.history().length > 0;

  return (
    <>
      {!evaluationProgress && (
        <LoadGameButton
          label={isGameLoaded ? "Load another game" : "Load game"}
          size="small"
          setGame={async (game) => {
            await router.replace(
              {
                query: {},
                pathname: router.pathname,
              },
              undefined,
              { shallow: true, scroll: false }
            );
            resetAndSetGamePgn(game.pgn());
          }}
        />
      )}

      <Snackbar open={shareLinkIssue !== undefined}>
        <Alert
          severity={shareLinkIssue === "invalid" ? "error" : "warning"}
          variant="filled"
          onClose={() => setShareLinkIssue(undefined)}
        >
          {shareLinkIssue === "invalid"
            ? "This share link is incomplete or invalid. Ask for it to be copied and sent again."
            : "The end of this share link is missing or damaged, so the game is being analyzed again."}
        </Alert>
      </Snackbar>
    </>
  );
}
