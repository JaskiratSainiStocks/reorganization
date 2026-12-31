import { MARKET_DATA_SOURCES } from './registry.ts';
import { RemoteParquetSource } from './remoteParquet.ts';
import { SyncsterSource } from './syncster.ts';
import { queryImportedOptions } from './store.ts';
import { isCollectorConfigured, RemoteCollectorSource } from './collector.ts';
import type { FetchRangeParams } from './types.ts';

export const remoteParquetSource = new RemoteParquetSource();
export const remoteCollectorSource = new RemoteCollectorSource();
export const syncsterSource = new SyncsterSource();

export function listMarketDataSources() {
  return MARKET_DATA_SOURCES.map((source) => ({ ...source, datasets: [...source.datasets], symbols: [...source.symbols], coverage: { ...source.coverage } }));
}

export async function checkMarketDataHealth(signal?: AbortSignal) {
  const [parquet, collector, syncster] = await Promise.all([
    remoteParquetSource.healthCheck(signal),
    isCollectorConfigured() ? remoteCollectorSource.healthCheck(signal) : Promise.resolve(null),
    syncsterSource.healthCheck(signal),
  ]);
  return {
    checkedAt: new Date().toISOString(),
    sources: [
      { id: 'dubach-options', ...parquet },
      { id: 'syncster', ...syncster },
      ...(collector ? [{ id: remoteCollectorSource.meta.id, ...collector }] : []),
    ],
    note: 'The health panel checks configured live endpoints; other source entries are availability/license notes, not active probes.',
  };
}

export async function fetchSyncsterHistory(params: FetchRangeParams) {
  return syncsterSource.fetchRange(params);
}

export async function fetchCollectorBtcHistory(params: FetchRangeParams) {
  return remoteCollectorSource.fetchRange(params);
}

export async function fetchCollectorBtcFootprint(params: FetchRangeParams) {
  return remoteCollectorSource.fetchRange(params);
}

export async function fetchOptionHistory(params: FetchRangeParams) {
  const symbol = params.symbols[0]?.toUpperCase() ?? '';
  const local = queryImportedOptions({
    symbol, from: params.from, to: params.to, expiry: params.expiry, strikeMin: params.strikeMin,
    strikeMax: params.strikeMax, limit: params.limit, cursor: params.cursor,
  });
  if (isCollectorConfigured() && ['SPY', 'QQQ', 'GLD', 'BTC'].includes(symbol)) {
    try {
      const collected = await remoteCollectorSource.fetchRange(params);
      if (collected.rows.length) return collected;
    } catch (error) {
      if (local) return { ...local, degraded: true, fallbackReason: error instanceof Error ? error.message : String(error) };
    }
  }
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


