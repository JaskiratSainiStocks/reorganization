import { MARKET_DATA_SOURCES } from './registry.ts';
import { RemoteParquetSource } from './remoteParquet.ts';
import { CboeDelayedSource } from './cboeDelayed.ts';
import { queryImportedOptions } from './store.ts';
import type { FetchRangeParams } from './types.ts';

export const remoteParquetSource = new RemoteParquetSource();
export const cboeDelayedSource = new CboeDelayedSource();

export function listMarketDataSources() {
  return MARKET_DATA_SOURCES.map((source) => ({ ...source, datasets: [...source.datasets], symbols: [...source.symbols], coverage: { ...source.coverage } }));
}

export async function checkMarketDataHealth(signal?: AbortSignal) {
  const [parquet, cboe] = await Promise.all([remoteParquetSource.healthCheck(signal), cboeDelayedSource.healthCheck(signal)]);
  return {
    checkedAt: new Date().toISOString(),
    sources: [
      { id: 'dubach-options', ...parquet },
      { id: 'cboe-delayed', ...cboe },
    ],
    note: 'Only these two endpoints were actively checked. Other entries are availability/license notes, not live probes.',
  };
}

export async function fetchOptionHistory(params: FetchRangeParams) {
  const symbol = params.symbols[0]?.toUpperCase() ?? '';
  const local = queryImportedOptions({
    symbol, from: params.from, to: params.to, expiry: params.expiry, strikeMin: params.strikeMin,
    strikeMax: params.strikeMax, limit: params.limit, cursor: params.cursor,
  });
  if (!['SPY', 'QQQ', 'IWM'].includes(symbol)) {
    if (!local) throw new Error(`No local imported option rows were found for ${symbol || 'that symbol'} and the selected range.`);
    return local;
  }
  try {
    const remote = await remoteParquetSource.fetchRange(params);
    return remote.rows.length || !local ? remote : { ...local, degraded: true, fallbackReason: 'Remote archive returned no rows for the selected range.' };
  } catch (error) {
    if (local) return { ...local, degraded: true, fallbackReason: error instanceof Error ? error.message : String(error) };
    throw error;
  }
}

