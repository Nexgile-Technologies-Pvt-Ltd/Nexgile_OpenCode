/** The form that connects the facts of a base with a Neo4j of the company (KNW-4, #2158): what it sends, what it says is missing, and what the pages say about what is over there. */
import { describe, expect, test } from 'bun:test'
import { type Draft, draftOf, leadsElsewhere, partsIn, placeOf, problemsOf, settingsOf } from '../../http-services/form.ts'
import { textsOf } from '../../i18n/all.ts'
import { type FactOfAnswer, isTheirs, type Kinds, saidThere, withTheirs } from '../facts.ts'
import { aboutOf, type Difference, differenceText, type GraphNow, PREFIX, type Reads, readsText, stateText, type There, valueName } from '../graph.ts'
import { beginning, betweenChosen, formOfGraph, GRAPH_WORDS, likelyName, missingIn, placeAsked, secondFor, seenText, shownOf, testedAs, whyText, withAbout, withBetween, withKind, withLabel, withLink, withoutKind, withoutLink, wordsOfType } from '../graph-form.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const text = (name: string, isRequired = false) => ({ name, type: 'text' as const, isRequired, longest: 200 })
/** As the Runtime makes them from the schema of the settings. */
const FIELDS: GraphNow['fields'] = [text('host', true), { name: 'port', type: 'number', isRequired: false, least: 1, most: 65_535 }, text('database', true), text('user', true), { name: 'tls', type: 'choice', isRequired: false, choices: ['verify', 'off'], usual: 'verify' }, { name: 'ca', type: 'long_text', isRequired: false }, { name: 'at_once', type: 'number', isRequired: false, least: 1, most: 200 }]
const form = formOfGraph({ fields: FIELDS })
const typed = (about: Parameters<typeof withAbout>[1] = {}, values: Draft['values'] = { host: 'graph.example.com', port: '7687', database: 'plant', user: 'nexgile' }) => withAbout({ ...beginning(false), values }, about)
const label = (name: string, nodes = 10, properties: There['labels'][number]['properties'] = [{ name: 'serial', isName: true }]) => ({ label: name, nodes, properties })
const THERE: There = {
  isWhole: true,
  labels: [label('Machine', 1_204, [{ name: 'weight', isName: false }, { name: 'serial', isName: true }, { name: 'Name', isName: true }]), label('Site', 12), label('Person')],
  types: [
    { type: 'STANDS_AT', relations: 1_204, between: [{ from: 'Machine', to: 'Site' }], properties: ['since'] },
    { type: 'KNOWS', relations: 40, between: [{ from: 'Person', to: 'Person' }, { from: 'Person', to: 'Site' }], properties: [] },
  ],
}
const OURS = [{ id: 'machine', title: 'Machine', usual: 'Machine' }, { id: 'order', title: 'Order', usual: 'Order' }]
const MACHINES: Reads = { kinds: { machine: { label: 'Machine', name: 'serial', shows: ['weight'], same_as: 'machine' }, site: { label: 'Site', name: 'serial' } }, links: { 'stands-at': { type: 'STANDS_AT', from: 'machine', to: 'site', title: 'stands at' } } }

