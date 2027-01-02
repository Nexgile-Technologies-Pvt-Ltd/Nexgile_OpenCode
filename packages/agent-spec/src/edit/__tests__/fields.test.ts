/** Every field of the format, set and taken away in a file that a person wrote: the file says it, and every other line is as it was. */
import { describe, expect, test } from 'bun:test'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import { lookAt, type PackageFiles } from '../../files/index.ts'
import { jsonSchemaOf, schemasAt, type JsonSchema } from '../../hints/json-schema.ts'
import { PACKAGE_PARTS, partOfPath, readPart, type Json, type PartName } from '../../schema/index.ts'
import { edit, type Command } from '../index.ts'
import { at, stepAround } from '../raw.ts'
import { after, difference, done, everything, refund, refused, REFUND, textIn, valueIn } from './helpers.ts'

type Path = (string | number)[]
const YAML = (files: PackageFiles) => [...files.keys()].filter((path) => !path.endsWith('.cedar'))

/** Every group of the format with its fields: a field is known by its name and by the names beside it. */
function fieldsOfFormat(part: PartName): Set<string> {
  const found = new Set<string>()
  const root = jsonSchemaOf(part)
  const seen = new Set<JsonSchema>()
  const walk = (schema: JsonSchema | undefined | boolean) => {
    if (typeof schema !== 'object' || seen.has(schema)) return
    seen.add(schema)
    if (schema.$ref !== undefined) walk(root.$defs?.[schema.$ref.replace('#/$defs/', '')])
    for (const [name, inner] of Object.entries(schema.properties ?? {})) {
      found.add(nameOf(schema, name))
      walk(inner)
    }
    for (const inner of [schema.additionalProperties, schema.items, ...(schema.prefixItems ?? []), ...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) walk(inner)
  }
  walk(root)
  return found
}
const nameOf = ({ properties = {} }: JsonSchema, name: string) => {
  const kind = [properties.kind?.const, properties.type?.const].find((one) => one !== undefined)
  return `${name}${kind === undefined ? '' : ` of ${String(kind)}`} beside ${Object.keys(properties).join(' ')}`
}
function placesIn(value: unknown, path: Path = []): Path[] {
  if (typeof value !== 'object' || value === null) return [path]
  return [...(path.length > 0 ? [path] : []), ...Object.entries(value).flatMap(([name, item]) => placesIn(item, [...path, Array.isArray(value) ? Number(name) : name]))]
}
/** Another value of the same form. What it says does not matter: a file may be half-written. */
function another(value: unknown): Json {
  if (typeof value === 'string') return value.includes('\n') ? `${value}And one more line.\n` : `${value} 2`
  if (typeof value === 'number') return value + 1
  if (typeof value === 'boolean') return !value
  if (value === null) return 'something'
  if (Array.isArray(value)) return [...(value as Json[]), 'one more']
  return { ...(value as { [name: string]: Json }), one_more: 'x' }
}
/** The lines before and after a part of a file, which nobody may touch. */
function around(files: PackageFiles, file: string, path: Path): { above: string[]; below: string[] } {
  const lines = textIn(files, file).split('\n')
  // The text of a skill is all that stands below its head
  if (path[0] === 'body') return { above: lines.slice(0, lines.indexOf('---', 1) + 1), below: [] }
  const part = lookAt(files, file)!.linesOf(path)!
  return { above: lines.slice(0, part.from - 1), below: lines.slice(part.to) }
}

describe('every field', () => {
  test('is set and taken away, and nothing else in the file is different', () => {
    const missing = new Set((Object.keys(PACKAGE_PARTS) as PartName[]).filter((part) => part !== 'policies').flatMap((part) => [...fieldsOfFormat(part)]))
    let count = 0
    for (const files of [everything, refund, good('service-answers'), good('client-by-name'), good('credit'), good('salaries'), good('countries'), good('claims'), good('complaints'), good('helpdesk'), good('lamp-help'), good('judges'), good('judged-desk'), good('severe-desk'), good('bills'), good('lending'), good('talks'), good('targets'), good('incoming-letters'), good('parts-offer'), good('supplier-portal'), good('data-delivery'), good('small-repair'), good('many-repositories'), good('letters'), good('offer'), good('price-check'), good('open-invoices'), good('opening-hours'), good('customs-news'), good('orders'), good('region'), good('sales'), good('knowledge'), good('servers'), good('tasks'), good('notes'), good('freight'), good('signed-contract'), good('contract-changes'), good('delays'), good('bulk-order'), good('parcels'), good('credit-check'), good('new-offer'), good('waiting-orders'), good('turnover'), good('one-customer'), good('customer-papers'), good('client-by-name')]) {
      for (const file of YAML(files)) {
        const { part } = partOfPath(file)!
        const value = valueIn(files, file)
        for (const path of placesIn(value)) {
          const name = path.at(-1)!
          if (typeof name === 'number') continue
          const schemas = schemasAt(part, value, path.slice(0, -1)).filter(({ properties }) => properties && Object.hasOwn(properties, name))
          const names = schemas.map((schema) => nameOf(schema, name))
          // Each field once is enough: it takes a while
          if (!names.some((one) => missing.has(one))) continue
          // The id of a thing and of a step goes along to who uses it: `things.test.ts` and `steps.test.ts`
          const isName = (name === 'id' && (path.length === 1 || String(stepAround(path)) === String(path.slice(0, -1)))) || (part === 'skills' && name === 'name')
          names.forEach((one) => missing.delete(one))
          if (isName) continue
          count++
          const next = another(at(value, path))
          const set = done(edit(files, { do: 'setField', file, path, value: next }))
          expect([file, path, at(valueIn(set.files, file), path)]).toEqual([file, path, next])
          const { above, below } = around(files, file, path)
          const lines = textIn(set.files, file).split('\n')
          expect([file, path, lines.slice(0, above.length), below.length === 0 ? [] : lines.slice(-below.length)]).toEqual([file, path, above, below])

          const gone = done(edit(files, { do: 'setField', file, path }))
          expect([file, path, at(valueIn(gone.files, file), path)]).toEqual([file, path, path[0] === 'body' ? '' : undefined])
          const back = done(edit(gone.files, { do: 'setField', file, path, value: at(value, path) as Json }))
          if (at(valueIn(gone.files, file), path.slice(0, -1)) !== undefined) expect([file, path, valueIn(back.files, file)]).toEqual([file, path, value])
        }
      }
    }
    expect([...missing]).toEqual([])
    expect(count).toBeGreaterThan(200)
  }, 240_000)

  test('of a step is found by the id of the step, wherever it stands', () => {
    const files = after(refund, { do: 'setField', file: REFUND, step: 'ask-finance', path: ['form', 0, 'help'], value: 'One sentence.' })
    expect(difference(textIn(refund, REFUND), textIn(files, REFUND))).toEqual([
      '-                    - { id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }',
      '+                    - { id: note, label: What happens now?, kind: text, help: One sentence., required: true, max_length: 1000 }',
    ])
  })
  test('that is not there yet is made with the groups around it, and taken away with them', () => {
    const set = done(edit(refund, { do: 'setField', file: REFUND, step: 'invoice', path: ['retry', 'attempts'], value: 3 }))
    expect(difference(textIn(refund, REFUND), textIn(set.files, REFUND))).toEqual(['+    retry: { attempts: 3 }'])
    expect(set.step).toEqual(['steps', 1])
    expect(textIn(after(set.files, { do: 'setField', file: REFUND, step: 'invoice', path: ['retry', 'attempts'] }), REFUND)).toBe(textIn(refund, REFUND))
    const rows = after(refund, { do: 'setField', file: REFUND, path: ['triggers', 1, 'limit', 'at_once'] })
    expect(valueIn(rows, REFUND).triggers).toEqual([{ id: 'by-hand', kind: 'manual' }, { id: 'from-mailbox', kind: 'api' }])
    // a group that the format needs stays, and so does a list that has nothing left
    expect(valueIn(after(refund, { do: 'setField', file: REFUND, path: ['case', 'keep'] }, { do: 'setField', file: REFUND, path: ['case', 'key'] }), REFUND).case).toEqual({})
    expect(valueIn(after(refund, { do: 'setField', file: 'agents/letter-reader.yaml', path: ['tools', 0] }), 'agents/letter-reader.yaml').tools).toEqual([])
    expect(valueIn(after(refund, { do: 'setField', file: 'agents/letter-reader.yaml', path: ['skills', 0] }), 'agents/letter-reader.yaml')).not.toHaveProperty('skills')
  })
  test('a new group has the word that it cannot be without and that nobody can choose, and goes when that word is all it has', () => {
    const [file, step] = ['workflows/late-delivery.yaml', 'days-late']
    const input = (files: ReturnType<typeof good>) => (valueIn(files, file) as { steps: Array<{ id: string; input?: unknown }> }).steps.find(({ id }) => id === step)!.input
    const without = after(good('deliveries'), { do: 'setField', file, step, path: ['input'] })
    expect(input(without)).toBeUndefined()
    const field = after(without, { do: 'setField', file, step, path: ['input', 'properties', 'paid'], value: { type: 'string' } })
    expect(input(field)).toEqual({ type: 'object', properties: { paid: { type: 'string' } } })
    expect(input(after(field, { do: 'setField', file, step, path: ['input', 'properties'] }))).toBeUndefined()
    const titled = after(without, { do: 'setField', file, step, path: ['input', 'title'], value: 'What it needs' })
    expect(input(titled)).toEqual({ type: 'object', title: 'What it needs' })
    expect(textIn(after(titled, { do: 'setField', file, step, path: ['input', 'title'] }), file)).toBe(textIn(without, file))
    // where a person has a choice, nothing is chosen for them
    expect(input(after(without, { do: 'setField', file, step, path: ['with', 'paid'], value: 'x' }))).toBeUndefined()
    expect(valueIn(after(without, { do: 'setField', file, step, path: ['on_failure', 'steps', 0, 'title'], value: 'x' }), file)).toMatchObject({ steps: expect.arrayContaining([expect.objectContaining({ id: step, on_failure: { steps: [{ title: 'x' }] } })]) })
  })
  test('taking away what is not there changes nothing', () => {
    for (const path of [['nothing'], ['nothing', 'here'], ['title', 'inside'], ['triggers', 7], ['triggers', 7, 'id'], ['steps', 0, 'retry', 'x']]) expect([path, [...done(edit(refund, { do: 'setField', file: REFUND, path })).change]]).toEqual([path, []])
    expect([...done(edit(refund, { do: 'setField', file: REFUND, path: ['title'], value: 'Refund a customer' })).change]).toEqual([])
  })
  test('an entry of a list: one more, another one, and none that leaves a gap', () => {
    const agent = 'agents/letter-reader.yaml'
    const set = (index: number, value?: string) => edit(refund, { do: 'setField', file: agent, path: ['tools', index], ...(value !== undefined && { value }) })
    expect(valueIn(done(set(1, 'rule:refund-allowed')).files, agent).tools).toEqual(['read:get-invoice', 'rule:refund-allowed'])
    expect(refused(set(3, 'rule:refund-allowed')).code).toBe('not_there')
    expect(refused(edit(refund, { do: 'setField', file: agent, path: ['tools', 'x'], value: 'y' })).code).toBe('not_there')
  })
})

test('ten changes later, a step still has what this version does not know', () => {
  const written = textIn(refund, REFUND).replace('    read: get-invoice\n', '    read: get-invoice\n    x-color: green      # of the marketing people\n    later: { from: v9, list: [1, "two", { three: 3 }] }\n')
  let files: PackageFiles = new Map(refund).set(REFUND, bytes(written))
  const step = 'invoice'
  const set = (path: Path, value?: Json): Command => ({ do: 'setField', file: REFUND, step: 'look', path, ...(value !== undefined && { value }) })
  files = after(files,
    { do: 'renameStep', workflow: 'refund', step, to: 'look' }, set(['title'], 'Look at it'), set(['with', 'more'], 1), set(['with', 'more']), set(['retry', 'attempts'], 2), set(['retry', 'wait'], '1s'),
    { do: 'moveStep', workflow: 'refund', step: 'look', where: { before: 'read-letter' } }, set(['when'], 'true'), set(['timeout'], '9m'), set(['when']),
    { do: 'moveStep', workflow: 'refund', step: 'look', where: { after: 'read-letter' } })
  expect(textIn(files, REFUND)).toContain('    x-color: green      # of the marketing people\n    later: { from: v9, list: [1, "two", { three: 3 }] }\n')
  expect((valueIn(files, REFUND).steps as unknown[])[1]).toMatchObject({ id: 'look', title: 'Look at it', 'x-color': 'green', later: { from: 'v9', list: [1, 'two', { three: 3 }] }, retry: { attempts: 2, wait: '1s' }, timeout: '9m' })
})

describe('whole files', () => {
  test('the text of a policy', () => {
    const file = 'policies/refund.cedar'
    const next = `${textIn(refund, file)}\nforbid (principal, action, resource) when { false };\n`
    expect(textIn(after(refund, { do: 'setField', file, path: [], value: next }), file)).toBe(next)
    expect(refused(edit(refund, { do: 'setField', file: 'policies/other.cedar', path: [], value: next })).code).toBe('not_there')
  })
  test('the connections and the models are made with their first field, and a file with a wrong name never', () => {
    const files = new Map(refund)
    files.delete('connections.yaml')
    expect(textIn(after(files, { do: 'setField', file: 'connections.yaml', path: ['connections', 'shop', 'kind'], value: 'http' }), 'connections.yaml')).toBe('connections:\n  shop: { kind: http }\n')
    expect(refused(edit(refund, { do: 'setField', file: 'other.yaml', path: ['a'], value: 1 })).code).toBe('not_there')
    expect(refused(edit(refund, { do: 'setField', file: 'agents/nobody.yaml', path: ['title'], value: 'A' })).code).toBe('not_there')
  })
  test('line ends and the mark at the beginning stay', () => {
    const windows = `\uFEFF${textIn(refund, REFUND).replaceAll('\n', '\r\n')}`
    const files = new Map(refund).set(REFUND, bytes(windows))
    const set = done(edit(files, { do: 'setField', file: REFUND, step: 'invoice', path: ['title'], value: 'Look' }))
    const now = new TextDecoder('utf-8', { ignoreBOM: true }).decode(set.files.get(REFUND))
    expect(now).toBe(windows.replace('Look at the invoice', 'Look'))
    expect(set.change.get(REFUND)).toEqual({ before: windows, after: now })
  })
  test('a file of 1 MB takes no more, and one that cannot be written says so', () => {
    const file = 'policies/refund.cedar'
    expect(refused(edit(refund, { do: 'setField', file, path: [], value: 'x'.repeat(1024 * 1024 + 1) })).code).toBe('too_large')
    const odd = new Map(refund).set('models.yaml', bytes('? models\n: main: { description: A }\n'))
    expect(refused(edit(odd, { do: 'setField', file: 'models.yaml', path: ['models', 'main', 'description'], value: 'B' }))).toMatchObject({ code: 'by_hand', message: expect.stringContaining('Change it as text.') })
  })
  test('a complete value is right for the format afterwards', () => {
    const files = after(refund, { do: 'setField', file: 'ontology/actions/book-refund.yaml', path: ['approval'], value: { when: 'always', by: 'role:finance-lead', deadline: '2d', stand_in: 'role:finance-head' } })
    expect(readPart(PACKAGE_PARTS.actions.schema, valueIn(files, 'ontology/actions/book-refund.yaml')).ok).toBe(true)
  })
})

test('a new text of a skill ends with a line break, and one that nobody changed stays as it is', () => {
  const file = 'skills/refund-letters/SKILL.md'
  const now = (files: PackageFiles, field: string, value: string) => textIn(after(files, { do: 'setField', file, path: [field], value }), file)
  for (const said of ['Be kind.', 'Be kind.\n']) expect(now(refund, 'body', said)).toEndWith('\n---\n\nBe kind.\n')
  const open = textIn(refund, file).trimEnd()
  expect(now(new Map(refund).set(file, bytes(open)), 'description', 'Another one.')).toEndWith(open.slice(-40))
})
