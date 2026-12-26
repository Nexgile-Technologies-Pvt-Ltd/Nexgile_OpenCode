/**
 * RUL-7: what the code of a feature says differently than before, without what only looks different. Pure.
 *
 * A refactoring moves files, cuts them in two, breaks lines anew and changes imports, and the product does what it did.
 * The agent reads only what is left once that is taken out:
 *
 * 1. Each file is compared with itself of before, line by line, without spaces (`blockScript`).
 * 2. Lines that say nothing about what the product does (`silentLines`): imports, comments, brackets alone, empty lines.
 *    A comment behind the code of a line does not count either (`withoutEndComment`), nor do the columns of a card that
 *    hold no code: the numbers of the lines of COBOL, JCL and the other languages of old systems.
 * 3. **Format**: lines that were taken out and lines that came at one place with the same signs are the same code. In
 *    JavaScript and TypeScript the kind of quotes and a semicolon at a line's end are format too, in Python the kind of
 *    quotes. Where the indentation says what belongs together (Python, YAML), two lines that follow each other as before
 *    keep their steps.
 * 4. **Moves**: a run of lines that was taken out in one place and put in at another, in any of the files, is the same
 *    code when it says enough (`MOVED_SIGNS`): `return false` alone stands everywhere. Every line is used once, so of two
 *    equal blocks that became one the second counts as taken out. A run ends where a line ends on both sides: of a line
 *    that says more now, the agent sees what it said before as well. Lines that went past a line that changed are shown
 *    after all (`showMovesPast`): what follows a changed `if` says when it happens.
 *
 * What is doubtful stays: it is better that the agent reads a line too many than that a changed rule is missed.
 * `others`: files that are not the feature's. They are looked at only for lines that went there or came from there; of one
 * that took lines over, what changed beside them is the feature's too.
 */
import { languageIn, wordColumns } from '@nexgile/shared/codebase-index/mainframe-code'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { blockScript } from '../versions/compare.ts'

/** Signs a run of lines needs to be known again at another place (as follow.ts asks when something else stands in its old place). */
const MOVED_SIGNS = 40
/** By how many of its first signs a place for a run is looked up. */
const KEY_SIGNS = 24
/** Lines around a changed one that go with it. */
const CONTEXT = 6
/** In a file that is not the feature's: how far from lines that went there a changed line is the feature's. */
const NEAR = 10
/** Changed places next to each other that are compared as one: a formatter leaves a bracket between them as it was. */
const JOINED = 5

/** A file of before and of now. `path` null: it is gone; `previousPath` null: it is new. */
export interface FilePair {
  path: string | null
  previousPath: string | null
  before: readonly string[] | null
  after: readonly string[] | null
}

export interface DifferenceHunk {
  /** Its first line, from 1: of the file now, or of the file of before when that is gone. */
  from: number
  /** Lines with ` `, `-` or `+` before them. */
  lines: string[]
  /** The number of each line in the file of before and in the file of now; null where it is not there. */
  numbers: Array<[before: number | null, now: number | null]>
}

export interface Difference {
  path: string
  /** Only when it had another one. */
  previousPath: string | null
  /** The file is gone. */
  removed: boolean
  hunks: DifferenceHunk[]
}

export interface Differences {
  /** What the agent has to read; none: the code does what it did. */
  changed: Difference[]
  /** Changed lines in them. */
  lines: number
  /** Whether lines are elsewhere, or are written differently, than before. */
  moved: boolean
}

// ── lines that say nothing ──────────────────────────────────────────────────

