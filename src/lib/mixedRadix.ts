// Packs small integers as tightly as possible: each one is a digit of a single
// big number, in a base equal to the number of values it could have taken.

const UINT_SIZES = 32;

export class MixedRadixWriter {
  private digits: [value: number, radix: number][] = [];

  /** Writes an integer between 0 and radix - 1 */
  public write(value: number, radix: number): void {
    if (!Number.isInteger(value) || value < 0 || value >= radix) {
      throw new Error(`Can't write ${value} in base ${radix}`);
    }
    this.digits.push([value, radix]);
  }

  /** Writes any positive integer, smaller ones taking less space */
  public writeUint(value: number): void {
    const size = value === 0 ? 0 : Math.floor(Math.log2(value)) + 1;
    this.write(size, UINT_SIZES);
    if (size > 1) this.write(value - 2 ** (size - 1), 2 ** (size - 1));
  }

  public writeInt(value: number): void {
    this.writeUint(Math.abs(value));
    if (value !== 0) this.write(value < 0 ? 1 : 0, 2);
  }

  public toBytes(): Uint8Array {
    let packed = BigInt(0);
    for (const [value, radix] of this.digits.slice().reverse()) {
      packed = packed * BigInt(radix) + BigInt(value);
    }

    const hex = packed.toString(16);
    const evenHex = hex.length % 2 ? `0${hex}` : hex;
    return Uint8Array.from(evenHex.match(/../g) ?? [], (byte) =>
      parseInt(byte, 16)
    );
  }
}

export class MixedRadixReader {
  private packed: bigint;

  constructor(bytes: Uint8Array) {
    const hex = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
    this.packed = BigInt(`0x${hex || "0"}`);
  }

  /** The result is always between 0 and radix - 1, whatever the data */
  public read(radix: number): number {
    const bigRadix = BigInt(radix);
    const value = Number(this.packed % bigRadix);
    this.packed /= bigRadix;
    return value;
  }

  public readUint(): number {
    const size = this.read(UINT_SIZES);
    if (size === 0) return 0;
    return 2 ** (size - 1) + (size > 1 ? this.read(2 ** (size - 1)) : 0);
  }

  public readInt(): number {
    const value = this.readUint();
    return value !== 0 && this.read(2) === 1 ? -value : value;
  }

  public assertFinished(): void {
    if (this.packed !== BigInt(0)) throw new Error("Unexpected extra data");
  }
}
