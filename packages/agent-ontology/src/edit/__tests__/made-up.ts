/** The made-up company of a customer in three sources, as texts of a map and as files of a package, with rows for its objects (GRF-2). */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { bytesOfDraft, type PackageFiles, valueOfFile } from '@nexgile/agent-spec/files'
import { keyMaker, type KeyReading } from '@nexgile/agent-spec/key-rules'
import { filePath, partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import type { FileKind } from '../../kinds.ts'
import { type Content, groupOf, keyOf, leaderOf, type MapText, type MapTexts, partsOf, textOf } from '../types.ts'
import { keyNamesOf, ruleOf } from '../parts.ts'
import { fieldsOfNumber } from '../uses.ts'

const PARTS: Readonly<Record<FileKind, PartName>> = { object: 'objects', link: 'links', thing: 'things', word: 'words', number: 'numbers', example: 'examples', read: 'reads', rule: 'rules', action: 'actions', match: 'matches' }
const KIND = Object.fromEntries(Object.entries(PARTS).map(([kind, part]) => [part, kind])) as Partial<Record<PartName, FileKind>>
const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/one-customer')
const filesIn = (folder: string): string[] => readdirSync(folder).flatMap((name) => { const path = join(folder, name); return statSync(path).isDirectory() ? filesIn(path) : [path] })
const FILES: PackageFiles = new Map(filesIn(FOLDER).map((path) => [relative(FOLDER, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
export const AROUND = { state: 'draft', source: { kind: 'person', ref: 'Made up' }, owner: 'role:sales-head', valid: { from: '2026-12-01', until: null } }

export const text = (kind: FileKind, id: string, content: Content, more: Partial<MapText> = {}): MapText => ({ kind, id, content: { id, ...content }, area: null, sources: [], ...more })
export const mapOf = (...texts: MapText[]): MapTexts => new Map(texts.map((one) => [keyOf(one), one]))

export const COMPANY: MapTexts = mapOf(...[...FILES].flatMap(([path, bytes]) => {
  const at = partOfPath(path)
  const kind = at && KIND[at.part]
  if (!kind || at.id === undefined) return []
  const { state: _state, source: _source, approved: _approved, ...content } = valueOfFile(path, bytes) as Record<string, unknown>
  const connection = textOf(groupOf(content.questions).connection)
  return [text(kind, at.id, content, { sources: connection ? [`database ${connection}`] : [] })]
}))

const CUSTOMER = COMPANY.get('thing/customer')!
const { support: SUPPORT, ...WITHOUT } = CUSTOMER.content.in as Record<string, Content>
/** The same company before somebody has seen that a client of the support is a customer: two things, each with its numbers. */
export const TWO_THINGS: MapTexts = new Map([...COMPANY, ['thing/customer', { ...CUSTOMER, content: { ...CUSTOMER.content, in: WITHOUT } }], ...mapOf(
  text('thing', 'client', { title: 'Client', in: { support: { ...SUPPORT, fields: { mood: 'happy', label: 'name' } } } }),
  text('number', 'moods', { title: 'Moods', thing: 'client', formula: 'count_different(mood)', where: 'country == "DE"' }),
  text('number', 'names', { title: 'Names', thing: 'client', formula: 'count_different(label)' }),
  text('number', 'customers', { title: 'Customers', thing: 'customer', formula: 'count()' }),
  text('number', 'customer-names', { title: 'Names of customers', thing: 'customer', formula: 'count_different(name)', where: 'country != "FR"' }),
  text('word', 'client', { title: 'Client', description: 'Whoever asks the support.', stands_for: { thing: 'client' } }),
  text('link', 'same-as', { title: 'the same?', from: { thing: 'client' }, to: { thing: 'customer' }, many: 'none' }),
)])

/** The files of a package that has this map and nothing that uses it. */
export function packageOf(map: MapTexts): PackageFiles {
  const files = new Map([...FILES].filter(([path]) => path === filePath('manifest') || path === filePath('connections')))
  for (const { kind, id, content } of map.values()) {
    // no package has a match of two lists
    if (kind === 'match') continue
    const path = filePath(PARTS[kind], id); files.set(path, bytesOfDraft(path, { ...AROUND, ...content })) }
  return files
}

/** The same seed gives the same numbers. */
export function chance(seed: number) {
  let state = seed
  const next = (below: number): number => { state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0; return Math.floor((state / 2 ** 32) * below) }
  return { next, one: <T>(list: readonly T[]): T => list[next(list.length)]!, is: (share: number): boolean => next(1000) < share * 1000, some: <T>(list: readonly T[]): T[] => list.filter(() => next(2) === 0) }
}

const COMMON = ['1', '4711', '4712', '815', '23', '99', '100', '7'] as const
/** Rows of each object of the company. The customers are in three sources, and not all of them in each. */
const ROWS: Readonly<Record<string, (key: string, at: number) => Record<string, unknown>>> = {
  account: (key, at) => ({ account_no: `C-${key.padStart(6, '0')}`, account_name: `CRM ${key}`, country: at % 2 ? 'DE' : 'AT', key_account: at % 3 === 0, account_manager: `M${at}` }),
  kna1: (key, at) => ({ kunnr: key.padStart(10, '0'), name: `ERP ${key}`, country: at % 3 ? 'DE' : 'CH', credit_limit: `${at * 1000}.00`, delivering_plant: 1000 + at, account_manager: `V${at}` }),
  client: (key, at) => ({ ref: `c ${key}`, name: `Client ${key}`, country: at % 2 ? 'DE' : 'FR', happy: at % 5 }),
}
export const rowsOf = (object: string): Record<string, unknown>[] => { const make = ROWS[object]; return make ? COMMON.flatMap((key, at) => ((at + object.length) % 4 === 0 ? [] : [make(key, at)])) : [] }

/**
 * What a number gets: for each row that counts, the values of its fields. Two numbers with the same ones come out the same, whatever they do with them. It is written apart
 * from the code it tests: the leading part says which ones there are, and a value is the one of the part that counts, or of all that have it.
 */
export function inputsOf(map: MapTexts, number: MapText): string {
  const fields = fieldsOfNumber(number) ?? []
  const object = textOf(number.content.object)
  if (object !== '') return JSON.stringify(rowsOf(object).map((row) => JSON.stringify(fields.map((field) => [JSON.stringify(row[field] ?? null)]))).sort())
  const thing = map.get(`thing/${textOf(number.content.thing)}`)!.content
  const parts = partsOf(thing).map(([name, part]) => {
    const make = keyMaker(ruleOf(part) as KeyReading)
    const names = groupOf(part.fields)
    const rows = new Map(rowsOf(textOf(part.object)).map((row) => [keyNamesOf(part).map((field) => make(String(row[field]))).join('-'), row]))
    const has = (field: string): string | null => {
      const own = Object.hasOwn(names, field) ? textOf(names[field]) : field
      if (!Object.hasOwn(names, field) && Object.values(names).includes(own)) return null
      return Object.hasOwn(groupOf(map.get(`object/${textOf(part.object)}`)?.content.fields), own) ? own : null
    }
    return { name, rows, has }
  })
  const leader = parts.find(({ name }) => name === leaderOf(thing))!
  const values = (key: string, field: string): unknown[] => {
    const having = parts.filter((part) => part.has(field) !== null)
    const decided = having.filter(({ name }) => name === groupOf(thing.leads)[field])
    return (decided.length > 0 ? decided : having).map((part) => part.rows.get(key)?.[part.has(field)!] ?? null)
  }
  return JSON.stringify([...leader.rows.keys()].map((key) => JSON.stringify(fields.map((field) => values(key, field).map((one) => JSON.stringify(one)).sort()))).sort())
}
