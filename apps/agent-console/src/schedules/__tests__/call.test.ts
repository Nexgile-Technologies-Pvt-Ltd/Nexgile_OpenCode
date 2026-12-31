/** What a person writes for a call of a web address, and the setting that becomes of it (STP-6, #2174). That the Runtime takes each of them is a test in the browser (`e2e/schedule-calls.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type AroundCall, type CallDraft, callDraftOf, type CallValue, callValueOf, emptyCall, pathBehind, placeFor, readCall, wholeAddress } from '../call.ts'
import { draftOf, emptyCallDraft, isSame, type OneSchedule, placeOf, read, type ScheduleValue } from '../form.ts'
import { idOf, newName } from '../names.ts'
import { seconds } from '../clock.ts'
import { settingWords } from '../setting-words.ts'
import { type CallHeard, problemWords, tellWords } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const SHOP = { name: 'shop', address: 'https://shop.example.com/api/', trouble: null }
const AROUND: AroundCall = {
  connections: [SHOP, { name: 'shop-old', address: 'https://shop.example.com/api/v1', trouble: null }, { name: 'drive', address: 'https://drive.example.com', trouble: 'of_people' }, { name: 'soap', address: 'https://soap.example.com', trouble: 'in_message' }],
  times: ['day', 'day_before', 'month_start'], mayChangeOutside: true,
}
const draft = (part: Partial<CallDraft> = {}): CallDraft => ({ ...emptyCall('shop'), path: '/v2/reports/day', ...part })
const problemsOf = (part: Partial<CallDraft>, around: Partial<AroundCall> = {}) => Object.fromEntries(readCall(draft(part), { ...AROUND, ...around }).problems)

describe('a call', () => {
  test('says only what is not usual', () => {
    expect(readCall(draft(), AROUND)).toEqual({ problems: new Map(), value: { connection: 'shop', method: 'POST', path: '/v2/reports/day' } })
    expect(readCall(draft({ body: '{ "day": "{{day_before}}" }', from: '200', to: '204', within: '45', isSlower: true, headers: [{ name: ' X-Kind ', value: 'day' }, { name: '', value: ' ' }], contains: ' ok ', isSameTwice: true }), AROUND).value).toEqual({
      connection: 'shop', method: 'POST', path: '/v2/reports/day', body: '{ "day": "{{day_before}}" }', headers: { 'X-Kind': 'day' }, expects: { from: 200, to: 204, contains: 'ok' }, within: 45, sameTwice: {}, tell: { slowerThan: 10 },
    })
    expect(readCall(draft({ isFailed: false }), AROUND).value.tell).toEqual({ failed: 0 })
    expect(readCall(draft({ failed: '5', isSameTwice: true, header: 'X-Key' }), AROUND).value).toMatchObject({ tell: { failed: 5 }, sameTwice: { header: 'X-Key' } })
  })

  test('that only reads sends nothing and needs no key, whatever stood there before', () => {
    const { value, problems } = readCall(draft({ method: 'GET', body: '{{no_such}}', isSameTwice: true, header: '' }), { ...AROUND, mayChangeOutside: false })
    expect([value, problems.size]).toEqual([{ connection: 'shop', method: 'GET', path: '/v2/reports/day' }, 0])
    expect(readCall(draft({ method: 'HEAD', contains: 'ok' }), AROUND).value.expects).toBeUndefined()
  })

  test('says what is wrong at its place', () => {
    expect(problemsOf({ connection: '' })).toEqual({ 'call.connection': 'schedules.call.connection.missing' })
    expect(problemsOf({ connection: 'away' })).toEqual({ 'call.connection': 'schedules.call.trouble.gone' })
    expect(problemsOf({ connection: 'drive' })).toEqual({ 'call.connection': 'schedules.call.trouble.of_people' })
    expect(problemsOf({ connection: 'soap' })).toEqual({ 'call.connection': 'schedules.call.trouble.in_message' })
    expect(problemsOf({}, { mayChangeOutside: false })).toEqual({ 'call.method': 'schedules.call.method.mayNot' })
    for (const path of ['https://other.example.com/x', '//other.example.com/x', 'FTP:x']) expect(problemsOf({ path })).toEqual({ 'call.path': 'schedules.call.path.whole' })
    expect(problemsOf({ path: 'v2/x' })).toEqual({ 'call.path': 'schedules.call.path.slash' })
    for (const path of ['', '/', '/v2?day={{ day }}', '/{{#if}}/{{1}}', '/Übergröße']) expect([path, problemsOf({ path })]).toEqual([path, {}])
    expect(problemsOf({ path: '/{{yesterday}}', body: '{{Day}}', headers: [{ name: 'A', value: '{{x-y}}' }] })).toEqual({ 'call.path': 'schedules.call.strange', 'call.body': 'schedules.call.strange', 'call.headers': 'schedules.call.strange' })
    expect(problemsOf({ headers: [{ name: '', value: 'a' }] })).toEqual({ 'call.headers': 'schedules.call.headers.name' })
    expect(problemsOf({ headers: [{ name: 'X-A', value: '1' }, { name: 'x-a', value: '2' }] })).toEqual({ 'call.headers': 'schedules.call.headers.twice' })
    for (const [from, to] of [['', '299'], ['199', '299'], ['200', '600'], ['300', '200'], ['2e2', '299'], ['200.5', '299']]) expect([from, to, problemsOf({ from, to })]).toEqual([from!, to!, { 'call.expects': 'schedules.call.expects.wrong' }])
    for (const within of ['', '0', '301', '-1', '1.5', 'long']) expect([within, problemsOf({ within })]).toEqual([within, { 'call.within': 'schedules.call.within.wrong' }])
    for (const failed of ['', '0', '101']) expect([failed, problemsOf({ failed })]).toEqual([failed, { 'call.failed': 'schedules.call.failed.wrong' }])
    expect(problemsOf({ failed: '', isFailed: false, slower: 'x' })).toEqual({})
    expect(problemsOf({ isSlower: true, slower: '30' })).toEqual({ 'call.slower': 'schedules.call.slower.late' })
    expect(problemsOf({ isSlower: true, slower: '' })).toEqual({ 'call.slower': 'schedules.call.within.wrong' })
    expect(problemsOf({ isSameTwice: true, header: ' ' })).toEqual({ 'call.sameTwice': 'schedules.call.headers.name' })
  })

  test('comes back the same, whatever is in it', () => {
    const values: CallValue[] = [
      { connection: 'shop', method: 'GET', path: '' },
      { connection: 'shop', method: 'POST', path: '/a?b={{day}}', headers: { 'X-A': '1', 'X-B': 'مراجعة 🗓️' }, body: '{\n  "a": "{{day_before}}"\n}', expects: { from: 202, to: 202, contains: '<b>' }, within: 300, sameTwice: { header: 'X-Key' }, tell: { failed: 0, slowerThan: 1 } },
      { connection: 'shop', method: 'DELETE', path: '/a', expects: { from: 200, to: 204 }, within: 1, sameTwice: {}, tell: { failed: 100 } },
    ]
    for (const value of values) expect(readCall(callDraftOf(value), AROUND)).toEqual({ problems: new Map(), value })
  })

  test('is found from a whole address, over the connection that says most of it', () => {
    const find = (text: string) => pathBehind(text, AROUND.connections)
    expect(find('https://shop.example.com/api/v2/reports?x=1')).toEqual({ connection: 'shop', path: '/v2/reports?x=1' })
    expect(find('https://SHOP.example.com/api/v1/old')).toEqual({ connection: 'shop-old', path: '/old' })
    expect(find(' https://drive.example.com?q=1 ')).toEqual({ connection: 'drive', path: '/?q=1' })
    for (const text of ['/v2/reports', '', 'https://shop.example.com.evil.example/api/x', 'https://shop.example.com/apis', 'https://other.example.com/']) expect([text, find(text)]).toEqual([text, null])
    expect(wholeAddress(SHOP.address, '/v2')).toBe('https://shop.example.com/api/v2')
    expect(placeFor('day_before')).toBe('{{day_before}}')
  })
})

describe('a schedule that calls', () => {
  const CHOICES = { timeZone: 'Europe/Berlin', connections: [SHOP], mayChangeOutside: true }
  const NOTHING = { type: 'object', properties: {} } as never
  /** As the Runtime tells of it. */
  const saved = (value: ScheduleValue): Pick<OneSchedule, 'schedule' | 'ofPackage' | 'setting'> => ({
    schedule: { title: value.title, at: value.at, timeZone: value.timeZone, leaveOut: null, catchUp: value.catchUp, whileRunning: value.whileRunning, tryAgain: value.tryAgain ?? null, package: 'call._', workflow: 'call:address', call: { ...value.call } } as unknown as OneSchedule['schedule'],
    ofPackage: null, setting: { value, change: null } as unknown as OneSchedule['setting'],
  })

  test('has a title, its times and the call, and no workflow', () => {
    const empty = emptyCallDraft(CHOICES)
    expect(empty.call).toMatchObject({ connection: 'shop', method: 'POST' })
    expect(emptyCallDraft({ ...CHOICES, connections: [], mayChangeOutside: false }).call).toMatchObject({ connection: '', method: 'GET' })
    expect(Object.fromEntries(read(empty, NOTHING, null, null, AROUND).problems)).toEqual({ title: 'schedules.form.title.missing' })
    const { value } = read({ ...empty, title: 'Send the turnover', call: draft() }, NOTHING, null, null, AROUND)
    expect(value).toEqual({ title: 'Send the turnover', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', catchUp: 'last', whileRunning: 'leave_out', call: { connection: 'shop', method: 'POST', path: '/v2/reports/day' } })
    const again = draftOf(saved(value!), NOTHING)
    expect(read(again, NOTHING, null, null, AROUND).value).toEqual(value)
  })

  test('is changed only by what counts', () => {
    const one = { ...emptyCallDraft(CHOICES), call: draft({ method: 'GET' }) }
    const as = (part: Partial<CallDraft>) => isSame(one, { ...one, call: { ...one.call, ...part } })
    expect([as({ body: 'x' }), as({ isSameTwice: true }), as({ path: ' /v2/reports/day ' }), as({ headers: [{ name: '', value: '' }] }), as({ slower: '3' })]).toEqual([true, true, true, true, true])
    expect([as({ method: 'POST' }), as({ path: '/x' }), as({ headers: [{ name: 'A', value: '' }] }), as({ isSlower: true }), as({ failed: '4' }), as({ contains: 'x' }), as({ within: '3' })]).toEqual([false, false, false, false, false, false, false])
  })

  test('has a name of its own kind, and the Runtime names its fields', () => {
    const name = newName('call')
    expect([name, idOf(name)]).toEqual([expect.stringMatching(/^call__[a-z0-9]{8}$/), expect.stringMatching(/^call\._[a-z0-9]{8}$/)])
    expect(['value.call.path', 'value.call.headers.X-A', 'value.call.expects.from', 'value.call.tell.slowerThan', 'value.call.tell.failed', 'value.call', 'value.call.sameTwice.header'].map(placeOf)).toEqual(['call.path', 'call.headers', 'call.expects', 'call.slower', 'call.failed', 'call.connection', 'call.sameTwice'])
  })

  test('of the settings file, that a page shows without its setting, says what the Runtime tells', () => {
    const call = { connection: 'shop', method: 'GET' as const, path: '/a', expects: { from: 200, to: 299, contains: 'ok' }, within: 30, sameTwice: false, tell: { failed: 3, slowerThan: null }, trouble: null }
    expect(readCall(callDraftOf(callValueOf(null, call)), AROUND).value).toEqual({ connection: 'shop', method: 'GET', path: '/a', expects: { from: 200, to: 299, contains: 'ok' } })
  })

  test('is one line in the changes of the area', () => {
    const value = { title: 'Turnover', at: ['30 6 * * 1-5'], timeZone: 'Europe/Berlin', call: { connection: 'shop', method: 'POST', path: '/v2/reports/day', body: 'a secret of ours' } }
    expect([settingWords(en, value), settingWords(de, value)]).toEqual(['Turnover: POST /v2/reports/day · shop; Every working day at 06:30, Berlin', 'Turnover: POST /v2/reports/day · shop; Montag bis Freitag um 06:30, Berlin'])
  })
})

