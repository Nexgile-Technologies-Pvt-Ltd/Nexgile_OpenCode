/**
 * The search `q` of the made-up Google Drive (BAS-3, #1982).
 *
 * - https://developers.google.com/workspace/drive/api/guides/ref-search-terms
 * - https://developers.google.com/workspace/drive/api/guides/search-files
 */
import { GoogleError } from './base.ts'

/** What a search may ask of one file. */
export interface Seen {
  name: string
  mime: string
  /** Name, description and text. */
  text: string
  changed: number
  made: number
  viewed: number | null
  trashed: boolean
  starred: boolean
  parents: readonly string[]
  owners: readonly string[]
  writers: readonly string[]
  readers: readonly string[]
  sharedWithMe: boolean
  properties: Record<string, string>
  appProperties: Record<string, string>
  visibility: 'anyoneCanFind' | 'anyoneWithLink' | 'domainCanFind' | 'domainWithLink' | 'limited'
  target: string | null
  targetMime: string | null
}
type Test = (file: Seen) => boolean
export interface Search {
  test: Test
  /** It asks for the text of files: such a search cannot be sorted. */
  fullText: boolean
}

export const wrong = (parameter: string, message = 'Invalid Value'): GoogleError => new GoogleError(400, 'invalid', message, { location: parameter, locationType: 'parameter' })
const plain = (text: string) => text.toLowerCase().normalize('NFC')
/** "The underscore in the document string is treated as a space" */
const wordsIn = (text: string): string[] => plain(text).match(/[\p{L}\p{N}]+/gu) ?? []

/** Whole words, or with double quotes one after another. */
function inText(text: string, asked: string): boolean {
  const words = wordsIn(text)
  const phrase = /^"(.*)"$/s.exec(asked.trim())
  const looked = wordsIn(phrase ? phrase[1]! : asked)
  if (looked.length === 0) return true
  return phrase ? words.some((_, i) => looked.every((word, j) => words[i + j] === word)) : looked.every(word => words.includes(word))
}
/** "Only performs prefix matching for a name term": the beginning of a word of the name. */
function inName(name: string, asked: string): boolean {
  const [text, looked] = [plain(name), plain(asked)]
  for (let at = text.indexOf(looked); at !== -1; at = text.indexOf(looked, at + 1)) if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!) || !/^[\p{L}\p{N}]/u.test(looked)) return true
  return looked === ''
}

type Token = { kind: 'text'; value: string } | { kind: 'word'; value: string }
function tokensOf(q: string): Token[] {
  const out: Token[] = []
  const pattern = /\s*(?:'((?:[^'\\]|\\.)*)'|(<=|>=|!=|[=<>(){}])|([A-Za-z][\w.]*)|(-?\d+))/gy
  while (pattern.lastIndex < q.trimEnd().length) {
    const found = pattern.exec(q)
    // A single quote that nobody escaped ends here
    if (!found) throw wrong('q')
    if (found[1] !== undefined) out.push({ kind: 'text', value: found[1].replace(/\\(.)/gs, '$1') })
    else out.push({ kind: 'word', value: (found[2] ?? found[3] ?? found[4])! })
  }
  return out
}

