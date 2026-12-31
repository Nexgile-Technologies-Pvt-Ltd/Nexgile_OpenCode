/**
 * What a survey marks for each search (SCN-2, SCN-5). A mark is a line at which an agent begins to look, and no finding: most marked lines are right as they are. A
 * program makes them, so they cost nothing and are the same each time, and what no pattern knows is still found by the agent that reads the file.
 */
import type { SurveyLanguage } from './languages.ts'

/** The words of the searches, as platform-api has them (`CODE_SEARCHES`). Code that nobody uses comes from the code graph: for it a survey only counts. */
export const SURVEY_SEARCHES = ['weaknesses', 'slow_places', 'unused_code', 'missing_tests', 'barriers'] as const
export type SurveySearch = (typeof SURVEY_SEARCHES)[number]

export interface Mark {
  line: number
  kind: string
}

export const LINE_MAX_CHARS = 1_000

/** How far a line is moved in; a tab counts as four. Null: an empty line. */
export function indentOf(line: string): number | null {
  let n = 0
  for (const char of line) {
    if (char === ' ') n++
    else if (char === '\t') n += 4
    else return n
  }
  return null
}

/** A line that only opens or closes the braces of a block above it, or goes on with it: it belongs to that block. */
const CLOSES = /^\s*(?:[)\]}{]|(?:else|elif|elseif|except|catch|finally|rescue|ensure|end)\b)/

/**
 * Follows blocks by how far their lines are moved in, which holds for every language whose code is set in the usual way: `inside(i)` for a line says how many of
 * the blocks that `opens` began are open around it.
 */
export class Blocks {
  private readonly open: number[] = []

  /** To be called with every line in order. Answers how many blocks are open around this line; `opens`: this line begins one. */
  next(line: string, opens: boolean): number {
    const indent = indentOf(line)
    if (indent === null) return this.open.length
    while (this.open.length > 0 && (CLOSES.test(line) ? indent < this.open.at(-1)! : indent <= this.open.at(-1)!)) this.open.pop()
    const around = this.open.length
    if (opens) this.open.push(indent)
    return around
  }
}

/** Marks with each kind once in a line, `max` at most. */
export class Marks {
  readonly found: Mark[] = []
  private last = new Set<string>()
  private at = 0

  constructor(private readonly max: number) {}

  add(line: number, kind: string): void {
    if (this.found.length >= this.max) return
    if (line !== this.at) [this.at, this.last] = [line, new Set()]
    if (this.last.has(kind)) return
    this.last.add(kind)
    this.found.push({ line, kind })
  }
}

/** The usual beginning of a routine; the name stands in one of the groups. */
const ROUTINES: Readonly<Record<SurveyLanguage | 'other', readonly RegExp[]>> = {
  typescript: [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s+([\w$]+)/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>/,
    /^\s*(?:(?:public|private|protected|static|async|override|get|set)\s+)*(?!(?:if|for|while|switch|catch|return|function|constructor)\b)([\w$]+)\s*(?:<[^>]*>)?\([^()]*\)\s*(?::\s*[^{;=]+)?\{\s*$/,
  ],
  python: [/^\s*(?:async\s+)?def\s+(\w+)/],
  java: [/^\s*(?:@\w+\s+)*(?:(?:public|private|protected|static|final|synchronized|abstract|override|suspend|internal)\s+)*(?:fun\s+(?:<[^>]*>\s*)?(\w+)\s*\(|(?!\s|(?:return|new|else|throw)\b)[\w<>,.?[\] ]*[\w<>,.?[\]]\s+(\w+)\s*\([^;]*$)/],
  csharp: [/^\s*(?:(?:public|private|protected|internal|static|async|override|virtual|sealed)\s+)+(?!\s|(?:class|record|struct|interface|enum)\b)[\w<>,.?[\] ]*[\w<>,.?[\]]\s+(\w+)\s*(?:<[^>]*>)?\([^;]*$/],
  go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)\s*(?:\[[^\]]*\])?\(/],
  php: [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?(\w+)\s*\(/],
  other: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|func|function|def|sub|proc|procedure)\s+(?:self\.)?([\w?!]+)/i],
}

/** The name of the routine that this line begins, or null. */
export function routineOf(line: string, language: SurveyLanguage | null): string | null {
  if (line.length > LINE_MAX_CHARS) return null
  for (const pattern of ROUTINES[language ?? 'other']) {
    const said = pattern.exec(line)
    if (said) return said.slice(1).find((name) => name !== undefined) ?? null
  }
  return null
}
