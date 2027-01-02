/** BLD-3: filters with several values, the words above the list, the columns that a person chooses, and what a note says. */
import { describe, expect, test } from 'bun:test'
import { STUDIO_REGISTRY_COLUMNS, type StudioNoteOffer, type StudioRegistryColumn, type StudioRegistryItem, type StudioRegistryList } from '@nexgile/platform-client'
import { createInstance, type TFunction } from 'i18next'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { endsIn } from '../Between'
import { moved } from '../ColumnsDialog'
import { choicesIn } from '../FieldsCard'
import { betweenWords, chipWords, filtersToAdd, languageWords, noteValueWords, optionsOf, wayOf } from '../filter-words'
import { asksOf, chipsOf, columnsOf, EVERYTHING, FILTER_NAMES, filtersOf, filtersPath, flipped, isFiltered, isSameFilters, noteKey, onlyFilters, withFilters, withoutChip, wordsOf } from '../filters'
import { allColumns, columnWords, FIRST_COLUMNS, isSameColumn, noteOf, problemWords, valueWords } from '../note-words'
import { draftOf, valuesIn } from '../NoteFields'
import { canKeep } from '../SidePanel'

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const t = i18n.t as TFunction
const [ID, DAY, OTHER] = ['01a2b336-7bb1-76a8-b5a0-0ad7af9be8f6', '01a2b336-7bb1-76a8-b5a0-0ad7af9be8f7', '01a2b336-7bb1-76a8-b5a0-0ad7af9be8f8']

const zeros = <K extends string>(...names: K[]) => Object.fromEntries(names.map((name) => [name, 0])) as Record<K, number>
const offer = (note: string, field: string | null, name: string, kind: StudioNoteOffer['kind']): StudioNoteOffer => ({ note, field, name, kind, filled: 1, empty: 2, misfits: 0 })
const choices = {
  does: { answers: 3, looks: 1, acts: 2 }, states: { ...zeros('answers', 'no_answer', 'not_heard', 'not_asked', 'works', 'tried', 'released'), draft: 6 }, kinds: { own: 6, outside: 0 },
  starts: { ...zeros('hand', 'event', 'chat_program', 'program', 'agent'), chat: 2, schedule: 1 }, answers: zeros('text', 'object', 'file'), can: zeros('files', 'memory', 'code', 'computer', 'people', 'agents', 'public'), used: zeros('within_7', 'within_30', 'over_30', 'over_90', 'never'),
  newest: 1, older: 2, versions: [{ version: '1.8.0', count: 2 }], languages: [{ language: 'de', count: 3 }, { language: 'none', count: 1 }], nobody: 1, owners: [], inNoFolder: 6, folders: [], tags: [], models: [], tools: [], runtimes: [], projects: [],
  notes: [offer(ID, ID, 'SAP module', 'choice'), offer(DAY, DAY, 'Data protection check', 'day'), offer('Asks before', null, 'Asks before', 'text')],
} as unknown as StudioRegistryList['choices']
const said = { choices, people: [{ id: OTHER, name: 'Olivia Owner' }] } as Pick<StudioRegistryList, 'choices' | 'people'>

describe('a filter with several values', () => {
  test('stands in the address once for each value, and in one order, however somebody chose', () => {
    const one = filtersOf('starts=schedule&starts=chat&can=files&starts=chat')
    expect(one).toEqual({ ...EVERYTHING, starts: ['chat', 'schedule'], can: 'files' })
    expect(filtersPath('acme', one)).toBe('/o/acme/studio/agents?starts=chat&starts=schedule&can=files')
    expect(isSameFilters(one, withFilters(EVERYTHING, { can: ['files'], starts: ['schedule', 'chat'] }))).toBe(true)
  })
  test('keeps every one of the filters, the notes and the columns, and reads them again', () => {
    const query = `does=acts&starts=chat&can=files&answer=object&version=1.8.0&version=older&used=over_30&cost=10..&made=..2026-05-12&changed=2026-05-01..2026-05-12&language=de&state=works&owner=nobody&folder=none&tag=a&tag=b&model=main&tool=read%3Aget-invoice&kind=own&runtime=${ID}&project=${ID}&note=SAP+module%3AFI&incomplete=yes&unused=yes&sort=changed&columns=version&columns=does&columns=note%3A${ID}`
    const filters = filtersOf(query)
    expect(FILTER_NAMES.filter((name) => filters[name] === undefined)).toEqual([])
    expect(filtersPath('acme', filters)).toBe(`/o/acme/studio/agents?${query}`)
    // the order of the columns is what somebody chose
    expect(columnsOf(filters)).toEqual(['version', 'does', `note:${ID}`])
  })
  test('leaves out what is no such word, and the others hold', () => {
    const filters = filtersOf('starts=chat&starts=magic&can=__proto__&cost=ten..&made=2026-13-01..&changed=yesterday&columns=secret&columns=cost&columns=cost&note=no-colon&answer=text')
    expect(filters).toEqual({ ...EVERYTHING, starts: 'chat', answer: 'text', columns: ['cost'] })
  })
  test('a press takes a value in, and the next press takes it out', () => {
    const [one, two] = [flipped(EVERYTHING, 'starts', 'chat'), flipped(flipped(EVERYTHING, 'starts', 'chat'), 'starts', 'agent')]
    expect([wordsOf(one, 'starts'), wordsOf(two, 'starts'), wordsOf(flipped(two, 'starts', 'chat'), 'starts'), flipped(one, 'starts', 'chat')]).toEqual([['chat'], ['agent', 'chat'], ['agent'], EVERYTHING])
  })
  test('the columns leave nothing out, but a list with other columns can be kept', () => {
    const wide = withFilters(EVERYTHING, { columns: ['cost'] })
    expect([isFiltered(wide), canKeep(wide, []), canKeep(EVERYTHING, []), onlyFilters(withFilters(wide, { sort: 'cost', tag: 'a' }))]).toEqual([false, true, false, { ...EVERYTHING, tag: 'a' }])
  })
})

