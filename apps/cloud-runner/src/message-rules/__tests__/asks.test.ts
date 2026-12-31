/** CTL-13 (#2393): what the runner asks the platform about a text, and for how long it knows the answer. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { RUNNER_MESSAGE_CHECK_LIMITS as L } from '@nexgile/platform-client/internal'
import { createPlatformApi } from '../../platform-api.ts'
import { createAsks } from '../asks.ts'

const RULE = '01890a5d-ac96-774b-bcce-b302099a8001'
const MIA = '01890a5d-ac96-774b-bcce-b302099a8002'
const of = { list: 'l1', from: { place: 'message' as const, person: MIA } }
const go = new AbortController().signal

let now: number
let asked: Array<{ url: string; body: unknown; token: string | null }>
let answer: () => Response | Promise<Response>
let timeouts: number[]
const start = () => createAsks({
  api: (timeoutMs) => {
    timeouts.push(timeoutMs)
    return createPlatformApi({ baseUrl: 'http://platform.test', retries: 0, timeoutMs, fetch: async (url, init) => {
      asked.push({ url, body: JSON.parse(init.body as string), token: new Headers(init.headers).get('authorization') })
      const stopped = new Promise<never>((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error)))
      return Promise.race([answer(), stopped])
    } })
  },
  token: () => 'nrs_x', now: () => now,
})
beforeEach(() => { now = 1_000; asked = []; timeouts = []; answer = () => Response.json({ said: 'yes' }) })

describe('a service', () => {
  test('is asked with the place and the person, and once for the same words while the rules are the same', async () => {
    const asks = start()
    expect(await asks.service(RULE, 'hello', of, go)).toEqual({ said: 'yes' })
    expect(asked).toEqual([{ url: 'http://platform.test/internal/v1/runner/message-rules/service', body: { ruleId: RULE, text: 'hello', place: 'message', userId: MIA }, token: 'Bearer nrs_x' }])
    await asks.service(RULE, 'hello', of, go)
    expect(asked).toHaveLength(1)
    for (const other of [{ ...of, list: 'l2' }, { ...of, from: { place: 'file' as const, person: MIA } }, { ...of, from: { place: 'message' as const, person: null } }, { list: 'l1', from: undefined }]) await asks.service(RULE, 'hello', other, go)
    expect(asked.map(({ body }) => body).slice(-2)).toEqual([{ ruleId: RULE, text: 'hello', place: 'message' }, { ruleId: RULE, text: 'hello', place: 'other' }])
    expect(asked).toHaveLength(5)
    now += 11 * 60_000
    await asks.service(RULE, 'hello', of, go)
    expect(asked).toHaveLength(6)
    // the runner waits longer than the platform does, which waits longer than any service may take
    expect(timeouts).toEqual([(L.serviceSeconds + 5) * 1000, (L.subjectSeconds + 5) * 1000])
  })

  test('that gave no answer is asked again the next time, and so is one whose long answer nobody wants to keep', async () => {
    const asks = start()
    answer = () => Response.json({ said: 'away', problem: 'no answer in time' })
    for (let n = 0; n < 2; n++) expect(await asks.service(RULE, 'hello', of, go)).toMatchObject({ said: 'away' })
    answer = () => Response.json({ said: 'changed', text: 'x'.repeat(100_001) })
    for (let n = 0; n < 2; n++) expect(await asks.service(RULE, 'hello', of, go)).toMatchObject({ said: 'changed' })
    expect(asked).toHaveLength(4)
    answer = () => Response.json({ said: 'perhaps' })
    await expect(asks.service(RULE, 'hello', of, go)).rejects.toThrow('does not match')
    answer = () => new Response('{}', { status: 429 })
    await expect(asks.service(RULE, 'hello', of, go)).rejects.toThrow('429')
    expect(asked).toHaveLength(6)
  })

  test('gets no text that is too long, and stops for whoever does not wait any more', async () => {
    const asks = start()
    expect(await asks.service(RULE, 'x'.repeat(L.serviceChars + 1), of, go)).toMatchObject({ said: 'away' })
    expect(asked).toEqual([])
    const stop = new AbortController()
    answer = () => new Promise(() => {})
    const waits = asks.service(RULE, 'hello', of, stop.signal)
    stop.abort()
    await expect(waits).rejects.toThrow('aborted')
  })
})

describe('a model about subjects', () => {
  test('says which rules it is about; null, when nobody could say, is asked again', async () => {
    const asks = start()
    answer = () => Response.json({ about: null })
    expect(await asks.subjects([RULE], 'hello', of, go)).toBeNull()
    answer = () => Response.json({ about: [RULE] })
    for (let n = 0; n < 2; n++) expect(await asks.subjects([RULE], 'hello', { ...of, from: { place: n ? 'file' : 'message', person: MIA } }, go)).toEqual([RULE])
    expect(asked).toHaveLength(2)
    expect(asked[0]).toMatchObject({ url: 'http://platform.test/internal/v1/runner/message-rules/subjects', body: { ruleIds: [RULE], text: 'hello', place: 'message', userId: MIA } })
    expect(await asks.subjects([RULE], 'x'.repeat(L.subjectChars + 1), of, go)).toBeNull()
    expect(asked).toHaveLength(2)
  })
})