const IMPORT =
  /^\s*(?:import\b|from\s+[\w.]+\s+import\b|package\s+[\w.]+\s*;?\s*$|using\s+(?:static\s+)?[\w.]+(?:\s*=\s*[\w.<>]+)?\s*;\s*$|#\s*include\b|require(?:_once|_relative)?\s*[('"]|export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s+)?from\b|(?:const|let|var)\s+[\w{},:\s]+=\s*require\s*\()/
const IMPORTS = /^\s*(?:import\b|from\s+[\w.]+\s+import\b)/
/** Brackets that a line opens and leaves open: the names of an import may stand on the lines below. */
const OPENS = /^\s*(?:import\b[^;'"]*[{(]|from\s+[\w.]+\s+import\s*\(|export\s+(?:type\s+)?\{|(?:const|let|var)\s*\{)[^})]*$/
const CLOSES = /[})]/
const SAYS = /[\p{L}\p{N}]/u

const languages = (list: string): ReadonlySet<string> => new Set(list.split(' '))
/** What starts a comment, by the ending of the file's name: `//` is a division in Python, and `# define` a value in C. */
const COMMENTS: ReadonlyArray<{ of: ReadonlySet<string>; line: RegExp | null; block: readonly [string, string] | null }> = [
  { of: languages('js jsx mjs cjs ts tsx mts cts vue svelte java kt kts scala groovy go rs c h cc cpp cxx hpp cs swift dart php m mm proto sol css scss less apex cls trigger'), line: /^\s*\/\//, block: ['/*', '*/'] },
  { of: languages('py rb sh bash zsh pl pm r ex exs jl ps1 yml yaml toml tf php conf properties graphql'), line: /^\s*#(?:\s|$)/, block: null },
  { of: languages('sql pls plsql pks pkb pck pkg tps tpb typ trg plb prc fnc ddl dml psql lua hs adb ads'), line: /^\s*--(?:\s|$)/, block: ['/*', '*/'] },
  { of: languages('html htm xml xhtml jsp gsp aspx cshtml vue svelte'), line: null, block: ['<!--', '-->'] },
  { of: languages('vb vbs bas frm'), line: /^\s*'/, block: null },
]

/**
 * The languages of old systems, whose files are known by their ending or by what is in them. `line`: a comment, in the
 * columns that hold code (`wordColumns`: the numbers of the lines beside a card's code say nothing). The first column of
 * a card of COBOL that is left is the seventh, where a star or a slash makes the line a comment; in COBOL written
 * freely a line that begins with a star may go on with a calculation.
 */
const OLD_COMMENTS: Readonly<Record<string, { line: RegExp | null; block?: readonly [string, string]; begins?: RegExp }>> = {
  COBOL: { line: /^[*/]|^\s*\*>/, begins: /^\*>/ },
  'COBOL, free': { line: /^\s*\*>/, begins: /^\*>/ },
  JCL: { line: /^\/\/\*/ },
  'PL/I': { line: null, block: ['/*', '*/'], begins: /^\/\*(?:(?!\*\/).)*\*\/\s*$/ },
  RPG: { line: /^.{6}\*|^\s*\/\//, begins: /^\/\// },
  DDS: { line: /^.{6}\*/ },
  Assembler: { line: /^\.?\*/ },
  BMS: { line: /^\*/ },
}

/** What of a file's lines is code, and how a comment is written in it. */
function codeOf(lines: readonly string[], path: string): { code: readonly string[]; old: (typeof OLD_COMMENTS)[string] | undefined } {
  const language = languageIn(path, lines)
  if (!(language in OLD_COMMENTS)) return { code: lines, old: undefined }
  const code = wordColumns(language, lines) as readonly string[]
  return { code, old: OLD_COMMENTS[language === 'COBOL' && code === lines ? 'COBOL, free' : language] }
}

const endingOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

/** Comments behind code, by how they begin; a sign inside a text in quotes begins none, and one that stands against a word may be part of it. */
const END_COMMENTS: ReadonlyArray<{ of: ReadonlySet<string>; begins: RegExp }> = [
  { of: COMMENTS[0]!.of, begins: /^(?:\/\/|\/\*(?:(?!\*\/).)*\*\/\s*$)/ },
  { of: COMMENTS[1]!.of, begins: /^#(?:\s|$)/ },
  { of: COMMENTS[2]!.of, begins: /^(?:--(?:\s|$)|\/\*(?:(?!\*\/).)*\*\/\s*$)/ },
]

/** A line without the comment behind its code. With quotes that do not close on it, it stays as it is. */
function withoutEndComment(line: string, begins: RegExp | undefined): string {
  if (!begins) return line
  let quote: string | null = null
  for (let i = 0; i < line.length; i++) {
    const sign = line[i]!
    if (quote !== null) {
      if (sign === '\\') i++
      else if (sign === quote) quote = null
    } else if (sign === '"' || sign === "'" || sign === '`') quote = sign
    else if (i > 0 && /\s/.test(line[i - 1]!) && begins.test(line.slice(i))) return line.slice(0, i).trimEnd()
  }
  return line
}

/** Which lines of a file say nothing about what the product does. */
export function silentLines(all: readonly string[], path: string): boolean[] {
  const ending = endingOf(path)
  const { code: lines, old } = codeOf(all, path)
  const comments = old ? [{ line: old.line, block: old.block ?? null }] : COMMENTS.filter((c) => c.of.has(ending))
  let importing = false
  let until: string | null = null
  return lines.map((line, i) => {
    if (until !== null) {
      const end = line.indexOf(until)
      if (end < 0) return true
      const rest = line.slice(end + until.length)
      until = null
      return !SAYS.test(rest)
    }
    if (importing) {
      if (CLOSES.test(line)) importing = false
      return true
    }
    if (OPENS.test(line) && isImport(lines, i)) {
      importing = true
      return true
    }
    if (IMPORT.test(line) || !SAYS.test(line)) return true
    if (comments.some((c) => c.line?.test(line))) return true
    const block = comments.find((c) => c.block && line.trimStart().startsWith(c.block[0]))?.block
    if (!block) return false
    const end = line.indexOf(block[1], line.indexOf(block[0]) + block[0].length)
    if (end < 0) until = block[1]
    return end < 0 || !SAYS.test(line.slice(end + block[1].length))
  })
}

/** Whether brackets that stay open at the end of a line are those of an import (`} from 'x'`, `} = require(…)`, Python's `(`). */
function isImport(lines: readonly string[], at: number): boolean {
  if (IMPORTS.test(lines[at]!)) return true
  const end = lines.findIndex((l, i) => i > at && CLOSES.test(l))
  return end >= 0 && end - at <= 200 && /\}\s*(?:from\b|=\s*require\s*\()/.test(lines[end]!)
}

const VISIBILITY = /^\s*(?:(?:export(?:\s+default)?|public|private|protected|internal)\s+)+/
/** Where `"a"` and `'a'` are the same text, and a formatter writes or leaves out the semicolon at a line's end. */
const LOOSE = languages('js jsx mjs cjs ts tsx mts cts vue svelte')
/** Where only the first holds: Black and Ruff write the quotes of Python anew. */
const QUOTES = languages('py pyi pyw')
/** What is compared of a line: who may call it, spaces, and a comma before a closing bracket do not matter. */
const signsOf = (line: string): string => codeSigns(line.replace(VISIBILITY, ''))
function quotesAsOne(signs: string): string {
  // a text that holds the other kind of quotes is left as it is written
  return signs.includes("'") || signs.includes('`') ? signs : signs.replaceAll('"', "'")
}
const looseSignsOf = (line: string): string => quotesAsOne(signsOf(line).replace(/;$/, ''))
const quotedSignsOf = (line: string): string => quotesAsOne(signsOf(line))
const same = (a: string, b: string): boolean => a === b || a.replace(/,(?=[)\]}])/g, '') === b.replace(/,(?=[)\]}])/g, '')

