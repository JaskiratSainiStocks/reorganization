import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from '../parquetCodecs.ts';

type Row = Record<string, unknown>;

export interface ParquetRangeQuery {
  urls: string[];
  columns: string[];
  dateColumn: string;
  /** Columns compared and returned as YYYY-MM-DD. */
  dateOnly: string[];
  from: string;
  to: string;
  where: (row: Row) => boolean;
  orderBy: string[];
  limit: number;
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? '');
}

function compareRows(a: Row, b: Row, keys: string[]): number {
  for (const key of keys) {
    const x = a[key] as string | number;
    const y = b[key] as string | number;
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return 0;
}

/** Reads only the row groups whose date statistics overlap the range, in date order, until the page is full. */
export async function queryParquetRange(query: ParquetRangeQuery): Promise<Row[]> {
  const { urls, columns, dateColumn, dateOnly, from, to, where, orderBy, limit } = query;
  const kept: Row[] = [];

  for (const url of urls) {
    const file = await asyncBufferFromUrl({ url });
    const metadata = await parquetMetadataAsync(file);
    let rowStart = 0;
    const groups = metadata.row_groups
      .map((group) => {
        const start = rowStart;
        rowStart += Number(group.num_rows);
        const stats = group.columns.find((c) => c.meta_data?.path_in_schema.join('.') === dateColumn)?.meta_data?.statistics;
        const min = toIso(stats?.min_value ?? stats?.min).slice(0, 10);
        const max = toIso(stats?.max_value ?? stats?.max).slice(0, 10);
        return { start, end: rowStart, min, max };
      })
      .filter((group) => (!group.max || group.max >= from) && (!group.min || group.min <= to))
      .sort((a, b) => (a.min < b.min ? -1 : a.min > b.min ? 1 : 0));

    for (const group of groups) {
      const lastKept = kept[limit - 1];
      if (lastKept && group.min && group.min > String(lastKept[dateColumn]).slice(0, 10)) break;
      const rows = await parquetReadObjects({
        file,
        metadata,
        columns,
        rowStart: group.start,
        rowEnd: group.end,
        compressors,
      });
      for (const row of rows) {
        row[dateColumn] = toIso(row[dateColumn]);
        for (const column of dateOnly) row[column] = toIso(row[column]).slice(0, 10);
        const day = String(row[dateColumn]).slice(0, 10);
        if (day >= from && day <= to && where(row)) kept.push(row);
      }
      kept.sort((a, b) => compareRows(a, b, orderBy));
      if (kept.length > limit) kept.length = limit;
    }
  }
  return kept;
}
