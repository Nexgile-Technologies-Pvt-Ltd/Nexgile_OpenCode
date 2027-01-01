/** From the number that a person or a program has to the line in the log (docs/agents/log.md#from-a-number-to-the-line). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const BREAKS = route({ id: 'test.breaks', method: 'GET', path: '/api/v1/areas/:area/breaks', who: { kind: 'roles', roles: ['operator'] }, summary: 'Breaks', answer: z.object({ n: z.number() }), handle: () => Promise.reject(new Error('hidden-word')) })
const HEX = '0af7651916cd43dd8448eb211c80319c'

let t: TestInstallation
let program: Program
let person: TestCaller
let key: TestCaller
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ routes: [...ROUTES, BREAKS] })
  person = await addPerson(program, 'Ada', { finance: ['operator'] })
  key = await addKey(program, 'finance', 'operator')
})
afterAll(() => t.drop())
const linesOf = (request: string | null) => t.lines.filter((line) => line.request === request)

describe('a request that failed', () => {
  const ask = (headers: Record<string, string> = {}) => call(program, key, 'GET', '/api/v1/areas/finance/breaks', undefined, headers)

  test('its number stands in the answer, in a header and in the log, with the numbers that it had before', async () => {
    const { status, body, headers } = await ask({ 'x-request-id': HEX, traceparent: `00-${HEX.replace('0', '1')}-b7ad6b7169203331-01` })
    expect([status, body.error.requestId]).toEqual([500, headers.get('x-request-id')])
    // ours is never the one that came: two programs can have the same one, and one of them can send it twice
    expect(body.error.requestId).not.toBe(HEX)
    const lines = linesOf(body.error.requestId)
    expect(lines.map(({ event }) => event)).toEqual(['request_failed', 'request'])
    for (const line of lines) expect(line).toMatchObject({ theirs: HEX, trace: HEX.replace('0', '1') })
  })

  test('what is no number stays out of the log', async () => {
    const { body } = await ask({ 'x-request-id': 'anna.mueller@acme.test', traceparent: 'anna' })
    for (const line of linesOf(body.error.requestId)) expect(line).not.toContainAnyKeys(['theirs', 'trace'])
    expect(JSON.stringify(t.lines)).not.toContain('anna.mueller')
  })
})

describe('a page that broke in the browser', () => {
  const BROKEN = { page: 'runs', error: 'TypeError', at: 'RunPage-BxK2.js:1:20345 < Table-a_b.js:2:7', build: '1.4.0', isGone: true }
  const tell = (body: object, who = person, headers: Record<string, string> = {}) => call(program, who, 'POST', '/api/v1/broken-pages', body, headers)

  test('the log has it under the number that the person gets', async () => {
    const { status, body } = await tell(BROKEN, person, { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0' })
    expect(status).toBe(200)
    expect(linesOf(body.number)[0]).toMatchObject({ level: 'error', event: 'page_broke', page: 'runs', error: 'TypeError', at: BROKEN.at, build: '1.4.0', browser: 'Firefox 140' })
    expect(linesOf(body.number)[0]).not.toHaveProperty('stands')
  })

  test('a browser that says less, and a page that still stands', async () => {
    const { body } = await tell({ ...BROKEN, at: null, build: null, isGone: false }, person, { 'user-agent': 'something else' })
    const [line] = linesOf(body.number)
    expect(line).toMatchObject({ event: 'page_broke', stands: true })
    expect(line).not.toContainAnyKeys(['at', 'build', 'browser'])
  })

  test('no words of the page, and nobody but a person', async () => {
    const before = t.lines.filter(({ event }) => event === 'page_broke').length
    for (const wrong of [{ error: 'Cannot read "Anna"' }, { page: 'areas/finance/Anna' }, { at: 'https://tools.example.com/x.js:1:2' }, { build: 'a b' }, { message: 'Anna' }, { error: 'E'.repeat(61) }]) expect([wrong, (await tell({ ...BROKEN, ...wrong })).status]).toEqual([wrong, 400])
    expect((await tell(BROKEN, key)).status).toBe(403)
    expect(t.lines.filter(({ event }) => event === 'page_broke').length).toBe(before)
  })
})
