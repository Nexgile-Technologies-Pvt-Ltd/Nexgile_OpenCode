/**
 * JSON as it is written, for somebody who looks at it (BLD-5): a number keeps all of its digits, a name that stands there twice is there twice, and a text that
 * ends too early shows its beginning. Whoever calculates with it takes `parseJson`.
 */
import type { JsonNode } from './types.ts'

export { isRawJson, parseJson, type RawJson, rawJson } from './digits.ts'
export type { JsonField, JsonNode } from './types.ts'

const NAME = /^[A-Za-z_$][\w$]*$/
/** `articles[2].total`. Empty: the whole value. */
export const sayPlace = (path: ReadonlyArray<string | number>): string =>
  path.map((one, at) => (typeof one === 'number' ? `[${one}]` : NAME.test(one) ? `${at === 0 ? '' : '.'}${one}` : `[${JSON.stringify(one)}]`)).join('')

/** Deeper than this, nobody reads a tree. */
const DEEPEST = 200
const SPACE = /[ \t\n\r]*/y
const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const WORD = /true|false|null/y

class NoJson extends Error {}
class Ended extends Error {}

class Reader {
  at = 0
  isWhole = true
  readonly text: string
  constructor(text: string) {
    this.text = text
  }

  /** What stands here, or null. */
  take(sort: RegExp): string | null {
    sort.lastIndex = this.at
    const found = sort.exec(this.text)?.[0] ?? null
    if (found !== null) this.at += found.length
    return found
  }
  sign(): string {
    this.take(SPACE)
    const sign = this.text[this.at]
    if (sign === undefined) throw new Ended()
    return sign
  }
  string(): string {
    const found = this.take(STRING)
    if (found !== null) return found
    // a text that is cut off in the middle has no second quote
    if (!/"(?:[^"\\\u0000-\u001f]|\\["\\/bfnrtu])*\\?$/.test(this.text.slice(this.at, this.at + 20_000)) && this.text.length - this.at < 20_000) throw new NoJson()
    throw new Ended()
  }

  value(depth: number): JsonNode {
    const sign = this.sign()
    if (depth > DEEPEST) throw new NoJson()
    if (sign === '{' || sign === '[') return this.many(sign, depth)
    if (sign === '"') return { kind: 'text', raw: this.string() }
    const word = this.take(WORD)
    if (word !== null) return { kind: word === 'null' ? 'null' : 'yes_no', raw: word }
    const number = this.take(NUMBER)
    if (number !== null) {
      // what follows could be more of its digits
      if (depth > 0 && this.text.length - this.at < 3 && /^(?:\.|[eE][+-]?)?$/.test(this.text.slice(this.at))) throw new Ended()
      return { kind: 'number', raw: number }
    }
    if (/^(?:-|t|tr|tru|f|fa|fal|fals|n|nu|nul)$/.test(this.text.slice(this.at))) throw new Ended()
    throw new NoJson()
  }

  private many(sign: '{' | '[', depth: number): JsonNode {
    const fields: Array<{ name: string; value: JsonNode }> = []
    const entries: JsonNode[] = []
    const last = sign === '{' ? '}' : ']'
    this.at++
    try {
      if (this.sign() === last) this.at++
      else {
        for (;;) {
          if (sign === '{') {
            if (this.sign() !== '"') throw new NoJson()
            const name = JSON.parse(this.string()) as string
            if (this.sign() !== ':') throw new NoJson()
            this.at++
            fields.push({ name, value: this.value(depth + 1) })
          } else entries.push(this.value(depth + 1))
          if (!this.isWhole) break
          const next = this.sign()
          this.at++
          if (next === last) break
          if (next !== ',') throw new NoJson()
        }
      }
    } catch (error) {
      if (!(error instanceof Ended)) throw error
      this.isWhole = false
    }
    const isCut = !this.isWhole
    return sign === '{' ? { kind: 'object', fields, isCut } : { kind: 'list', entries, isCut }
  }
}

/** Null: it is no JSON. `isWhole`: false when the text ends too early, and `root` has what was there until then. */
export function readJson(text: string): { root: JsonNode; isWhole: boolean } | null {
  const reader = new Reader(text)
  try {
    const root = reader.value(0)
    if (reader.isWhole) {
      reader.take(SPACE)
      if (reader.at < text.length) return null
    }
    return { root, isWhole: reader.isWhole }
  } catch (error) {
    if (error instanceof NoJson || error instanceof Ended) return null
    throw error
  }
}

/** One entry in each line, as a list. A last line that is cut off is left out. Null: one of the others is no JSON. */
export function readJsonLines(text: string): { root: JsonNode; isWhole: boolean } | null {
  const lines = text.split('\n')
  const isEnded = lines.at(-1)!.trim() === ''
  const entries: JsonNode[] = []
  for (const [at, line] of lines.entries()) {
    if (line.trim() === '') continue
    const read = readJson(line)
    if (read?.isWhole) entries.push(read.root)
    else if (at === lines.length - 1 && !isEnded) return { root: { kind: 'list', entries, isCut: true }, isWhole: false }
    else return null
  }
  return { root: { kind: 'list', entries, isCut: false }, isWhole: true }
}

const TOKEN = /"(?:[^"\\]|\\.)*"?|[{}[\],:]|[^\s{}[\],:"]+/g
/** The same JSON with each field and each entry in a line of its own, so that two versions can be compared line by line. What is written there stays letter by letter. */
export function readableJson(text: string): string {
  const out: string[] = []
  let depth = 0
  let before = ''
  const line = () => out.push('\n', '  '.repeat(depth))
  for (const [token] of text.matchAll(TOKEN)) {
    const isEnd = token === '}' || token === ']'
    const isBegun = before === '{' || before === '['
    if (isEnd) depth = Math.max(0, depth - 1)
    if (isEnd ? !isBegun : isBegun || before === ',') line()
    // several values one after the other, as in JSON lines
    else if (!isEnd && depth === 0 && before !== '' && before !== ':' && token !== ',' && token !== ':') out.push('\n')
    out.push(token, token === ':' ? ' ' : '')
    if (token === '{' || token === '[') depth++
    before = token
  }
  return out.join('')
}
