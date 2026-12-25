/** Where in the code of a project something was written, so that a finding about the package can point at the line that made it. */

/** A place in a file of the project. Lines and columns count from 1. */
export interface CodePlace {
  file: string
  line: number
  column: number
}

/** `at name (file:line:column)`, `at file:line:column` and `name@file:line:column`, with or without `file://`. */
const FRAME = /(?:\(|@|\s)((?:file:\/\/)?(?:[A-Za-z]:)?[^():\s][^()\s]*?):(\d+):(\d+)\)?\s*$/

function frames(stack: string | undefined): CodePlace[] {
  const found: CodePlace[] = []
  for (const line of (stack ?? '').split('\n')) {
    const match = FRAME.exec(line)
    if (match) found.push({ file: plainPath(match[1]!), line: Number(match[2]), column: Number(match[3]) })
  }
  return found
}

function plainPath(file: string): string {
  if (!file.startsWith('file://')) return file
  try {
    const path = decodeURIComponent(new URL(file).pathname)
    return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
  } catch {
    return file
  }
}

/** The folder of the kit, or the one file that holds it when it was bundled. Frames from there are the kit's own. */
const OWN = ((): string => {
  const own = frames(new Error().stack)[0]?.file ?? ''
  return /[\\/]kit[\\/]place\.[cm]?[jt]s$/.test(own) ? own.replace(/place\.[cm]?[jt]s$/, '') : own
})()

const isOwn = (file: string): boolean => OWN !== '' && file.startsWith(OWN) && !/[\\/]__tests__[\\/]/.test(file)

/** The first place of a stack that is not in the kit: the line of the project that called it. Null when the engine says nothing. */
export function placeIn(stack: string | undefined): CodePlace | null {
  return frames(stack).find(({ file }) => !isOwn(file) && !file.startsWith('node:') && !file.startsWith('native')) ?? null
}

/** The line of the project that is calling the kit right now. */
export function callerPlace(): CodePlace | null {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 30
  try {
    return placeIn(new Error().stack)
  } finally {
    Error.stackTraceLimit = limit
  }
}

/** `src/refund.ts:12`, for a sentence. */
export function sayPlace(place: CodePlace | null): string {
  return place ? `${place.file}:${place.line}` : 'a place that the engine does not name'
}
