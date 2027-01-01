/** The words of a watched number (USE-6). */
import { afterEach, describe, expect, test } from 'bun:test'
import { NUMBER_LOOK_STATES, NUMBER_WATCH_IS, NUMBER_WATCH_PAUSES, PlatformApiError, type NumberWatchRule } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { becameWords, byNumber, daysWords, overDays, overWords, ruleWords, stateOf, thenOf, triedWords, valueWords, watchProblem, whenWords } from '../words'
import { look, speak, tried, watch } from './watches'

setupI18n()
const t = i18n.t
afterEach(() => speak('en'))
const ruled = (rule: NumberWatchRule, unit: string | null = '%') => watch({ rule, number: { ...watch().number, unit } })
const plain = (text: string | null) => text?.replace(/[\u00a0\u202f]/g, ' ') ?? null

test('fifty watches stand by the name of their number, of one number as they came, and those without a name are last', () => {
  const of = (id: string, title: string | null, number = id) => watch({ id, number: { ...watch().number, id: number, title } })
  const came = [of('9', 'turnover', 'a'), of('1', null), of('5', 'Line 10'), of('2', 'Ärger'), of('3', 'Zero stock'), of('8', 'turnover', 'a'), of('4', 'Line 2'), of('7', null), of('6', 'turnover', 'b'), of('0', 'turnover', 'a')]
  expect(byNumber(came).map(({ id }) => id)).toEqual(['2', '4', '5', '9', '8', '0', '6', '3', '1', '7'])
  expect(came[0]!.id).toBe('9')
})
describe('a watch in words', () => {
  test('its rule', () => {
    const says = (rule: NumberWatchRule, unit: string | null) => plain(ruleWords(t, rule, unit))
    expect(says({ is: 'under', limit: '95' }, '%')).toBe('Falls under 95%')
    expect(says({ is: 'over', limit: '412300.125' }, 'EUR')).toBe('Rises over €412,300.125')
    expect(says({ is: 'over', limit: '12' }, 'orders')).toBe('Rises over 12 orders')
    expect(says({ is: 'changes', percent: 12.5 }, 'EUR')).toBe('Changes by more than 12.5%')
    expect(says({ is: 'no_value' }, '%')).toBe('Has no value')
  })
  test('its days end with yesterday, and those of an hourly one with today', () => {
    expect([null, 1, 7].map((days) => daysWords(t, days, false))).toEqual(['everything that there is', 'yesterday', 'the last 7 days'])
    expect([null, 1, 7].map((days) => daysWords(t, days, true))).toEqual(['everything that there is', 'today', 'the last 7 days, with today'])
  })
  test('what it is over, its times, and who hears it', () => {
    expect(overWords(t, watch({ days: 7, leastRows: 20, twice: true }))).toBe('the last 7 days, only with at least 20 rows, only after two times in a row')
    expect(overWords(t, watch({ leastRows: 1 }))).toBe('yesterday, only with at least 1 row')
    expect(plain(whenWords(t, watch()))).toStartWith('Each day at 7:00 AM')
    expect(whenWords(t, watch({ when: { each: 'hour' }, time: '07:05' }))).toStartWith('Each hour at minute 05')
    expect(thenOf(t, watch())).toBe('tells you, and is then silent for 3 days')
    const task = { workspaceId: 'w', workspace: 'Shop', taskId: 't', name: 'Find out why', triggerId: 'a', isOn: true }
    expect(thenOf(t, watch({ people: [{ id: 'u', name: 'Adam Admin', mayAsk: true }], rooms: [{ id: 'r', name: '#shop', program: 'Slack' }], tasks: [task], quietDays: 1 }))).toBe('tells you, Adam Admin, and #shop (Slack) and starts the task “Find out why”, and is then silent for 1 day')
    expect(thenOf(t, watch({ me: false, tasks: [task, { ...task, name: 'Call' }] }))).toBe('starts the tasks “Find out why” and “Call”, and is then silent for 3 days')
    expect(thenOf(t, watch({ me: false }))).toBe('nobody hears it')
  })
  test('each state and each look has words of its own, and no key is left', () => {
    const states = [watch(), ...NUMBER_WATCH_PAUSES.map((paused) => watch({ paused })), ...NUMBER_LOOK_STATES.map((state) => watch({ last: look({ state }) })), watch({ last: look({ state: 'waiting', message: 'The ERP does not answer.' }) })]
    for (const one of states) expect(t(stateOf(one).key)).not.toStartWith('companyMap.')
    expect(stateOf(watch({ last: look({ state: 'told' }) }))).toEqual({ key: 'companyMap.watched.state.told', tone: 'bad' })
    // it was told a short time ago, and it is still not as it should be
    expect(stateOf(watch({ last: look({ state: 'quiet' }) }))).toEqual({ key: 'companyMap.watched.state.told', tone: 'bad' })
    // it was judged by another rule
    expect(stateOf(watch({ last: look({ state: 'told', isOld: true }) })).key).toBe('companyMap.watched.state.new')
    expect(stateOf(watch({ paused: 'person', last: look({ state: 'told' }) })).key).toBe('companyMap.watched.state.paused')
    for (const state of NUMBER_LOOK_STATES) expect(becameWords(t, look({ state }))).not.toStartWith('companyMap.')
    expect(becameWords(t, look({ state: 'waiting', nextTryAt: '2027-01-10T07:15:00.000Z', message: 'Away' }))).toContain('Asked again')
    for (const is of NUMBER_WATCH_IS) expect(t(`companyMap.watched.is.${is}`)).not.toStartWith('companyMap.')
    for (const paused of NUMBER_WATCH_PAUSES.filter((one) => one !== 'person')) expect(t(`companyMap.watched.stopped.${paused}`)).not.toStartWith('companyMap.')
  })
  test('a source that did not answer is never "no value"', () => {
    const none = (state: (typeof NUMBER_LOOK_STATES)[number]) => valueWords(t, look({ state, value: null }), watch())
    expect(['waiting', 'left_out', 'failed'].map((state) => none(state as 'waiting'))).toEqual([null, null, null])
    expect(['fine', 'told', 'quiet', 'first', 'few'].map((state) => none(state as 'fine'))).toEqual(Array(5).fill('No value'))
    expect(plain(valueWords(t, look({ value: '94.996' }), watch()))).toBe('94.996%')
    expect(plain(valueWords(t, look({ value: '94.996' }), ruled({ is: 'changes', percent: 5 })))).toBe('95%')
  })
  test('the days of a look', () => {
    expect(overDays(t, look())).toBe('Jan 9, 2027')
    expect(overDays(t, look({ from: '2027-01-03' }))).toBe('Jan 3, 2027 to Jan 9, 2027')
    expect(overDays(t, look({ from: null, to: null }))).toBeNull()
  })
})