describe('the settings that the form writes', () => {
  test('are those of the database, and come back into the form as they were', () => {
    const draft = typed({ keeps: { prefix: 'Nx_', names: { kinds: { machine: 'Maschine' } } }, reads: MACHINES })
    const settings = settingsOf(form, draft)
    expect(settings).toEqual({ store: 'neo4j', host: 'graph.example.com', port: 7_687, database: 'plant', user: 'nexgile', keeps: { prefix: 'Nx_', names: { kinds: { machine: 'Maschine' } } }, reads: MACHINES })
    const again = draftOf(form, { base: 'spare-parts', ...settings }, false)
    expect(aboutOf(again)).toEqual(aboutOf(draft))
    expect(again.way).toBe(draft.way)
    expect(settingsOf(form, again)).toEqual(settings)
  })
  test('leave out what somebody has begun and not written', () => {
    const reads: Reads = { kinds: { machine: { label: 'Machine', name: 'serial', title: ' ', about: '', shows: [], same_as: '' } }, links: { runs: { type: 'RUNS', from: 'machine', to: 'machine', title: ' runs ', back: '', shows: [] } } }
    const settings = settingsOf(form, typed({ keeps: { prefix: ' Nx_ ', names: { kinds: { order: '' }, links: {} } }, reads }))
    expect(settings).toMatchObject({ keeps: { prefix: 'Nx_' }, reads: { kinds: { machine: { label: 'Machine', name: 'serial' } }, links: { runs: { type: 'RUNS', from: 'machine', to: 'machine', title: 'runs' } } } })
    expect(JSON.stringify(settings)).not.toContain('names')
    expect(Object.keys((settings.reads as { kinds: Record<string, object> }).kinds.machine!)).toEqual(['label', 'name'])
  })
  test('ask for the password beside the account, and for nothing about a way to sign in', () => {
    expect(partsIn(form, typed()).map(({ name, isRequired }) => [name, isRequired])).toEqual([['password', true]])
    expect(settingsOf(form, typed({ keeps: { prefix: 'Nx_' } }))).not.toHaveProperty('sign_in')
    expect([...problemsOf(form, typed({}, { host: 'graph.example.com', port: '0' }))].map(([place, { kind }]) => [place, kind])).toEqual([['port', 'outside'], ['database', 'missing'], ['user', 'missing']])
  })
  test('lead elsewhere with another machine, database or account, and not with another prefix or more labels', () => {
    const before = settingsOf(form, typed({ keeps: { prefix: 'Nx_' } }))
    for (const [name, value] of [['host', 'other.example.com'], ['port', 7_688], ['database', 'other'], ['user', 'other'], ['tls', 'off'], ['ca', 'other']] as const) expect([name, leadsElsewhere(before, { ...before, [name]: value }, 'graph')]).toEqual([name, true])
    expect(leadsElsewhere(before, settingsOf(form, typed({ keeps: { prefix: 'Other_' }, reads: MACHINES })), 'graph')).toBe(false)
  })
  test('are missed where they stand: neither of the two, a prefix that is no word, a label without a name, and two labels for one kind', () => {
    expect([...missingIn(typed())]).toEqual([['keeps', 'bases.graph.problem.neither']])
    expect([...missingIn(typed({ keeps: { prefix: '1 x' } }))]).toEqual([['keeps.prefix', 'bases.graph.problem.prefix']])
    const twice: Reads = { kinds: { a: { label: 'A', name: '', same_as: 'machine' }, b: { label: 'B', name: 'n', same_as: 'machine' } }, links: {} }
    expect([...missingIn(typed({ reads: twice }))]).toEqual([['reads.kinds.a.name', 'bases.graph.problem.name'], ['reads.kinds.b.same_as', 'bases.graph.problem.same']])
    expect(missingIn(typed({ reads: MACHINES })).size).toBe(0)
    expect(['Nx_', 'Größe_', 'a'].every((one) => PREFIX.test(one))).toBe(true)
    expect(['', '_a', '1a', 'a b', 'a-b', 'a'.repeat(21)].some((one) => PREFIX.test(one))).toBe(false)
  })
  test('of the Runtime are said at the field that they name', () => {
    expect(['settings.host', 'settings.keeps', 'settings.keeps.prefix', 'settings.keeps.names.kinds.order', 'settings.reads.kinds.machine.name', 'settings.reads.links.stands-at.from', 'secret.password'].map((field) => placeOf(form, 'none', field))).toEqual([
      'host', 'keeps', 'keeps.prefix', 'keeps.names.kinds.order', 'reads.kinds.machine.name', 'reads.links.stands-at.from', 'secret.password',
    ])
    expect(GRAPH_WORDS.field('keeps.names.kinds.order').label).toBe('bases.graph.lie')
    expect(GRAPH_WORDS.field('reads.kinds.machine.label').label).toBe('bases.graph.yours')
    expect(GRAPH_WORDS.field('ca').label).toBe('connect.field.ca')
  })
})

test('a test holds for exactly what was tested, and a look for the place alone', () => {
  const one = settingsOf(form, typed({ keeps: { prefix: 'Nx_' } }))
  const other = settingsOf(form, typed({ keeps: { prefix: 'Ny_' }, reads: MACHINES }))
  expect(testedAs(one, null)).not.toBe(testedAs(other, null))
  expect(testedAs(one, { password: 'a' })).not.toBe(testedAs(one, null))
  expect(placeAsked(one, null)).toBe(placeAsked(other, null))
  expect(placeAsked({ ...one, database: 'other' }, null)).not.toBe(placeAsked(one, null))
})

test('another administrator agrees when the facts leave the Runtime and when agents see more, and not for less', () => {
  const [none, keeps, reads] = [typed(), typed({ keeps: { prefix: 'Nx_' } }), typed({ reads: MACHINES })]
  expect(secondFor(none, keeps)).toBe('bases.graph.second.keeps')
  expect(secondFor(keeps, typed({ keeps: { prefix: 'Other_' } }))).toBeNull()
  expect(secondFor(none, reads)).toBe('bases.graph.second.reads')
  const with_ = (next: Reads) => secondFor(reads, typed({ reads: next }))
  expect(with_(withKind(MACHINES, 'machine', { shows: ['weight', 'price'] }))).toBe('bases.graph.second.reads')
  expect(with_(withKind(MACHINES, 'machine', { name: 'owner' }))).toBe('bases.graph.second.reads')
  expect(with_(withLink(MACHINES, 'stands-at', { shows: ['since'] }))).toBe('bases.graph.second.reads')
  for (const less of [withKind(MACHINES, 'machine', { shows: [], title: 'Press' }), withoutKind(MACHINES, 'site')!, withoutLink(MACHINES, 'stands-at'), withLink(MACHINES, 'stands-at', { title: 'is at', back: 'has' })]) expect(with_(less)).toBeNull()
})

