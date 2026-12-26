/**
 * What is wrong in a JSON file that a person wrote by hand: the line of the first mistake with a word on the usual
 * ones, and the names that an object holds twice. `JSON.parse` decides whether a text is valid; it names no line, and
 * of two entries with one name it silently keeps the last.
 */

export type JsonMistake = 'comment' | 'comma_extra' | 'comma_missing' | 'colon_missing' | 'quotes_curly' | 'quotes_missing' | 'line_break' | 'end' | 'other'

export interface JsonTextProblem {
  /** Counted from 1. */
  line: number
  mistake: JsonMistake
  /** The sign that stands there, such as `}`; empty for letters and digits, which could be a password. */
  near: string
}

export interface JsonDuplicate {
  /** The names from the top of the file, such as `environments.staging.accounts.office`. */
  path: string
  /** The line of the later one, counted from 1. */
  line: number
}

class Stop extends Error {
  constructor(readonly at: number, readonly mistake: JsonMistake) { super(mistake) }
}

/** Deeper than any file of ours; past it the scan ends without a finding. */
const MAX_DEPTH = 200

/** Reads the text once. `problem` is null for valid JSON; `duplicates` holds what was read up to the mistake. */
export function scanJsonText(text: string): { problem: JsonTextProblem | null; duplicates: JsonDuplicate[] } {
  const duplicates: JsonDuplicate[] = []
  let at = 0
  const lineOf = (index: number): number => text.slice(0, index).split('\n').length

  const space = (): void => {
    while (at < text.length && ' \t\r\n'.includes(text[at]!)) at++
    if (text[at] === '/' && (text[at + 1] === '/' || text[at + 1] === '*')) throw new Stop(at, 'comment')
    if (text[at] === '#') throw new Stop(at, 'comment')
  }
  const stopHere = (mistake: JsonMistake): never => {
    if (at >= text.length) throw new Stop(at, 'end')
    if ('“”„‘’«»'.includes(text[at]!)) throw new Stop(at, 'quotes_curly')
    throw new Stop(at, mistake)
  }

  const string = (): string => {
    const start = at++
    while (at < text.length && text[at] !== '"') {
      if (text[at] === '\n') throw new Stop(start, 'line_break')
      at += text[at] === '\\' ? 2 : 1
    }
    if (at >= text.length) throw new Stop(text.length, 'end')
    at++
    try {
      return JSON.parse(text.slice(start, at)) as string
    } catch {
      throw new Stop(start, 'other')
    }
  }

  const value = (path: string, depth: number): void => {
    space()
    if (depth > MAX_DEPTH) throw new RangeError('too deep')
    const c = text[at]
    if (c === '"') { string(); return }
    if (c === '{') { members(path, depth, '}', () => {
      if (text[at] !== '"') stopHere('quotes_missing')
      const start = at
      const name = string()
      space()
      if (text[at] !== ':') stopHere('colon_missing')
      at++
      return { name, start }
    }); return }
    if (c === '[') { members(path, depth, ']', null); return }
    const word = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.+-])/.exec(text.slice(at, at + 400))
    if (!word) stopHere(/^[A-Za-z']/.test(text.slice(at, at + 1)) ? 'quotes_missing' : 'other')
    at += word![0].length
  }

  const members = (path: string, depth: number, end: '}' | ']', key: (() => { name: string; start: number }) | null): void => {
    at++
    const seen = new Set<string>()
    space()
    if (text[at] === end) { at++; return }
    for (let index = 0; ; index++) {
      space()
      if (text[at] === end || text[at] === ',') throw new Stop(at, 'comma_extra')
      let name = String(index)
      if (key) {
        const k = key()
        name = k.name
        if (seen.has(name)) duplicates.push({ path: path ? `${path}.${name}` : name, line: lineOf(k.start) })
        seen.add(name)
      }
      value(path ? `${path}.${name}` : name, depth + 1)
      space()
      if (text[at] === ',') { at++; continue }
      if (text[at] === end) { at++; return }
      stopHere(text[at] === '"' || text[at] === '{' || text[at] === '[' ? 'comma_missing' : 'other')
    }
  }

  try {
    value('', 0)
    space()
    if (at < text.length) stopHere('other')
    return { problem: null, duplicates }
  } catch (error) {
    if (!(error instanceof Stop)) return { problem: null, duplicates }
    const sign = [...text.slice(error.at, error.at + 2)][0] ?? ''
    const near = /[\s\p{L}\p{N}\p{C}]/u.test(sign) ? '' : sign
    return { problem: { line: lineOf(error.at), mistake: error.mistake, near }, duplicates }
  }
}

const WORDS: Record<JsonMistake, string> = {
  comment: 'A JSON file cannot hold a comment.',
  comma_extra: 'There is a comma too many before it.',
  comma_missing: 'A comma is missing before it.',
  colon_missing: 'A colon is missing between the name and its value.',
  quotes_curly: 'Use straight quotes ("), not typographic ones.',
  quotes_missing: 'Names and texts stand in double quotes (").',
  line_break: 'The closing quote is missing on this line.',
  end: 'The file ends too early: a bracket or a quote is not closed.',
  other: '',
}

/** For the person who wrote the file, such as `Line 9, at the sign }: There is a comma too many before it.` It repeats no word of the file. */
export function describeJsonProblem(problem: JsonTextProblem): string {
  const place = `Line ${problem.line}${problem.near ? `, at the sign ${problem.near}` : ''}`
  return WORDS[problem.mistake] ? `${place}: ${WORDS[problem.mistake]}` : `${place} cannot be read as JSON.`
}