describe('the words above the list', () => {
  const chip = (query: string) => { const filters = filtersOf(query); return chipsOf(filters).map((one) => chipWords(t, one, filters, said)) }
  test('say what each filter leaves, as in the drawing', () => {
    expect(chip('starts=schedule&starts=chat&can=files&answer=object&version=older&used=over_30&note=SAP+module%3AFI')).toEqual([
      'Starts by: schedule or chat', 'Can: reads files', 'Answer: object', 'Older than the newest', 'Last used: over 30 days ago', 'SAP module: FI',
    ])
  })
  test('two ends, or one', () => {
    expect(chip('cost=10..100')).toEqual(['Cost, 30 days: $10.00 to $100.00'])
    expect(chip('made=2026-05-12..')).toEqual(['Made: from May 12, 2026'])
    expect(chip('changed=..2026-05-12')).toEqual(['Changed: up to May 12, 2026'])
    expect([betweenWords(t, ['5', '5'], String), betweenWords(t, [null, null], String)]).toEqual(['5', ''])
  })
  test('one note is one filter, whether it is called by its field or its name, and more values of it stand beside each other', () => {
    const filters = filtersOf(`note=${ID}%3AFI&note=${ID}%3AHR&note=asks+BEFORE%3A&note=Asks+before%3A%2A`)
    const chips = chipsOf(filters)
    expect(chips.map((one) => chipWords(t, one, filters, said))).toEqual(['SAP module: FI or HR', 'Asks before: something is there or empty'])
    expect(asksOf(filters, chips[0]!)).toHaveLength(2)
    expect(withoutChip(filters, chips[0]!).note).toEqual(['Asks before:*', 'asks BEFORE:'])
    expect(withoutChip(withFilters(EVERYTHING, { starts: ['chat'], can: ['files'] }), 'starts')).toEqual({ ...EVERYTHING, can: 'files' })
  })
  test('a person by the name, a day and a number in the way of the language', () => {
    expect([noteValueWords(OTHER, 'person', said.people), noteValueWords('2026-05-12', 'day'), noteValueWords('1250.5', 'number'), noteValueWords('0.0000001', 'number'), noteValueWords('soon', 'day'), noteValueWords('many', 'number')])
      .toEqual(['Olivia Owner', 'May 12, 2026', '1,250.5', '0.0000001', 'soon', 'many'])
  })
  test('more than three values are counted, and one that nobody has any more is said to be gone', () => {
    expect(chip('starts=hand&starts=event&starts=chat&starts=agent')).toEqual(['Starts by: 4 chosen'])
    expect(chip('model=old')).toEqual([`Model: ${t('studio.registry.filter.gone')}`])
  })
  test('a filter that is about to be chosen stands there already, in its place', () => {
    expect([chipsOf(filtersOf('can=files'), 'starts'), chipsOf(EVERYTHING, noteKey('SAP module')), chipsOf(filtersOf('note=SAP+module%3AFI'), noteKey('sap MODULE'))]).toEqual([['starts', 'can'], ['note:sap module'], ['note:sap module']])
  })
  test('offers only filters with something to choose from, not those that are there, and each note', () => {
    const keys = (query: string) => filtersToAdd(t, said, filtersOf(query), chipsOf(filtersOf(query))).map(({ key }) => key)
    expect(keys('')).toContain('starts')
    for (const none of ['model', 'tool', 'runtime', 'project', 'tag', 'incomplete', 'unused']) expect(keys('')).not.toContain(none)
    expect(keys('starts=chat&note=SAP+module%3AFI')).not.toContain('starts')
    expect(keys('starts=chat&note=SAP+module%3AFI').filter((key) => key.startsWith('note:'))).toEqual([noteKey(DAY), 'note:asks before'])
    expect([wayOf('cost'), wayOf('made'), wayOf('note:x'), wayOf('incomplete'), wayOf('tag')]).toEqual(['money', 'days', 'note', 'flag', 'list'])
  })
  test('every word of a filter has a text, and a language its name', () => {
    for (const name of FILTER_NAMES) if (name !== 'note') for (const { label } of optionsOf(t, name, said, EVERYTHING)) expect(label).not.toContain('studio.')
    expect([languageWords(t, 'de'), languageWords(t, 'none'), languageWords(t, '?')]).toEqual(['German', 'too few words to tell', '?'])
  })
})

