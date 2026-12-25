// Joke voices and old robotic ones, that macOS lists along with the others
const HIDDEN_VOICES =
  /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Eddy|Flo|Fred|Good News|Grandma|Grandpa|Jester|Junior|Kathy|Organ|Ralph|Reed|Rocko|Sandy|Shelley|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;

// From the most to the least natural
const VOICE_QUALITIES = [
  /premium/i,
  /natural|neural/i,
  /enhanced/i,
  /siri/i,
  /^Google US/,
  /^Google/,
  /Samantha/,
  /Daniel|Karen|Moira|Tessa/,
];

const getVoiceRank = ({ name, lang }: SpeechSynthesisVoice): number => {
  const quality = VOICE_QUALITIES.findIndex((regex) => regex.test(name));
  const isAmerican = /^en[-_]US/i.test(lang);
  return (
    (quality < 0 ? VOICE_QUALITIES.length : quality) * 2 + (isAmerican ? 0 : 1)
  );
};

/** English voices, starting with the most natural one */
export const getEnglishVoices = (
  voices: SpeechSynthesisVoice[]
): SpeechSynthesisVoice[] => {
  const englishVoices = voices.filter(({ lang }) => /^en\b|^en_/i.test(lang));
  const goodVoices = englishVoices.filter(
    ({ name }) => !HIDDEN_VOICES.test(name)
  );
  return (goodVoices.length ? goodVoices : englishVoices).sort(
    (a, b) => getVoiceRank(a) - getVoiceRank(b)
  );
};

const PIECE_NAMES: Record<string, string> = {
  K: "king",
  Q: "queen",
  R: "rook",
  B: "bishop",
  N: "knight",
};

const SAN =
  "(?:O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?(?![\\w-])";
const CONSECUTIVE_MOVES_REGEX = new RegExp(`\\b(${SAN}) (?=${SAN})`, "g");
const MOVE_REGEX = new RegExp(`\\b${SAN}`, "g");

const getSpokenMove = (san: string): string => {
  const suffix = san.endsWith("#")
    ? ", checkmate"
    : san.endsWith("+")
      ? ", check"
      : "";
  if (san.startsWith("O-O-O")) return `castles queenside${suffix}`;
  if (san.startsWith("O-O")) return `castles kingside${suffix}`;

  const [, piece, from, capture, to, promotion] =
    san.match(
      /^([KQRBN]?)([a-h]?[1-8]?)(x?)([a-h][1-8])(?:=([QRBN]))?[+#]?$/
    ) ?? [];
  if (!to) return san;

  // Uppercase, so that the "a" file is read as a letter and not as a word
  const words = [
    PIECE_NAMES[piece],
    from.toUpperCase(),
    capture ? "takes" : from && "to",
    to.toUpperCase(),
    promotion && `promotes to ${PIECE_NAMES[promotion]}`,
  ];
  return words.filter(Boolean).join(" ") + suffix;
};

/** Replaces chess notation by what a person would say */
export const getSpokenText = (text: string): string =>
  text
    .replace(CONSECUTIVE_MOVES_REGEX, "$1, ")
    .replace(MOVE_REGEX, getSpokenMove)
    .replace(/\s+/g, " ")
    .trim();
