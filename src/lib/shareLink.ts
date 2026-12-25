import { openings } from "@/data/openings";
import { EngineName, MoveClassification } from "@/types/enums";
import { EngineSettings, GameEval, LineEval, PositionEval } from "@/types/eval";
import { Chess } from "chess.js";
import { getEvaluateGameParams, uciMoveParams } from "./chess";
import { computeAccuracy } from "./engine/helpers/accuracy";
import { computeEstimatedElo } from "./engine/helpers/estimateElo";
import { generateMoveExplanation } from "./engine/helpers/explanations";
import { getMoveBasicClassification } from "./engine/helpers/moveClassification";
import { getPositionWinPercentage } from "./engine/helpers/winPercentage";
import { MixedRadixReader, MixedRadixWriter } from "./mixedRadix";

// The whole game is stored in the URL hash, which browsers never send to the
// server: "#g=<game>" or "#g=<game>.<analysis>". Each part has its own checksum
// so that the game can still be opened when the end of the link was cut off.
//
// Anything that changes how data is written or read breaks existing links,
// including the order of the arrays below: bump the prefix when doing so.
const HASH_PREFIX = "#g=";

/** Longest message on Discord, the strictest of the popular chat apps */
const PREFERRED_LINK_LENGTH = 2000;
const MAX_LINK_LENGTH = 8000;
const MAX_PLIES = 1200;
const MAX_HEADERS_BYTES = 20_000;

const SHARED_HEADERS = [
  "White",
  "Black",
  "WhiteElo",
  "BlackElo",
  "Result",
  "Date",
  "TimeControl",
  "Event",
  "Site",
  "Termination",
  "FEN",
];
const IDENTIFYING_HEADERS = ["White", "Black", "Event", "Site", "Termination"];

const ENGINES = [
  EngineName.Stockfish17Lite,
  EngineName.Stockfish17,
  EngineName.Stockfish11,
];

/**
 * The only classifications that depend on engine lines missing from the link.
 * The others are worked out from the scores, so they always match them.
 */
const STORED_CLASSIFICATIONS = [
  undefined,
  MoveClassification.Forced,
  MoveClassification.Splendid,
  MoveClassification.Perfect,
];

// Enough of the engine line to rebuild the explanation of a big mistake
const EXPLAINED_LINE_LENGTH = 3;
const BIG_CP_SWING = 200;

