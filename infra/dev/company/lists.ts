/** Reads a list that people write by hand, and says in one sentence what is wrong, with the file and the line. */
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml'

export class WrongList extends Error {}
/** What a field holds, said as it stands in the sentence: `a text`. */
export type Is = readonly [says: string, is: (value: unknown) => boolean]
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
export const A_TEXT: Is = ['a text', isText]
export const TRUE: Is = ['true, or not there', (value) => value === true]
export const oneOf = (...words: string[]): Is => [`one of ${words.join(', ')}`, (value) => typeof value === 'string' && words.includes(value)]
export const someOf = (...words: string[]): Is => [`a list of ${words.join(', ')}`, (value) => Array.isArray(value) && value.every((one) => words.includes(one as string)) && new Set(value).size === value.length]
export const TEXTS_BY_NAME: Is = ['a text by the name of each trap', (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).length > 0 && Object.values(value).every(isText)]
export const A_TEXT_OR_NULL: Is = ['a statement, or null where nothing can be counted', (value) => value === null || isText(value)]

const MOST_BYTES = 1_000_000
/** `name?` may be missing. The value of the first field is a name: it stands once in the list, or once for each value of `within`. */
export function readList<T>(file: string, fields: Readonly<Record<string, Is>>, folder = import.meta.dir, within?: string): T[] {
  const path = join(folder, file)
  if (statSync(path).size > MOST_BYTES) throw new WrongList(`${file} is longer than one million bytes. A list for people is shorter`)
  const lines = new LineCounter()
  const document = parseDocument(readFileSync(path, 'utf8'), { lineCounter: lines })
  const no = (at: number | undefined, says: string): never => { throw new WrongList(`${file}, line ${lines.linePos(at ?? 0).line}: ${says}`) }
  const [broken] = document.errors
  if (broken) no(broken.pos[0], `this is no YAML. ${broken.message.split('\n')[0]!.replace(/ at line \d+.*$/, '')}`)
  if (!isSeq(document.contents)) return no(0, 'the file is a list, and each entry begins with “- ”')
  const known = Object.keys(fields).map((name) => name.replace('?', ''))
  const seen = new Set<string>()
  return document.contents.items.map((item) => {
    const at = (item as { range?: [number, number, number] }).range?.[0]
    if (!isMap(item)) return no(at, `an entry has fields: ${known.join(', ')}`)
    for (const { key } of item.items) if (!isScalar(key) || !known.includes(String(key.value))) no(key.range?.[0], `there is no field “${String(key)}”. There are ${known.join(', ')}`)
    // an entry that points at another one is refused, so that a small file never becomes an endless one
    const entry = (() => { try { return item.toJS(document, { maxAliasCount: 0 }) as Record<string, unknown> } catch { return no(at, 'an entry says itself what it holds, and does not point at another one') } })()
    for (const [name, [says, is]] of Object.entries(fields)) {
      const field = name.replace('?', '')
      if (!(field in entry)) { if (!name.endsWith('?')) no(at, `the field “${field}” is missing. It is ${says}`) } else if (!is(entry[field])) no((item.get(field, true) as { range?: [number] } | undefined)?.range?.[0] ?? at, `“${field}” has to be ${says}`)
    }
    const name = String(entry[known[0]!])
    const place = JSON.stringify([within === undefined ? null : entry[within], name])
    if (seen.has(place)) no(at, `“${name}” stands here a second time`)
    seen.add(place)
    return entry as T
  })
}