// ── one file ────────────────────────────────────────────────────────────────

type State = 'same' | 'silent' | 'format' | 'moved' | 'changed'

interface Side {
  lines: readonly string[]
  signs: string[]
  states: State[]
  /** In a language where it counts: how deep each line stands. */
  depths: number[] | null
}

interface Step {
  kind: 'same' | 'removed' | 'added'
  a: number
  b: number
}

interface Compared {
  pair: FilePair
  other: boolean
  before: Side
  after: Side
  steps: Step[]
  /** The changed lines that stand at one place, by each of them. */
  places: { before: Map<number, Place>; after: Map<number, Place> }
}

/** Languages without brackets around what belongs together. */
const INDENTED = languages('py pyi pyx yml yaml coffee sass pug haml nim fs fsx hs gd')

/** In how many blocks each line stands, whatever the width of a step; a silent line is as deep as the one before it. */
function depthsOf(lines: readonly string[], silent: readonly boolean[]): number[] {
  const open = [0]
  return lines.map((line, i) => {
    if (!silent[i]) {
      const width = /^\s*/.exec(line)![0].replaceAll('\t', '        ').length
      while (open.length > 1 && open.at(-1)! > width) open.pop()
      if (width > open.at(-1)!) open.push(width)
    }
    return open.length
  })
}

