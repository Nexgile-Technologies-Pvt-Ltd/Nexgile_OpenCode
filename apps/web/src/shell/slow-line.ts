/**
 * Whether the network of this tab is slow: what somebody may need later is then not fetched ahead (the code of the other areas, a panel
 * that is closed), because it takes the line from the page that the person waits for.
 *
 * Chromium says what it measured, but calls a line of 1 Mbit/s "4g", and Firefox and Safari do not say anything. So the time counts too
 * that the files of the shell took, which every page begins with (about 430 KB). From the browser's cache they take none, and what is
 * fetched ahead then mostly comes from there as well.
 */
export interface Line {
  saveData?: boolean
  effectiveType?: string
}

/** The files of the shell took this long: under about 2 Mbit/s. */
export const SLOW_SHELL_MS = 2_000

const ownLine = (): Line | undefined => (navigator as { connection?: Line }).connection
/** From the first file asked for to the last one that arrived. */
function shellMs(): number {
  const files = new Set([...document.querySelectorAll('link[rel="modulepreload"], script[type="module"]')].map((item) => (item as { href?: string }).href ?? (item as HTMLScriptElement).src))
  const loads = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(({ name }) => files.has(name))
  return loads.length === 0 ? 0 : Math.max(...loads.map((load) => load.responseEnd)) - Math.min(...loads.map((load) => load.startTime))
}

export function isSlowLine(line: Line | undefined = ownLine(), shell: () => number = shellMs): boolean {
  return line?.saveData === true || /[23]g$/.test(line?.effectiveType ?? '') || shell() >= SLOW_SHELL_MS
}
