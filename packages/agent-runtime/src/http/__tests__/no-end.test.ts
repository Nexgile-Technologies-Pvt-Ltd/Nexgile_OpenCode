/**
 * Services outside that take a request and never come to an end: one whose answer goes on and on, and one that gives its head and then nothing. What is read
 * has a limit for its bytes and one for its time, and both are told in words. Databases: ../../connectors/sql/__tests__/no-end.test.ts.
 */
import { afterEach, expect, test } from 'bun:test'
import { KeysNotRead, SigningKeys } from '../../chat/signing-keys.ts'
import { googleAccess, GoogleAccessProblem } from '../../models/google-access.ts'
import { quickClock } from '../../models/__tests__/setup.ts'
import { awsService } from '../../secrets/aws.ts'
import { post } from '../../telemetry/post.ts'

const MB = 1024 * 1024
let sent = 0
let letGo = 0
afterEach(() => {
  sent = letGo = 0
})

/** 200 and one letter again and again, for as long as somebody reads. It stops after 100 MB, so that a reader without a limit fails and does not fill the machine. */
const endless = async (): Promise<Response> =>
  new Response(
    new ReadableStream({
      pull(line) {
        sent += MB / 4
        if (sent > 100 * MB) return line.close()
        line.enqueue(new Uint8Array(MB / 4).fill(0x20))
      },
      cancel: () => void letGo++,
    }),
    { headers: { 'content-type': 'application/json' } },
  )

/** The head, and then nothing until the caller has no more time. */
const silent = async (_: unknown, init?: RequestInit): Promise<Response> =>
  new Response(new ReadableStream({ start: (line) => init?.signal?.addEventListener('abort', () => line.error(init.signal!.reason)) }))

const problemOf = (work: Promise<unknown>): Promise<unknown> => work.then((value) => ({ value }), (error: unknown) => error)
const never = new AbortController().signal

test('the access to Google', async () => {
  const access = (fetch: typeof endless | typeof silent) => googleAccess({ clock: quickClock(), env: {}, fetch })
  const problem = await problemOf(access(endless).token(null, never))
  expect(problem).toBeInstanceOf(GoogleAccessProblem)
  expect([letGo, sent < 3 * MB]).toEqual([1, true])
  // the caller has no more time: this is the reason, and not that Google gave no token
  const time = AbortSignal.timeout(30)
  expect(await problemOf(access(silent).token(null, time))).toBe(time.reason)
})

test('AWS Secrets Manager', async () => {
  const own = { read: async () => 'made-up' } as never
  const settings = { region: 'eu-central-1', address: 'https://aws.example.test', access: { accessKeyId: { env: 'A' }, secretAccessKey: { env: 'B' } } } as never
  expect(await problemOf(awsService(settings, { fetch: endless, own }).read('finance/ledger'))).toMatchObject({ code: 'not_usable', message: 'AWS Secrets Manager gave an answer that is too long.' })
  expect([letGo, sent < 3 * MB]).toEqual([1, true])
})

test('the keys with which a service for chat signs', async () => {
  const keys = new SigningKeys('https://login.example.test/keys', { fetch: endless, now: () => new Date() })
  expect(await problemOf(keys.get())).toBeInstanceOf(KeysNotRead)
  expect([letGo, sent < 8 * MB]).toEqual([1, true])
})

test('the receiver of traces and of the record: what it took is taken, whatever else it says', async () => {
  const said = await post(endless as never, { url: 'https://traces.example.test', headers: {} } as never, 'application/json', '{}')
  expect(said).toBe(' '.repeat(64 * 1024))
  expect([letGo, sent <= MB]).toEqual([1, true])
})
