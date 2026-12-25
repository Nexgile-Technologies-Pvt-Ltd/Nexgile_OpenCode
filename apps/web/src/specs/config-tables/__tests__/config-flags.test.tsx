/**
 * DBR-5 (#1016): the states of feature flags in the pages of configuration tables, with the English strings: what an import
 * asks for and sends, the list of flags with the rules that name them, and the report of where the code reads them. The
 * dialogs and the list need a page: `e2e/specs/specs-feature-flags.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_USES_NO_GRAPH, CreateConfigTableBody, FEATURE_FLAG_VIEWS, FLAG_LIVE_PATHS, ImportConfigTableBody, PlatformApiError, type ConfigTableImport, type ConfigTableKind, type FeatureFlagReads } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { About, ImportedNotice, Imports } from '../ConfigTablePage'
import { FlagReadsStore } from '../flag-reads-store'
import { FlagReadsResult } from '../FlagReads'
import { Flags } from '../FlagList'
import { FlagChoices } from '../FlagChoices'
import { cellWords, FLAG_MACHINE_WORDS, NONE_KEYS, pathWords, reportOf, sinceWords, statesInOrder, stateWords, VIEW_KEYS } from '../flags-model'
import { againBodyOf, createBodyOf, environmentBefore, formOf, importFaults, tablesProblem, TYPED, type ImportForm } from '../model'
import { checkedFlags, detail, flag, flagPlace, flagRead, flagReads, flagState, flagTable, oneImport, TABLE } from './fixtures'

const noop = () => undefined
const wordsOf = (html: string) => textOf(html).replace(/ ([:,)])/g, '$1').replace(/\( /g, '(')
const say = ({ key, values }: { key: string; values?: Record<string, unknown> }) => en(key, values)
const FILE = { name: 'flags.csv', content: 'QTtCCjE7Mgo=' }
const TODAY = '2027-03-10'
const written = { name: 'Flags of the shop', system: '', takenOn: '2027-03-03', reason: '', environment: '' }
const refused = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'for the log', details, requestId: 'r' } as never)

describe('an import of flag states', () => {
  const faults = (over: Partial<ImportForm>, checked = checkedFlags(), before: Parameters<typeof importFaults>[2] = null) =>
    Object.fromEntries(Object.entries(importFaults({ ...formOf(checked, written), ...over }, checked, before, TODAY)).map(([field, words]) => [field, say(words!)]))

  test('sends the environments that customers use, as the platform guessed them or as the person chose', () => {
    const checked = checkedFlags()
    const body = CreateConfigTableBody.parse(createBodyOf(FILE, formOf(checked, written), checked))
    expect(body).toMatchObject({ name: 'Flags of the shop', leaveOut: [], flags: { live: ['production'] } })
    expect(body.flags).not.toHaveProperty('environment')
    expect(createBodyOf(FILE, { ...formOf(checked, written), live: ['test'] }, checked).flags).toEqual({ live: ['test'] })
    expect(ImportConfigTableBody.parse(againBodyOf(FILE, formOf(checked, written), checked, 3))).toMatchObject({ version: 3, flags: { live: ['production'] } })
  })

  test('a file that names no environment: the person writes it, and it counts as one that customers use until they say no', () => {
    const checked = checkedFlags({ environments: [], live: [], needsEnvironment: true })
    const form = formOf(checked, written)
    expect(form.live).toEqual([TYPED])
    expect(faults({}, checked)).toEqual({ environment: 'Enter the environment that the states are from.' })
    expect(createBodyOf(FILE, { ...form, environment: ' production ' }, checked).flags).toEqual({ environment: 'production', live: ['production'] })
    // no environment is proposed for a first import; the next one begins with the one of the last
    expect([environmentBefore(null), environmentBefore(flagTable({ live: ['live shop'] })), environmentBefore(flagTable({ live: ['eu', 'us'] })), environmentBefore(flagTable({ kind: 'settings', live: [] }))]).toEqual(['', 'live shop', '', ''])
    // the file has it too: once
    const some = checkedFlags({ needsEnvironment: true })
    expect(createBodyOf(FILE, { ...formOf(some, written), environment: 'production' }, some).flags).toEqual({ environment: 'production', live: ['production'] })
    expect(createBodyOf(FILE, { ...formOf(some, written), environment: 'shadow', live: ['production'] }, some).flags).toEqual({ environment: 'shadow', live: ['production'] })
  })

  test('what is missing, in words of flags and never of columns', () => {
    expect(faults({})).toEqual({})
    expect(faults({ name: ' ', live: [] })).toEqual({ name: 'Enter a name for the list.', live: 'Choose at least one environment that customers use.' })
    expect(faults({ takenOn: '2027-03-01', name: '' }, checkedFlags(), flagTable())).toEqual({ takenOn: 'The last import is of Mar 3, 2027. Choose an export of that day or a later one.' })
  })

  const choices = (checked = checkedFlags(), over: Partial<ImportForm> = {}) =>
    render(createElement(FlagChoices, { id: 'f', checked, facts: checked.flags!, form: { ...formOf(checked, written), ...over }, disabled: false, faults: { environment: null, live: null }, onChange: noop }))
  const boxes = (html: string) => [...html.matchAll(/<input([^>]*)>/g)].flatMap(([, attrs]) => (attrs!.includes('type="checkbox"') ? [`${/data-config-live-environment="([^"]*)"/.exec(attrs!)![1]}${attrs!.includes('checked=""') ? '+' : '-'}`] : []))

  test('says what the file holds, and that a state that is none becomes a question', () => {
    const html = choices(checkedFlags({ unreadDays: 2 }))
    for (const part of ['States: on 2, off 2, for a part 1, by a rule 0, not known 1.', '1 state is not on, off, a share or a rule. It is kept as not known, so the agent asks about this flag and guesses nothing.', '2 days are left out.', 'Environments that customers use']) expect(textOf(html)).toContain(part)
    expect(boxes(html)).toEqual(['production+', 'test-'])
    expect(html).not.toContain('data-config-environment=""')
    expect(choices(checkedFlags({ states: { on: 6, off: 0, share: 0, rule: 0, unknown: 0 } }))).not.toMatch(/data-config-flags-(unknown|days|remarks)/)
  })

  test('asks for the environment only when the file does not name it, and lists it by the name that is typed', () => {
    const none = checkedFlags({ environments: [], live: [], needsEnvironment: true })
    expect(textOf(choices(none))).toContain('The file names no environment. Enter the one that these states are from.')
    expect([boxes(choices(none)), textOf(choices(none)).includes('The environment above')]).toEqual([['+'], true])
    expect(boxes(choices(none, { environment: 'shop <b>' }))).toEqual(['shop &lt;b&gt;+'])
    expect(textOf(choices(checkedFlags({ needsEnvironment: true })))).toContain('for some of the flags')
  })

  test('says that remarks with personal data are left out', () => {
    const checked = checkedFlags()
    expect(choices({ ...checked, columns: checked.columns.map((c) => (c.name === 'detail' ? { ...c, found: { kind: 'email' as const, rows: 3 }, leave: true } : c)) })).toContain('data-config-flags-remarks')
  })

  test('a refusal speaks of flags and states', () => {
    const said = (reason: string, kind: ConfigTableKind = 'flags') => say(tablesProblem(refused(422, 'config_table_refused', { reason, rows: [3, 9], row: 7, column: 'flag', count: 5001, max: 5000, takenOn: '2027-04-01' }), kind))
    expect(said('key_not_unique')).toBe('These rows of the file say different states of one flag in one environment: 3, 9. Correct them first.')
    expect(said('too_many_rows')).toBe('The file has 5,001 states, and 5,000 is the most.')
    expect(said('cell_too_long')).toBe('Row 7 of the file has more than 5,000 characters in flag. Correct it, or take the row out.')
    expect(said('key_not_unique', 'settings')).toStartWith('These rows of the file are the same')
    expect(said('flags_since')).toBe('A flag of this file was changed on Apr 1, 2027, after the day of the export. Check the day of the export.')
    const other = tablesProblem(refused(409, 'conflict', { reason: 'not_flags' }), 'flags')
    expect([other.gone, say(other)]).toEqual([true, 'This was not found. It may have been deleted, or you no longer have access.'])
  })
})

describe('the words of a flag', () => {
  test('a state: a share says its size, and one without a size is a part', () => {
    const states = [flagState(), flagState({ state: 'off' }), flagState({ state: 'share', percent: 20 }), flagState({ state: 'share' }), flagState({ state: 'rule' }), flagState({ state: 'unknown' })]
    expect(states.map((s) => say(stateWords(s)))).toEqual(['on', 'off', '20 %', 'for a part', 'by a rule', 'not known'])
    expect(['on', 'off', '20 %', '0.5 %', 'share', 'rule', 'unknown', ''].map((cell) => say(cellWords(cell)))).toEqual(['on', 'off', '20 %', '0.5 %', 'for a part', 'by a rule', 'not known', 'not known'])
  })

  test('since when: the day of the file; else the first export that says it; nothing of a state that nobody knows', () => {
    expect(say(sinceWords(flagState())!)).toBe('since Mar 1, 2027')
    expect(say(sinceWords(flagState({ since: null }))!)).toBe('in every export since Mar 3, 2027')
    expect(sinceWords(flagState({ state: 'unknown', since: null }))).toBeNull()
  })

  test('every path, every view and every machine word has its own sentence', () => {
    const paths = [...FLAG_LIVE_PATHS.map((livePath) => say({ key: pathWords({ livePath, states: [flagState()] }) })), say({ key: pathWords({ livePath: 'unknown', states: [] }) })]
    expect(new Set(paths).size).toBe(5)
    // criterion 2: a share is described as a part of the customers
    expect(paths[FLAG_LIVE_PATHS.indexOf('both')]).toBe('On for a part of the customers: both ways are live.')
    for (const key of [...FEATURE_FLAG_VIEWS.flatMap((view) => [VIEW_KEYS[view], NONE_KEYS[view]]), ...Object.values(FLAG_MACHINE_WORDS)]) expect([key, en(key, { words: 'x', current: 1, total: 2 })]).toEqual([key, expect.stringMatching(/^[A-Z][^{}]+$/)])
  })

  test('the environments of customers come first', () => {
    expect(statesInOrder([flagState({ environment: 'dev', live: false }), flagState(), flagState({ environment: 'test', live: false }), flagState({ environment: 'eu' })]).map((s) => s.environment)).toEqual(['production', 'eu', 'dev', 'test'])
  })
})

describe('the list of flags', () => {
  const list = (...items: ReturnType<typeof flag>[]) => render(createElement(Flags, { items, featurePath: (name) => `/features/${name}` }))
  test('each with what customers get, its states and the rules that name it, those that are not live marked', () => {
    const html = list(flag())
    const text = wordsOf(html)
    for (const part of ['new-pricing', 'On for customers: they go through the code behind it.', 'production: on, since Mar 1, 2027', 'customers use it', 'test: on, in every export since Mar 3, 2027', '2 rules name it or rest on it:', 'REQ-PRC-001 in Prices', 'Not live: The old price is the list price.']) expect(text).toContain(part)
    expect(html.match(/data-config-rule-live="([^"]+)"/g)).toEqual(['data-config-rule-live="true"', 'data-config-rule-live="false"'])
    expect(html).toContain('href="/features/prices"')
    expect(html).not.toMatch(/data-config-flag-changed|data-config-same/)
  })

  test('what the last import changed: another state, a new one, and one that is gone', () => {
    const changed = flag({ changed: [{ environment: 'production', was: 'off', now: '20 %' }, { environment: 'test', was: null, now: 'on' }, { environment: 'old', was: 'rule', now: null }] })
    const text = wordsOf(list(changed))
    for (const part of ['production: was off, is now 20 %', 'test: new, on', 'old: was by a rule, is gone']) expect(text).toContain(part)
    expect(list(flag({ changed: [] }))).not.toContain('data-config-flag-changed')
    const gone = list(flag({ states: [], livePath: 'unknown', changed: [{ environment: 'production', was: 'on', now: null }] }))
    expect(gone).toContain('data-config-path="gone"')
    expect(textOf(gone)).toContain('The newest file does not have this flag any more.')
  })

  test('the same everywhere, no rule, more rules than are listed, and the remark of the file', () => {
    const text = (over: Parameters<typeof flag>[0]) => wordsOf(list(flag(over)))
    expect(text({ sameSince: '2026-11-01' })).toContain('The same everywhere since Nov 1, 2026. Perhaps this flag is no longer needed.')
    expect(text({ rules: [], rulesTotal: 0 })).toContain('No rule names it.')
    expect(text({ rulesTotal: 53 })).toContain('51 more rules are not listed.')
    expect(text({ states: [flagState({ state: 'unknown', since: null, detail: 'perhaps' })], livePath: 'unknown' })).toContain('production: not known (perhaps)')
  })

  test('names, remarks and rules that try to be markup are text', () => {
    const evil = '<img src=x onerror=alert(1)>'
    const html = list(flag({ name: evil, states: [flagState({ environment: evil, detail: evil })], rules: [{ document: { id: TABLE, title: evil, name: 'x' }, ref: null, text: evil, live: true }], rulesTotal: 1, changed: [{ environment: evil, was: evil, now: 'on' }] }))
    expect(html).not.toContain('<img')
  })
})

describe('the page of a list of flags', () => {
  test('says which environments customers use, and nothing of columns that tell rows apart', () => {
    const text = textOf(render(createElement(About, { detail: detail({ table: flagTable({ live: ['production', 'eu'] }), rows: [], total: 0 }), checkPath: '/check', onImport: noop, onRemove: noop })))
    expect(text).toContain('Environments that customers use production, eu')
    expect(text).not.toMatch(/tells rows apart|What tells|Rows/)
  })

  test('its imports speak of states', () => {
    const item: ConfigTableImport = oneImport({
      version: 2, takenOn: '2027-04-04', added: 1, changed: 1, gone: 1,
      changes: [
        { what: 'changed', key: ['new-pricing', 'production'], cells: [{ column: 'state', was: 'off', now: 'on' }] },
        { what: 'added', key: ['fast-search', 'production'], cells: [{ column: 'state', was: null, now: '20 %' }] },
        { what: 'gone', key: ['old-basket', 'production'], cells: [{ column: 'state', was: 'on', now: null }] },
      ],
    })
    const text = wordsOf(render(createElement(Imports, { imports: [item], kind: 'flags' })))
    for (const part of ['States that are new: 1. Changed: 1. Gone: 1.', 'state: was “off”, is now “on”', 'state: “20 %”', 'Gone: old-basket · production']) expect(text).toContain(part)
    expect(text).not.toMatch(/new column|column is gone|Rows added/)
    const notice = textOf(render(createElement(ImportedNotice, { result: { table: flagTable({ version: 2, takenOn: '2027-04-04' }), import: item, sourcesChanged: 1 } })))
    expect(notice).toContain('States that are new: 1. Changed: 1. Gone: 1. 1 requirement rests on a value that changed.')
  })
})

describe('where the code reads the flags', () => {
  const result = (answer: FeatureFlagReads, asking = false) => render(createElement(FlagReadsResult, { snapshot: { answer, problem: null, asking, starting: false }, onStart: noop, onAsk: noop }))
  const parts = (html: string) => [...html.matchAll(/data-config-reads="([^"]+)"/g)].map((m) => m[1])

  test('criterion 4: the one flag that nothing reads is listed, with what else is known of it', () => {
    const answer = flagReads({ flags: [flagRead(), flagRead({ name: 'old-basket', livePath: 'off', reads: 0, at: [], tests: 2, elsewhere: { name: 'old-basket', file: 'docs/flags.md', line: 3, url: null }, perhaps: 1 })] })
    expect(reportOf(answer).unused.map((f) => f.name)).toEqual(['old-basket'])
    const html = result(answer)
    expect(parts(html)).toEqual(['unused', 'read'])
    for (const part of ['Read nowhere: 1. Read, but the state is not known: 0. Names that are not resolved: 0.', 'Read nowhere (1)', 'Only tests read it, in 2 places.', 'Its name stands in docs/flags.md:3', 'A name that is put together may be this one.', 'Show where 1 flag is read', 'The code asks for flags through isEnabled.', 'c0ffee1']) expect(wordsOf(html)).toContain(part)
  })

  test('reads without a known state: of the list, and names that it does not have', () => {
    const answer = flagReads({ flags: [flagRead({ livePath: 'unknown' })], unknown: [{ name: 'dark-mode', reads: 5, at: [flagPlace(9), flagPlace(10), flagPlace(11)].map(({ through: _, ...place }) => place) }], unknownTotal: 4 })
    const text = wordsOf(result(answer))
    for (const part of ['Read, but the state is not known (5)', 'Nobody knows whether it is on for customers.', 'dark-mode', 'The list does not have it.', '2 more places', '3 more are not listed.']) expect(text).toContain(part)
  })

  test('names that are put together are said to be not resolved, never guessed', () => {
    const { through: _, ...place } = flagPlace(20)
    const html = result(flagReads({ unresolved: [{ ...place, pattern: 'pricing-…' }, { ...place, line: 21, pattern: null }], unresolvedTotal: 2 }))
    for (const part of ['Names that are put together (2)', 'pricing-…', 'A name without a fixed part', 'src/prices.ts:20']) expect(wordsOf(html)).toContain(part)
  })

  test('a wrapper is named, a list that fits says so, and one that was cut says that too', () => {
    expect(wordsOf(result(flagReads({ flags: [flagRead({ reads: 21, at: [flagPlace(4, { through: 'pricingOn' })] })] })))).toContain('priceOf, through pricingOn')
    expect(wordsOf(result(flagReads()))).toContain('The code reads every flag of the list, and no other one.')
    expect(result(flagReads())).not.toContain('data-config-reads-cut')
    expect(wordsOf(result(flagReads({ cut: true })))).toContain('Not every file and flag was looked for.')
  })

  test('after another import it says that it looks again, and not the numbers of the list before', () => {
    const text = wordsOf(result(flagReads(), true))
    expect(text).toContain('Looking for the flags…')
    expect(text).not.toContain('The code reads every flag of the list')
  })

  test('without a graph it speaks of flags, not of uses or tables', () => {
    const states: FeatureFlagReads[] = [
      { state: 'asleep' }, { state: 'not_fetched' }, { state: 'starting' }, { state: 'building', current: 3, total: 9 }, { state: 'building', current: 0, total: 0 },
      ...CODE_USES_NO_GRAPH.map((reason) => ({ state: 'no_graph', reason }) as FeatureFlagReads),
      ...(['start_failed', 'no_answer', 'timeout', 'old_version', 'too_many_repositories'] as const).map((reason) => ({ state: 'unavailable', reason }) as FeatureFlagReads),
    ]
    for (const answer of states) {
      const text = textOf(result(answer))
      expect([answer, /\buses?\b|\btables?\b|specs\.|\{\{/.test(text)]).toEqual([answer, false])
      expect([answer, text]).toEqual([answer, expect.stringMatching(/[A-Z].*\./)])
    }
    expect(result({ state: 'asleep' })).toContain('data-uses-start')
  })
})

test('the store asks for the flags of one list in one repository', async () => {
  const calls: unknown[] = []
  const client = { call: (id: string, args: unknown) => (calls.push([id, args]), Promise.resolve(flagReads())) }
  const store = new FlagReadsStore(client as never, { orgId: 'o', projectId: 'p', tableId: TABLE }, 'r')
  await store.ask()
  expect(calls).toEqual([['specs.configTables.flagReads', { params: { orgId: 'o', projectId: 'p', tableId: TABLE }, query: { repository: 'r' } }]])
  expect(store.getSnapshot().answer).toMatchObject({ state: 'answered' })
  store.stop()
})
