/** Each thing that the format of a package got with the new parts of Studio has a switch (docs/agents/new-parts.md), and what was there before has none. */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { READY } from '../../app-store/index.ts'
import { good } from '../../check/__tests__/helpers.ts'
import { edit } from '../../edit/index.ts'
import { FUNCTION_NAMES } from '../../expr/index.ts'
import { fixtureRoot } from '../../schema/__tests__/fixtures.ts'
import { choicesOf, waysOf } from '../../forms/ways.ts'
import { jsonSchemaOf, type JsonSchema } from '../../hints/json-schema.ts'
import { PART_NAMES, type PartName, type StepKind, type StepPath } from '../../schema/index.ts'
import { GROUP_OF_PART, groupsOfField, groupsOfFunction, groupsOfReference, groupsOfStep, groupsOfWay, groupsOfWord, isOfOtherKind, isOn, newPartsIn, waysGroup, type NewPartsGroup } from '../index.ts'

interface Offer {
  /** `goal`, `effect = final` or `call ? query`: a field, a word that it can have, and one of several forms of a place. */
  line: string
  groups: readonly NewPartsGroup[] | undefined
}

/**
 * Everything that a form can offer in one kind of file, and of something new only the whole. How a value describes itself (`value`), and what stands in a step (`steps.*`), are
 * the same everywhere, and here once.
 */
function offersOf(part: PartName): Offer[] {
  const root = jsonSchemaOf(part)
  const said = new Map<string, Offer>()
  const seen = new Set<string>()
  const flat = (schema: JsonSchema, depth = 0): JsonSchema[] => {
    if (depth > 20) return []
    if (schema.$ref !== undefined) return flat(root.$defs?.[schema.$ref.split('/').at(-1)!] ?? root, depth + 1)
    return (schema.anyOf ?? schema.oneOf ?? schema.allOf)?.flatMap((one) => flat(one, depth + 1)) ?? [schema]
  }
  /** Whether it was there before: what is inside of something new has its switch, and is not said here. */
  const say = (line: string, groups: Offer['groups']): boolean => {
    if (!said.has(line)) said.set(line, { line, groups })
    return groups === undefined
  }
  /** `at`: how it is said here. `path`: a place where it stands. */
  const walk = (schema: JsonSchema, at: string, path: StepPath) => {
    const all = flat(schema)
    const words = choicesOf(all)
    if (words) return words.forEach((word) => void say(`${at} = ${String(word)}`, groupsOfWord(part, path, word)))
    const ways = waysOf(all)
    const ids = ways.map(({ id }) => id)
    const isStep = ids.includes('agent') && ids.includes('parallel')
    const place = isStep ? 'steps.*' : ids.includes('string') && ids.includes('array') && ids.includes('object') ? 'value' : at
    if (place !== at) {
      if (seen.has(place)) return
      seen.add(place)
    }
    const old = new Set(ids.filter((id) => say(`${place} ? ${id}`, isStep ? groupsOfStep(id as StepKind) : groupsOfWay(part, waysGroup(ids, path), id))))
    for (const one of all) {
      const way = ways.length > 1 ? ways.find((other) => other.schema === one)?.id : undefined
      if (way !== undefined && !old.has(way)) continue
      const here = way === undefined ? place : `${place}[${way}]`
      for (const [name, inner] of Object.entries(one.properties ?? {})) {
        const line = here === '' ? name : `${here}.${name}`
        // the fields that only one kind of connection has show with this kind, which has its own switch
        const isOfKind = part === 'connections' && isOfOtherKind(name, 'sql')
        if (say(line, isOfKind ? ['cnx', 'kbs'] : groupsOfField(part, [...path, name], way))) walk(inner, line, [...path, name])
      }
      const inner = one.items ?? (typeof one.additionalProperties === 'object' ? one.additionalProperties : undefined)
      if (inner) walk(inner, `${here}.*`, [...path, one.items ? 0 : 'somebody'])
    }
  }
  walk(root, '', [])
  return [...said.values()]
}

/** What the format had before the plan (28 December 2026), as `offersOf` says it. Nothing is added here: a new field gets a group in `../index.ts`. */
const BEFORE = JSON.parse(readFileSync(new URL('./format-before.json', import.meta.url), 'utf8')) as Partial<Record<PartName, Record<string, string>>>
const OF_BEFORE = Object.keys(BEFORE) as PartName[]
const linesOf = (part: PartName): Set<string> => new Set(Object.entries(BEFORE[part] ?? {}).flatMap(([start, names]) => names.split(' ').map((name) => `${start}${name}`)))
test('a kind of file has a switch exactly when it was not there before', () => {
  const isNew = (part: PartName) => Object.hasOwn(GROUP_OF_PART, part)
  // a policy is one text, without a field
  expect(PART_NAMES.filter((part) => !isNew(part)).sort()).toEqual([...OF_BEFORE, 'policies' as const].sort())
})

