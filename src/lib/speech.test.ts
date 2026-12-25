import { describe, expect, it } from "vitest";
import { getEnglishVoices, getSpokenText } from "./speech";

const getVoiceNames = (...voices: [name: string, lang: string][]) =>
  getEnglishVoices(
    voices.map(([name, lang]) => ({ name, lang }) as SpeechSynthesisVoice)
  ).map(({ name }) => name);

describe("getEnglishVoices", () => {
  it("starts with the most natural voice", () => {
    expect(
      getVoiceNames(
        ["Daniel", "en-GB"],
        ["Samantha", "en-US"],
        ["Google US English", "en-US"],
        ["Zoe (Enhanced)", "en-US"],
        ["Serena (Premium)", "en-GB"],
        ["Ava (Premium)", "en-US"]
      )
    ).toEqual([
      "Ava (Premium)",
      "Serena (Premium)",
      "Zoe (Enhanced)",
      "Google US English",
      "Samantha",
      "Daniel",
    ]);
  });

  it("hides joke voices and other languages", () => {
    expect(
      getVoiceNames(
        ["Bad News", "en-US"],
        ["Eddy (English (US))", "en-US"],
        ["Thomas", "fr-FR"],
        ["English United States", "en_US"]
      )
    ).toEqual(["English United States"]);
  });

  it("uses any English voice rather than none", () => {
    expect(getVoiceNames(["Fred", "en-US"])).toEqual(["Fred"]);
    expect(getVoiceNames(["Thomas", "fr-FR"])).toEqual([]);
  });
});

describe("getSpokenText", () => {
  it.each([
    ["Better move: Nf3.", "Better move: knight F3."],
    ["Nxd4", "knight takes D4"],
    ["exd5", "E takes D5"],
    ["a4", "A4"],
    ["Nbd7", "knight B to D7"],
    ["R1xe3", "rook 1 takes E3"],
    ["Qh4xe1", "queen H4 takes E1"],
    ["b8=Q+", "B8 promotes to queen, check"],
    ["Qf6#", "queen F6, checkmate"],
    ["O-O", "castles kingside"],
    ["O-O-O+", "castles queenside, check"],
    [
      "This move loses material after Nxe5 dxe5 Qh5+.",
      "This move loses material after knight takes E5, D takes E5, queen H5, check.",
    ],
    [
      "This is considered the best move in this position.",
      "This is considered the best move in this position.",
    ],
  ])("reads %s", (text, spokenText) => {
    expect(getSpokenText(text)).toBe(spokenText);
  });
});