/** Whether `next` stands as many steps deeper or higher than `line` here as there. */
const sameStep = (a: Side, line: number, next: number, b: Side, lineThere: number, nextThere: number): boolean =>
  a.depths === null || b.depths === null || a.depths[next]! - a.depths[line]! === b.depths[nextThere]! - b.depths[lineThere]!

function sideOf(lines: readonly string[] | null, path: string): Side {
  const all = lines ?? []
  const silent = silentLines(all, path)
  const ending = endingOf(path)
  const { code, old } = codeOf(all, path)
  const comment = old ? old.begins : END_COMMENTS.find((c) => c.of.has(ending))?.begins
  const signs = LOOSE.has(ending) ? looseSignsOf : QUOTES.has(ending) ? quotedSignsOf : signsOf
  return { lines: all, signs: code.map((line) => signs(withoutEndComment(line, comment))), states: silent.map((s) => (s ? 'silent' : 'same')), depths: INDENTED.has(ending) ? depthsOf(all, silent) : null }
}

/** Of lines that are the same and follow each other as before, those that now belong to another block than the ones before them count as other lines. */
function splitAtSteps(steps: readonly Step[], before: Side, after: Side): Step[] {
  if (before.depths === null || after.depths === null) return [...steps]
  let last: Step | null = null
  return steps.flatMap((step): Step[] => {
    const silent = step.kind === 'added' ? after.states[step.b] === 'silent' : before.states[step.a] === 'silent'
    if (silent) return [step]
    if (step.kind !== 'same' || !last || sameStep(before, last.a, step.a, after, last.b, step.b)) {
      last = step.kind === 'same' ? step : null
      return [step]
    }
    before.signs[step.a] = `\u0001${before.signs[step.a]!}`
    return [
      { ...step, kind: 'removed' },
      { ...step, kind: 'added' },
    ]
  })
}

/** The signs of these lines; with `brackets` also of lines that have nothing else, which a formatter puts on a line of their own. */
const textOf = (side: Side, lines: readonly number[], brackets: boolean): string => lines.filter((i) => side.states[i] !== 'silent' || (brackets && !SAYS.test(side.lines[i]!))).map((i) => side.signs[i]!).join('')

/** One place where a file is different: its lines of before and of now. */
interface Place {
  before: number[]
  after: number[]
}

function compareFile(pair: FilePair, other: boolean): Compared {
  const before = sideOf(pair.before, pair.previousPath ?? '')
  const after = sideOf(pair.after, pair.path ?? '')
  const steps = splitAtSteps(blockScript(before.signs, after.signs).map((o): Step => ({ kind: o.kind, a: o.a, b: o.b })), before, after)
  const places: Array<Place & { until: Step[] }> = []
  let open: Place | null = null
  for (const step of steps) {
    if (step.kind === 'same') {
      if (open) places.push({ ...open, until: [] })
      open = null
      places.at(-1)?.until.push(step)
      continue
    }
    open ??= { before: [], after: [] }
    if (step.kind === 'removed') open.before.push(step.a)
    else open.after.push(step.b)
  }
  if (open) places.push({ ...open, until: [] })
  const mark = (side: Side, lines: readonly number[], state: State) => {
    for (const i of lines) if (side.states[i] !== 'silent') side.states[i] = state
  }
  for (const p of places) {
    mark(before, p.before, 'changed')
    mark(after, p.after, 'changed')
  }
  const isFormat = (some: readonly (typeof places)[number][], brackets: boolean): boolean => {
    let old = ''
    let now = ''
    for (const p of some) {
      const until = p === some.at(-1) ? '' : textOf(before, p.until.map((s) => s.a), brackets)
      old += textOf(before, p.before, brackets) + until
      now += textOf(after, p.after, brackets) + until
    }
    return same(old, now)
  }
  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j <= Math.min(places.length, i + JOINED); j++) {
      const some = places.slice(i, j)
      if (!isFormat(some, false) && !isFormat(some, true)) continue
      for (const p of some) {
        mark(before, p.before, 'format')
        mark(after, p.after, 'format')
      }
      i = j - 1
      break
    }
  }
  const placesOf = (side: 'before' | 'after') => new Map(places.flatMap((p) => p[side].map((line) => [line, p] as const)))
  return { pair, other, before, after, steps, places: { before: placesOf('before'), after: placesOf('after') } }
}