describe('what agents may see of the graph that is there', () => {
  test('begins with the property that says itself that it is a name, and with the kind of ours that has the same title', () => {
    const [machine, site] = THERE.labels as [There['labels'][number], There['labels'][number]]
    expect([likelyName(machine), likelyName(site), likelyName(label('X', 1, [{ name: 'at', isName: false }]))]).toEqual(['Name', 'serial', ''])
    const one = withLabel(null, machine, OURS)
    expect(one).toEqual({ kinds: { machine: { label: 'Machine', name: 'Name', same_as: 'machine' } }, links: {} })
    // one kind of ours is not two labels at the same time
    expect(withLabel(one, label('MACHINE'), OURS).kinds).toEqual({ ...one.kinds, 'machine-2': { label: 'MACHINE', name: 'serial' } })
    // and a label can have every sign
    expect(Object.keys(withLabel(null, label('Prüf Stand/3'), OURS).kinds)).toEqual(['pruef-stand-3'])
    expect(Object.keys(withLabel(null, label('機械'), OURS).kinds)).toHaveLength(1)
  })
  test('has the relations between the chosen labels, and one that was chosen before a look, too', () => {
    const chosen = withLabel(withLabel(null, THERE.labels[0]!, []), THERE.labels[1]!, [])
    const [between, ...others] = betweenChosen(chosen, THERE)
    expect(others).toEqual([])
    expect(between).toEqual({ id: null, type: 'STANDS_AT', from: 'machine', to: 'site', relations: 1_204, properties: ['since'] })
    const open = withBetween(chosen, between!)
    expect(open.links).toEqual({ 'stands-at': { type: 'STANDS_AT', from: 'machine', to: 'site', title: 'stands at' } })
    expect(betweenChosen(open, THERE)).toEqual([{ ...between!, id: 'stands-at' }])
    // nobody has looked: what is open still stands there
    expect(betweenChosen(withLink(open, 'stands-at', { shows: ['since'] }), null)).toEqual([{ id: 'stands-at', type: 'STANDS_AT', from: 'machine', to: 'site', relations: null, properties: ['since'] }])
    // how many lead between two of several labels nobody has counted
    expect(betweenChosen(withLabel(chosen, THERE.labels[2]!, []), THERE).map(({ type, from, to, relations }) => [type, from, to, relations])).toEqual([['STANDS_AT', 'machine', 'site', 1_204], ['KNOWS', 'person', 'person', null], ['KNOWS', 'person', 'site', null]])
  })
  test('loses the relations of a label with it, and is nothing without any label', () => {
    expect(withoutKind(MACHINES, 'site')).toEqual({ kinds: { machine: MACHINES.kinds.machine! }, links: {} })
    expect(withoutKind({ kinds: { site: MACHINES.kinds.site! }, links: {} }, 'site')).toBeNull()
    expect(aboutOf(typed({ reads: { kinds: {}, links: {} } })).reads).toBeNull()
  })
  test('is read as people read it', () => {
    expect(['RUNS_AT', 'standsAt', 'Is__part_Of'].map(wordsOfType)).toEqual(['runs at', 'standsAt', 'Is part Of'])
    const seen = { id: 'machine', nodes: 1_204, named: 1_204, names: ['M-7', 'M-8'], hasIndex: true, same: null }
    expect(seenText(en, seen)).toBe('1,204 nodes, such as M-7 and M-8')
    expect(seenText(de, { ...seen, nodes: 1_205, names: ['M-7'] })).toBe('1.205 Knoten, etwa M-7. 1 hat keinen Namen, und niemand findet ihn.')
    expect(readsText(en, MACHINES)).toBe('Machine, Site · 1 relation')
    expect(readsText(en, withKind(MACHINES, 'site', { title: 'Hall' }))).toBe('Machine, Hall · 1 relation')
    expect(readsText(en, null)).toBeNull()
    expect(shownOf(en, { base: 'spare-parts', store: 'neo4j', host: 'graph.example.com', keeps: { prefix: 'Nx_' }, reads: MACHINES })).toEqual({ host: 'graph.example.com', keeps: 'They lie there, too. Our labels begin with Nx_', reads: 'Machine, Site · 1 relation' })
  })
})

