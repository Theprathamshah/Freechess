import RecordVoiceOverIcon from "@mui/icons-material/RecordVoiceOver";
import { Button, Menu, MenuItem } from "@mui/material";
import { useState } from "react";

interface Props {
  voices: SpeechSynthesisVoice[];
  voiceName: string;
  onSelect: (voiceName: string) => void;
}

export default function VoiceMenu({ voices, voiceName, onSelect }: Props) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

  // The saved voice may not exist anymore
  const selectedName = voices.some(({ name }) => name === voiceName)
    ? voiceName
    : "";
  const options = [
    { name: "", label: `Automatic (${voices[0].name})` },
    ...voices.map(({ name }) => ({ name, label: name })),
  ];

  return (
    <>
      <Button
        size="small"
        onClick={(event) => setAnchorEl(event.currentTarget)}
        startIcon={<RecordVoiceOverIcon />}
        sx={{ textTransform: "none", borderRadius: "16px" }}
        variant="outlined"
        color="inherit"
        aria-haspopup="menu"
        aria-expanded={!!anchorEl}
      >
        Voice
      </Button>
      <Menu
        anchorEl={anchorEl}
        open={!!anchorEl}
        onClose={() => setAnchorEl(null)}
        slotProps={{ paper: { sx: { maxHeight: 320 } } }}
      >
        {/* Stays open, to compare voices by clicking on them */}
        {options.map(({ name, label }) => (
          <MenuItem
            key={name}
            dense
            selected={name === selectedName}
            onClick={() => onSelect(name)}
          >
            {label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
