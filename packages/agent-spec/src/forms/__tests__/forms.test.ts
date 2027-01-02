/** What a form shows, for every field that the format has, and whether the file takes what a person can fill in there. */
import { describe, expect, test } from 'bun:test'
import { isDeepStrictEqual } from 'node:util'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import { referencesOf } from '../../changes/references.ts'
import { edit } from '../../edit/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { valueOfFile } from '../../files/index.ts'
import { randomFrom, randomValue } from '../../files/__tests__/random.ts'
import { jsonSchemaOf, type JsonSchema } from '../../hints/json-schema.ts'
import { PACKAGE_PARTS, partOfPath, readPart, type Json, type PartName, type StepPath } from '../../schema/index.ts'
import { formAt, isComplete, isSettled, isWord, namedAt, newEntry, referencesFor, textOfValue, valueInWay, valueOfText, waysOfEntry, type FormField, type Input, type Named } from '../index.ts'

const EXAMPLES = (['refund', 'everything', 'countries', 'credit', 'claims', 'complaints', 'judges', 'judged-desk', 'severe-desk', 'bills', 'lending', 'talks', 'incoming-letters', 'parts-offer', 'supplier-portal', 'data-delivery', 'small-repair', 'many-repositories', 'letters', 'offer', 'open-invoices', 'price-check', 'opening-hours', 'customs-news', 'orders', 'bulk-order', 'region', 'sales', 'knowledge', 'servers', 'tasks', 'notes', 'freight', 'parcels', 'helpdesk', 'signed-contract', 'contract-changes', 'credit-check', 'new-offer', 'delays', 'waiting-orders', 'lamp-help', 'salaries', 'one-customer', 'client-by-name'] as const).map(good)
const refund = EXAMPLES[0]!
const FLOW = 'workflows/refund.yaml'
const ACTION = 'ontology/actions/book-refund.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'