/** `me`: the address of whoever asks. `root`: the number of their own top folder. */
export function searchOf(q: string, me: string, root: string): Search {
  const tokens = tokensOf(q)
  let at = 0
  let fullText = false
  const next = (): Token => tokens[at++] ?? { kind: 'word', value: '' }
  const isWord = (value: string) => tokens[at]?.kind === 'word' && tokens[at]!.value.toLowerCase() === value
  const text = (): string => {
    const token = next()
    if (token.kind !== 'text') throw wrong('q')
    return token.value
  }
  const flag = (): boolean => {
    const token = next()
    if (!['true', 'false'].includes(token.value)) throw wrong('q')
    return token.value === 'true'
  }
  const compared = (operator: string, a: number, b: number): boolean => ({ '=': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b })[operator]!
  function moment(): number {
    const given = text()
    if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.test(given)) throw wrong('q')
    // "Default time zone is UTC"
    const value = Date.parse(/T.*(Z|[+-]\d\d:?\d\d)$/.test(given) || !given.includes('T') ? given : `${given}Z`)
    if (Number.isNaN(value)) throw wrong('q')
    return value
  }
  const one = (operator: string, ...allowed: string[]): string => {
    if (!allowed.includes(operator)) throw wrong('q')
    return operator
  }
  const BIG = ['=', '!=', '<', '<=', '>', '>=']

  function term(): Test {
    const first = next()
    if (first.kind === 'text') {
      // 'x' in parents
      if (next().value.toLowerCase() !== 'in') throw wrong('q')
      const value = plain(first.value)
      switch (next().value) {
        case 'parents': return file => file.parents.includes(first.value === 'root' ? root : first.value)
        case 'owners': return file => file.owners.includes(value === 'me' ? me : value)
        case 'writers': return file => file.writers.includes(value === 'me' ? me : value)
        case 'readers': return file => file.readers.includes(value === 'me' ? me : value)
        default: throw wrong('q')
      }
    }
    if (first.value === '(') {
      const inner = any()
      if (next().value !== ')') throw wrong('q')
      return inner
    }
    if (first.value.toLowerCase() === 'not') {
      const inner = term()
      return file => !inner(file)
    }
    // The documents write it without a value
    if (first.value === 'sharedWithMe' && (at === tokens.length || isWord('and') || isWord('or') || isWord(')'))) return file => file.sharedWithMe
    const operator = next().value.toLowerCase()
    switch (first.value) {
      case 'name': {
        const how = one(operator, 'contains', '=', '!=')
        const value = text()
        return how === 'contains' ? file => inName(file.name, value) : file => (plain(file.name) === plain(value)) === (how === '=')
      }
      case 'fullText': {
        one(operator, 'contains')
        fullText = true
        const value = text()
        return file => inText(file.text, value)
      }
      case 'mimeType': {
        const how = one(operator, 'contains', '=', '!=')
        const value = text()
        return how === 'contains' ? file => file.mime.startsWith(value) : file => (file.mime === value) === (how === '=')
      }
      case 'modifiedTime': case 'createdTime': case 'viewedByMeTime': {
        const how = one(operator, ...BIG)
        const value = moment()
        const field = ({ modifiedTime: 'changed', createdTime: 'made', viewedByMeTime: 'viewed' } as const)[first.value]
        return file => file[field] !== null && compared(how, file[field], value)
      }
      case 'trashed': case 'starred': case 'sharedWithMe': {
        const how = one(operator, '=', '!=')
        const value = flag()
        const field = first.value
        return file => (file[field] === value) === (how === '=')
      }
      case 'visibility': {
        const how = one(operator, '=', '!=')
        const value = text()
        if (!['anyoneCanFind', 'anyoneWithLink', 'domainCanFind', 'domainWithLink', 'limited'].includes(value)) throw wrong('q')
        return file => (file.visibility === value) === (how === '=')
      }
      case 'shortcutDetails.targetId': case 'shortcutDetails.targetMimeType': {
        const how = one(operator, '=', '!=')
        const value = text()
        return first.value.endsWith('Id') ? file => (file.target === value) === (how === '=') : file => (file.targetMime === value) === (how === '=')
      }
      case 'properties': case 'appProperties': {
        // properties has { key='department' and value='sales' }
        one(operator, 'has')
        const word = (value: string) => {
          if (next().value.toLowerCase() !== value) throw wrong('q')
        }
        word('{')
        word('key')
        word('=')
        const key = text()
        word('and')
        word('value')
        word('=')
        const value = text()
        word('}')
        const field = first.value
        return file => file[field][key] === value
      }
      default: throw wrong('q')
    }
  }
  /** "The Drive API evaluates and and or operators from left to right": neither binds more than the other. */
  function any(): Test {
    let left = term()
    while (isWord('and') || isWord('or')) {
      const both = next().value.toLowerCase() === 'and'
      const [before, right] = [left, term()]
      left = both ? file => before(file) && right(file) : file => before(file) || right(file)
    }
    return left
  }
  if (q.trim() === '') return { test: () => true, fullText }
  const test = any()
  if (at !== tokens.length) throw wrong('q')
  return { test, fullText }
}

const KEYS = ['createdTime', 'folder', 'modifiedByMeTime', 'modifiedTime', 'name', 'name_natural', 'quotaBytesUsed', 'recency', 'sharedWithMeTime', 'starred', 'viewedByMeTime'] as const
export type SortKey = (typeof KEYS)[number]
/** `folder,modifiedTime desc,name`. */
export function sortOf(orderBy: string | null, fullText: boolean): { key: SortKey; down: boolean }[] {
  if (!orderBy) return []
  if (fullText) throw new GoogleError(400, 'badRequest', 'Sorting is not supported for queries with fullText terms. Results are always in descending relevance order.')
  return orderBy.split(',').map(part => {
    const [, key, down] = /^\s*(\w+)(\s+desc)?\s*$/.exec(part) ?? []
    if (!KEYS.includes(key as SortKey)) throw wrong('orderBy')
    return { key: key as SortKey, down: down !== undefined }
  })
}
