/** Kept answers and their schedules (WIS-5): addresses, the id of a page, the words of a schedule, and why something was refused. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { makeAnswer } from '@nexgile/shared/databases/answer'
import i18next from 'i18next'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { notKnownBefore } from '@nexgile/shared/databases/answer-notes'
import { canBeAsked, databasesOf, dayName, keptProblem, noAnswerWords, pageIdOf, pageOf, placeWords, runWords, scheduleState, whenWords, wordingOf } from '../kept'
import { keptPagesPath } from '../kept-path'
import { tableFrom } from '../NotesCard'
import { titleOf } from '../AnswerActions'

const words = i18next.createInstance()
await words.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const t = words.t
const [ONE, OTHER, ME] = ['0197b7a0-1111-7abc-8def-0123456789ab', '0197b7a0-1111-7abc-8def-0123456789ac', '0197b7a0-0000-7000-8000-0000000000aa']

describe('addresses', () => {
  test('the list, a page, and what can be none', () => {
    expect(keptPagesPath('acme')).toBe('/o/acme/agents/data')
    expect(keptPagesPath('a b', ONE)).toBe(`/o/a%20b/agents/data/${ONE}`)
    expect(pageOf('')).toEqual({ pageId: null, isWrong: false })
    expect(pageOf(`${ONE.toUpperCase()}/`)).toEqual({ pageId: ONE, isWrong: false })
    for (const wrong of ['new', `${ONE}/edit`, '../x', '%00']) expect(pageOf(wrong)).toEqual({ pageId: null, isWrong: true })
  })
})

describe('the id of a page', () => {
  test('is the same for the same question of the same person, and else another one', () => {
    expect(pageIdOf(ONE, ME)).toBe(pageIdOf(ONE.toUpperCase(), ME))
    expect(new Set([pageIdOf(ONE, ME), pageIdOf(OTHER, ME), pageIdOf(ONE, OTHER), ONE, ME]).size).toBe(5)
  })
  test('is an id of the seventh version with the time of the question', () => {
    for (const id of [pageIdOf(ONE, ME), pageIdOf('ffffffff-ffff-ffff-ffff-ffffffffffff', ME), pageIdOf('00000000-0000-0000-0000-000000000000', '')]) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(pageIdOf(ONE, ME).slice(0, 13)).toBe(ONE.slice(0, 13))
  })
})

test('a title is one line and never longer than a page takes, also with signs of two halves', () => {
  expect(titleOf({ question: '  What did\n we sell? ' })).toBe('What did we sell?')
  const long = titleOf({ question: `${'a'.repeat(118)}😀😀` })
  expect(long).toBe(`${'a'.repeat(118)}…`)
  expect(titleOf({ question: 'b'.repeat(120) })).toBe('b'.repeat(120))
})

test('a table is its schema and its name, and a dot more belongs to the name', () => {
  expect(tableFrom(' sales.orders ')).toEqual({ schema: 'sales', table: 'orders' })
  expect(tableFrom('sales.orders.2026')).toEqual({ schema: 'sales', table: 'orders.2026' })
  for (const none of ['', 'orders', '.orders', 'sales.', ' . ']) expect(tableFrom(none)).toBeNull()
})

describe('words', () => {
  test('when: one day, several, each day, and a day of the month', () => {
    expect(dayName(1)).toBe('Monday')
    expect(dayName(7)).toBe('Sunday')
    const at = (when: Parameters<typeof whenWords>[0]['when'], time = '08:00') => whenWords({ when, time }, t).replace(/\u202f/g, ' ')
    expect(at({ days: [1] })).toMatch(/^Each Monday at (8:00 AM|08:00)$/)
    expect(at({ days: [1, 5] })).toMatch(/^Each Monday and Friday at /)
    expect(at({ days: [1, 2, 3, 4, 5, 6, 7] })).toMatch(/^Each day at /)
    expect(at({ monthDay: 28 }, '00:00')).toMatch(/^On day 28 of each month at (12:00 AM|00:00)$/)
  })
  test('where: also a place that is gone, and a channel without a name', () => {
    expect(placeWords({ goesTo: { to: 'me' } }, t)).toBe('It goes to you')
    expect(placeWords({ goesTo: { to: 'chat', program: null } }, t)).toBe('The place it went to is gone')
    expect(placeWords({ goesTo: { to: 'channel', room: null } }, t)).toBe('The place it went to is gone')
    expect(placeWords({ goesTo: { to: 'channel', room: { id: ONE, name: null, program: 'Slack' } } }, t)).toBe('It goes to the channel “channel without a name” in Slack')
  })
  test('the state of a schedule and of each of its times has words', () => {
    const run = (state: 'waiting' | 'sent' | 'left_out' | 'failed', reason: string | null, nextTryAt: string | null = null) => ({ id: ONE, dueAt: '2027-01-04T07:00:00.000Z', state, reason, message: null, endedAt: null, nextTryAt })
    const states = [scheduleState({ paused: null, runs: [] }), scheduleState({ paused: null, runs: [run('waiting', null)] }), scheduleState({ paused: null, runs: [run('waiting', 'away')] }), ...(['person', 'no_right', 'no_place'] as const).map((paused) => scheduleState({ paused, runs: [run('waiting', null)] }))]
    expect(states.map(({ key }) => t(key))).toEqual(['On', 'Asking now', 'Waiting for the database', 'Paused', 'Stopped', 'Stopped'])
    // over several sources it waits for one of them, and "the database" would be none of them
    expect(t(scheduleState({ paused: null, runs: [{ ...run('waiting', 'away'), awaySource: 'ERP' }] }).key)).toBe('Waiting for a source')
    const runs = [run('waiting', null), run('waiting', 'away', '2027-01-04T07:15:00.000Z'), run('sent', null), run('sent', 'no_rows'), ...['away', 'late', 'paused', 'something new', null].map((reason) => run('left_out', reason)), ...['no_right', 'no_place', 'other', null].map((reason) => run('failed', reason))]
    for (const one of runs) {
      const { key, values } = runWords(one, t)
      expect(Object.hasOwn(en, key), key).toBe(true)
      expect(t(key, values)).not.toContain('{{')
    }
  })
  test('a page over several sources says so, and names them and the one that did not answer', () => {
    const page = { connection: null, sources: [{ id: ONE, name: 'Support' }, { id: OTHER, name: 'ERP' }] }
    expect([databasesOf(page), databasesOf({ connection: { id: ONE, name: 'sales' } })]).toEqual(['Support and ERP', 'sales'])
    for (const key of ['web.data.clock.stopped.no_right', 'web.data.page.opens.again', 'web.data.answer.kept', 'web.data.clock.run.no_right', 'web.data.clock.away.laterShort']) {
      expect([t(key, wordingOf(true)), t(key, wordingOf(false))]).toEqual([en[`${key}_severalSources` as keyof typeof en], en[key as keyof typeof en]])
      expect(t(key, wordingOf(true))).not.toMatch(/database/)
    }
    // what is the same for both stays the same
    expect(t('web.data.clock.run.left_out.late', wordingOf(true))).toBe(en['web.data.clock.run.left_out.late'])
    const run = (state: 'waiting' | 'sent' | 'left_out' | 'failed', reason: string | null, endedAt: string | null, nextTryAt: string | null = null) => ({ id: ONE, dueAt: '2027-01-04T08:00:00.000Z', state, reason, message: null, endedAt, nextTryAt, awaySource: 'Support' })
    const said = (...of: Parameters<typeof run>) => { const { key, values } = runWords(run(...of), t); return t(key, values).replace(/\u202f/g, ' ') }
    expect(said('sent', null, '2027-01-04T08:20:00.000Z')).toMatch(/^Support did not answer\. Tried again at \d?\d:20( [AP]M)?, then sent whole\.$/)
    // on another day the day stands beside it
    expect(said('sent', null, '2027-01-06T08:20:00.000Z')).toMatch(/Jan 2027, |Jan \d, 2027/)
    expect(said('waiting', 'away', null, '2027-01-04T08:20:00.000Z')).toMatch(/^Support does not answer\. The next try is on /)
    expect(said('left_out', 'away', '2027-01-04T20:00:00.000Z')).toBe('Left out, because Support did not answer')
    // sent without a number, and stopped for another reason: that is what counts
    expect([said('sent', 'no_rows', '2027-01-04T08:20:00.000Z'), said('left_out', 'late', null)]).toEqual([en['web.data.clock.run.noNumber'], en['web.data.clock.run.left_out.late']])
  })
  test('why there is no number: what the database said stands beside it only where it helps', () => {
    expect(noAnswerWords({ why: 'away', message: 'connect ECONNREFUSED 10.0.0.1:5432' }, t, 'en').more).toBeNull()
    // of several sources it says which one, and not what the network said
    expect(noAnswerWords({ why: 'away', message: '"ERP" gave no answer. connect ECONNREFUSED 10.0.0.1:5432', source: 'ERP' }, t, 'en')).toEqual({ said: '“ERP” does not answer now. Try again in a few minutes.', more: null })
    // ACR-6: what the other sources hold of the question, and too many rows without a partner, in the words of the app
    const alone = [{ of: 'Complaint', in: 'Support' }, { of: 'Account', in: 'CRM' }]
    expect(noAnswerWords({ why: 'away', message: 'x', source: 'ERP', instead: { alone } }, t, 'en')).toEqual({ said: '“ERP” does not answer now. Try again in a few minutes.', more: 'Without it you can ask about “Complaint” (Support) and “Account” (CRM).' })
    const missing = { kind: 'lost', of: 'Complaint', in: 'Support', partner: 'Customer', partnerIn: 'ERP', rows: 100, without: 40, keys: 12, level: 'no_number' } as const
    expect(noAnswerWords({ why: 'stopped', message: 'Only 60 of 100 …', instead: { missing, alone: alone.slice(0, 1) } }, t, 'en')).toEqual({
      said: '40 of 100 rows of “Complaint” in Support (40%) have no “Customer” in ERP. That is too many for a number: it would look right and be wrong.', more: 'What can be answered is the same about “Complaint” (Support) alone.',
    })
    // what a program wrote of a source, a limit or a right is said in the language of the app
    for (const why of ['stopped', 'limit', 'closed', 'changed', 'other'] as const) expect(noAnswerWords({ why, message: 'The table is gone.' }, t, 'de', (text) => `<${text}>`).more).toBe('<The table is gone.>')
    expect(noAnswerWords({ why: 'away', message: 'connect ECONNREFUSED 10.0.0.1:5432' }, t, 'de', (text) => `<${text}>`).more).toBeNull()
    expect(noAnswerWords({ why: 'limit', message: 'It would read 40 GB.' }, t, 'en')).toEqual({ said: 'This question is over a limit, so it was not asked.', more: 'It would read 40 GB.' })
    // July of a year in which nothing was written down yet: why, and in the language of the app, and not that there are "no rows now"
    expect(noAnswerWords({ why: 'no_rows', message: notKnownBefore('2026-10-01') }, t, 'en')).toEqual({ said: 'What was counted begins on Oct 1, 2026. Nothing is known here of the time before, so there is no number of it. 0 would be a wrong one.', more: null })
    expect(noAnswerWords({ why: 'no_rows', message: 'The database was asked and gave no row this time, so there is no number.' }, t, 'en')).toEqual({ said: 'The database has no rows for this question now.', more: null })
    for (const why of ['away', 'limit', 'closed', 'changed', 'stopped', 'no_rows', 'no_value', 'other'] as const) expect(Object.hasOwn(en, `web.data.no.${why}`)).toBe(true)
  })
})

describe('what was refused', () => {
  const refused = (status: number, code: string, details?: unknown) => keptProblem(new PlatformApiError({ status, code, message: 'no', details } as never)).key
  test('names the page, the schedule or the note, and not the database', () => {
    expect(refused(409, 'conflict', { reason: 'version_conflict', currentVersion: 3 })).toBe('web.data.kept.changed')
    expect(refused(404, 'not_found')).toBe('web.data.kept.gone')
    expect(refused(403, 'forbidden')).toBe('web.data.kept.notAllowed')
    for (const [limit, key] of [['data_pages', 'pages'], ['data_schedules', 'schedules'], ['data_schedules_of_person', 'schedulesOfPerson'], ['data_notes', 'notes']]) expect(refused(422, 'limit_reached', { limit, max: 5 })).toBe(`web.data.full.${key}`)
    expect(refused(400, 'validation_failed', [{ path: 'body.goesTo.roomId', message: 'gone' }])).toBe('web.data.clock.where.lost')
    expect(refused(400, 'validation_failed', [{ path: 'body.about.table', message: 'gone' }])).toBe('web.data.notes.noTable')
  })
})

test('a card can be kept and asked again when its questions went to a database, and also when they went over several sources (ACR-3, USE-3)', () => {
  const card = makeAnswer({
    look: { question: 'q', unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'one way' },
    asked: { id: '01890000-0000-7000-8000-00000000abcd', connection: 'sales', statement: 'select 1', at: '2027-01-01T08:00:00.000Z', tables: [], bytes: null, usd: null, rows: { columns: [{ name: 'n', kind: 'integer' }], rows: [['1']], isCut: false } }, checked: null, notes: [],
  })
  if ('problem' in card) throw new Error(card.problem)
  expect([canBeAsked(card.card), canBeAsked({ ...card.card, across: { id: 'x' } }), canBeAsked({ ...card.card, look: null })]).toEqual([true, true, false])
})