test.each(OF_BEFORE)('%s: what the format got since then has a switch, and what was there has none', (part) => {
  const before = linesOf(part)
  const offers = offersOf(part)
  expect(before.size).toBeGreaterThan(2)
  expect({ part, 'needs a group in src/new-parts': offers.filter(({ line, groups }) => groups === undefined && !before.has(line)).map(({ line }) => line) }).toEqual({ part, 'needs a group in src/new-parts': [] })
  expect({ part, 'was there before, and is hidden': offers.filter(({ line, groups }) => before.has(line) && groups !== undefined).map(({ line }) => line) }).toEqual({ part, 'was there before, and is hidden': [] })
})

test('a function of an expression has a switch exactly when it was not there before', () => {
  const before = 'contains starts_with ends_with matches lower trim len number decimal round min max days_between today where sort first unique pick sum join one_of is_missing'.split(' ')
  expect(FUNCTION_NAMES.filter((name) => groupsOfFunction(name) === undefined)).toEqual(before)
  expect([groupsOfFunction('merge'), groupsOfFunction('toString'), groupsOfFunction('minutes_between')]).toEqual([['flw'], undefined, ['map']])
})

describe('where a field stands', () => {
  test('a step in another one, and the names that a person chose, make no difference', () => {
    expect(groupsOfField('workflows', ['steps', 2, 'package'])).toEqual(['flw'])
    expect(groupsOfField('workflows', ['steps', 2, 'branches', 0, 'steps', 1, 'package'])).toEqual(['flw'])
    expect(groupsOfField('workflows', ['on_failure', 'steps', 0, 'sources'])).toEqual(['saf'])
    expect(groupsOfField('workflows', ['steps', 2, 'with', 'package'])).toBeUndefined()
    expect(groupsOfField('objects', ['fields', 'customer', 'agents_may'])).toEqual(['dat'])
    expect(groupsOfField('objects', ['fields', 'agents_may'])).toBeUndefined()
  })
  test('what a value says of itself is the same in each place, and a file that a person is asked for had its own before', () => {
    for (const [part, path] of [['agents', ['input', 'properties', 'photo']], ['reads', ['output', 'properties', 'photo', 'items']], ['objects', ['fields', 'photo']]] as const) {
      expect([part, groupsOfField(part, [...path, 'types'])]).toEqual([part, ['fil']])
      expect([part, groupsOfWord(part, [...path, 'format'], 'sql'), groupsOfWord(part, [...path, 'format'], 'date')]).toEqual([part, ['saf'], undefined])
    }
    expect(groupsOfField('workflows', ['steps', 0, 'form', 'photo', 'types'])).toBeUndefined()
  })
  test('one name can be new in one form of a call and old in another', () => {
    expect([groupsOfField('reads', ['call', 'where'], 'search'), groupsOfField('reads', ['call', 'where'], 'table'), groupsOfField('reads', ['call', 'where'])]).toEqual([['kbs'], undefined, undefined])
    expect([groupsOfField('documents', ['fields']), groupsOfField('objects', ['fields'])]).toEqual([['kbs'], undefined])
  })
  test('a judge and a number are new as a whole: their own switch is enough', () => {
    expect([groupsOfField('judges', ['shape', 'properties', 'photo', 'types']), groupsOfWord('numbers', ['output', 'format'], 'sql'), groupsOfWay('examples', 'call', 'question')]).toEqual([undefined, undefined, undefined])
  })
})

test('who asks is a value of a run that came with the conversations', () => {
  expect([groupsOfReference('run.person.email'), groupsOfReference('run.id'), groupsOfReference('input.run.person.email')]).toEqual([['cht'], undefined, undefined])
})

test('what came with two groups is offered as soon as one of them is on, and what has none always', () => {
  expect([isOn(['cnx', 'fil'], new Set(['fil'])), isOn(['cnx', 'fil'], new Set(['dat'])), isOn(undefined, new Set())]).toEqual([true, false, true])
})

