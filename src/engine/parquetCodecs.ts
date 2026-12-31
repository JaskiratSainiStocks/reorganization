import zlib from 'node:zlib';
import { decompress as decompressZstd } from 'fzstd';
import type { Compressors } from 'hyparquet';

/** Codecs that need no WebAssembly, which the published host cannot compile at run time; hyparquet decodes Snappy itself. */
export const compressors: Compressors = {
  GZIP: (input) => new Uint8Array(zlib.gunzipSync(input)),
  BROTLI: (input) => new Uint8Array(zlib.brotliDecompressSync(input)),
  ZSTD: (input) => decompressZstd(input),
};