// ── lines that went elsewhere ───────────────────────────────────────────────

/** Changed lines that follow each other, and their signs as one text. */
interface Run {
  file: Compared
  side: 'before' | 'after'
  lines: number[]
  text: string
  starts: number[]
}

function runsOf(file: Compared, name: 'before' | 'after'): Run[] {
  const side = file[name]
  const runs: Run[] = []
  let lines: number[] = []
  const close = () => {
    if (lines.length === 0) return
    const starts: number[] = []
    let text = ''
    for (const i of lines) {
      starts.push(text.length)
      text += side.signs[i]!
    }
    runs.push({ file, side: name, lines, text, starts })
    lines = []
  }
  side.states.forEach((state, i) => {
    if (state === 'changed') lines.push(i)
    else if (state !== 'silent') close()
  })
  close()
  return runs
}

/** How far two texts are the same from these places on. */
function commonSigns(a: string, from: number, b: string, to: number): number {
  let n = 0
  while (from + n < a.length && to + n < b.length && a.charCodeAt(from + n) === b.charCodeAt(to + n)) n++
  return n
}

/** Whether these lines belong together here as they do there; lines that were broken anew are not compared. */
const sameSteps = (a: Run, lines: readonly number[], b: Run, linesThere: readonly number[]): boolean =>
  lines.length !== linesThere.length || lines.every((line, k) => sameStep(a.file[a.side], lines[0]!, line, b.file[b.side], linesThere[0]!, linesThere[k]!))

/** Lines that stand at another place of the same file now. */
interface Move {
  file: Compared
  before: number[]
  after: number[]
}

/** Marks runs of lines that were taken out here and put in there; answers those lines of each side of a file, the files that exchanged lines with one of the feature's, and the moves within a file. */
function findMoves(files: readonly Compared[]): { touched: Map<Side, number[]>; partners: Set<Compared>; within: Move[] } {
  const places = new Map<string, Array<{ run: Run; line: number }>>()
  for (const run of files.flatMap((f) => runsOf(f, 'after'))) {
    run.starts.forEach((start, line) => {
      const key = run.text.slice(start, start + KEY_SIGNS)
      if (key.length < KEY_SIGNS) return
      const known = places.get(key)
      if (!known) places.set(key, [{ run, line }])
      else if (known.length < 50) known.push({ run, line })
    })
  }
  const touched = new Map<Side, number[]>()
  const partners = new Set<Compared>()
  const within: Move[] = []
  if (places.size === 0) return { touched, partners, within }
  const take = (run: Run, first: number, last: number) => {
    const side = run.file[run.side]
    const lines = run.lines.slice(first, last + 1)
    for (const i of lines) side.states[i] = 'moved'
    touched.set(side, [...(touched.get(side) ?? []), ...lines])
  }
  const isFree = (run: Run, line: number) => run.file[run.side].states[run.lines[line]!] === 'changed'
  /** The last line of a run that ends within `signs` of the start of `first`. */
  const lastWithin = (run: Run, first: number, signs: number): number => {
    let last = first - 1
    while (last + 1 < run.lines.length && (run.starts[last + 2] ?? run.text.length) - run.starts[first]! <= signs && isFree(run, last + 1)) last++
    return last
  }
  const signsUntil = (run: Run, first: number, last: number) => (run.starts[last + 1] ?? run.text.length) - run.starts[first]!
  /** The last line of `run` that ends within `common` signs where a line of the other run ends too, and the signs until there. */
  const lastOfBoth = (run: Run, first: number, there: Run, firstThere: number, common: number): { last: number; signs: number } => {
    let last = lastWithin(run, first, common)
    let other = lastWithin(there, firstThere, common)
    while (last >= first && other >= firstThere) {
      const [signs, signsThere] = [signsUntil(run, first, last), signsUntil(there, firstThere, other)]
      if (signs === signsThere) return { last, signs }
      if (signs > signsThere) last--
      else other--
    }
    return { last: first - 1, signs: 0 }
  }
  for (const run of files.flatMap((f) => runsOf(f, 'before'))) {
    for (let i = 0; i < run.lines.length; i++) {
      const start = run.starts[i]!
      let best: { at: { run: Run; line: number }; last: number; signs: number } | null = null
      for (const at of places.get(run.text.slice(start, start + KEY_SIGNS)) ?? []) {
        if (!isFree(at.run, at.line)) continue
        const { last, signs } = lastOfBoth(run, i, at.run, at.line, commonSigns(run.text, start, at.run.text, at.run.starts[at.line]!))
        if (signs >= MOVED_SIGNS && signs > (best?.signs ?? 0)) best = { at, last, signs }
      }
      if (!best) continue
      const there = lastWithin(best.at.run, best.at.line, best.signs)
      if (!sameSteps(run, run.lines.slice(i, best.last + 1), best.at.run, best.at.run.lines.slice(best.at.line, there + 1))) continue
      if (there >= best.at.line) take(best.at.run, best.at.line, there)
      take(run, i, best.last)
      if (there >= best.at.line && best.at.run.file === run.file) within.push({ file: run.file, before: run.lines.slice(i, best.last + 1), after: best.at.run.lines.slice(best.at.line, there + 1) })
      if (!run.file.other || !best.at.run.file.other) for (const file of [run.file, best.at.run.file]) partners.add(file)
      i = best.last
    }
  }
  return { touched, partners, within }
}

