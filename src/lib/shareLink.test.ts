import { Chess } from "chess.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fixtures from "./__fixtures__/shareLinks.json";
import { getGameFromPgn } from "./chess";
import { getShareLink, isShareHash, parseShareHash } from "./shareLink";

// These links were created by released versions of the app, and people have sent
// them to each other. If a test fails here, the change breaks their links: fix
// the code, not the fixtures. New formats need a new prefix and new fixtures.
const releasedLinks = fixtures.map((fixture) => ({
  ...fixture,
  gameHash: fixture.hash.split(".")[0],
}));
const analyzedLinks = releasedLinks.filter(({ scores }) => scores);
const realLink = releasedLinks[0];

const getClocks = (game: Chess): string => {
  const comments = new Map(
    game.getComments().map(({ fen, comment }) => [fen, comment])
  );
  return game
    .history({ verbose: true })
    .map(({ after }) => comments.get(after)?.match(/%clk ([\d:.]+)/)?.[1] ?? "")
    .join(" ");
};

const getHash = (link: string) => link.slice(link.indexOf("#"));

beforeAll(() => {
  vi.stubGlobal("window", { location: { origin: "https://example.com" } });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.doUnmock("@/data/openings");
  vi.doUnmock("./engine/helpers/moveClassification");
  vi.resetModules();
});

describe("released links", () => {
  it.each(releasedLinks)("opens the game: $name", async (fixture) => {
    const shared = await parseShareHash(fixture.hash);
    const game = getGameFromPgn(shared.pgn);

    expect(shared.isEvalDamaged).toBe(false);
    expect(shared.boardOrientation).toBe(fixture.boardOrientation);
    expect(game.history().join(" ")).toBe(fixture.moves);
    expect(getClocks(game)).toBe(fixture.clocks);
    expect(game.getHeaders()).toMatchObject(fixture.headers);
  });

  it.each(analyzedLinks)("opens the analysis: $name", async (fixture) => {
    const { gameEval } = await parseShareHash(fixture.hash);
    const positions = gameEval?.positions ?? [];

    expect(
      positions.map(({ lines: [{ cp, mate }] }) => cp ?? `#${mate}`).join(" ")
    ).toBe(fixture.scores);
    expect(positions.map(({ bestMove }) => bestMove ?? "-").join(" ")).toBe(
      fixture.bestMoves
    );
  });

  // Unlike the tests above, this one may be updated when the way moves are
  // classified or explained is changed on purpose
  it.each(analyzedLinks)("rates and explains moves: $name", async (fixture) => {
    const { gameEval } = await parseShareHash(fixture.hash);
    const positions = gameEval?.positions ?? [];

    expect(
      positions.map((position) => position.moveClassification ?? "-").join(" ")
    ).toBe(fixture.classifications);
    expect(positions.map(({ explanation }) => explanation ?? "")).toEqual(
      fixture.explanations
    );
  });

  it.each(analyzedLinks)(
    "doesn't depend on how moves are classified: $name",
    async (fixture) => {
      vi.resetModules();
      vi.doMock("@/data/openings", () => ({ openings: [] }));
      vi.doMock("./engine/helpers/moveClassification", () => ({
        getMoveBasicClassification: () => "okay",
      }));
      const changedApp = await import("./shareLink");

      const { gameEval } = await changedApp.parseShareHash(fixture.hash);
      expect(
        gameEval?.positions.map(({ bestMove }) => bestMove ?? "-").join(" ")
      ).toBe(fixture.bestMoves);
    }
  );
});

describe("new links", () => {
  it.each(releasedLinks)("keeps everything: $name", async (fixture) => {
    const original = await parseShareHash(fixture.hash);
    const { link, hasEval } = await getShareLink(
      getGameFromPgn(original.pgn),
      original.boardOrientation,
      original.gameEval
    );

    expect(hasEval).toBe(!!original.gameEval);
    expect(isShareHash(getHash(link))).toBe(true);
    expect(await parseShareHash(getHash(link))).toEqual(original);
  });

  it("fits a long analyzed game in a chat message", async () => {
    const longest = analyzedLinks.reduce((a, b) =>
      a.moves.length > b.moves.length ? a : b
    );
    const { pgn, gameEval } = await parseShareHash(longest.hash);
    const share = await getShareLink(getGameFromPgn(pgn), true, gameEval);

    expect(longest.moves.split(" ")).toHaveLength(180);
    expect(share.link.length).toBeLessThan(1300);
    expect(share).toMatchObject({ hasEval: true, hasDroppedClocks: false });
  });

  it("hides who played, but not the game", async () => {
    const { pgn } = await parseShareHash(realLink.hash);
    const { link } = await getShareLink(
      getGameFromPgn(pgn),
      true,
      undefined,
      true
    );
    const hidden = await parseShareHash(getHash(link));

    expect(hidden.pgn).not.toMatch(/player_one|player_two|lichess/);
    expect(getGameFromPgn(hidden.pgn).history().join(" ")).toBe(realLink.moves);
  });

  it("never includes comments", async () => {
    const game = new Chess();
    game.move("e4");
    game.setComment("private note [%clk 0:01:00]");
    const { link } = await getShareLink(game, true);
    const { pgn } = await parseShareHash(getHash(link));

    expect(pgn).toContain("{[%clk 0:01:00]}");
    expect(pgn).not.toContain("private");
  });

  it("refuses to share an empty game", async () => {
    await expect(getShareLink(new Chess(), true)).rejects.toThrow();
  });
});

describe("damaged links", () => {
  it("keeps the game when the end is cut off", async () => {
    const { hash, gameHash, moves } = realLink;
    for (let end = gameHash.length + 2; end < hash.length; end += 7) {
      const shared = await parseShareHash(hash.slice(0, end));

      expect(shared).toMatchObject({ isEvalDamaged: true });
      expect(shared.gameEval).toBeUndefined();
      expect(getGameFromPgn(shared.pgn).history().join(" ")).toBe(moves);
    }
  });

  it("rejects links cut in the middle of the game", async () => {
    const { gameHash } = realLink;
    for (let end = 3; end < gameHash.length; end += 5) {
      await expect(parseShareHash(gameHash.slice(0, end))).rejects.toThrow();
    }
  });

  it("detects altered characters", async () => {
    const { hash, gameHash } = realLink;
    const alter = (index: number) =>
      hash.slice(0, index) +
      (hash[index] === "A" ? "B" : "A") +
      hash.slice(index + 1);

    await expect(parseShareHash(alter(30))).rejects.toThrow();
    expect(await parseShareHash(alter(gameHash.length + 30))).toMatchObject({
      isEvalDamaged: true,
    });
  });

  it("ignores line breaks and punctuation added by other apps", async () => {
    const { hash } = realLink;
    const wrapped = `${hash.slice(0, 80)}\r\n ${hash.slice(80, 200)}%0A${hash.slice(200)}).`;

    expect(await parseShareHash(wrapped)).toEqual(await parseShareHash(hash));
  });

  it("rejects links that aren't ours", async () => {
    for (const hash of ["#g=", "#g=.", "#g=hello", "#g=%%%", "#g=AAAA"]) {
      await expect(parseShareHash(hash)).rejects.toThrow();
    }
    expect(isShareHash("#section")).toBe(false);
  });
});
