/** What the pages say about a connection, a system and the catalogue. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSummary } from '@nexgile/agent-connectors/late'
import type { Group } from '@nexgile/agent-connectors/schema'
import { textsOf } from '../../i18n/all.ts'
import { cataloguePath, connectHref, isTab, systemPath } from '../address.ts'
import { linesOf } from '../fields.ts'
import { questionsOf } from '../pages/Tests.tsx'
import { Catalogue } from '../catalogue.ts'
import { askedBefore, type Connected, connectedIn, isAllowed, type PackageUse, type Ready, stateOf, systemState } from '../state.ts'

const AT = '2026-12-28T09:00:00.000Z'
const ready = (more: Partial<Ready> = {}): Ready => ({
  app: 'todoist', system: 'Todoist', way: 'key', isInstalled: false, account: null, look: { at: AT, account: { id: '1', name: 'Eddie' }, problem: null }, lacks: null, allows: { actions: null, starts: null, only: {} }, actsFor: null, people: null, usedAt: null, fields: {}, isMadeUp: false, ...more,
})
const connected = (more: Partial<Ready> = {}, pausedAt: string | null = null): Connected => ({ name: 'to-dos', kind: 'app', isOfPeople: false, secret: null, functionSecrets: [], pausedAt, ready: ready(more) })
const problem = (code: string): Partial<Ready> => ({ look: { at: AT, account: null, problem: { code, message: 'x' } } })
const account = (state: 'none' | 'ready' | 'over' | 'taken_back'): Partial<Ready> => ({ way: 'area', account: { state, agreedBy: null, connectedAt: null } })
const LACKS: Ready['lacks'] = { rights: [{ right: 'data:delete', title: { en: 'Delete tasks', de: 'Aufgaben löschen' } }], page: 'https://todoist.test' }

describe('how a connection stands', () => {
  test.each([
    [ready(), 'ready'],
    [ready({ look: null }), 'untested'],
    [ready(account('ready')), 'ready'],
    // an administrator has agreed, and that is a sign-in that worked
    [ready({ ...account('ready'), look: null }), 'ready'],
    [ready(account('none')), 'waits'],
    [ready({ ...account('none'), ...problem('no_secret') }), 'waits'],
    [ready(account('over')), 'over'],
    [ready(account('taken_back')), 'taken_back'],
    [ready(problem('no_secret')), 'waits'],
    [ready(problem('sign_in_needed')), 'over'],
    [ready({ ...account('ready'), ...problem('sign_in_needed') }), 'over'],
    [ready(problem('timeout')), 'problem'],
    [ready({ lacks: LACKS }), 'lacks'],
    [ready({ way: 'person', look: null, people: 3 }), 'people'],
  ] as const)('%#: %p', (one, state) => expect(stateOf({ pausedAt: null, ready: one })).toBe(state))
  test('a pause comes before everything else', () => expect(stateOf({ pausedAt: AT, ready: ready(problem('timeout')) })).toBe('paused'))

  test('of a system with several, the one that somebody has to know about first', () => {
    expect(systemState([])).toBe('off')
    expect(systemState([connected(), connected(account('over'))])).toBe('bad')
    expect(systemState([connected({ way: 'person' }), connected()])).toBe('ready')
    expect(systemState([connected({ look: null }), connected({ way: 'person' })])).toBe('people')
    expect(systemState([connected({}, AT), connected(account('none'))])).toBe('waits')
    expect(systemState([connected({}, AT)])).toBe('paused')
  })

  test('only those of the catalogue are here', () => {
    const { ready: _, ...plain } = connected()
    expect(connectedIn([connected(), { ...plain, name: 'books', kind: 'http' }]).map(({ name }) => name)).toEqual(['to-dos'])
  })
})

test('the questions of a test: what nobody could find out is not said to be wrong', () => {
  const answers = (one: Ready) => questionsOf(one).map(({ answer, more }) => (more === null ? answer : `${answer} ${more}`))
  expect(answers(ready())).toEqual(['yes', 'yes Eddie', 'yes'])
  expect(answers(ready({ lacks: LACKS }))).toEqual(['yes', 'yes Eddie', 'no data:delete'])
  expect(answers(ready({ look: { at: AT, account: null, problem: null } }))).toEqual(['yes', 'notTold', 'yes'])
  expect(answers(ready(problem('sign_in_needed')))).toEqual(['no', 'notTested', 'notTested'])
  expect(answers(ready(problem('timeout')))).toEqual(['notTested', 'notTested', 'notTested'])
})

const use = (calls: Array<Partial<PackageUse['calls'][number]> & { action: string }>, isActive = true): PackageUse => ({
  package: 'tasks', title: 'Tasks', version: '1.0.0', isActive, who: [], starts: [],
  calls: calls.map(({ action, ...more }) => ({ id: action, title: action, part: 'actions', calls: { action, version: '1' }, asks: 'never', undoes: null, isAllowed: true, ...more })),
})
test('whether a person is asked before an action, over all packages', () => {
  expect(askedBefore([], 'make')).toBeNull()
  expect(askedBefore([use([{ action: 'make' }])], 'make')).toBe('never')
  expect(askedBefore([use([{ action: 'make', asks: 'always' }]), use([{ action: 'make', asks: 'always' }])], 'make')).toBe('always')
  expect(askedBefore([use([{ action: 'make', asks: 'always' }]), use([{ action: 'make' }])], 'make')).toBe('sometimes')
  // what only old runs do, what a person takes back, and what only reads
  expect(askedBefore([use([{ action: 'make', asks: 'always' }], false)], 'make')).toBeNull()
  expect(askedBefore([use([{ action: 'make', undoes: 'Another' }])], 'make')).toBeNull()
  expect(askedBefore([use([{ action: 'make', undoes: 'Another', asks: 'always' }])], 'make')).toBe('always')
  expect(askedBefore([use([{ action: 'make', part: 'reads' }]), use([{ action: 'make', calls: null }])], 'make')).toBeNull()
})

test('what the settings allow', () => {
  expect([isAllowed(null, 'make'), isAllowed([], 'make'), isAllowed(['make'], 'make'), isAllowed(['make'], 'delete')]).toEqual([true, false, true, false])
})

describe('the catalogue', () => {
  const app = (id: string, name: string, group: Group, actions: Array<[id: string, en: string, de: string]>): AppSummary => ({
    id, name, group, short: { en: name, de: name }, words: { en: [], de: [] }, triedWith: 'made_up_service', signIn: ['area'], starts: [],
    actions: actions.map(([action, en, de]) => ({ id: action, title: { en, de }, words: { en: [], de: [] }, changes: true })),
  })
  const catalogue = new Catalogue([
    app('mail', 'Zebra Mail', 'office', [['send', 'Send a mail', 'Eine Mail senden'], ['find', 'Find mails', 'Mails finden']]),
    app('desk', 'Alpha Desk', 'tickets', [['answer', 'Answer a ticket', 'Ein Ticket beantworten']]),
  ])
  const find = (text: string, group: Group | null = null, inUse: string[] = []) => catalogue.find({ text, group, inUse: new Set(inUse) }).map((card) => [card.app.id, ...card.found.map(({ id }) => id)])

  test('without a text: those that the area uses first, then by name', () => {
    expect(find('')).toEqual([['desk'], ['mail']])
    expect(find('  ', null, ['mail'])).toEqual([['mail'], ['desk']])
    expect(find('', 'office')).toEqual([['mail']])
    expect(find('', 'files')).toEqual([])
  })
  test('with one: the systems with what does it, in both languages, and within a kind', () => {
    expect(find('send a mail')[0]).toEqual(['mail', 'send', 'find'])
    expect(find('ticket beantworten')).toEqual([['desk', 'answer']])
    expect(find('send a mail', 'tickets')).toEqual([])
    expect(find('zebra').map(([system]) => system)).toEqual(['mail'])
  })
  test('the title of what was found', () => {
    expect(catalogue.titleOf('mail', { kind: 'action', id: 'send' }, 'de')).toBe('Eine Mail senden')
    expect(catalogue.titleOf('nothing', { kind: 'start', id: 'x' }, 'en')).toBe('x')
  })
})

test('the fields of an action in words', () => {
  const kinds = (texts: Parameters<typeof linesOf>[0]) => linesOf(texts, {
    required: ['to'],
    properties: {
      to: { type: 'array', items: { type: 'string', format: 'email' }, maxItems: 5 },
      text: { type: 'string', maxLength: 16_383, title: 'Text' },
      size: { type: 'string', enum: ['s', 'm'] },
      country: { type: 'string', enum: ['1', '2', '3', '4', '5', '6', '7'] },
      amount: { type: 'string', format: 'decimal' },
      sql: { type: 'string', format: 'sql' },
      count: { type: 'integer' },
      isNew: { type: 'boolean' },
      who: { type: 'object', properties: { name: { type: 'string' }, mail: { type: 'string' } } },
      labels: { type: 'array', items: { type: 'string' } },
    },
  })
  const lines = kinds(textsOf('en'))
  expect(lines.map(({ kind }) => kind)).toEqual(['list of up to 5: an email address', 'text, up to 16,383', 'one of: s, m', 'one of 7 values', 'a number', 'text', 'a whole number', 'yes or no', 'fields: name, mail', 'list of: text'])
  expect(lines[0]).toMatchObject({ name: 'to', title: null, isNeeded: true })
  expect(lines[1]).toMatchObject({ title: 'Text', isNeeded: false })
  expect(kinds(textsOf('de')).map(({ kind }) => kind)[1]).toBe('Text, bis 16.383')
})

test('the addresses of the pages', () => {
  expect(cataloguePath('finance')).toBe('areas/finance/connections?list=ready')
  expect(cataloguePath('finance', { find: 'a&b', group: null, system: '' })).toBe('areas/finance/connections?list=ready&find=a%26b')
  expect(systemPath('finance', 'todoist', { tab: 'accounts', connection: 'to-dos' })).toBe('areas/finance/connections/ready/todoist/accounts?connection=to-dos')
  expect([isTab(''), isTab('used-by'), isTab('nothing')]).toEqual([true, true, false])
  expect(connectHref('/agents/', { area: 'finance', connection: 'to-dos', whose: 'area', to: '/areas/finance/connections?a=1' })).toBe('/agents/connect?area=finance&connection=to-dos&for=area&to=%2Fareas%2Ffinance%2Fconnections%3Fa%3D1')
  expect(connectHref('/', { area: 'finance', connection: 'to-dos', whose: 'person', to: '/x' })).not.toContain('for=')
})

test('no page brings the list of all systems in its own code: it grows with each system, and the start of the Console may not', () => {
  const src = join(import.meta.dir, '../..')
  const bringing = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)].filter((file) => !file.includes('__tests__') && /^import (?!type)[^\n]*agent-connectors\/(?:catalogue|all)'/m.test(readFileSync(join(src, file), 'utf8')))
  expect(bringing).toEqual([])
})
