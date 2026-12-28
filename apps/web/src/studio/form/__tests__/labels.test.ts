/** Every field, every choice and every form of the format has a word for people. */
import { describe, expect, test } from 'bun:test'
import { choicesOf, waysOf } from '../../../../../../packages/agent-spec/src/forms/ways'
import { jsonSchemaOf, type JsonSchema } from '../../../../../../packages/agent-spec/src/hints/json-schema'
import { PACKAGE_PARTS, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { choiceWord, fieldWord, isOfBases, wayWord } from '../labels'

setupI18n()
const { t } = i18n
/** Policies have a page of their own, and so has a note at its picture (../../notes): nobody fills in a form of their fields. */
const PARTS = (Object.keys(PACKAGE_PARTS) as PartName[]).filter((part) => part !== 'policies' && part !== 'notes')

/** Each place of the format: the names on the way to it, and which kind of group it stands in. */
interface Place {
  part: PartName
  path: StepPath
  kind: string | undefined
  schemas: JsonSchema[]
}
const places: Place[] = []
for (const part of PARTS) {
  const root = jsonSchemaOf(part)
  const seen = new Set<string>()
  const flat = (schema: JsonSchema): JsonSchema[] => (schema.$ref ? flat(root.$defs![schema.$ref.replace('#/$defs/', '')]!) : (schema.anyOf ?? schema.oneOf)?.flatMap(flat) ?? [schema])
  const walk = (schema: JsonSchema, path: StepPath, around: readonly JsonSchema[]) => {
    for (const one of flat(schema)) {
      // Steps stand in steps, and conditions in conditions
      const at = `${path.slice(-2).join('.')} ${JSON.stringify(Object.keys(one.properties ?? {}))}`
      if (around.includes(one) || seen.has(at)) continue
      if (one.properties || one.items || typeof one.additionalProperties === 'object') seen.add(at)
      const constant = one.properties?.kind?.const
      const kind = typeof constant === 'string' ? constant : undefined
      const next = [...around, one]
      for (const [name, inner] of Object.entries(one.properties ?? {})) {
        places.push({ part, path: [...path, name], kind, schemas: flat(inner) })
        walk(inner, [...path, name], next)
      }
      if (typeof one.additionalProperties === 'object') {
        places.push({ part, path: [...path, 'a-name'], kind: undefined, schemas: flat(one.additionalProperties) })
        walk(one.additionalProperties, [...path, 'a-name'], next)
      }
      if (one.items && typeof one.items === 'object') {
        places.push({ part, path: [...path, 0], kind: undefined, schemas: flat(one.items as JsonSchema) })
        walk(one.items as JsonSchema, [...path, 0], next)
      }
    }
  }
  walk(root, [], [])
}
const ofFormat = places.filter(({ path }) => path.at(-1) !== 'a-name' && typeof path.at(-1) === 'string')

describe('words for people', () => {
  test('every field has one', () => {
    expect(ofFormat.length).toBeGreaterThan(300)
    const missing = ofFormat.filter(({ part, path, kind }) => fieldWord(t, part, path, kind) === path.at(-1)).map(({ part, path }) => `${part} ${path.join('.')}`)
    expect(missing).toEqual([])
  })
  test('two fields of one group never have the same word', () => {
    const groups = new Map<string, Map<string, string>>()
    const twice: string[] = []
    for (const { part, path, kind } of ofFormat) {
      const group = `${part} ${path.slice(0, -1).join('.')} ${kind ?? ''}`
      const words = groups.get(group) ?? groups.set(group, new Map()).get(group)!
      const [word, name] = [fieldWord(t, part, path, kind), String(path.at(-1))]
      if (words.has(word) && words.get(word) !== name) twice.push(`${group}: ${words.get(word)} and ${name} are both "${word}"`)
      words.set(word, name)
    }
    expect(twice).toEqual([])
  })
  test('every choice has one, except for words that are the same in every language', () => {
    const raw = new Set<string>()
    for (const { part, path, schemas } of places) for (const value of choicesOf(schemas) ?? []) if (choiceWord(t, part, path, value) === String(value)) raw.add(`${String(path.at(-1))}: ${String(value)}`)
    expect([...raw].sort()).toMatchSnapshot()
  })
  test('every form that a place can have has one', () => {
    const missing = new Set<string>()
    for (const { part, path, schemas } of places) {
      // The picture shows them
      if (path.at(-1) === 'steps') continue
      const ids = waysOf(schemas).map(({ id }) => id)
      for (const id of ids) if (wayWord(t, ids, id, path) === id) missing.add(`${part} ${path.join('.')}: ${id} of ${ids.join(', ')}`)
      const words = ids.map((id) => wayWord(t, ids, id, path))
      if (new Set(words).size !== words.length) missing.add(`${part} ${path.join('.')}: ${words.join(', ')}`)
    }
    expect([...missing]).toEqual([])
  })
})

test('what came with the knowledge bases is offered only where they are switched on: `where` of a search, and not that of a table', () => {
  expect(isOfBases('reads', ['call', 'where'], { search: '${input.question}' })).toBe(true)
  expect(isOfBases('reads', ['call', 'where'], { table: 'shop.orders', columns: {} })).toBe(false)
  expect(isOfBases('reads', ['call', 'by'], { search: '${input.question}' })).toBe(false)
  expect(isOfBases('documents', ['fields'], undefined)).toBe(true)
  expect(isOfBases('objects', ['fields'], undefined)).toBe(false)
})
