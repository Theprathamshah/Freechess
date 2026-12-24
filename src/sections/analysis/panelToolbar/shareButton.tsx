import { Icon } from "@iconify/react";
import { Grid2 as Grid, IconButton, Tooltip } from "@mui/material";
import { useAtomValue } from "jotai";
import { useState } from "react";
import { boardAtom, gameAtom } from "../states";
import ShareDialog from "./shareDialog";

export default function ShareButton() {
  const game = useAtomValue(gameAtom);
  const board = useAtomValue(boardAtom);
  const [isOpen, setIsOpen] = useState(false);

  const enableShare = game.history().length > 0 || board.history().length > 0;

  return (
    <>
      <Tooltip title="Share game">
        <Grid>
          <IconButton
            aria-label="Share game"
            onClick={() => setIsOpen(true)}
            disabled={!enableShare}
            sx={{ paddingX: 1.2, paddingY: 0.5 }}
          >
            <Icon icon="ri:share-line" />
          </IconButton>
        </Grid>
      </Tooltip>

      {isOpen && <ShareDialog onClose={() => setIsOpen(false)} />}
    </>
  );
}
