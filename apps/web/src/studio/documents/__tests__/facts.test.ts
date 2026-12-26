/** What the page of the facts does to the files of a project (#1774): nothing holds without a person, and every press leaves a package that is right. */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { thingsCalled } from '@nexgile/agent-spec/graph'
import { addFact, approve, makeOne, passage, stateOf, takeOut, tellApart } from '../facts'

const entry = 'state: approved\nsource: { kind: person, ref: Mia }\nowner: role:lead\nvalid: { from: 2026-01-01, until: null }\n'
const object = (id: string) => `id: ${id}\ntitle: The ${id}\nkey: [id]\nfields: { id: { type: string } }\n${entry}`
const link = (id: string, from: string, to: string, many: string) => `id: ${id}\ntitle: ${id}\nfrom: { object: ${from}, fields: [id] }\nto: { object: ${to}, fields: [id] }\nmany: ${many}\n${entry}`
const doc = (id: string, ...lines: string[]) => `---\nid: ${id}\ntitle: ${id}\n---\n\n# ${id}\n\n${lines.join('\n\n')}\n`
const facts = (id: string, things: string[], ...said: string[]) => `id: ${id}\nthings:\n${things.map((line) => `  ${line}\n`).join('')}facts:\n${said.map((line) => `  # read by hand\n  - { ${line} }\n`).join('')}`
const FILES: PackageFiles = new Map(Object.entries({
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: plant\nversion: 1.0.0\ntitle: Plant\ndescription: A plant.\nowner: role:lead\n',
  'ontology/objects/supplier.yaml': object('supplier'), 'ontology/objects/part.yaml': object('part'), 'ontology/objects/site.yaml': object('site'),
  'ontology/links/supplies.yaml': link('supplies', 'supplier', 'part', 'both'), 'ontology/links/stands-in.yaml': link('stands-in', 'part', 'site', 'from'),
  'documents/contract.md': doc('contract', 'Alder supplies the valve.', 'Birch does not supply the hose.'),
  'documents/plan.md': doc('plan', 'Alder GmbH supplies the hose. The valve is in Lyon.', 'The valve is in Turin.'),
  'facts/contract.yaml': facts('contract', ['alder: { kind: supplier, name: Alder }', 'birch: { kind: supplier, name: Birch }', 'valve: { kind: part, name: Valve }', 'hose: { kind: part, name: Hose }'],
    'id: a, from: alder, link: supplies, to: valve, words: Alder supplies the valve., state: draft', 'id: b, from: birch, link: supplies, to: hose, words: Birch supplies the hose., state: draft'),
  'facts/plan.yaml': facts('plan', ['alder-gmbh: { kind: supplier, name: Alder, also: [Alder GmbH] }', 'hose: { kind: part, name: Hose }', 'valve: { kind: part, name: Valve }', 'lyon: { kind: site, name: Lyon }', 'turin: { kind: site, name: Turin }'],
    'id: a, from: alder-gmbh, link: supplies, to: hose, words: Alder GmbH supplies the hose., state: approved', 'id: b, from: valve, link: stands-in, to: lyon, words: The valve is in Lyon., state: approved', 'id: c, from: valve, link: stands-in, to: turin, words: The valve is in Turin., state: approved'),
}).map(([path, text]) => [path, new TextEncoder().encode(text)]))
const modelOf = (files: PackageFiles) => readPackage(files).package.model
const textOf = (files: PackageFiles, path: string) => new TextDecoder().decode(files.get(path))
const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles => {
  const next = commands.reduce((now, command) => {
    const done = edit(now, command)
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }, files)
  expect(checkPackage(next).findings.filter(({ severity }) => severity === 'error')).toEqual([])
  return next
}
const press = (make: (model: ReturnType<typeof modelOf>) => Command[], files = FILES) => {
  const next = after(files, make(modelOf(files)))
  return { files: next, model: modelOf(next), state: stateOf(modelOf(next)) }
}

test('what waits, what cannot be approved, and what stands around the words', () => {
  const { waiting, gone, graph } = stateOf(modelOf(FILES))
  expect(waiting).toEqual([{ document: 'contract', drafts: [expect.objectContaining({ id: 'a' })], wrong: [expect.objectContaining({ id: 'b' })] }])
  expect([gone, graph.facts.length, graph.contradictions.length]).toEqual([[], 3, 1])
  expect(passage(modelOf(FILES), { document: 'plan', fact: modelOf(FILES).facts.plan!.facts[1]! })).toBe('Alder GmbH supplies the hose. The valve is in Lyon.')
})