const inside = ({ input }: FormField): FormField[] => (input.kind === 'group' || input.kind === 'named' ? input.fields : input.kind === 'list' ? input.items : [])
/** A field and all in it. */
const all = (field: FormField): FormField[] => [field, ...inside(field).flatMap(all)]
const form = (files: PackageFiles, file: string, path: StepPath = []) => {
  const found = formAt(files, file, path)
  if (!found) throw new Error(`There is no form for ${file}.`)
  return found
}
/** The whole form of a file, with the forms of its steps, which the picture shows one by one. */
function whole(files: PackageFiles, file: string, path: StepPath = []): FormField[] {
  const fields = all(form(files, file, path))
  return [...fields, ...fields.flatMap(({ input, value, path: at }) => (input.kind === 'steps' && Array.isArray(value) ? value.flatMap((_, index) => whole(files, file, [...at, index])) : []))]
}
const fieldAt = (files: PackageFiles, file: string, path: StepPath): FormField => {
  const found = whole(files, file).find((one) => one.path.join('/') === path.join('/'))
  if (!found) throw new Error(`There is no field ${path.join('/')} in ${file}.`)
  return found
}
/** Every group of the format with its fields, as `retry: attempts wait errors`. */
function fieldsOf(schemas: Iterable<JsonSchema>, root: JsonSchema): Set<string> {
  const [found, seen] = [new Set<string>(), new Set<JsonSchema>()]
  const walk = (schema: JsonSchema | boolean | undefined) => {
    if (typeof schema !== 'object' || seen.has(schema)) return
    seen.add(schema)
    if (schema.$ref) walk(root.$defs?.[schema.$ref.replace('#/$defs/', '')])
    const names = Object.keys(schema.properties ?? {})
    for (const [name, inner] of Object.entries(schema.properties ?? {})) {
      found.add(`${name} beside ${names.join(' ')}${kindOf(schema)}`)
      walk(inner)
    }
    for (const inner of [schema.additionalProperties, schema.items, ...(schema.prefixItems ?? []), ...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) walk(inner)
  }
  for (const one of schemas) walk(one)
  return found
}
const kindOf = ({ properties = {} }: JsonSchema) => `, ${String(properties.kind?.const ?? properties.type?.const ?? '')}`

const PARTS = (Object.keys(PACKAGE_PARTS) as PartName[]).filter((part) => part !== 'policies')

/** What a person fills in: another value of what the form offers. */
/** A fixed word of a search of the web, which has its own form and is no text of several lines. The check of the format says so for each other text (web.ts). */
const OF_THE_WEB: Readonly<Record<string, string>> = { since: 'week', until: '2027-03-31', country: 'DE', language: 'de' }
/** From where on a pair of a match is sure, and from where on somebody looks. Whoever writes something else hears which shares are possible. */
const SHARES: Readonly<Record<string, string>> = { sure: '0.95', look: '0.5' }
/** Who must not decide, by their email address: another text says nothing about anybody. */
const SOMEBODY = 'mia@acme.test'
function filled({ input, value, name, path }: FormField): Json | undefined {
  if (path.at(-2) === 'never_by') return SOMEBODY
  // a place is known for a day or longer, and a fixed text is none
  if (path.at(-2) === 'as_before' && name === 'within') return '3d'
  if (path.at(-3) === 'as_before') return path.at(-2) === 'to' ? '${input.iban}' : '${input.supplierId}'
  if (input.kind === 'text' && input.form === 'lines' && typeof name === 'string' && name in OF_THE_WEB) return OF_THE_WEB[name]
  if (input.kind === 'text' && typeof name === 'string' && name in SHARES) return SHARES[name]
  // a day that somebody writes down, and a place whose public holidays are known
  if (name === 'holds_on') return '2026-12-28'
  if (path.at(-2) === 'working_days' && name === 'holidays') return 'de-be'
  switch (input.kind) {
    case 'choice': return input.options.find((one) => one !== value) ?? input.options[0]
    case 'number': return input.least ?? input.most ?? 7
    case 'yesNo': return value !== true
    case 'name': return input.names.find((one) => one.name !== value)?.name
    case 'text': return {
      line: 'Something else'.slice(0, input.most), lines: 'Some words.\nAnd a second line.', expression: 'true', duration: '3h', days: '3d', amount: '12.50', currency: 'USD', date: '2028-02-29', moment: '2028-02-29T10:00:00Z', role: 'role:somebody',
      owner: 'person:mia', time_zone: 'Asia/Tokyo', schedule: '5 4 * * 1', time_or_duration: '05:45', id: 'another-id', field_name: 'other_name', code: undefined, xml: '<Another><No>${input.no}</No></Another>',
    }[input.form]
    default: return undefined
    // how many of those who are asked have to say yes: a word or a number
    case 'any': return name === 'enough' ? 'all' : name === 'zeros' ? 'none' : typeof name === 'string' ? 'a fixed text' : undefined
  }
}

/** What only two fields together make wrong, such as a value and its shape, or a query that is no query: the check says it when both are there. */
const BETWEEN = /^The input has no field "|is the field for .* already\.$|, and a currency has three capital letters, such as EUR\.|leads, and the others find it\. Write "match" into the other part\.$|^Here has to be a (?:whole number|list), not a text\.$|^The Runtime writes the .* of the person into this field, and that is no |holds several values in one row|Say which rows .* Here are both|is larger than the largest|longer than the deadline|"GET" sends no body|Write either "more"|begins with "select"|for_person|Only a read of documents|Only a list with a "limit"|There is no "another-id" in "things"|Only a connection of the kind "(?:app|knowledge)"|the same one on both sides|every answer would be good|What is sent is XML|The field is compared with one thing|^This is only for "push"|^The key has only capital letters by then|^The table is looked up last, and the rest of the rule never leaves|^The two objects of a link are compared as they are|stands only beside "things"|stands in "same" too/

describe('every field of the format', () => {
  const shown = new Map(EXAMPLES.map((files) => [files, [...files.keys()].filter((file) => !file.endsWith('.cedar')).map((file) => ({ file, fields: whole(files, file) }))]))

  test('is in the form of some example', () => {
    const missing = new Set(PARTS.flatMap((part) => [...fieldsOf([jsonSchemaOf(part)], jsonSchemaOf(part))]))
    for (const forms of shown.values()) for (const { fields } of forms) for (const field of fields) {
      if (field.input.kind !== 'group') continue
      const known = field.input.fields.filter(({ isUnknown }) => !isUnknown)
      const kind = known.find(({ name, input }) => (name === 'kind' || name === 'type') && input.kind === 'choice' && input.options.length === 1)
      for (const { name } of known) missing.delete(`${String(name)} beside ${known.map((one) => one.name).join(' ')}, ${kind?.input.kind === 'choice' ? String(kind.input.options[0]) : ''}`)
    }
    expect([...missing]).toEqual([])
  })
  test('says what it means, and none is a mystery', () => {
    const [silent, open] = [new Set<string>(), new Set<string>()]
    for (const forms of shown.values()) for (const { file, fields } of forms) for (const { name, about, input, isUnknown, path } of fields) {
      const holder = fields.find((one) => one.path.join('/') === path.slice(0, -1).join('/'))
      if (typeof name === 'number' || holder?.input.kind === 'named' || isUnknown || path.length === 0) continue
      const isMark = input.kind === 'choice' && input.options.length === 1
      if (about === undefined && !isMark) silent.add(String(name))
      if (input.kind === 'any') open.add(`${partOfPath(file)!.part} ${path.map((one) => (typeof one === 'number' ? '*' : one)).join('.')}`)
    }
    // These say it with their name, or hold what the package itself describes
    expect([...silent].sort()).toMatchSnapshot('without a sentence')
    expect([...open].sort()).toMatchSnapshot('any value')
  })
  /** Each place once, with what a person fills in there. */
  const toFill = new Map<string, { files: PackageFiles; file: string; part: PartName; path: StepPath; value: Json }>()
  for (const [files, forms] of shown) for (const { file, fields } of forms) for (const field of fields) {
    const { part } = partOfPath(file)!
    const { path, name } = field
    const value = filled(field)
    const what = `${part} ${path.filter((one) => typeof one === 'string').slice(-3).join('.')} ${field.input.kind}`
    // The id of a file and of a step goes along to who uses it, and `edit` has its own tests for that
    if (value === undefined || field.isUnknown || field.isIdle || toFill.has(what) || name === 'id' || (part === 'skills' && name === 'name')) continue
    toFill.set(what, { files, file, part, path, value })
  }
  const filledParts = PARTS.filter((part) => [...toFill.values()].some((one) => one.part === part))
  test('there are many that a person can fill in, in nearly every part', () => expect([toFill.size > 250, filledParts.length > 20]).toEqual([true, true]))

  // one test for each part, because all of them together take half a minute
  test.each(filledParts)('%s: takes what a person can fill in, the file says it, and the format finds nothing wrong at this place', (only) => {
    const wrong: string[] = []
    for (const [what, { files, file, part, path, value }] of toFill) {
      if (part !== only) continue
      const next = edit(files, { do: 'setField', file, path, value })
      if (!next.ok) throw new Error(`${what}: ${next.problem.message}`)
      const read = readPart(PACKAGE_PARTS[part].schema, valueOfFile(file, next.files.get(file)!))
      for (const problem of read.ok ? [] : read.problems) if (problem.path.join('/').startsWith(path.join('/')) && !BETWEEN.test(problem.message)) wrong.push(`${what} ${JSON.stringify(value)}: ${problem.message}`)
    }
    expect(wrong).toEqual([])
  }, 30_000)
})

describe('a field with several forms', () => {
  test('each of them is recognised again, everywhere', () => {
    const found = new Map<string, string[]>()
    for (const files of EXAMPLES) for (const file of files.keys()) {
      if (file.endsWith('.cedar')) continue
      for (const field of whole(files, file)) {
        const place = `${partOfPath(file)!.part} ${field.path.map((one) => (typeof one === 'number' ? '*' : one)).join('.').replace(/^.*steps\.\*/, 'step').replace(/(?:properties|fields)\.\w+$/, 'field').replace(/^fields\.\w+(?=\.agents_may$)/, 'field')}`
        if (field.ways.length === 0 || found.has(place)) continue
        found.set(place, field.ways.map(({ id }) => id))
        expect([place, new Set(field.ways.map(({ id }) => id)).size]).toEqual([place, field.ways.length])
        for (const { id } of field.ways) {
          const value = valueInWay(files, file, field.path, id)
          const next = edit(files, { do: 'setField', file, path: field.path, value })
          if (!next.ok) throw new Error(`${place} ${id}: ${next.problem.message}`)
          expect([place, id, form(next.files, file, field.path).way]).toEqual([place, id, id])
        }
      }
    }
    expect(Object.fromEntries([...found].sort())).toMatchSnapshot()
  }, 30_000)
  test('what both forms have goes along, and nothing that looks like a decision is filled in', () => {
    const [money, own] = [valueInWay(refund, ACTION, ['limit'], 'actions'), valueInWay(refund, ACTION, ['approval'], 'never')]
    expect(money).toEqual({ count_of: 'actions', per: 'day', for: 'agent' })
    expect(own).toEqual({ when: 'never' })
    expect(valueInWay(refund, ACTION, ['limit'], 'none')).toEqual({ max: 'none' })
    expect(valueInWay(refund, ACTION, ['limit'], 'list')).toEqual([{ sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' }])
    const without = edit(refund, { do: 'setField', file: ACTION, path: ['limit'] })
    if (!without.ok) throw new Error()
    expect(valueInWay(without.files, ACTION, ['limit'], 'sum_of')).toEqual({ sum_of: '' })
    expect(form(without.files, ACTION, ['limit'])).toMatchObject({ value: undefined, isRequired: true, input: { kind: 'open' }, ways: [{ id: 'sum_of' }, { id: 'actions' }, { id: 'none' }, { id: 'list' }] })
    expect(valueInWay(refund, ACTION, ['limit'], 'gone')).toBeUndefined()
    // The form that it has already loses nothing, and an empty field is not worth taking along
    expect(valueInWay(refund, ACTION, ['call'], 'method')).toEqual(form(refund, ACTION, ['call']).value as Json)
    const half = edit(refund, { do: 'setField', file: ACTION, path: ['limit'], value: { sum_of: '', currency: '', max: '', per: 'day' } })
    if (!half.ok) throw new Error()
    expect(valueInWay(half.files, ACTION, ['limit'], 'actions')).toEqual({ count_of: 'actions', per: 'day' })
    const never = edit(refund, { do: 'setField', file: ACTION, path: ['approval'], value: { when: 'never' } })
    if (!never.ok) throw new Error()
    expect(valueInWay(never.files, ACTION, ['approval'], 'by')).toEqual({ by: '' })
    // "at least 500" is no value that can stand in a list of values
    expect([valueInWay(refund, RULE, ['table', 'rows', 0, 'when', 'amount'], 'list'), valueInWay(refund, RULE, ['table', 'rows', 0, 'when', 'amount'], 'more')]).toEqual([[], { more: '', at_most: '5000.00' }])
  })
  test('one that nobody has chosen, and one of a newer version', () => {
    const file = 'workflows/x.yaml'
    const at = (step: string) => form(new Map(refund).set(file, bytes(`id: x\nsteps:\n  - ${step}\n`)), file, ['steps', 0])
    expect(at('{ id: a, title: A }')).toMatchObject({ input: { kind: 'open' }, value: { id: 'a', title: 'A' } })
    expect(at('{ id: a, kind: dance }').way).toBeUndefined()
    expect(at('{ id: a, kind: wait }').way).toBe('wait')
  })
})

describe('the names of things', () => {
  test('where the package names something, the form knows what it is, and offers it', () => {
    for (const files of EXAMPLES) for (const file of files.keys()) {
      if (file.endsWith('.cedar')) continue
      const { part } = partOfPath(file)!
      const fields = new Map(whole(files, file).map((field) => [field.path.join('/'), field]))
      for (const { part: named, id, path } of referencesOf(part, valueOfFile(file, files.get(file)!) as Json)) {
        if (path[0] === 'start' || path[0] === 'made_from' || path[0] === 'depends_on' || (part === 'things' && path[0] === 'in' && path.length === 2) || (part === 'workflows' && (path.at(-1) === 'connection' || path.at(-2) === 'connections'))) continue
        // a formula names other numbers and tables in its text
        if (part === 'numbers' && path.at(-1) !== 'object' && path.at(-1) !== 'thing') continue
        const { input } = fields.get(path.join('/'))!
        if (input.kind !== 'name') throw new Error(`${file} ${path.join('.')} is no name.`)
        // the field of another table that holds the currency: `parcel.currency`
        if (part === 'objects' && path.at(-1) === 'currency_field') {
          expect([file, path, input.names.map(({ name }) => name)]).toEqual([file, path, expect.arrayContaining([(whole(files, file).find((field) => field.path.join('/') === path.join('/'))!.value)])])
          continue
        }
        // "leading" and "leads" name a part of the thing. It has the name of its connection, and only the parts of this thing are offered
        if (part === 'things' && path[0] !== 'in') {
          expect([file, path, input.names.map(({ name }) => name)]).toEqual([file, path, expect.arrayContaining([id])])
          continue
        }
        const before = input.of.find((one) => one.part === named)?.before ?? ''
        expect([file, path, namedAt(part, path).map((one) => one.part)]).toEqual([file, path, expect.arrayContaining([named])])
        const isThere = named === 'connections' || named === 'models' || [...files.keys()].some((one) => partOfPath(one)?.part === named && partOfPath(one)?.id === id)
        // Nothing asks itself for help, and a fault names a read or an action
        if (isThere && id !== partOfPath(file)!.id) expect([file, path, before + id, input.names.map(({ name }) => name)]).toEqual([file, path, before + id, expect.arrayContaining([before + id])])
      }
    }
  })
  test('of a connection: those of the kind that fits, also while nothing else of the step is there', () => {
    const portal = EXAMPLES.find((files) => files.has('workflows/prices.yaml'))!
    const flow = new TextDecoder().decode(portal.get('workflows/prices.yaml'))
    const begun: PackageFiles = new Map([...portal, ['workflows/prices.yaml', bytes(flow.replace('  - { id: ready', () => '  - { id: days, title: Days, kind: computer }\n  - { id: ready'))]])
    for (const step of [0, 1]) expect(fieldAt(begun, 'workflows/prices.yaml', ['steps', step, 'browser', 'connection']).input).toEqual({ kind: 'name', names: [{ name: 'portal', title: 'The portal of the supplier' }], of: [{ part: 'connections', before: '', kind: 'web' }] })
  })
  test('what can be made new for a connection says its kind, where only one fits', () => {
    const flow = (step: object, trigger: object = { id: 'by-hand', kind: 'manual' }): PackageFiles => new Map([['workflows/a.yaml', bytes(JSON.stringify({ id: 'a', triggers: [trigger], steps: [step] }))]])
    const kindAt = (files: PackageFiles, file: string, path: StepPath) => { const { input } = fieldAt(files, file, path); return input.kind === 'name' ? input.of : null }
    const only = (kind?: string): Named[] => [{ part: 'connections', before: '', ...(kind !== undefined && { kind }) }]
    expect(kindAt(flow({ id: 'keep', kind: 'keep-in-knowledge' }), 'workflows/a.yaml', ['steps', 0, 'connection'])).toEqual(only('knowledge'))
    expect(kindAt(flow({ id: 'keep', kind: 'each', steps: [{ id: 'one', kind: 'keep-in-knowledge' }] }), 'workflows/a.yaml', ['steps', 0, 'steps', 0, 'connection'])).toEqual(only('knowledge'))
    expect(kindAt(flow({ id: 'keep' }, { id: 'begin', kind: 'app' }), 'workflows/a.yaml', ['triggers', 0, 'connection'])).toEqual(only('app'))
    expect(kindAt(new Map([['ontology/reads/a.yaml', bytes('id: a\n')]]), 'ontology/reads/a.yaml', ['connection'])).toEqual(only())
  })
  test('with their titles, also when there is none yet', () => {
    const agent = fieldAt(refund, FLOW, ['steps', 0, 'agent'])
    expect(agent.input).toMatchObject({ kind: 'name', of: [{ part: 'agents', before: '' }], names: [{ name: 'letter-reader', title: 'Reads the letter of the customer' }] })
    const empty: PackageFiles = new Map([['agents/a.yaml', bytes('id: a\ntools: [""]\n')]])
    expect(fieldAt(empty, 'agents/a.yaml', ['model']).input).toEqual({ kind: 'name', names: [], of: [{ part: 'models', before: '' }] })
    expect(fieldAt(empty, 'agents/a.yaml', ['tools', 0]).input).toEqual({ kind: 'name', names: [], of: [{ part: 'reads', before: 'read:' }, { part: 'actions', before: 'action:' }, { part: 'rules', before: 'rule:' }] })
  })
  test('of a list where each stands once: the one that is there and the ones that are free', () => {
    const names = (path: StepPath) => {
      const { input } = fieldAt(refund, FLOW, path)
      return input.kind === 'name' ? input.names.map(({ name }) => name) : null
    }
    expect([names(['input', 'required', 0]), names(['input', 'required', 1])]).toEqual([['invoiceId'], ['letter']])
  })
})

describe('a field that would say nothing', () => {
  const idle = (file: string, content: string, path: StepPath = []) => {
    const { input } = form(new Map([[file, bytes(content)]]), file, path)
    if (input.kind !== 'group') throw new Error()
    return input.fields.filter(({ isIdle }) => isIdle).map(({ name }) => name).sort()
  }
  test('is not offered: a wait has one of three ends, a test one thing to try, and only an amount has a currency', () => {
    const wait = (rest: string) => idle('workflows/x.yaml', `id: x\nsteps:\n  - { id: a, kind: wait${rest} }\n`, ['steps', 0])
    expect(wait('')).toEqual(['deadline', 'key', 'output'])
    expect(wait(', for: 2d')).toEqual(['deadline', 'event', 'key', 'output', 'until'])
    expect(wait(', until: ""')).toEqual(['deadline', 'key', 'output'])
    expect(wait(', event: paid')).toEqual(['for', 'until'])
    expect(idle('tests/x.yaml', 'id: x\n')).toEqual([])
    const link = (to: string, rest: string) => idle('ontology/links/x.yaml', `id: x\nfrom: { object: group, fields: [a] }\nto: { object: ${to}, fields: [b] }\n${rest}`)
    expect([link('group', 'many: from\n'), link('group', 'many: from\ninside: true\n')]).toEqual([[], ['when']])
    expect([link('shelf', 'many: from\n'), link('group', 'many: both\n'), link('group', 'many: from\nwhen: { field: a, equals: 1 }\n')]).toEqual([['inside'], ['inside'], ['inside']])
    expect(idle('tests/x.yaml', 'id: x\nrule: may-close\n')).toEqual(['action', 'agent', 'workflow'])
    const field = (rest: string) => idle('ontology/objects/x.yaml', `id: x\nfields:\n  a: { type: string${rest} }\n`, ['fields', 'a'])
    expect(field('')).toEqual(['currency', 'currency_field', 'database', 'kept_in', 'max_bytes', 'maximum', 'minimum', 'rate', 'reading', 'sent_as', 'tax', 'types', 'unit', 'unit_field', 'written'])
    expect(field(', format: decimal')).toEqual(['database', 'max_bytes', 'reading', 'types', 'written'])
    expect(field(', format: decimal, rate: { from: b, to: EUR }')).toEqual(['currency', 'currency_field', 'database', 'max_bytes', 'reading', 'tax', 'types', 'unit', 'unit_field', 'written'])
    expect(field(', format: decimal, tax: included')).toEqual(['database', 'max_bytes', 'rate', 'reading', 'types', 'written'])
    expect(field(', format: decimal, currency: EUR')).toEqual(['currency_field', 'database', 'max_bytes', 'rate', 'reading', 'types', 'unit', 'unit_field', 'written'])
    expect(field(', format: decimal, currency_field: b')).toEqual(['currency', 'database', 'max_bytes', 'rate', 'reading', 'types', 'unit', 'unit_field', 'written'])
    expect(field(', format: decimal, unit: kg')).toEqual(['currency', 'currency_field', 'database', 'max_bytes', 'rate', 'reading', 'types', 'unit_field', 'written'])
    expect(idle('ontology/objects/x.yaml', 'id: x\nfields:\n  a: { type: integer, unit_field: b }\n', ['fields', 'a'])).toEqual(['unit'])
    expect(field(', format: file')).toEqual(['currency', 'currency_field', 'database', 'kept_in', 'maximum', 'minimum', 'rate', 'sent_as', 'tax', 'unit', 'unit_field', 'written'])
    expect(field(', format: sql')).not.toContain('database')
  })
  test('is not offered: the smallest coin, where no currency says what it is', () => {
    const offered = (rest: string) => {
      const { input } = form(new Map([['ontology/objects/x.yaml', bytes(`id: x\nfields:\n  a: { type: string, format: decimal${rest} }\n`)]]), 'ontology/objects/x.yaml', ['fields', 'a', 'kept_in'])
      return input.kind === 'choice' ? input.options : []
    }
    expect(offered(', currency: EUR')).toContain('minor_units')
    expect(offered(', currency_field: b')).toContain('minor_units')
    for (const rest of ['', ', unit: kg', ', currency_field: order.currency']) {
      expect(offered(rest)).not.toContain('minor_units')
      expect(offered(rest)).toContain('hundredths')
    }
  })
  test('is not offered: the age of a document counts in one way and by one day', () => {
    const age = (says: string) => idle('ontology/reads/x.yaml', `id: x\ncall: { connection: handbook, search: "\${input.question}", age: {${says}} }\n`, ['call', 'age'])
    expect(age('')).toEqual(['never_below'])
    expect(age('counts: much')).toEqual(['half_after_days', 'never_below'])
    expect(age('counts: not_at_all')).toEqual(['day', 'field', 'half_after_days', 'never_below'])
    expect(age('half_after_days: 90')).toEqual(['counts'])
    expect(age('half_after_days: 90, day: made')).toEqual(['counts', 'field'])
    expect(age('half_after_days: 90, field: valid from')).toEqual(['counts', 'day'])
  })
  test('and one that is written all the same stays to be seen', () => {
    expect(idle('workflows/x.yaml', 'id: x\nsteps:\n  - { id: a, kind: wait, for: 2d, key: "${input.a}" }\n', ['steps', 0])).toEqual(['deadline', 'event', 'output', 'until'])
  })
})

describe('what goes into a step', () => {
  test('the fields of what it uses, with those that have to be there', () => {
    const { input } = form(refund, FLOW, ['steps', 3, 'branches', 0, 'steps', 0, 'with'])
    if (input.kind !== 'named') throw new Error()
    expect(input.canAdd).toBe(false)
    expect(input.fields.map(({ name, isRequired, isFree, input: { kind }, takes }) => [name, isRequired, isFree, kind, takes?.form, takes?.into?.type])).toEqual([['invoiceId', true, false, 'text', 'value', 'string'], ['amount', true, false, 'text', 'value', 'string']])
  })
  test('also before anything is filled in', () => {
    const files = edit(refund, { do: 'setField', file: FLOW, step: 'book', path: ['with'] })
    if (!files.ok) throw new Error()
    const { input } = form(files.files, FLOW, ['steps', 3, 'branches', 0, 'steps', 0, 'with'])
    if (input.kind !== 'named') throw new Error()
    expect(input.fields.map(({ name, value, input: how, takes }) => [name, value, how.kind === 'text' ? how.form : how.kind, takes?.into?.type])).toEqual([['invoiceId', undefined, 'line', 'string'], ['amount', undefined, 'amount', 'string']])
  })
  test('is asked for when the step cannot be without it, and only there', () => {
    const asked = (file: string, path: StepPath) => fieldAt(EXAMPLES[1]!.has(file) ? EXAMPLES[1]! : refund, file, path).isRequired
    expect(form(refund, FLOW, ['steps', 3, 'branches', 0, 'steps', 0]).input).toMatchObject({ fields: expect.arrayContaining([expect.objectContaining({ name: 'with', isRequired: true })]) })
    // The check takes the fields of the same name by itself, a rule has a table or expressions, and a row says what matters to it
    expect([asked(ACTION, ['check', 'with']), asked(RULE, ['expressions']), asked(RULE, ['table', 'rows', 0, 'when', 'amount']), asked(RULE, ['table', 'rows', 0, 'then', 'allowed'])]).toEqual([false, false, false, true])
    expect(asked('tests/small-refund.yaml', ['input'])).toBe(true)
  })
  test('can be an expression where the file says nothing yet, and in a cell of a table', () => {
    const takes = (path: StepPath) => fieldAt(refund, ACTION, path)
    expect([takes(['call', 'body']).takes, takes(['call', 'is_error']).takes, takes(['call', 'is_error']).input]).toEqual([{ form: 'value', into: null }, { form: 'expression', into: null }, { kind: 'text', form: 'expression', most: 2000 }])
    const cell = edit(refund, { do: 'setField', file: RULE, path: ['table', 'rows', 0, 'when', 'amount'], value: { expr: '' } })
    if (!cell.ok) throw new Error()
    expect(fieldAt(cell.files, RULE, ['table', 'rows', 0, 'when', 'amount', 'expr'])).toMatchObject({ isMark: true, takes: { form: 'expression', into: null } })
  })
  test('of a decision table is one that its column takes, alone, in a list and at the end of a range', () => {
    const ROWS: StepPath = ['table', 'rows']
    const words: Input = { kind: 'choice', options: ['open', 'paid', 'refunded'] }
    // In a list also the entry that is only about to be made
    expect([[0, 'when', 'status'], [2, 'when', 'status', 1], [2, 'when', 'status', 2]].map((path) => form(refund, RULE, [...ROWS, ...path]).input)).toEqual([words, words, words])
    const amount: Input = { kind: 'text', form: 'amount' }
    const { input } = form(refund, RULE, [...ROWS, 0, 'when', 'amount'])
    expect(input.kind === 'group' && input.fields.map(({ name, input: how }) => [name, how])).toEqual([['more', amount], ['at_least', amount], ['less', amount], ['at_most', amount]])
    // A value for a step is known in the same way when somebody asks for this place alone
    expect(form(refund, FLOW, ['steps', 2, 'with', 'status']).input).toEqual(words)
  })
  test('is asked for after "one value", and not after a word that says it all', () => {
    const one = fieldAt(refund, RULE, ['table', 'rows', 0, 'when', 'status'])
    expect([one.way, isWord(one), isWord({ ways: one.ways }), isWord({ ways: one.ways, way: 'list' })]).toEqual(['one', false, false, false])
    const wordsOf = (path: StepPath, value: Json) => {
      const files = edit(refund, { do: 'setField', file: path[0] === 'valid' ? RULE : FLOW, path, value })
      if (!files.ok) throw new Error(files.problem.message)
      return isWord(form(files.files, path[0] === 'valid' ? RULE : FLOW, path))
    }
    expect([wordsOf(['steps', 1, 'on_failure'], 'stop'), wordsOf(['steps', 1, 'on_failure'], { steps: [] }), wordsOf(['valid', 'until'], null), wordsOf(['valid', 'until'], '2027-12-31')]).toEqual([true, false, true, false])
  })
  test('is settled where there is one word that has to be there, and not where it can be left out', () => {
    const [helper, sent] = ['agents/helper.yaml', ['output', 'properties', 'price', 'sent_as']] as const
    expect(fieldAt(EXAMPLES[1]!, helper, [...sent])).toMatchObject({ value: 'number', isRequired: false, input: { kind: 'choice', options: ['number'] } })
    expect([isSettled(fieldAt(EXAMPLES[1]!, helper, [...sent])), isSettled(fieldAt(refund, FLOW, ['triggers', 0, 'kind'])), isSettled(fieldAt(refund, 'agent-package.yaml', ['format']))]).toEqual([false, true, true])
  })
  test('is settled in a group that is not there yet, because it comes with the first field', () => {
    const flow = 'workflows/late-delivery.yaml'
    const gone = edit(good('deliveries'), { do: 'setField', file: flow, step: 'days-late', path: ['input'] })
    if (!gone.ok) throw new Error(gone.problem.message)
    const group = fieldAt(gone.files, flow, [...gone.step!, 'input'])
    const type = (group.input as Extract<Input, { kind: 'group' }>).fields.find(({ name }) => name === 'type')!
    expect([group.value, type.isRequired, isSettled(type, group), isSettled(type)]).toEqual([undefined, true, true, false])
    // a group that somebody has written without it says that it is missing
    expect(isSettled(type, { ...group, value: { properties: {} } })).toBe(false)
  })
  test('has the form of the group that was chosen, from the first moment', () => {
    const file = 'ontology/reads/by-query.yaml'
    const begun = edit(EXAMPLES[1]!, { do: 'setField', file, path: ['call'], value: valueInWay(EXAMPLES[1]!, file, ['call'], 'query')! })
    if (!begun.ok) throw new Error(begun.problem.message)
    // A request to a web service has a "query" too, which is a group
    expect(valueInWay(EXAMPLES[1]!, file, ['call'], 'query')).toMatchObject({ query: expect.any(String) })
    const empty = edit(EXAMPLES[1]!, { do: 'setField', file, path: ['call'], value: { query: '' } })
    if (!empty.ok) throw new Error(empty.problem.message)
    for (const files of [begun.files, empty.files]) expect(form(files, file, ['call', 'query'])).toMatchObject({ ways: [], input: { kind: 'text', form: 'lines' } })
  })
  test('of a range can go when another end stays', () => {
    const marks = (value: Json) => {
      const files = edit(refund, { do: 'setField', file: RULE, path: ['table', 'rows', 0, 'when', 'amount'], value })
      if (!files.ok) throw new Error(files.problem.message)
      const { input, way } = form(files.files, RULE, ['table', 'rows', 0, 'when', 'amount'])
      return [way, input.kind === 'group' && input.fields.filter(({ isMark }) => isMark).map(({ name }) => name)]
    }
    expect([marks({ more: '' }), marks({ more: '', at_most: '5.00' }), marks({ at_most: '5.00' }), marks({ expr: '' })]).toEqual([['more', ['more']], ['more', []], ['more', []], ['expr', ['expr']]])
    // A query stays the mark of its call, whatever stands beside it: without it nobody knows which call this is
    const { input } = form(EXAMPLES[1]!, 'ontology/reads/by-query.yaml', ['call'])
    expect(input.kind === 'group' && input.fields.filter(({ isMark }) => isMark).map(({ name }) => name)).toEqual(['query'])
  })
  test('is chosen from what is known there, those that fit first', () => {
    const own = new Map(refund).set('workflows/x.yaml', bytes('id: x\ninput: { type: object, properties: { amount: { type: boolean }, sum: { type: string, format: decimal, currency: EUR } } }\nsteps:\n  - { id: book, title: Book, kind: action, action: book-refund, with: { amount: "" } }\n'))
    expect(referencesFor(own, 'workflows/x.yaml', ['steps', 0, 'with', 'amount']).map(({ name, fits }) => [name, fits])).toEqual([['input.sum', true], ['input.amount', false], ['run.id', false], ['run.caseId', false], ['run.startedAt', false], ['run.person.email', false], ['run.person.name', false], ['run.person.id', false], ['input', false]])

    const at = (field: string) => referencesFor(refund, FLOW, ['steps', 3, 'branches', 0, 'steps', 0, 'with', field])
    expect(at('amount').slice(0, 2).map(({ text, fits, step }) => [text, fits, step])).toEqual([['${steps.read-letter.output.amount}', true, 'read-letter'], ['${steps.invoice.output.amount}', true, 'invoice']])
    expect(at('invoiceId').slice(0, 2).map(({ name }) => name)).toEqual(['steps.invoice.output.invoiceId', 'input.invoiceId'])
    expect(at('invoiceId')[1]).toEqual({ name: 'input.invoiceId', text: '${input.invoiceId}', type: { kind: 'text' }, isOptional: false, fits: true })
    expect(at('amount').find(({ name }) => name === 'steps.decide.output.allowed')).toMatchObject({ fits: false, type: { kind: 'boolean' } })
    // Where the format says what an expression has to give: an amount, a moment, a list. In a condition everything can have a part
    const fitting = (files: PackageFiles, file: string, path: StepPath) => referencesFor(files, file, path).filter(({ fits }) => fits).map(({ name }) => name)
    expect(fitting(refund, ACTION, ['limit', 'sum_of'])).toEqual(['input.amount'])
    expect(fitting(refund, ACTION, ['approval', 'when'])).toEqual(referencesFor(refund, ACTION, ['approval', 'when']).map(({ name }) => name))
    expect(fitting(refund, FLOW, ['steps', 3, 'branches', 0, 'steps', 1, 'message'])).not.toContain('input')
    const wait = edit(refund, { do: 'addStep', workflow: 'refund', where: { after: 'invoice' }, step: { title: 'Wait', kind: 'wait', until: '' } })
    if (!wait.ok) throw new Error()
    expect(fitting(wait.files, FLOW, ['steps', 2, 'until'])).toEqual(['run.startedAt'])
    // Nothing that comes later, and nothing of the step itself
    expect(at('amount').some(({ step }) => step === 'book' || step === 'booked')).toBe(false)
    expect(at('amount').filter(({ fits }) => fits).length).toBe(at('amount').findIndex(({ fits }) => !fits))
  })
  test('in a loop its item, in a check the answer of the read, and nothing where nothing can stand', () => {
    const all = EXAMPLES[1]!
    const loop = whole(all, 'workflows/everything.yaml').find(({ path, name, value }) => name === 'steps' && path.length > 1 && Array.isArray(value) && whole(all, 'workflows/everything.yaml').some((one) => one.path.join('/') === [...path.slice(0, -1), 'items'].join('/')))!
    expect(referencesFor(all, 'workflows/everything.yaml', [...loop.path, 0, 'when']).map(({ name }) => name)).toEqual(expect.arrayContaining(['item', 'index']))
    expect(referencesFor(refund, ACTION, ['check', 'expect']).map(({ name }) => name)).toEqual(expect.arrayContaining(['output.status', 'input.amount']))
    expect([referencesFor(refund, ACTION, ['title']), referencesFor(refund, 'agents/letter-reader.yaml', ['model']), referencesFor(refund, 'nowhere.yaml', ['a'])]).toEqual([[], [], []])
  })
})

describe('a file that a person gives in a test', () => {
  const AGENT = 'agents/letter-reader.yaml'
  const FILE = '{ type: string, format: file, types: [application/pdf, image/*] }'
  /** The example with a file and a list of files in the input of its agent and of its workflow, and a question that asks for one. */
  const files = new Map([...refund]
    .map(([path, file]) => [path, path === AGENT ? bytes(new TextDecoder().decode(file).replace(/\ninput:[\s\S]*?\n(?=\S)/, `\ninput:\n  type: object\n  properties: { letter: ${FILE}, photos: { type: array, maxItems: 3, items: ${FILE} }, note: { type: string } }\n  required: [letter]\n`)) : file] as const))
    .set('tests/a-letter.yaml', bytes('id: a-letter\ntitle: A letter\nagent: letter-reader\ninput: { letter: { name: letter.pdf, text: Broken. }, photos: [{ name: a.jpg }] }\nexpect: { state: done }\n'))
    .set('workflows/with-proof.yaml', bytes(`id: with-proof\ntitle: With proof\ninput: { type: object, properties: { letter: ${FILE} } }\nsteps:\n  - { id: ask, title: Ask, kind: ask, who: role:finance-lead, question: Paid?, form: [{ id: proof, label: The proof, kind: file, types: [application/pdf], required: true }, { id: note, label: Note, kind: text }], escalate: { after: 1d, then: { fail: true } } }\n  - { id: read, title: Read, kind: agent, agent: letter-reader, with: { letter: "\${steps.ask.output.proof}" } }\n`))
    .set('tests/proof.yaml', bytes('id: proof\ntitle: Proof\nworkflow: with-proof\ninput: {}\nanswers:\n  - { step: ask, by: role:finance-lead, value: { proof: { name: proof.pdf } } }\nexpect: { state: done }\n'))
  const inputAt = (file: string, path: StepPath) => { const { input, isRequired, isGroup: _, ...rest } = fieldAt(files, file, path) as FormField & { isGroup?: boolean }; return { input, isRequired, value: rest.value } }

  test('has a field of its own in the input, alone and in a list, with the kinds that fit', () => {
    const types = ['application/pdf', 'image/*']
    expect(inputAt('tests/a-letter.yaml', ['input', 'letter'])).toEqual({ input: { kind: 'file', isMany: false, types }, isRequired: true, value: { name: 'letter.pdf', text: 'Broken.' } })
    expect(inputAt('tests/a-letter.yaml', ['input', 'photos'])).toEqual({ input: { kind: 'file', isMany: true, most: 3, types }, isRequired: false, value: [{ name: 'a.jpg' }] })
    expect(inputAt('tests/a-letter.yaml', ['input', 'note']).input.kind).toBe('text')
    // before anything is given
    expect(inputAt('tests/proof.yaml', ['input', 'letter'])).toEqual({ input: { kind: 'file', isMany: false, types }, isRequired: false, value: undefined })
  })
  test('and in the answer to a question', () => {
    expect(inputAt('tests/proof.yaml', ['answers', 0, 'value', 'proof'])).toEqual({ input: { kind: 'file', isMany: false, types: ['application/pdf'] }, isRequired: true, value: { name: 'proof.pdf' } })
    expect(inputAt('tests/proof.yaml', ['answers', 0, 'value', 'note']).input.kind).not.toBe('file')
  })
  test('but in a workflow it is a value of an earlier step, as any other', () => {
    const { input, takes } = fieldAt(files, 'workflows/with-proof.yaml', ['steps', 1, 'with', 'letter'])
    expect([input.kind, takes?.form]).toEqual(['text', 'value'])
  })
})

describe('a new entry', () => {
  test('has a free id from its form, and nothing else that was not chosen', () => {
    expect(waysOfEntry(refund, FLOW, ['triggers'])).toEqual(['manual', 'api', 'event', 'app', 'schedule'])
    expect(newEntry(refund, FLOW, ['triggers'], 'schedule')).toEqual({ id: 'schedule', kind: 'schedule' })
    let files = refund
    for (let count = 0; count < 3; count++) {
      const next = edit(files, { do: 'setField', file: FLOW, path: ['triggers', 2 + count], value: newEntry(files, FLOW, ['triggers'], 'manual') })
      if (!next.ok) throw new Error(next.problem.message)
      files = next.files
    }
    expect((valueOfFile(FLOW, files.get(FLOW)!) as { triggers: { id: string }[] }).triggers.map(({ id }) => id)).toEqual(['by-hand', 'from-mailbox', 'manual', 'manual-2', 'manual-3'])
  })
  test('of a question has a name that an expression can use', () => {
    const list: StepPath = ['steps', 3, 'branches', 0, 'steps', 0, 'on_failure', 'steps', 0, 'form']
    expect(newEntry(refund, FLOW, list, 'choice')).toEqual({ id: 'field', kind: 'choice' })
    const next = edit(refund, { do: 'setField', file: FLOW, path: [...list, 1], value: { id: 'field', kind: 'text' } })
    if (!next.ok) throw new Error()
    expect(newEntry(next.files, FLOW, list, 'date')).toEqual({ id: 'field2', kind: 'date' })
  })
  test('of simple things is an empty one, and one without an id has none', () => {
    expect(newEntry(refund, 'agents/letter-reader.yaml', ['tools'])).toBe('')
    expect(newEntry(refund, 'tests/small-refund.yaml', ['expect', 'actions'])).toEqual({})
    expect(newEntry(refund, 'ontology/rules/refund-allowed.yaml', ['table', 'rows'])).toEqual({ id: 'row' })
    expect(newEntry(refund, FLOW, ['steps', 3, 'branches'])).toEqual({ id: 'branch' })
    expect(newEntry(refund, 'nowhere.yaml', ['a'])).toBeNull()
  })
})

describe('any value as a text', () => {
  test('and back', () => {
    for (const value of [null, true, 12, '12', 'yes', 'a: b', '', 'Two\nlines', [], {}, [1, { a: [2] }], { a: { b: 'c' }, d: ['e'] }] as Json[]) expect([value, valueOfText(textOfValue(value))]).toEqual([value, { ok: true, value }])
    expect(textOfValue({ invoices: [{ id: 'INV-1', open: true }] })).toBe('invoices:\n  - { id: INV-1, open: true }')
    expect(textOfValue('INV-1')).toBe('INV-1')
  })
  test('and back, for thousands of random ones: also with empty lines at the end of a text', () => {
    expect(['Two\n\n', '\n', { a: 'x\n\n\n' }, ['x\n\n']].map((value) => valueOfText(textOfValue(value)))).toEqual(['Two\n\n', '\n', { a: 'x\n\n\n' }, ['x\n\n']].map((value) => ({ ok: true as const, value })))
    const random = randomFrom(1626)
    const lost: unknown[] = []
    for (let round = 0; round < 4000; round++) {
      const value = randomValue(random)
      const read = valueOfText(textOfValue(value))
      if (!read.ok || !isDeepStrictEqual(read.value, value)) lost.push({ value, written: textOfValue(value), read })
    }
    expect(lost).toEqual([])
  })
  test('that nobody can read says why and where', () => {
    expect(valueOfText('a: [1')).toMatchObject({ ok: false, message: expect.any(String) })
    expect(valueOfText('a: 1\nb: 2\na: 3')).toMatchObject({ ok: false, line: 3, message: expect.stringContaining('"a" is there twice') })
    expect(valueOfText('a: &x 1\nb: *x').ok).toBe(false)
  })
})

describe('files that are not whole', () => {
  test('a field that this version does not know is shown, and stays', () => {
    const files = new Map(refund).set('agents/letter-reader.yaml', bytes('id: letter-reader\nx-color: green\nbudget: { money: { amount: "1", currency: EUR, tip: 3 } }\n'))
    const unknown = all(form(files, 'agents/letter-reader.yaml')).filter(({ isUnknown }) => isUnknown)
    expect(unknown.map(({ path, value }) => [path, value])).toEqual([[['budget', 'money', 'tip'], 3], [['x-color'], 'green']])
  })
  test('a number has only the ends that somebody chose', () => {
    const file = 'ontology/objects/x.yaml'
    const files: PackageFiles = new Map([[file, bytes('id: x\nfields: { a: { type: integer, enum: [1] } }\n')]])
    expect([fieldAt(files, file, ['fields', 'a', 'enum', 0]).input, fieldAt(refund, 'agents/letter-reader.yaml', ['max_tool_calls']).input]).toEqual([{ kind: 'number' }, { kind: 'number', least: 0, most: 1000 }])
  })
  test('a decimal says that it is one, and has its ends too', () => {
    const file = 'ontology/reads/x.yaml'
    const files: PackageFiles = new Map([[file, bytes('id: x\ncall: { connection: handbook, search: "${input.question}", age: { half_after_days: 90, never_below: 0.3 } }\n')]])
    expect(fieldAt(files, file, ['call', 'age', 'never_below']).input).toEqual({ kind: 'number', isDecimal: true, least: 0.05, most: 0.95 })
    expect(fieldAt(files, file, ['call', 'age', 'half_after_days']).input).toEqual({ kind: 'number', least: 1, most: 36_500 })
  })
  test('a file that is not there has an empty form, one with a mistake has none, and a policy is a text', () => {
    expect(form(refund, 'agents/new.yaml').input).toMatchObject({ kind: 'group' })
    expect(formAt(new Map(refund).set(FLOW, bytes('id: [\n')), FLOW)).toBeNull()
    expect(formAt(refund, 'readme.txt')).toBeNull()
    expect(form(refund, 'policies/refund.cedar')).toMatchObject({ path: [], input: { kind: 'text', form: 'code' }, value: expect.stringContaining('permit') })
  })
  test('nonsense at any place never ends the form with an error', () => {
    for (const file of [FLOW, ACTION, 'agents/letter-reader.yaml', 'ontology/rules/refund-allowed.yaml', 'tests/small-refund.yaml', 'models.yaml']) {
      const names = whole(refund, file).filter(({ path, value }) => path.length > 0 && path.length < 4 && value !== undefined).map(({ path }) => path)
      for (const path of names) for (const value of [null, 7, 'x', [], {}, [null], { x: 1 }] as Json[]) {
        const next = edit(refund, { do: 'setField', file, path, value })
        if (next.ok) whole(next.files, file)
      }
    }
  }, 60_000)
})

describe('a step that keeps a document', () => {
  const FILE = 'workflows/keep.yaml'
  const fieldsOf = (step: object) => {
    const files = new Map([[FILE, new TextEncoder().encode(JSON.stringify({ id: 'keep', title: 'Keep', steps: [{ id: 'a', title: 'A', kind: 'keep-in-knowledge', connection: 'solutions', key: 'a', ...step }] }))]])
    const { input } = form(files, FILE, ['steps', 0])
    return input.kind === 'group' ? input.fields : []
  }
  const usable = (step: object) => fieldsOf(step).filter(({ isIdle }) => !isIdle).map(({ name }) => name)
  test('says what counts when nothing is written about the time after it', () => {
    expect(fieldsOf({ text: 'b' }).filter(({ usual }) => usual !== undefined).map(({ name, usual, value }) => ({ name, usual, value }))).toEqual([{ name: 'then', usual: 'wait', value: undefined }])
    expect(fieldsOf({ text: 'b', then: 'go_on' }).find(({ name }) => name === 'then')).toMatchObject({ usual: 'wait', value: 'go_on' })
  })
  test('has only the fields that belong together', () => {
    expect(usable({})).toEqual(expect.arrayContaining(['file', 'text', 'look', 'take_out', 'name', 'then']))
    expect(usable({ text: 'b' })).not.toEqual(expect.arrayContaining(['file']))
    for (const name of ['file', 'text', 'name', 'fields', 'readers', 'hide', 'then', 'deadline']) expect(usable({ look: true })).not.toContain(name)
    for (const name of ['file', 'text', 'look', 'name', 'fields', 'readers', 'hide']) expect(usable({ take_out: true })).not.toContain(name)
    expect(usable({ text: 'b', then: 'go_on' })).not.toContain('deadline')
    // a key and a title are one line each, and the document has room for more
    for (const [name, one] of [['key', 'line'], ['name', 'line'], ['text', 'lines']]) expect([name, fieldsOf({ text: 'b' }).find((field) => field.name === name)?.input]).toMatchObject([name, { kind: 'text', form: one }])
    // what the text takes of the run is still offered
    expect(fieldsOf({ text: 'b' }).find(({ name }) => name === 'text')?.takes).toMatchObject({ form: 'template' })
  })
})

describe('whether a question is answered', () => {
  const at = (path: StepPath, value?: Json) => {
    const done = edit(refund, { do: 'setField', file: ACTION, path, ...(value !== undefined && { value }) })
    if (!done.ok) throw new Error(done.problem.message)
    const field = form(done.files, ACTION).input
    return isComplete((field.kind === 'group' ? field.fields : []).find(({ name }) => name === path[0])!)
  }
  test('everything in the examples is an answer', () => {
    for (const files of EXAMPLES) {
      for (const file of files.keys()) {
        if (partOfPath(file)?.part === 'actions') expect([file, isComplete(form(files, file))]).toEqual([file, true])
      }
    }
  })
  test.each<[string, StepPath, Json | undefined, boolean]>([
    ['nothing', ['limit'], undefined, false],
    ['the form of a limit without its numbers', ['limit'], { count_of: 'actions' }, false],
    ['a limit without its time', ['limit'], { count_of: 'actions', max: 3, for: 'agent' }, false],
    ['a whole limit', ['limit'], { count_of: 'actions', max: 3, for: 'agent', per: 'day' }, true],
    ['no limit without a reason', ['limit'], { max: 'none' }, false],
    ['no limit with an empty reason', ['limit'], { max: 'none', reason: '' }, false],
    ['no limit with a reason', ['limit'], { max: 'none', reason: 'It only writes a note.' }, true],
    ['no limit in a list', ['limit'], [], false],
    ['a list with one that is open', ['limit'], [{ max: 'none', reason: 'a' }, { count_of: 'actions' }], false],
    ['a person who is not named', ['approval'], { by: '' }, false],
    ['nobody, and why', ['approval'], { when: 'never', reason: 'It only writes a note.' }, true],
    ['a word', ['effect'], 'final', true],
    ['null, which says that there is none', ['undo'], null, true],
    ['the name of something that is not there', ['connection'], 'elsewhere', false],
    // The check says that it is wrong. An answer it is
    ['a value that is wrong', ['approval'], { by: 'role:finance-lead', when: 'tomorrow', deadline: 'soon', stand_in: 'x' }, true],
  ])('%s', (_, path, value, isAnswer) => expect(at(path, value)).toBe(isAnswer))
})

describe('conditions over rows and formulas', () => {
  const sales = good('sales')
  test('a formula and a condition are expressions, and get the columns by their names', () => {
    for (const [file, path] of [['ontology/numbers/turnover.yaml', ['formula']], ['ontology/numbers/turnover.yaml', ['where']], ['ontology/objects/order.yaml', ['questions', 'rows', 0, 'where']]] as const) {
      expect([file, fieldAt(sales, file, [...path])]).toMatchObject([file, { input: { kind: 'text', form: 'expression' }, takes: { form: 'expression', into: null } }])
    }
    const names = (file: string, path: StepPath) => referencesFor(sales, file, path).map(({ text }) => text)
    expect(names('ontology/numbers/new-customers.yaml', ['formula'])).toEqual(['customer_no', 'name', 'segment', 'since', 'blocked', 'address', 'labels', 'contact'])
    expect(names('ontology/objects/order.yaml', ['questions', 'rows', 1, 'where']).slice(-2)).toEqual(['${person.email}', '${person.id}'])
    expect(referencesFor(sales, 'ontology/numbers/turnover.yaml', ['formula']).find(({ name }) => name === 'net_amount')?.type.kind).toBe('decimal')
  })
})
