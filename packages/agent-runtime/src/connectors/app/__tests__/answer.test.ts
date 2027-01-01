/** What the Runtime takes out of an answer beside its values: the version of the record, and what a refusal means. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../../contracts/index.ts'
import { noIn } from '../../http/answer.ts'
import { meantBy, refusedBehind, type Run, versionIn } from '../answer.ts'

const run = { input: {}, settings: {} } as unknown as Run
const version = (answer: Json, how: Parameters<typeof versionIn>[1], headers = {}) => versionIn(answer, how, new Headers(headers), run)

describe('the version of a record', () => {
  test('is the header, or the place that the description names', () => {
    expect(version({ '@odata.etag': 'W/"1"' }, {}, { etag: '"7"' })).toBe('"7"')
    expect(version({ '@odata.etag': 'W/"1"' }, { version: ['@odata.etag'] }, { etag: '"7"' })).toBe('W/"1"')
    expect(version({}, { version: ['@odata.etag'] }, { etag: '"7"' })).toBeNull()
  })
  test('is the time of the last change, as a header writes a time', () => {
    const changed = (at: Json) => version({ changed: at }, { version: { http_date: 'changed' } }, { etag: '"7"' })
    expect(changed('2027-03-01T08:09:10.000+0000')).toBe('Mon, 01 Mar 2027 08:09:10 GMT')
    expect(changed('2027-03-01T10:09:10+02:00')).toBe('Mon, 01 Mar 2027 08:09:10 GMT')
    // the header knows seconds only: a part of a second is cut off, so a change within the same one is not noticed
    expect(changed('2027-03-01T08:09:10.999Z')).toBe('Mon, 01 Mar 2027 08:09:10 GMT')
    expect([null, 'soon', {}, ''].map(changed)).toEqual([null, null, null, null])
  })
})

describe('a no that a function has asked for', () => {
  const said = async (body: string, type = 'text/plain; charset=utf-8') => (await noIn(new Response(body, { status: 403, headers: { 'content-type': type } }), 'The system "ours"', ['s3cret-of-mine'])).value
  test('can be plain words, and a secret in them stays away', async () => {
    expect([await said('Cannot create board, as it is at its limit \n'), await said('{"message":"no"}'), await said('  ')]).toEqual(['Cannot create board, as it is at its limit', { message: 'no' }, undefined])
    expect(await said('The token s3cret-of-mine may not')).not.toContain('s3cret')
  })
  test('is no answer when it says that it is JSON and is none, or when it is a page', async () => {
    for (const type of ['application/json', 'text/html']) await expect(said('<html>Sign in</html>', type)).rejects.toThrow('no JSON')
  })
})

describe('what a refusal means', () => {
  const refusals = {
    code: [0, 'code'],
    codes: { LIMIT: 'day_used_up', RIGHT: 'not_allowed' },
    unless: [{ code: 'LIMIT', says: 'at once', means: 'too_many_calls' }, { status: 401, says: 'scope', means: 'not_allowed' }, { status: 404, says: 'not found', only_changes: true, means: 'not_allowed' }],
    statuses: { '409': 'still_running' },
    details: [{ at: [0, 'fields', '*'], says: '{name}: {message}' }, { at: [0, 'others', '*', '*'], says: '{message}' }],
  } as const satisfies Parameters<typeof meantBy>[2]
  const meant = (answer: Json, status = 400) => meantBy(answer, status, refusals)

  test('is a status that every system has: by the code, by the words beside it, and by the status when the code says nothing', () => {
    expect(meant([{ code: 'RIGHT' }]).as).toBe(403)
    expect(meant([{ code: 'LIMIT', message: 'All requests of the day' }]).as).toBe('day_used_up')
    expect(meant([{ code: 'LIMIT', message: 'Too many AT ONCE' }]).as).toBe(429)
    expect(meant([{ code: 'NEW' }], 409).as).toBe(425)
    expect(meant([{ code: 'RIGHT' }], 409).as).toBe(403)
    for (const odd of [[], null, 'no', [{ code: 7 }], { code: 'RIGHT' }]) expect(meant(odd as Json).as).toBeNull()
  })
  test('is told by the status and the words where a gate in front of the system writes in a form of its own, and for a change alone', () => {
    expect([meant({ message: 'Unauthorized; SCOPE does not match' }, 401).as, meant({ message: 'Unauthorized' }, 401).as, meant({ message: 'scope' }, 400).as]).toEqual([403, null, null])
    expect([true, false].map((isChange) => meantBy({ message: 'Not Found' }, 404, refusals, { isChange }).as)).toEqual([403, null])
  })
  test('is told by the last word that has one, where a code is several words', () => {
    const own = { code: 'error_summary', between: '/', codes: { path: 'not_possible', not_found: 'not_found', slow: 'too_many_calls' }, unless: [{ code: 'full', says: 'today', means: 'day_used_up' }] } as const satisfies Parameters<typeof meantBy>[2]
    const told = (error_summary: Json, more = {}) => meantBy({ error_summary, ...more }, 409, own)
    expect([told('path/not_found/..').as, told('path/conflict/file/').as, told('slow').as, told('other/not_found_here/...').as, told(7).as]).toEqual([404, 422, 429, null, null])
    expect([told('path/full/.', { words: 'Today' }).as, told('path/full/.').as]).toEqual(['day_used_up', 422])
    // a system without such words has one code, whatever signs are in it
    expect(meantBy({ error_summary: 'path/not_found' }, 409, { code: 'error_summary', codes: { not_found: 'not_found' } }).as).toBeNull()
  })
  test('has the words of each field, from a list or an object', () => {
    const { words } = meant([{ code: 'NEW', fields: [{ name: 'Subject', message: 'is too long' }, { name: 'Origin' }], others: { a: [{ message: 'A rule says no.' }] } }])
    expect(words).toContain('Subject: is too long')
    expect(words).toContain('A rule says no.')
    expect(words).not.toContain('Origin')
    expect(meant([{ code: 'NEW', message: 'No.' }]).words).toBeNull()
  })

  test('has the time until which a limit holds, from the headers that the system has for it', () => {
    const now = new Date('2027-03-31T09:00:00Z')
    const resets = [{ header: 'x-reset', in: 'seconds', while: { header: 'x-left', is: '0' } }, { header: 'x-heavy-reset', in: 'milliseconds' }] as const satisfies NonNullable<Parameters<typeof meantBy>[2]>['resets']
    const waits = (headers: Record<string, string>, own: Parameters<typeof meantBy>[2] = { ...refusals, resets }) => meantBy({}, 403, own, { headers: new Headers(headers), now }).waitMs
    const at = (ms: number) => now.getTime() + ms
    expect(waits({ 'x-reset': String(at(40_000) / 1000), 'x-left': '0' })).toBe(40_000)
    // the header stands in every answer, and says something only when nothing is left
    expect(waits({ 'x-reset': String(at(40_000) / 1000), 'x-left': '12' })).toBeUndefined()
    // with two limits, the one that holds longer
    expect(waits({ 'x-reset': String(at(40_000) / 1000), 'x-left': '0', 'x-heavy-reset': String(at(90_000)) })).toBe(90_000)
    // some say how long, and not until when
    expect(waits({ 'x-left-for': '60' }, { ...refusals, resets: [{ header: 'x-left-for', in: 'seconds_from_now' }] })).toBe(60_000)
    // some say it in the answer: Telegram in seconds, others beside it as a text with a part of a second
    const inside = (answer: Json, at: Array<string | number>) => meantBy(answer, 429, { ...refusals, resets: [{ at, in: 'seconds_from_now' }] }, { headers: new Headers(), now }).waitMs
    expect([inside({ parameters: { retry_after: 7 } }, ['parameters', 'retry_after']), inside({ retry_after: '0.35' }, ['retry_after'])]).toEqual([7_000, 350])
    for (const odd of [{}, { retry_after: null }, { retry_after: -3 }, { retry_after: 'soon' }, { retry_after: {} }] as Json[]) expect([odd, inside(odd, ['retry_after'])]).toEqual([odd, undefined])
    // it is over already
    expect(waits({ 'x-heavy-reset': String(at(-5_000)) })).toBe(0)
    for (const odd of ['', 'soon', '-1', '1e9', '9'.repeat(16)]) expect(waits({ 'x-heavy-reset': odd })).toBeUndefined()
    expect(waits({ 'x-heavy-reset': String(at(90_000)) }, refusals)).toBeUndefined()
  })
  test('stands in an answer with 200 of a system that answers everything so, and a limit in it has its time too', () => {
    const no = { at: ['errors', 0], code: 'type', codes: { GONE: 'not_found', LIMIT: 'too_many_calls' }, words: 'message' } as const satisfies Parameters<typeof refusedBehind>[1]
    const now = new Date('2027-03-31T09:00:00Z')
    const refused = (answer: Json) => refusedBehind(answer, no, run, { system: 'Odd', headers: new Headers({ 'x-reset': String(now.getTime() / 1000 + 30) }), at: now, secrets: [], refusals: { ...refusals, resets: [{ header: 'x-reset', in: 'seconds' }] } })
    expect(refused({ data: { one: 1 } })).toBeNull()
    expect(refused({ data: null, errors: [{ type: 'GONE', message: 'There is none.' }] })).toMatchObject({ code: 'not_found' })
    expect(refused({ errors: [{ type: 'LIMIT', message: 'Too fast.' }] })).toMatchObject({ code: 'too_many_calls', waitMs: 30_000 })
  })
  test('one code of such an answer means two things, and the words tell them apart', () => {
    const no = { at: ['errors', 0], code: 'type', codes: { BAD_INPUT: 'not_possible' }, words: 'message' } as const satisfies Parameters<typeof refusedBehind>[1]
    const unless = [{ code: 'BAD_INPUT', says: 'could not find', means: 'not_found' as const }, { code: 'BAD_INPUT', says: 'is locked', means: 'not_allowed' as const, only_changes: true as const }]
    const refused = (message: string, isChange = false, type = 'BAD_INPUT') => refusedBehind({ errors: [{ type, message }] }, no, run, { system: 'Odd', headers: new Headers(), at: new Date(0), secrets: [], refusals: { ...refusals!, unless }, isChange })?.code
    expect([refused('Could not find the issue.'), refused('The title is too long.'), refused('It is locked.'), refused('It is locked.', true)]).toEqual(['not_found', 'server_refused', 'server_refused', 'not_allowed'])
    // another code is not read for these words
    expect(refused('Could not find the issue.', false, 'OTHER')).toBe('error_in_answer')
  })
})
