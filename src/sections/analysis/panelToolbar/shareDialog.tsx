import { getGameToSave } from "@/lib/chess";
import { getShareLink, ShareLink } from "@/lib/shareLink";
import { Icon } from "@iconify/react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";
import {
  boardAtom,
  boardOrientationAtom,
  evaluationProgressAtom,
  gameAtom,
  gameEvalAtom,
} from "../states";

interface Props {
  onClose: () => void;
}

export default function ShareDialog({ onClose }: Props) {
  const game = useAtomValue(gameAtom);
  const board = useAtomValue(boardAtom);
  const gameEval = useAtomValue(gameEvalAtom);
  const boardOrientation = useAtomValue(boardOrientationAtom);
  const isAnalyzing = useAtomValue(evaluationProgressAtom) > 0;

  const [hidePlayers, setHidePlayers] = useState(false);
  const [share, setShare] = useState<ShareLink>();
  const [error, setError] = useState<string>();
  const [copiedLink, setCopiedLink] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);

  // Also runs when an analysis finishes, which adds it to the link
  useEffect(() => {
    let isCancelled = false;

    const updateLink = async () => {
      try {
        const newShare = await getShareLink(
          getGameToSave(game, board),
          boardOrientation,
          game.history().length > 0 ? gameEval : undefined,
          hidePlayers
        );
        if (isCancelled) return;
        setShare(newShare);
        setError(undefined);
      } catch (err) {
        console.error("Failed to create share link", err);
        if (isCancelled) return;
        setShare(undefined);
        setError("This game can't be shared with a link");
      }
    };
    updateLink();

    return () => {
      isCancelled = true;
    };
  }, [game, board, gameEval, boardOrientation, hidePlayers]);

  const link = share?.link ?? "";
  const isCopied = !!link && copiedLink === link;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(link);
      setError(undefined);
    } catch (err) {
      console.error("Failed to copy share link", err);
      inputRef.current?.select();
      setError("Copy was blocked by the browser: copy the selected link above");
    }
  };

  const handleNativeShare = () => {
    // Rejects when the user closes the share menu
    navigator.share({ url: link }).catch(() => undefined);
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Share game</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <TextField
            value={link}
            inputRef={inputRef}
            size="small"
            fullWidth
            onFocus={(e) => e.target.select()}
            slotProps={{
              input: { readOnly: true },
              htmlInput: { "aria-label": "Share link" },
            }}
            sx={{ mt: 0.5 }}
          />

          <Typography
            variant="body2"
            color={error ? "error" : "text.secondary"}
            role="status"
          >
            {error ?? (share && getDescription(share, isAnalyzing))}
          </Typography>

          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={hidePlayers}
                onChange={(e) => setHidePlayers(e.target.checked)}
              />
            }
            label="Hide player names and game source"
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ m: 1 }}>
        <Button onClick={onClose}>Close</Button>
        {typeof navigator.share === "function" && (
          <Button
            variant="outlined"
            onClick={handleNativeShare}
            disabled={!link}
          >
            Share via…
          </Button>
        )}
        <Button
          variant="contained"
          onClick={handleCopy}
          disabled={!link}
          startIcon={<Icon icon={isCopied ? "ri:check-line" : "ri:link"} />}
        >
          {isCopied ? "Copied" : "Copy link"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const getDescription = (
  { hasEval, hasDroppedClocks }: ShareLink,
  isAnalyzing: boolean
): string => {
  if (isAnalyzing) {
    return "Analysis in progress: the link will include it once it's done. Until then, it only contains the game.";
  }

  const content = hasEval
    ? "Includes the game and its analysis."
    : "Includes the game only: it will be analyzed when the link is opened.";
  return hasDroppedClocks
    ? `${content} Clock times were left out to keep the link short.`
    : content;
};