test('what is wrong with an answer, where its number does not say it', () => {
  const say = (status: number | null, problem: string | null) => problemWords(en, { status, problem } as CallHeard)
  expect([say(200, null), say(503, 'system_away'), say(404, 'not_found')]).toEqual([null, null, null])
  expect([say(200, 'unexpected_answer'), say(302, 'redirected'), say(200, 'timeout')]).toEqual(['Not the expected answer', 'It leads to another address, and that is not followed', 'No answer in time'])
  expect([say(null, 'timeout'), say(null, 'not_trusted'), say(null, 'connection_lost'), say(null, 'something_new'), say(null, 'constructor')]).toEqual(['No answer in time', 'Its certificate is not trusted', ...Array(3).fill('No answer: the service could not be reached')])
})

test('how long an answer took', () => {
  expect([0, 99, 100, 449, 30_000].map((ms) => seconds(en, ms))).toEqual(['< 0.1 s', '< 0.1 s', '0.1 s', '0.4 s', '30.0 s'])
  expect(seconds(de, 449)).toBe('0,4 s')
})

test('whom it tells', () => {
  expect([tellWords(en, { failed: 3, slowerThan: 10 }), tellWords(en, { failed: 1, slowerThan: null }), tellWords(en, { failed: 0, slowerThan: null })]).toEqual(['when it failed 3 times in a row, when it took longer than 10 seconds', 'when it failed once', 'nobody'])
  expect(tellWords(de, { failed: 3, slowerThan: 1 })).toBe('wenn er 3-mal hintereinander fehlschlug, wenn er länger als 1 Sekunde dauerte')
})