describe('from here to there', () => {
  test('one end can be missing, and a comma or a point stands before the cents', () => {
    expect([endsIn('money', ['12,50', null]), endsIn('number', [' -3 ', '4.5']), endsIn('days', ['2026-05-01', '2026-05-12']), endsIn('money', ['', null])]).toEqual([{ ends: ['12.50', null] }, { ends: ['-3', '4.5'] }, { ends: ['2026-05-01', '2026-05-12'] }, { ends: [null, null] }])
  })
  test('what is no number, what can be two numbers, and the wrong order', () => {
    for (const typed of ['ten', '1,250', '1.250', '-1.250', '1.250,00', '1e5', '-', '0x10', '٣']) expect(endsIn('number', [typed, null])).toEqual({ wrong: 'number' })
    expect([endsIn('money', ['-1', null]), endsIn('money', ['10', '9.99']), endsIn('days', ['2026-05-12', '2026-05-01'])]).toEqual([{ wrong: 'number' }, { wrong: 'order' }, { wrong: 'order' }])
  })
})

describe('the columns', () => {
  test('each one has a name, those of the notes too', () => {
    const all = allColumns(said)
    expect(all).toHaveLength(STUDIO_REGISTRY_COLUMNS.length + 3)
    for (const column of all) expect(columnWords(t, column, said)).not.toMatch(/^(studio\.|note:)/)
    expect(new Set(all.map((column) => columnWords(t, column, said))).size).toBe(all.length)
    expect([columnWords(t, 'note:sap module', said), columnWords(t, 'note:gone', said)]).toEqual(['SAP module', 'gone'])
    expect(FIRST_COLUMNS.every((column) => all.includes(column))).toBe(true)
  })
  test('a note is one column, by its field or its name', () => {
    const same = (a: string, b: string) => isSameColumn(a as StudioRegistryColumn, b as StudioRegistryColumn, said)
    expect([same(`note:${ID}`, 'note:SAP Module'), same(`note:${ID}`, `note:${DAY}`), same('cost', 'cost'), same('cost', `note:${ID}`), same('note:gone', 'note:lost')]).toEqual([true, false, true, false, false])
  })
  test('one goes to the left or to the right, and not over the end', () => {
    expect([moved(['a', 'b', 'c'], 2, -1), moved(['a', 'b'], 0, 1), moved(['a', 'b'], 0, -1), moved(['a', 'b'], 1, 1)]).toEqual([['a', 'c', 'b'], ['b', 'a'], ['a', 'b'], ['a', 'b']])
  })
})

describe('what a note says', () => {
  const value = (...values: string[]) => ({ values, person: null, isCut: false })
  test('several choices with a comma, a person by the name, and a long text that goes on', () => {
    expect([valueWords(t, value('FI', 'HR'), 'choice'), valueWords(t, { ...value(OTHER), person: { id: OTHER, name: 'Olivia Owner' } }, 'person'), valueWords(t, { ...value('Long'), isCut: true }, 'text')]).toEqual(['FI, HR', 'Olivia Owner', 'Long…'])
    for (const problem of ['no_number', 'no_day', 'no_choice', 'one_choice', 'no_member'] as const) expect(problemWords(t, problem)).toEndWith('.')
  })
  test('is found by its field and by its name', () => {
    const item = { notes: [{ field: ID, name: 'SAP module', kind: 'choice', value: null, revision: 1 }] } as unknown as StudioRegistryItem
    expect([noteOf(item, ID)?.revision, noteOf(item, 'sap  Module')?.revision, noteOf(item, DAY)]).toEqual([1, 1, undefined])
  })
  test('goes to the service without what is empty, and a person by the id', () => {
    expect([valuesIn({ kind: 'choice' }, { values: [' FI ', ' '], person: null }), valuesIn({ kind: 'person' }, draftOf({ values: ['x'], person: { id: OTHER, name: null } })), valuesIn({ kind: 'person' }, draftOf(null))]).toEqual([['FI'], [OTHER], []])
  })
  test('choices stand one in each line, each of them once', () => expect(choicesIn('FI\n  CO \r\n\nfi\nReal   estate')).toEqual(['FI', 'CO', 'Real estate']))
})
