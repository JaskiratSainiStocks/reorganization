/** Local Node runtime helpers. The app runs as a persistent local process. */
export function createFlightMap<T>(): Map<string, T> {
  return new Map<string, T>();
}
