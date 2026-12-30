/**
 * What our made-up copy of a system answers, and what of a real system is known to be otherwise (RDY-3). `./copies/<system>.json` is written by
 * `bun run connection:copies` from a round against the copy, and a test holds it against the copy of today.
 */
import type { Difference } from './results.ts'
import { joined, readBack, type Shape, shapeOf, type Written, written } from './shape.ts'
import { KNOWN } from './known.ts'

export interface CopyRecord {
  /** By the line of the request and the status: what stands in the answer. Null: nothing. */
  lines: Record<string, Record<string, Written | null>>
  /** By the action: how it ends there. "done", or the code of a no. */
  ends: Record<string, string[]>
}

export class Recorder {
  private readonly lines = new Map<string, Map<string, Shape | null>>()
  private readonly ends = new Map<string, Set<string>>()

  hears({ line, status, value }: { line: string; status: number; value: unknown }): void {
    const of = this.lines.get(line) ?? this.lines.set(line, new Map()).get(line)!
    const shape = value === undefined ? null : shapeOf(value)
    const before = of.get(String(status))
    // sometimes with something in it, and sometimes without: then it can be empty
    of.set(String(status), before === undefined ? shape : before === null && shape === null ? null : joined(before ?? shapeOf(null), shape ?? shapeOf(null)))
  }
  ended(action: string, end: string): void {
    ;(this.ends.get(action) ?? this.ends.set(action, new Set()).get(action)!).add(end)
  }
  get record(): CopyRecord {
    return {
      lines: Object.fromEntries(sorted(this.lines).map(([line, of]) => [line, Object.fromEntries(sorted(of).map(([status, shape]) => [status, shape && written(shape)]))])),
      ends: Object.fromEntries(sorted(this.ends).map(([action, all]) => [action, [...all].sort()])),
    }
  }
}
const sorted = <T>(all: ReadonlyMap<string, T>): Array<[string, T]> => [...all].sort(([a], [b]) => (a < b ? -1 : 1))

/** One line for each request and each action, so that a change of the copy can be read. */
export const sayRecord = ({ lines, ends }: CopyRecord): string => {
  const all = (of: object) => Object.entries(of).map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(',\n')
  return `{\n"lines": {\n${all(lines)}\n},\n"ends": {\n${all(ends)}\n}\n}\n`
}

/** The copy of one system, ready to hold answers against it. */
export interface Copy {
  /** Undefined: it never got this request. Null: an answer without anything in it. */
  shapeOf(line: string, status: number): Shape | null | undefined
  statusesOf(line: string): number[]
  endsOf(action: string): readonly string[]
}
export function copyOf({ lines, ends }: CopyRecord): Copy {
  const read = new Map<string, Shape | null>()
  return {
    shapeOf(line, status) {
      const key = `${status} ${line}`
      const form = lines[line]?.[String(status)]
      if (form === undefined) return undefined
      if (!read.has(key)) read.set(key, form === null ? null : readBack(form))
      return read.get(key)!
    },
    statusesOf: (line) => Object.keys(lines[line] ?? {}).map(Number),
    endsOf: (action) => ends[action] ?? [],
  }
}

/** Somebody has seen this difference with a real account already, and wrote down in `./known.ts` why it may stay. */
export const isKnown = (system: string, name: string, { what, line, at }: Difference): boolean =>
  (KNOWN[system] ?? []).some((one) => one.what === what && (one.name ?? name) === name && (one.line === undefined || one.line === line) && (one.at === undefined || one.at === at))
