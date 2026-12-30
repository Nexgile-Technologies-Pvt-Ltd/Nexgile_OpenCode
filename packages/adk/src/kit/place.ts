/** Where in the code of a project something was written, so that a finding about the package can point at the line that made it. */

/** A place in a file of the project. Lines and columns count from 1. */
export interface CodePlace {
  file: string
  line: number
  column: number
}

/** The line of the code that made a place in a file of the package. */
export interface NotedPlace {
  /** The names of the fields from the outside to the inside. Empty for the whole file. */
  path: readonly (string | number)[]
  place: CodePlace
}

/** The line that made this place, or the nearest one around it. */
export function nearestPlace(noted: readonly NotedPlace[], path: readonly (string | number)[] = []): CodePlace | null {
  let best: NotedPlace | null = null
  for (const one of noted) {
    if (one.path.length <= path.length && one.path.every((part, index) => part === path[index]) && (!best || one.path.length >= best.path.length)) best = one
  }
  return best?.place ?? null
}

/**
 * `at name (file:line:column)`, `at file:line:column` and `name@file:line:column`. The file is a path or an address, and a path can hold
 * blanks and brackets: `C:\Users\Mia Smith\agents (new)\src\index.ts`.
 */
const FRAME = /^\s*(?:at (?:async )?(?:.*? \()?|.*?@)((?:[a-z][\w+.-]*:|[A-Za-z]:[\\/]|\/|native)[^<>]*?):(\d+):(\d+)\)?\s*$/

/** Every place that a stack names, from the inside to the outside. */
export function framesOf(stack: string | undefined): CodePlace[] {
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

/**
 * Where the kit itself is, from the place of this very file. Frames from there are the kit's own.
 *
 * In the repository that is the folder `kit`, and in the package of npm its folder `dist`, over which the code is spread. Whoever bundles the kit into a
 * program of their own has it in one file.
 */
export function folderOfKit(here: string): string {
  return /^.*[\\/](?:kit(?=[\\/]place\.[cm]?[jt]s$)|@nexgile[\\/]adk[\\/]dist(?=[\\/]))[\\/]/.exec(here)?.[0] ?? here
}
const OWN = folderOfKit(framesOf(new Error().stack)[0]?.file ?? '')

const isOwn = (file: string): boolean => OWN !== '' && file.startsWith(OWN) && !/[\\/]__tests__[\\/]/.test(file)

/** The first place of a stack that is not in the kit: the line of the project that called it. Null when the engine says nothing. */
export function placeIn(stack: string | undefined): CodePlace | null {
  return framesOf(stack).find(({ file }) => !isOwn(file) && !file.startsWith('node:') && !file.startsWith('native')) ?? null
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