describe('one press', () => {
  test('approves a fact, and the comments of the file stay', () => {
    const { state, files } = press((model) => approve(model, 'contract', ['a']))
    expect(state.graph.facts.map(({ document, id }) => `${document}/${id}`)).toEqual(['contract/a', 'plan/a', 'plan/b', 'plan/c'])
    expect(textOf(files, 'facts/contract.yaml').match(/# read by hand/g)).toHaveLength(2)
  })
  test('takes facts out with the things that nobody names any more, and the last one with the file', () => {
    const { model } = press((before) => takeOut(before, 'contract', ['b']))
    expect(Object.keys(model.facts.contract!.things)).toEqual(['alder', 'valve'])
    expect(press((before) => takeOut(before, 'contract', ['a', 'b'])).files.has('facts/contract.yaml')).toBe(false)
  })
  test('ends a contradiction', () => expect(press((model) => takeOut(model, 'plan', ['c'])).state.graph.contradictions).toEqual([]))
  test('changes hundreds of facts at once', () => {
    const many = Array.from({ length: 400 }, (_, at) => ({ id: `f${at}`, from: 'alder', link: 'supplies', to: `p${at}`, words: 'Alder supplies the valve.', state: 'draft' }))
    const things = Object.fromEntries([['alder', { kind: 'supplier', name: 'Alder' }], ...many.map(({ to }) => [to, { kind: 'part', name: to }])])
    const files = after(FILES, [{ do: 'removeThing', part: 'facts', id: 'contract' }, { do: 'addThing', part: 'facts', id: 'contract', value: { things, facts: many } }])
    expect(press((model) => approve(model, 'contract', many.map(({ id }) => id)), files).state.graph.facts).toHaveLength(403)
  })
})

describe('two names', () => {
  const approved = press((model) => approve(model, 'contract', ['a'])).files
  test('that could be one thing are shown, and become one in every document, each with its own words', () => {
    expect(stateOf(modelOf(approved)).same.map(([one, other]) => [one.id, other.id])).toEqual([['alder', 'alder-gmbh']])
    const { model, state } = press((before) => makeOne(before, 'alder', 'alder-gmbh'), approved)
    expect(state.same).toEqual([])
    expect(thingsCalled(state.graph, 'alder gmbh').things.map(({ id, facts: own }) => [id, own.map(({ document }) => document)])).toEqual([['alder', ['contract', 'plan']]])
    expect(model.facts.plan!.things.alder).toEqual({ kind: 'supplier', name: 'Alder', also: ['Alder GmbH'] })
  })
  test('in one document lose what they said about each other and what they said twice', () => {
    const { model } = press((before) => makeOne(before, 'lyon', 'turin'), approved)
    expect(model.facts.plan!.facts.map(({ id }) => id)).toEqual(['a', 'b'])
    expect(model.facts.plan!.things.lyon).toEqual({ kind: 'site', name: 'Lyon', also: ['Turin'] })
  })
  test('stay two when a person says what tells them apart', () => {
    const { state } = press((before) => tellApart(before, { alder: 'The one in Ulm', 'alder-gmbh': 'The one in Kiel' }), approved)
    expect([state.same, state.graph.things.get('alder-gmbh')!.about]).toEqual([[], ['The one in Kiel']])
  })
})

describe('a fact that a person writes', () => {
  test('holds at once, and a known name means the known thing', () => {
    const { state, model } = press((before) => addFact(before, { document: 'contract', link: 'supplies', from: 'alder', to: 'Pump ', words: ' Alder supplies the valve. ' }))
    expect(model.facts.contract!.facts.at(-1)).toEqual({ id: 'alder-pump', from: 'alder', link: 'supplies', to: 'pump', words: 'Alder supplies the valve.', state: 'approved' })
    expect(state.graph.things.get('pump')).toMatchObject({ kind: 'part', names: ['Pump'] })
  })
  test('makes the file of a document that has none, and takes the thing of another document', () => {
    const none = press((before) => takeOut(before, 'contract', ['a', 'b'])).files
    const { model } = press((before) => addFact(before, { document: 'contract', link: 'supplies', from: 'Alder GmbH', to: '配件', words: 'Alder supplies the valve.' }), none)
    expect(model.facts.contract).toEqual({ id: 'contract', things: { 'alder-gmbh': { kind: 'supplier', name: 'Alder GmbH' }, part: { kind: 'part', name: '配件' } }, facts: [{ id: 'alder-gmbh-part', from: 'alder-gmbh', link: 'supplies', to: 'part', words: 'Alder supplies the valve.', state: 'approved' }] })
  })
  test('that is there already as a draft becomes that one', () => {
    const { model } = press((before) => addFact(before, { document: 'contract', link: 'supplies', from: 'Alder', to: 'Valve', words: 'Alder supplies the valve.' }))
    expect(model.facts.contract!.facts.map(({ id, state }) => `${id} ${state}`)).toEqual(['a approved', 'b draft'])
  })
})