describe('a try', () => {
  const says = (more: Parameters<typeof tried>[0], rule: NumberWatchRule = { is: 'under', limit: '95' }) => { const { value, would } = triedWords(t, tried(more), rule); return [plain(value), plain(would)] }
  test('says the value, and what the watch would do with it', () => {
    expect(says({ value: '92.1', holds: true })).toEqual(['92.1%', 'You would hear it now. The rule is “Falls under 95%”.'])
    expect(says({})).toEqual(['97.4%', 'All is well, so nobody would hear anything. The rule is “Falls under 95%”.'])
    expect(says({ value: '94.996', holds: true })[0]).toBe('94.996%')
    expect(says({ value: '50', rows: 2, isFew: true, holds: true })).toEqual(['50%', 'Nobody would hear anything: there are only 2 rows.'])
    expect(says({ value: null, rows: 0, holds: true }, { is: 'no_value' })).toEqual(['No value', 'You would hear it now. The rule is “Has no value”.'])
    expect(says({ holds: null }, { is: 'changes', percent: 10 })[1]).toStartWith('The first look only remembers this value.')
    expect(says({ value: null, no: { isAway: true, message: 'The ERP does not answer.' }, holds: null })).toEqual(['A source does not answer at the moment. A watch would ask it again later.', null])
    expect(says({ value: null, no: { isAway: false, message: 'x' }, holds: null })).toEqual(['There is no value.', null])
  })
})

describe('what was refused', () => {
  const refused = (status: number, code: string, details?: unknown) => watchProblem(new PlatformApiError({ status, code: code as 'not_found', message: 'x', details, requestId: 'r', routeId: 'companyMapWatched.change' }))
  const field = (...paths: string[]) => refused(400, 'validation_failed', paths.map((path) => ({ path, message: 'x' })))
  test('says what to do', () => {
    expect(refused(409, 'conflict', { reason: 'version_conflict' })).toMatchObject({ key: 'companyMap.watched.refused.changed', isOld: true })
    expect(refused(409, 'conflict', { reason: 'paused' })).toMatchObject({ key: 'companyMap.watched.refused.paused', isOld: true })
    expect(refused(409, 'limit_reached').key).toBe('companyMap.watched.refused.tooMany')
    expect(refused(404, 'not_found').key).toBe('companyMap.watched.refused.gone')
    expect(refused(403, 'forbidden').key).toBe('companyMap.watched.refused.notAllowed')
    expect([['people'], ['rooms'], ['people.0'], ['body.rooms.1'], ['numberId'], ['isPaused'], ['isRight'], ['days'], ['leastRows'], ['rule.limit'], ['time']].map((paths) => field(...paths).key.split('.').at(-1))).toEqual(['ownRows', 'ownRows', 'person', 'room', 'number', 'number', 'meaning', 'days', 'leastRows', 'fields', 'fields'])
    for (const key of ['changed', 'paused', 'tooMany', 'gone', 'notAllowed', 'ownRows', 'person', 'room', 'number', 'meaning', 'days', 'leastRows', 'fields', 'task', 'taskAgain']) expect(i18n.exists(`companyMap.watched.refused.${key}`)).toBe(true)
  })
})
