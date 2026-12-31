/** Decoder for the classic .lzma container that Dukascopy's hourly tick files use. */

const TOP = 2 ** 24;
const PROB_INIT = 1024;

const probs = (size: number) => new Uint16Array(size).fill(PROB_INIT);

class RangeDecoder {
  private range = 0xffffffff;
  private code = 0;

  constructor(
    private readonly input: Uint8Array,
    private at: number,
  ) {
    this.at += 1;
    for (let i = 0; i < 4; i += 1) this.code = ((this.code << 8) | this.next()) >>> 0;
  }

  private next(): number {
    if (this.at >= this.input.length) throw new Error('LZMA data ended early');
    return this.input[this.at++];
  }

  private normalize(): void {
    if (this.range < TOP) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.next()) >>> 0;
    }
  }

  bit(table: Uint16Array, index: number): number {
    const p = table[index];
    const bound = (this.range >>> 11) * p;
    let result: number;
    if (this.code < bound) {
      this.range = bound;
      table[index] = p + ((2048 - p) >>> 5);
      result = 0;
    } else {
      this.range -= bound;
      this.code -= bound;
      table[index] = p - (p >>> 5);
      result = 1;
    }
    this.normalize();
    return result;
  }

  direct(count: number): number {
    let result = 0;
    for (let i = 0; i < count; i += 1) {
      this.range >>>= 1;
      const taken = this.code >= this.range ? 1 : 0;
      if (taken) this.code -= this.range;
      result = result * 2 + taken;
      this.normalize();
    }
    return result;
  }

  tree(table: Uint16Array, bits: number, offset = 0): number {
    let m = 1;
    for (let i = 0; i < bits; i += 1) m = (m << 1) | this.bit(table, offset + m);
    return m - (1 << bits);
  }

  reverseTree(table: Uint16Array, bits: number, offset = 0): number {
    let m = 1;
    let result = 0;
    for (let i = 0; i < bits; i += 1) {
      const b = this.bit(table, offset + m);
      m = (m << 1) | b;
      result |= b << i;
    }
    return result;
  }
}

class LengthDecoder {
  private readonly choice = probs(2);
  private readonly low = probs(16 << 3);
  private readonly mid = probs(16 << 3);
  private readonly high = probs(256);

  read(rc: RangeDecoder, posState: number): number {
    if (!rc.bit(this.choice, 0)) return rc.tree(this.low, 3, posState << 3);
    if (!rc.bit(this.choice, 1)) return 8 + rc.tree(this.mid, 3, posState << 3);
    return 16 + rc.tree(this.high, 8);
  }
}

class ByteSink {
  private buffer: Uint8Array;
  length = 0;

  constructor(capacity: number) {
    this.buffer = new Uint8Array(capacity);
  }

  push(value: number): void {
    if (this.length === this.buffer.length) {
      const grown = new Uint8Array(this.buffer.length * 2);
      grown.set(this.buffer);
      this.buffer = grown;
    }
    this.buffer[this.length++] = value;
  }

  back(distance: number): number {
    if (distance >= this.length) throw new Error('LZMA distance is out of range');
    return this.buffer[this.length - distance - 1];
  }

  bytes(): Uint8Array<ArrayBuffer> {
    return this.buffer.slice(0, this.length);
  }
}

export function decodeLzma(input: Uint8Array): Uint8Array<ArrayBuffer> {
  let props = input[0];
  if (input.length < 18 || props >= 225) throw new Error('Not an LZMA file');
  const lc = props % 9;
  props = Math.floor(props / 9);
  const lpMask = (1 << props % 5) - 1;
  const pbMask = (1 << Math.floor(props / 5)) - 1;
  const header = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const sizeLow = header.getUint32(5, true);
  const sizeHigh = header.getUint32(9, true);
  const size = sizeHigh === 0xffffffff ? Infinity : sizeHigh * 2 ** 32 + sizeLow;

  const rc = new RangeDecoder(input, 13);
  const out = new ByteSink(Math.min(Math.max(input.length * 4, 1024), 2 ** 24));
  const literals = probs(0x300 << (lc + (props % 5)));
  const isMatch = probs(192);
  const isRep = probs(12);
  const isRep0 = probs(12);
  const isRep1 = probs(12);
  const isRep2 = probs(12);
  const isRep0Long = probs(192);
  const slots = probs(256);
  const special = probs(128);
  const align = probs(16);
  const matchLength = new LengthDecoder();
  const repLength = new LengthDecoder();

  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;

  while (out.length < size) {
    const posState = out.length & pbMask;
    if (!rc.bit(isMatch, (state << 4) + posState)) {
      const previous = out.length > 0 ? out.back(0) : 0;
      const base = 0x300 * (((out.length & lpMask) << lc) + (previous >> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let matchByte = out.back(rep0);
        while (symbol < 0x100) {
          const matchBit = (matchByte >> 7) & 1;
          matchByte <<= 1;
          const b = rc.bit(literals, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | b;
          if (matchBit !== b) break;
        }
      }
      while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(literals, base + symbol);
      out.push(symbol & 0xff);
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }

    let length: number;
    if (rc.bit(isRep, state)) {
      if (!rc.bit(isRep0, state)) {
        if (!rc.bit(isRep0Long, (state << 4) + posState)) {
          state = state < 7 ? 9 : 11;
          out.push(out.back(rep0));
          continue;
        }
      } else {
        let distance: number;
        if (!rc.bit(isRep1, state)) {
          distance = rep1;
        } else {
          if (!rc.bit(isRep2, state)) {
            distance = rep2;
          } else {
            distance = rep3;
            rep3 = rep2;
          }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = distance;
      }
      length = repLength.read(rc, posState);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2;
      rep2 = rep1;
      rep1 = rep0;
      length = matchLength.read(rc, posState);
      state = state < 7 ? 7 : 10;
      const slot = rc.tree(slots, 6, Math.min(length, 3) << 6);
      if (slot < 4) {
        rep0 = slot;
      } else {
        const footer = (slot >> 1) - 1;
        rep0 = (2 | (slot & 1)) * 2 ** footer;
        if (slot < 14) rep0 += rc.reverseTree(special, footer, rep0 - slot);
        else rep0 += rc.direct(footer - 4) * 16 + rc.reverseTree(align, 4);
        if (rep0 === 0xffffffff) break;
      }
    }

    for (let i = Math.min(length + 2, size - out.length); i > 0; i -= 1) out.push(out.back(rep0));
  }
  return out.bytes();
}
