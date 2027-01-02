import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Validator, type Schema } from '@cfworker/json-schema'
import { SCHEMA_PARTS, jsonSchemaFiles, oldFiles } from '../../../scripts/json-schema.ts'
import { PACKAGE_PARTS, readPart, type PartName } from '../index.ts'
import { bookRefund } from './examples.ts'
import { fixture, fixtureNames } from './fixtures.ts'

const folder = resolve(import.meta.dir, '../../../json-schema')
const validators = new Map(SCHEMA_PARTS.map((part) => [part, new Validator(JSON.parse(readFileSync(join(folder, `${part}.schema.json`), 'utf8')) as Schema, '2020-12', false)]))
const mistakes = (part: PartName, value: unknown) => validators.get(part)!.validate(value).errors.map(({ instanceLocation, error }) => `${instanceLocation} ${error}`)

/** Every file of every example package. */
const examples = fixtureNames.flatMap((name) =>
  SCHEMA_PARTS.flatMap((part) => {
    const content = fixture(name)[part]
    if (content === undefined) return []
    return PACKAGE_PARTS[part].after === undefined ? [{ name, part, at: `${name} ${part}`, value: content as unknown }] : Object.entries(content).map(([id, value]) => ({ name, part, at: `${name} ${part} ${id}`, value: value as unknown }))
  }),
)

/** Each place of a value in which an object stands. */
function* objectsIn(value: unknown, path: (string | number)[] = []): Generator<(string | number)[]> {
  if (typeof value !== 'object' || value === null) return
  if (!Array.isArray(value)) yield path
  for (const [key, item] of Object.entries(value)) yield* objectsIn(item, [...path, Array.isArray(value) ? Number(key) : key])
}
function changed(value: unknown, path: (string | number)[], change: (at: Record<string, unknown>) => void): unknown {
  const copy = structuredClone(value)
  change(path.reduce((at: unknown, key) => (at as Record<string | number, unknown>)[key], copy) as Record<string, unknown>)
  return copy
}

describe('the JSON Schema files', () => {
  test('are up to date', () => {
    expect(oldFiles(), 'run: cd packages/agent-spec && bun run docs').toEqual([])
    expect([...jsonSchemaFiles().keys()]).toContain('actions.schema.json')
  })

  test('take every file of the example packages', () => {
    expect(examples.length).toBeGreaterThan(30)
    for (const { part, at, value } of examples) expect(mistakes(part, value), at).toEqual([])
  })

  // An editor that marks a right file as wrong is worse than one that says nothing. So each value that JSON Schema refuses has to be
  // refused by the format as well. Here every field of every example is taken out, and a strange one is added in every place.
  // One test for each package, so that a longer example takes only its own time.
  test.each(fixtureNames)('never refuse what the format takes: %s', (name) => {
    let [refused, tried] = [0, 0]
    for (const { part, at, value } of examples.filter((one) => one.name === name)) {
      const { schema } = PACKAGE_PARTS[part]
      for (const path of objectsIn(value)) {
        const fields = Object.keys(path.reduce((inner: unknown, key) => (inner as Record<string | number, unknown>)[key], value) as object)
        const values = [changed(value, path, (inner) => { inner.strange = 1 }), ...fields.map((field) => changed(value, path, (inner) => { delete inner[field] }))]
        for (const other of values) {
          tried++
          if (mistakes(part, other).length === 0) continue
          refused++
          expect(readPart(schema, other).ok, `${at} ${path.join('.')}`).toBe(false)
        }
      }
    }
    expect(refused).toBeGreaterThan(tried / 3)
    // the largest example takes 20 s alone, and twice as long on a machine that runs other tests beside it
  }, 120_000)

  test('refuse an action without one of the fields that decide what it may do, and a field that nobody knows', () => {
    for (const field of ['effect', 'undo', 'key', 'key_sent_as', 'check', 'limit', 'approval', 'state', 'source', 'owner', 'valid']) {
      const { [field as 'effect']: _, ...rest } = bookRefund
      expect(mistakes('actions', rest).join('\n'), field).toContain(`"${field}"`)
    }
    expect(mistakes('actions', { ...bookRefund, efect: 'final' })).not.toEqual([])
    expect(mistakes('actions', { ...bookRefund, limit: { max: 'none' } })).not.toEqual([])
  })

  test('give an editor a sentence for each field of the first level', () => {
    for (const part of SCHEMA_PARTS) {
      const schema = JSON.parse(readFileSync(join(folder, `${part}.schema.json`), 'utf8')) as { properties?: Record<string, { description?: string; $ref?: string }>; $defs?: Record<string, { description?: string }> }
      for (const [name, field] of Object.entries(schema.properties ?? {})) expect(field.description ?? schema.$defs?.[field.$ref?.split('/').at(-1) ?? '']?.description, `${part}.${name}`).toBeString()
    }
  })
})
