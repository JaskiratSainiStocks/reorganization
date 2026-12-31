/** True on the published host, where requests share no timers, sockets or pending promises. */
export const isEdgeRuntime =
  typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

class NonSharingMap<T> extends Map<string, T> {
  override get(_key: string): T | undefined {
    return undefined;
  }
  override set(_key: string, _value: T): this {
    return this;
  }
}

/** Merges duplicate in-flight calls in Node; on the edge each request makes its own call. */
export function createFlightMap<T>(): Map<string, T> {
  return isEdgeRuntime ? new NonSharingMap<T>() : new Map<string, T>();
}
