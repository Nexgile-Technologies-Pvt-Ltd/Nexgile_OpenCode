/**
 * A place in a file, as agents and compilers write it: `src/main.rs:49`, `src/main.rs:49:7`,
 * `src/main.rs:49-61`, `src/main.rs#L49` and `src/main.rs#L49-L61`. The path is what opens; the lines
 * are where the preview goes.
 */

export interface FilePosition {
  path: string
  /** The first line it names, from 1. */
  line?: number
  /** The last line, when it names several. */
  endLine?: number
}

/** The suffix, for a pattern that finds a path in running text. */
export const FILE_POSITION_PATTERN = ':\\d+(?:[:\\-–]\\d+)?|#L\\d+(?:C\\d+)?(?:-L?\\d+(?:C\\d+)?)?'

const COLON = /^(.*?[^\\/:]):(\d{1,7})(?:([:\-–])(\d{1,7}))?$/s
const HASH = /^(.*[^\\/])#L(\d{1,7})(?:C\d+)?(?:-L?(\d{1,7})(?:C\d+)?)?$/is

export function splitFilePosition(target: string): FilePosition {
  const colon = COLON.exec(target)
  const [path, first, last] = colon
    // `path:line:column`: the column is not shown, the line is
    ? [colon[1]!, colon[2]!, colon[3] === ':' ? undefined : colon[4]]
    : HASH.exec(target)?.slice(1) ?? []
  const line = Number(first)
  if (!path || !line) return { path: target }
  const endLine = Number(last)
  return { path, line, ...(endLine > line ? { endLine } : {}) }
}