/**
 * Shows lines that moved past a line that changed. Of `if (taken) { refuse } save` and `if (free) { save } refuse` the
 * refusal only moved, but without it the first one reads as if it saved what is taken. A block that moved together with
 * the changed line in it, or into a function of its own, still only moved.
 */
function showMovesPast(moves: readonly Move[]): void {
  /** Whether the line next to these is one that reads otherwise now. */
  const isBesideChange = (file: Compared, name: 'before' | 'after', from: number, step: 1 | -1): 'altered' | 'changed' | null => {
    const { states } = file[name]
    let i = from + step
    while (states[i] === 'silent') i += step
    if (states[i] !== 'changed') return null
    const place = file.places[name].get(i)
    return place && place.before.some((l) => file.before.states[l] === 'changed') && place.after.some((l) => file.after.states[l] === 'changed') ? 'altered' : 'changed'
  }
  const isPast = ({ file, before, after }: Move): boolean =>
    ([-1, 1] as const).some((step) => {
      const [was, now] = [isBesideChange(file, 'before', before.at(step === 1 ? -1 : 0)!, step), isBesideChange(file, 'after', after.at(step === 1 ? -1 : 0)!, step)]
      return (was === 'altered' && now === null) || (now === 'altered' && was === null)
    })
  for (const { file, before, after } of moves.filter(isPast)) {
    for (const [side, lines] of [[file.before, before], [file.after, after]] as const) {
      // with the brackets among them and beside them
      let [first, last] = [lines[0]!, lines.at(-1)!]
      while (side.states[first - 1] === 'silent') first--
      while (side.states[last + 1] === 'silent') last++
      side.states.fill('changed', first, last + 1)
    }
  }
}

// ── what is left ────────────────────────────────────────────────────────────

function hunksOf(file: Compared): DifferenceHunk[] {
  const { before, after, steps, pair } = file
  const isLeft = (s: Step) => (s.kind === 'removed' ? before.states[s.a] === 'changed' : s.kind === 'added' && after.states[s.b] === 'changed')
  const left = steps.flatMap((s, i) => (isLeft(s) ? [i] : []))
  const hunks: DifferenceHunk[] = []
  let end = -1
  for (const at of left) {
    if (at <= end) continue
    let last = at
    for (const next of left) if (next > last && next - last <= 2 * CONTEXT) last = next
    const first = Math.max(end + 1, at - CONTEXT)
    end = Math.min(steps.length - 1, last + CONTEXT)
    const shown = steps.slice(first, end + 1)
    // of what only moved or is written differently, the lines of now are what stands around the change
    const kept = shown.filter((s) => s.kind !== 'removed' || isLeft(s))
    hunks.push({
      from: (pair.path === null ? shown[0]!.a : shown[0]!.b) + 1,
      lines: kept.map((s) => (s.kind === 'removed' ? `-${before.lines[s.a]!}` : `${isLeft(s) ? '+' : ' '}${after.lines[s.b]!}`)),
      numbers: kept.map((s) => [s.kind === 'added' ? null : s.a + 1, s.kind === 'removed' ? null : s.b + 1]),
    })
  }
  return hunks
}

