import { describe, expect, it } from "vitest";
import { MixedRadixReader, MixedRadixWriter } from "./mixedRadix";

describe("mixedRadix", () => {
  it("reads back what was written", () => {
    const integers = [0, 1, -1, 2, 255, -256, 1000, -99_999, 2 ** 30];
    const writer = new MixedRadixWriter();
    writer.write(6, 7);
    writer.write(0, 1);
    for (const integer of integers) writer.writeInt(integer);
    writer.write(0, 2);

    const reader = new MixedRadixReader(writer.toBytes());
    expect(reader.read(7)).toBe(6);
    expect(reader.read(1)).toBe(0);
    expect(integers.map(() => reader.readInt())).toEqual(integers);
    expect(reader.read(2)).toBe(0);
    expect(() => reader.assertFinished()).not.toThrow();
  });

  it("refuses values that don't fit", () => {
    const writer = new MixedRadixWriter();
    for (const value of [-1, 5, 1.5, NaN]) {
      expect(() => writer.write(value, 5)).toThrow();
    }
  });

  it("detects data that wasn't read", () => {
    const reader = new MixedRadixReader(Uint8Array.from([1, 2, 3]));
    reader.read(10);
    expect(() => reader.assertFinished()).toThrow();
  });
});
