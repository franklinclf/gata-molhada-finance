/** Which series of a chart the legend keeps hidden. A chart never ends up with nothing to show. */
export function toggleSeries(hidden: readonly string[], key: string, keys: readonly string[]): string[] {
  const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
  return keys.every((k) => next.includes(k)) ? [] : next;
}

/** Leaves only one series; asking again for the one already alone brings all back. */
export function soloSeries(hidden: readonly string[], key: string, keys: readonly string[]): string[] {
  const others = keys.filter((k) => k !== key);
  return !hidden.includes(key) && others.every((k) => hidden.includes(k)) ? [] : others;
}