test('the state is said in a word: what does not work comes before how far it is, and a change before "works"', () => {
  const state = { state: 'ready' as const, facts: 40, wanted: 40, problem: null, differences: 0 }
  const said = (next: Partial<Parameters<typeof stateText>[1]>) => stateText(en, { ...state, ...next })
  expect(said({})).toEqual({ tone: 'good', text: 'Tested, works' })
  expect(said({ differences: 2 }).text).toBe('Somebody has changed ours')
  expect(said({ state: 'fills', facts: 10 }).text).toBe('Being written, 25%')
  // it is not done before it says so itself
  expect(said({ state: 'fills' }).text).toBe('Being written, 99%')
  expect(said({ state: 'begins', facts: 0, wanted: 0 }).text).toBe('Being written, 0%')
  expect(said({ state: 'fills', problem: 'It is away.' })).toEqual({ tone: 'bad', text: 'Does not work' })
  expect(said({ state: 'goes', problem: 'It is away.' }).text).toBe('Moving here')
  expect(whyText('no_index')).toBe('bases.graph.why.noDatabase')
  expect([whyText(null), whyText('constructor')]).toEqual(['bases.graph.why.other', 'bases.graph.why.other'])
})

const MAP = { kinds: [{ id: 'part', title: 'Pump', about: '' }, { id: 'unit', title: 'Unit', about: '' }], links: [{ id: 'in', title: 'is built into', back: 'contains', from: 'part', to: 'unit', one: null, about: '' }] } as Kinds

describe('what somebody has changed over there', () => {
  const thing = { id: '1', kind: 'part', name: 'P-20' }
  const fact = { from: thing, link: 'in', to: { id: '2', kind: 'unit', name: 'U-7' } } as unknown as Difference['fact']
  const one = (next: Partial<Difference>): string => differenceText(en, MAP, { what: 'thing', id: '1', kind: 'gone', seenAt: '2026-12-30T10:00:00Z', thing, fact: null, facts: 0, changed: [], held: null, mayTakeOver: true, ...next })
  test('is a sentence for each kind of change', () => {
    expect(one({})).toBe('Pump P-20 was deleted')
    expect(one({ facts: 3 })).toBe('Pump P-20 was deleted, and 3 facts with it')
    expect(one({ what: 'fact', thing: null, fact })).toBe('“Pump P-20 is built into Unit U-7” was deleted')
    expect(one({ kind: 'changed', changed: [{ name: 'name', there: 'P-21' }, { name: 'called', there: 'Nx_Pump' }] })).toBe('Pump P-20 is called “P-21” there now')
    expect(one({ kind: 'changed', what: 'fact', thing: null, fact, changed: [{ name: 'words', there: 'x' }, { name: 'document', there: null }, { name: 'toString', there: null }, { name: 'other', there: null }] })).toBe('Pump P-20 is built into Unit U-7: changed there: words of the document, title of the document, and another value')
    expect(one({ kind: 'held', held: { name: 'P-20', by: ['STANDS_AT'], relations: 2 } })).toBe('Pump P-20 is not needed any more, and 2 relations of yours lead to it (STANDS_AT)')
    expect(one({ kind: 'held', thing: null, held: { name: null, by: ['X'], relations: 1 } })).toBe('A node of ours is not needed any more, and 1 relation of yours leads to it (X)')
  })
  test('shows letters that cannot be seen', () => {
    expect(one({ kind: 'changed', changed: [{ name: 'name', there: 'P\u202e12' }] })).not.toContain('\u202e')
    expect(valueName(de.t, 'words')).toBe('Worte des Dokuments')
  })
})

describe('an answer over both', () => {
  test('knows the words of the graph beside our own', () => {
    const view = { ...MAP, theirs: { title: 'Neo4j, database "plant"', kinds: [{ id: 'site', title: 'Site', about: '' }], links: [], same: [] } } as Parameters<typeof withTheirs>[0]
    expect(withTheirs(view).kinds.map(({ id }) => id)).toEqual(['part', 'unit', 'site'])
    const own = { ...view, theirs: null }
    expect(withTheirs(own)).toBe(own)
    expect([isTheirs('n:4:abc:7'), isTheirs('12')]).toEqual([true, false])
  })
  test('names what the graph says besides, and nothing for a fact of a document', () => {
    const graph = { title: 'Neo4j', from: { weight: '12' }, to: {}, link: { since: '2019' } } as FactOfAnswer['graph']
    expect(saidThere({ graph })).toBe('weight: 12, since: 2019')
    expect([saidThere({ graph: null }), saidThere({})]).toEqual(['', ''])
  })
})