const EPOCH = Date.UTC(2020, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ShareLink {
  link: string;
  hasEval: boolean;
  hasDroppedClocks: boolean;
}

export interface SharedGame {
  pgn: string;
  boardOrientation: boolean;
  gameEval?: GameEval;
  /** The link had an analysis, but it was cut off or altered */
  isEvalDamaged: boolean;
}

export const getShareLink = async (
  game: Chess,
  boardOrientation: boolean,
  gameEval?: GameEval,
  hidePlayers = false
): Promise<ShareLink> => {
  const params = { game, boardOrientation, hidePlayers };
  const full = await encodeGame({ ...params, withClocks: true });
  const withoutClocks = await encodeGame({ ...params, withClocks: false });
  const encodedEval = gameEval && encodeEval(game, gameEval);

  const getCandidate = (encodedGame: string, hasEval: boolean): ShareLink => ({
    link:
      `${window.location.origin}/${HASH_PREFIX}${encodedGame}` +
      (hasEval ? `.${encodedEval}` : ""),
    hasEval,
    hasDroppedClocks: encodedGame !== full,
  });
  const candidates = [
    ...(encodedEval
      ? [getCandidate(full, true), getCandidate(withoutClocks, true)]
      : []),
    getCandidate(full, false),
    getCandidate(withoutClocks, false),
  ];

  const best =
    candidates.find(
      ({ link, hasEval }) =>
        link.length <= PREFERRED_LINK_LENGTH && hasEval === !!encodedEval
    ) ?? candidates.find(({ link }) => link.length <= MAX_LINK_LENGTH);
  if (!best) throw new Error("Game too long to be shared");
  return best;
};

export const isShareHash = (hash: string): boolean =>
  hash.startsWith(HASH_PREFIX);

/** Links can be written by anyone: nothing read here can be trusted */
export const parseShareHash = async (hash: string): Promise<SharedGame> => {
  // Chat apps and emails may add line breaks, or punctuation at the end
  const content = hash
    .slice(HASH_PREFIX.length)
    .replace(/\s|%20|%0A|%0D/gi, "")
    .match(/^[\w.-]*/)?.[0];
  const [encodedGame, encodedEval] = (content ?? "").split(".");

  const { game, boardOrientation } = await decodeGame(encodedGame);

  let gameEval: GameEval | undefined;
  try {
    gameEval = encodedEval ? decodeEval(game, encodedEval) : undefined;
  } catch (error) {
    console.warn("Damaged analysis in share link", error);
  }

  return {
    pgn: game.pgn(),
    boardOrientation,
    gameEval,
    isEvalDamaged: !!encodedEval && !gameEval,
  };
};

// ─── Game ────────────────────────────────────────────────────────────────────

const encodeGame = async (params: {
  game: Chess;
  boardOrientation: boolean;
  hidePlayers: boolean;
  withClocks: boolean;
}): Promise<string> => {
  const { game, boardOrientation, hidePlayers, withClocks } = params;
  const history = game.history({ verbose: true });
  if (history.length === 0 || history.length > MAX_PLIES) {
    throw new Error(`Can't share a game of ${history.length} moves`);
  }

  const writer = new MixedRadixWriter();
  writer.write(boardOrientation ? 0 : 1, 2);
  writer.writeUint(history.length);
  for (const { before, lan } of history) {
    const legalMoves = getLegalMoves(before);
    writer.write(legalMoves.indexOf(lan), legalMoves.length);
  }

  const comments = new Map(
    game.getComments().map(({ fen, comment }) => [fen, comment])
  );
  const clocks = history.map(({ after }) => parseClock(comments.get(after)));
  const hasClocks = withClocks && clocks.some((clock) => clock !== undefined);
  writer.write(hasClocks ? 1 : 0, 2);
  if (hasClocks) writeClocks(writer, clocks);

  const gameHeaders = game.getHeaders();
  const headers = SHARED_HEADERS.map((header) => {
    if (hidePlayers && IDENTIFYING_HEADERS.includes(header)) return "";
    const value = gameHeaders[header] ?? "";
    return /^[?.]*$/.test(value) ? "" : value.replace(/\s+/g, " ");
  });
  const headersBytes = await compress(headers.join("\n").trimEnd());

  return toSection([
    headersBytes.length >> 8,
    headersBytes.length & 255,
    ...headersBytes,
    ...writer.toBytes(),
  ]);
};

const decodeGame = async (
  section: string
): Promise<{ game: Chess; boardOrientation: boolean }> => {
  const bytes = fromSection(section);
  const headersEnd = 2 + (bytes[0] << 8) + bytes[1];
  const headers = (await decompress(bytes.slice(2, headersEnd))).split("\n");
  const getHeader = (name: string) =>
    headers[SHARED_HEADERS.indexOf(name)]?.replace(/["\\]/g, "");

  const game = new Chess(getHeader("FEN") || undefined);
  for (const name of SHARED_HEADERS) {
    const value = getHeader(name);
    if (value && name !== "FEN") game.setHeader(name, value);
  }
  if (!getHeader("White")) game.setHeader("White", "White");
  if (!getHeader("Black")) game.setHeader("Black", "Black");

  const reader = new MixedRadixReader(bytes.slice(headersEnd));
  const boardOrientation = reader.read(2) === 0;
  const pliesNb = reader.readUint();
  if (pliesNb === 0 || pliesNb > MAX_PLIES) {
    throw new Error(`Invalid number of moves in share link: ${pliesNb}`);
  }

  const moves: string[] = [];
  const position = new Chess(game.fen());
  for (let i = 0; i < pliesNb; i++) {
    const legalMoves = getLegalMoves(position.fen());
    if (legalMoves.length === 0) throw new Error("Moves after the game's end");
    const move = legalMoves[reader.read(legalMoves.length)];
    position.move(uciMoveParams(move));
    moves.push(move);
  }

  const clocks = reader.read(2) === 1 ? readClocks(reader, pliesNb) : [];
  reader.assertFinished();

  moves.forEach((move, index) => {
    game.move(uciMoveParams(move));
    const clock = clocks[index];
    if (clock !== undefined) game.setComment(formatClock(clock));
  });

  return { game, boardOrientation };
};

// Listing legal moves is by far the slowest part, and the same positions are
// needed for the game, its analysis, and each time an option is changed
const legalMovesCache = new Map<string, string[]>();
const MAX_CACHED_POSITIONS = 2 * MAX_PLIES;

/** Sorted, so that links don't depend on the order chess.js uses */
const getLegalMoves = (fen: string): string[] => {
  const cachedMoves = legalMovesCache.get(fen);
  if (cachedMoves) return cachedMoves;

  const legalMoves = new Chess(fen)
    .moves({ verbose: true })
    .map(({ lan }) => lan)
    .sort();
  if (legalMovesCache.size >= MAX_CACHED_POSITIONS) legalMovesCache.clear();
  legalMovesCache.set(fen, legalMoves);
  return legalMoves;
};

/** Remaining time in tenths of a second */
const parseClock = (comment = ""): number | undefined => {
  const match = comment.match(/\[%clk (\d+):(\d+):(\d+)(?:\.(\d))?\d*\]/);
  if (!match) return undefined;
  const [hours, minutes, seconds, tenths] = match
    .slice(1)
    .map((v) => +(v ?? 0));
  return ((hours * 60 + minutes) * 60 + seconds) * 10 + tenths;
};

const formatClock = (clock: number): string => {
  const seconds = Math.floor(clock / 10);
  const pad = (value: number) => `${value}`.padStart(2, "0");
  const time = [
    Math.floor(seconds / 3600),
    pad(Math.floor(seconds / 60) % 60),
    pad(seconds % 60),
  ].join(":");
  return `[%clk ${time}${clock % 10 ? `.${clock % 10}` : ""}]`;
};

// Clocks are stored as the time spent since the same player's last move
const writeClocks = (
  writer: MixedRadixWriter,
  clocks: (number | undefined)[]
): void => {
  const isComplete = clocks.every((clock) => clock !== undefined);
  const unit = clocks.every((clock) => (clock ?? 0) % 10 === 0) ? 10 : 1;
  writer.write(isComplete ? 1 : 0, 2);
  writer.write(unit === 10 ? 1 : 0, 2);

  const lastClocks = [0, 0];
  clocks.forEach((clock, index) => {
    if (!isComplete) writer.write(clock === undefined ? 0 : 1, 2);
    if (clock === undefined) return;
    writer.writeInt((lastClocks[index % 2] - clock) / unit);
    lastClocks[index % 2] = clock;
  });
};

const readClocks = (
  reader: MixedRadixReader,
  pliesNb: number
): (number | undefined)[] => {
  const isComplete = reader.read(2) === 1;
  const unit = reader.read(2) === 1 ? 10 : 1;

  const lastClocks = [0, 0];
  return Array.from({ length: pliesNb }, (_, index) => {
    if (!isComplete && reader.read(2) === 0) return undefined;
    lastClocks[index % 2] -= reader.readInt() * unit;
    if (lastClocks[index % 2] < 0) throw new Error("Negative clock");
    return lastClocks[index % 2];
  });
};

// ─── Analysis ────────────────────────────────────────────────────────────────

const encodeEval = (
  game: Chess,
  { positions, settings }: GameEval
): string | undefined => {
  const { fens, uciMoves } = getEvaluateGameParams(game);
  if (positions.length !== fens.length) return undefined;
  if (positions.some(({ lines }) => !lines[0])) return undefined;

  const writer = new MixedRadixWriter();
  writer.write(ENGINES.indexOf(settings.engine), ENGINES.length);
  writer.writeUint(settings.depth);
  writer.writeUint(settings.multiPv);
  writer.writeUint(
    Math.max(0, Math.floor((Date.parse(settings.date) - EPOCH) / DAY_MS)) || 0
  );

  const getOpening = createOpeningFinder();
  let lastCp = 0;
  positions.forEach((position, index) => {
    const line = position.lines[0];
    writer.write(line.cp === undefined ? 1 : 0, 2);
    if (line.cp === undefined) {
      writer.writeInt(line.mate ?? 0);
    } else {
      writer.writeInt(line.cp - lastCp);
      lastCp = line.cp;
    }

    const stored = Math.max(
      0,
      STORED_CLASSIFICATIONS.indexOf(position.moveClassification)
    );
    if (index > 0) writer.write(stored, STORED_CLASSIFICATIONS.length);

    const board = new Chess(fens[index]);
    const legalMoves = getLegalMoves(fens[index]);
    if (legalMoves.length === 0) return;

    const isMovePlayedNext = line.pv[0] === uciMoves[index];
    const bestMoveIndex = legalMoves.indexOf(line.pv[0]);
    writer.write(isMovePlayedNext ? 0 : bestMoveIndex >= 0 ? 1 : 2, 3);
    if (bestMoveIndex < 0) return;
    if (!isMovePlayedNext) writer.write(bestMoveIndex, legalMoves.length);

    const isExplained = hasExplainedLine({
      stored: STORED_CLASSIFICATIONS[stored],
      isOpening: getOpening(fens[index]).isExact,
      position,
      prevPosition: positions[index - 1],
      playedMove: uciMoves[index - 1],
      index,
    });
    if (!isExplained) return;

    board.move(uciMoveParams(line.pv[0]));
    for (let i = 1; i < EXPLAINED_LINE_LENGTH; i++) {
      const nextMoves = getLegalMoves(board.fen());
      const nextIndex = nextMoves.indexOf(line.pv[i]);
      writer.write(nextIndex + 1, nextMoves.length + 1);
      if (nextIndex < 0) return;
      board.move(uciMoveParams(line.pv[i]));
    }
  });

  return toSection([...writer.toBytes()]);
};

const decodeEval = (game: Chess, section: string): GameEval => {
  const { fens, uciMoves } = getEvaluateGameParams(game);
  const reader = new MixedRadixReader(fromSection(section));

  const settings: EngineSettings = {
    engine: ENGINES[reader.read(ENGINES.length)],
    depth: reader.readUint(),
    multiPv: reader.readUint(),
    date: new Date(EPOCH + reader.readUint() * DAY_MS).toISOString(),
  };

  const getOpening = createOpeningFinder();
  const positions: PositionEval[] = [];
  let lastCp = 0;

  fens.forEach((fen, index) => {
    const score: Pick<LineEval, "cp" | "mate"> =
      reader.read(2) === 1
        ? { mate: reader.readInt() }
        : { cp: (lastCp += reader.readInt()) };
    const stored =
      index > 0
        ? STORED_CLASSIFICATIONS[reader.read(STORED_CLASSIFICATIONS.length)]
        : undefined;

    const board = new Chess(fen);
    const legalMoves = getLegalMoves(fen);
    const pv: string[] = [];
    if (legalMoves.length > 0) {
      const kind = reader.read(3);
      if (kind === 0) pv.push(uciMoves[index]);
      if (kind === 1) pv.push(legalMoves[reader.read(legalMoves.length)]);
      if (kind === 0 && !uciMoves[index])
        throw new Error("No move played next");
    }

    const prevPosition = positions[index - 1];
    const playedMove = uciMoves[index - 1];
    const position: PositionEval = {
      bestMove: pv[0],
      lines: [
        {
          pv,
          ...score,
          depth: legalMoves.length > 0 ? settings.depth : 0,
          multiPv: 1,
        },
      ],
    };

    const opening = getOpening(fen);
    const params: ClassificationParams = {
      stored,
      isOpening: opening.isExact,
      position,
      prevPosition,
      playedMove,
      index,
    };
    const moveClassification = getClassification(params);

    if (pv[0] && hasExplainedLine(params)) {
      board.move(uciMoveParams(pv[0]));
      for (let i = 1; i < EXPLAINED_LINE_LENGTH; i++) {
        const nextMoves = getLegalMoves(board.fen());
        const nextIndex = reader.read(nextMoves.length + 1) - 1;
        if (nextIndex < 0) break;
        pv.push(nextMoves[nextIndex]);
        board.move(uciMoveParams(nextMoves[nextIndex]));
      }
    }

    positions.push({
      ...position,
      opening: index > 0 ? opening.name : undefined,
      moveClassification,
      explanation:
        moveClassification &&
        moveClassification !== MoveClassification.Opening &&
        moveClassification !== MoveClassification.Forced
          ? generateMoveExplanation(
              fens[index - 1],
              playedMove,
              moveClassification,
              prevPosition,
              position
            )
          : undefined,
    });
  });
  reader.assertFinished();

  const { WhiteElo, BlackElo } = game.getHeaders();
  return {
    positions,
    accuracy: computeAccuracy(positions),
    estimatedElo: computeEstimatedElo(
      positions,
      Number(WhiteElo) || undefined,
      Number(BlackElo) || undefined
    ),
    settings,
    hasPartialLines: true,
  };
};

interface ClassificationParams {
  stored: MoveClassification | undefined;
  isOpening: boolean;
  position: PositionEval;
  prevPosition: PositionEval | undefined;
  playedMove: string;
  index: number;
}

/** Same rules as getMovesClassification, for what can be known from the link */
const getClassification = (
  params: ClassificationParams
): MoveClassification | undefined => {
  const { stored, isOpening, position, prevPosition, playedMove, index } =
    params;
  if (!prevPosition) return undefined;
  if (isOpening) return MoveClassification.Opening;
  if (stored) return stored;
  if (prevPosition.lines[0].pv[0] === playedMove)
    return MoveClassification.Best;
  return getMoveBasicClassification(
    getPositionWinPercentage(prevPosition),
    getPositionWinPercentage(position),
    index % 2 === 1
  );
};

/**
 * Decides whether more of the engine line follows in the link, so it's part of
 * the link format. It has its own copy of the rules on purpose: they must stay
 * the same even if the way moves are classified changes.
 */
const hasExplainedLine = (params: ClassificationParams): boolean => {
  const { stored, isOpening, position, prevPosition, playedMove, index } =
    params;
  const line = position.lines[0];
  const prevLine = prevPosition?.lines[0];
  if (Math.abs((line.cp ?? 0) - (prevLine?.cp ?? 0)) > BIG_CP_SWING)
    return true;

  if (!prevLine || isOpening || stored || prevLine.pv[0] === playedMove) {
    return false;
  }
  const getWinPercentage = ({ cp, mate }: LineEval): number => {
    if (cp === undefined) return (mate ?? 0) > 0 ? 100 : 0;
    const cappedCp = Math.min(1000, Math.max(-1000, cp));
    return 100 / (1 + Math.exp(-0.00368208 * cappedCp));
  };
  const winDiff = getWinPercentage(line) - getWinPercentage(prevLine);
  return (index % 2 === 1 ? winDiff : -winDiff) < -20;
};

const createOpeningFinder = () => {
  let name: string | undefined;
  return (fen: string): { name: string | undefined; isExact: boolean } => {
    const boardFen = fen.split(" ")[0];
    const opening = openings.find((opening) => opening.fen === boardFen);
    name = opening?.name ?? name;
    return { name, isExact: !!opening };
  };
};

// ─── Bytes ───────────────────────────────────────────────────────────────────

const CHECKSUM_BYTES = 2;

/** Detects links damaged by accident. It doesn't prevent forged ones. */
const getChecksum = (bytes: ArrayLike<number>): number[] => {
  let hash = 0x811c9dc5;
  for (const byte of Array.from(bytes)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return [(hash >>> 24) ^ ((hash >>> 8) & 255), ((hash >>> 16) ^ hash) & 255];
};

const toSection = (bytes: number[]): string => {
  const chars = [...getChecksum(bytes), ...bytes].map((byte) =>
    String.fromCharCode(byte)
  );
  return btoa(chars.join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const fromSection = (section: string): Uint8Array => {
  if (section.length > MAX_LINK_LENGTH) throw new Error("Share link too long");
  const binary = atob(section.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));

  const content = bytes.slice(CHECKSUM_BYTES);
  if (getChecksum(content).some((byte, index) => byte !== bytes[index])) {
    throw new Error("Share link was cut off or altered");
  }
  return content;
};

const compress = async (text: string): Promise<Uint8Array> => {
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

const decompress = async (bytes: Uint8Array): Promise<string> => {
  const reader = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();

  // A tiny link could expand to gigabytes: stop reading past a sane size
  const chunks: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_HEADERS_BYTES) {
      await reader.cancel();
      throw new Error("Share link content is too big");
    }
    chunks.push(new Uint8Array(value));
  }

  return new Blob(chunks).text();
};