describe('what of a package came with new parts', () => {
  const inFixture = (name: string) => newPartsIn(filesOf(join(fixtureRoot, name)))
  const groupsIn = (found: ReturnType<typeof newPartsIn>) => [...new Set(found.flatMap(({ groups }) => groups))].sort()

  test('is nothing in the examples of before', () => {
    for (const name of ['refund', 'credit', 'complaints', 'smallest']) expect([name, inFixture(name)]).toEqual([name, []])
  })
  test('of the map over several sources is found at each place: things, words, and the sides of a link, how many of its rows have no partner, and the number that name a thing, a table of rates, and where a copy comes from', () => {
    const found = newPartsIn(filesOf(join(fixtureRoot, 'one-customer'))).filter(({ groups }) => groups.includes('map')).map(({ file, path }) => [file.split('/')[1], path.join('.')].join(' '))
    expect([...new Set(found)].sort()).toEqual(['links company_map', 'links from.key_rule', 'links from.thing', 'links missing', 'links to.key_rule', 'links to.thing', 'numbers company_map', 'numbers looks_back', 'numbers rates', 'numbers tax', 'numbers thing', 'objects company_map', 'objects rates', 'things ', 'words '])
  })
  test('of a match is the whole file', () => {
    expect(newPartsIn(good('client-by-name')).filter(({ file }) => file.startsWith('ontology/matches/'))).toEqual([{ file: 'ontology/matches/callers-and-accounts.yaml', path: [], name: 'matches', groups: ['map'] }])
  })
  test('is named with its file and its place, and not again for what stands inside of it', () => {
    expect(inFixture('parts-offer').map(({ file, path, name, groups }) => `${file} ${path.join('.')} ${name}: ${groups.join()}`)).toEqual(['workflows/offer.yaml steps.0 kind: plan: flw', 'workflows/offer.yaml steps.1 kind: data: flw'])
    const talks = inFixture('talks').filter(({ file }) => file === 'agents/refunds.yaml')
    expect(talks.map(({ path, name }) => [path, name])).toEqual([[['chat'], 'chat']])
    expect(inFixture('parcels').map(({ name }) => name)).toEqual(['kind: a2a', 'skill', 'skill', 'skill'])
    expect(groupsIn(inFixture('everything'))).toEqual(['cht', 'cnx', 'dat', 'fil', 'flw', 'kbs', 'lib', 'mem', 'qua', 'saf', 'sbx'])
  })
  test('is found in a step inside of another one, and as a value: who asks', () => {
    const files = filesOf(join(fixtureRoot, 'refund'))
    const done = edit(files, { do: 'setField', file: 'workflows/refund.yaml', path: ['steps', 3, 'branches', 0, 'steps', 0, 'with', 'amount'], value: 'decimal(${run.person.email})' })
    if (!done.ok) throw new Error(done.problem.message)
    expect(newPartsIn(done.files)).toEqual([{ file: 'workflows/refund.yaml', path: ['steps', 3, 'branches', 0, 'steps', 0, 'with', 'amount'], name: 'run.person', groups: ['cht'] }])
  })
  test('is found in an expression: a function that gives data another shape. A sentence with its name is none', () => {
    const files = filesOf(join(fixtureRoot, 'refund'))
    const withText = (value: string) => {
      const done = edit(files, { do: 'setField', file: 'workflows/refund.yaml', path: ['steps', 3, 'branches', 0, 'steps', 0, 'with', 'amount'], value })
      if (!done.ok) throw new Error(done.problem.message)
      return newPartsIn(done.files).map(({ name, groups }) => [name, groups])
    }
    expect(withText('working_days_between(${input.asked}, today())')).toEqual([['working_days_between()', ['flw']]])
    expect(withText('sum(group_sum(${input.rows}, "country", "amount"), "sum")')).toEqual([['group_sum()', ['flw']]])
    expect([withText('We look at the values (all of them)'), withText('days_between(${input.asked}, today())')]).toEqual([[], []])
  })
  test('a ready project of the store has nothing for which it does not say the switch', () => {
    const ready = (id: string) => ['ready', 'templates'].map((folder) => join(import.meta.dir, '../../..', folder, id)).find((folder) => existsSync(folder))!
    // A function in a rule of the project needs no page and no form: it works while its switch is off
    const isShown = ({ name }: { name: string }) => !name.endsWith('()')
    for (const { id, needs = [] } of READY) expect([id, groupsIn(newPartsIn(filesOf(ready(id))).filter(isShown))]).toEqual([id, [...needs].sort()])
  }, 60_000)
  test('a file that nobody can read has none', () => {
    expect(newPartsIn(new Map([['agents/a.yaml', new TextEncoder().encode('id: [')], ['read-me.txt', new Uint8Array()]]))).toEqual([])
  })
})