const isLeftIn = (side: Side) => side.states.some((s) => s === 'changed')
/** Whether lines that are left could be at home in another file: only then the other files are worth reading. */
export const mayHaveMoved = (d: Pick<Differences, 'changed'>): boolean => d.changed.some((c) => c.hunks.some((h) => codeSigns(h.lines.filter((l) => l[0] !== ' ').map((l) => l.slice(1)).join('')).length >= MOVED_SIGNS))

/** What is compared of each line of a file; empty for one that says nothing. */
export function comparedLines(lines: readonly string[], path: string): string[] {
  const { signs, states } = sideOf(lines, path)
  return signs.map((s, i) => (states[i] === 'silent' ? '' : s))
}

/**
 * The signs of some lines in the order they stand, without the lines that say nothing in words of their own (comments,
 * imports): two pieces of a file with the same signs are only written differently, however their lines are broken. A line
 * of brackets alone keeps its signs here, since it may stand at the end of another line in the other piece. In a language
 * where the indentation says what belongs together, the lines stay apart and say how deep they stand.
 */
export function signsInOrder(lines: readonly string[], path: string): string {
  const { signs, states, depths } = sideOf(lines, path)
  const said = signs.map((s, i) => (states[i] !== 'silent' || !SAYS.test(s) ? s : null))
  if (depths === null) return said.filter((s) => s !== null).join('')
  // where the indentation says what belongs together, each line keeps how deep it stands below the first one
  const first = depths[said.findIndex((s) => s !== null && s !== '')] ?? 0
  return said.flatMap((s, i) => (s === null || s === '' ? [] : [`${depths[i]! - first}\u0001${s}`])).join('\n')
}

/** What the files of a feature say differently than before (see the file comment). */
export function differencesOf(files: readonly FilePair[], others: readonly FilePair[] = []): Differences {
  const { changed, lines, moved } = differencesWith(files, others)
  return { changed: changed.map((c) => c.difference), lines, moved }
}

/** The same with the pair that each difference is of, and those of `others` that lines went to or came from. */
export function differencesWith<P extends FilePair>(files: readonly P[], others: readonly P[] = []): Omit<Differences, 'changed'> & { changed: Array<{ pair: P; difference: Difference }>; used: P[] } {
  const compared = [...files.map((f) => compareFile(f, false)), ...others.map((f) => compareFile(f, true))]
  const { touched, partners, within } = findMoves(compared)
  for (const file of compared) {
    if (!file.other) continue
    // the rest of a file that is not the feature's is somebody else's
    for (const side of [file.before, file.after]) {
      const lines = touched.get(side) ?? []
      side.states.forEach((s, i) => {
        if (s === 'changed' && !lines.some((l) => Math.abs(l - i) <= NEAR)) side.states[i] = 'same'
      })
    }
  }
  const moved = compared.some((f) => !f.other && [f.before, f.after].some((side) => side.states.some((s) => s === 'moved' || s === 'format')))
  showMovesPast(within)
  const changed = compared.flatMap((file) => {
    if (!isLeftIn(file.before) && !isLeftIn(file.after)) return []
    const { path, previousPath } = file.pair
    const difference: Difference = { path: path ?? previousPath!, previousPath: path !== null && previousPath !== path ? previousPath : null, removed: path === null, hunks: hunksOf(file) }
    return [{ pair: file.pair as P, difference }]
  })
  return {
    changed,
    used: compared.flatMap((f) => (f.other && partners.has(f) ? [f.pair as P] : [])),
    lines: changed.reduce((n, { difference: c }) => n + c.hunks.reduce((m, h) => m + h.lines.filter((l) => l[0] !== ' ').length, 0), 0),
    moved,
  }
}
