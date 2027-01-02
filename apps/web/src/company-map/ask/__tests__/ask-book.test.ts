/** USE-10 (#2474): a question is asked once whatever the line does, its words stay, and who comes back finds the answer. */
import { describe, expect, test } from 'bun:test'
import { MapAskBody, type MapAnswer } from '@nexgile/platform-client'
import { AskBook, problemOf, readLines, refusalOf } from '../ask-book'

const answer = (id: string, over: Partial<MapAnswer> = {}): MapAnswer => ({
  id, question: 'How many customers do we have?', follows: null, result: 'none', card: null, connection: null, reasons: [{ why: 'future', of: null }], closest: [], which: null, no: null, isAgain: false, usd: null, seconds: 1, ...over,
})
type Part = string | Error | 'hangs'
/** A response with these parts, one after the other. An error breaks the line; `hangs` says nothing any more. */
const response = (...parts: Part[]): Response => {
  const left = [...parts]
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = left.shift()
      if (next === undefined) return controller.close()
      if (next instanceof Error) return controller.error(next)
      if (next === 'hangs') return new Promise(() => {})
      controller.enqueue(new TextEncoder().encode(next))
    },
  }, { highWaterMark: 0 }))
}
const line = (value: unknown): string => `${JSON.stringify(value)}\n`
const refused = (code: string, status: number, details?: unknown) => Object.assign(new Error(code), { name: 'PlatformApiError', code, status, details })

interface Sent { body: MapAskBody; signal: AbortSignal }
function bookOf(answers: Array<(sent: Sent) => Response | Promise<Response>>, { quietMs = 200 } = {}) {
  const sent: Sent[] = []
  const waited: number[] = []
  let ids = 0
  const book = new AskBook(async (body, signal) => {
    const one = { body, signal }
    sent.push(one)
    // what goes out is what the platform takes
    MapAskBody.parse(body)
    const next = answers.shift()
    if (!next) throw new Error('more requests than the test has answers')
    return next(one)
  }, { newId: () => `00000000-0000-4000-8000-00000000000${(ids += 1)}`, timeZone: () => 'Europe/Berlin', wait: async (ms) => { waited.push(ms) }, quietMs })
  const end = (id: string) => new Promise<ReturnType<typeof now>>((resolve) => {
    const look = () => { const one = now(id); if (one.state !== 'asking') { stop(); resolve(one) } }
    const stop = book.subscribe(look)
    queueMicrotask(look)
  })
  const now = (id: string) => book.snapshot().get(id)!
  return { book, sent, waited, end, now }
}

describe('one question', () => {
  test('its steps show while it is answered, in pieces that end anywhere, and its words are those that the platform says', async () => {
    const steps: unknown[] = []
    const text = line({ step: { do: 'read', source: 'CRM ü' } }) + '\n' + line({ step: { do: 'count', source: 'CRM ü' } }) + line({ answer: answer('00000000-0000-4000-8000-000000000001', { question: 'How many [email 1]?' }) })
    const bytes = new TextEncoder().encode(text)
    const { book, sent, end, now } = bookOf([() => new Response(new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); controller.close() } }))])
    book.subscribe(() => { const { step } = now('00000000-0000-4000-8000-000000000001'); if (step && steps.at(-1) !== step) steps.push(step) })
    const id = book.ask('  How many customers do we have?  ')
    expect(now(id)).toMatchObject({ state: 'asking', question: 'How many customers do we have?' })
    expect(await end(id)).toMatchObject({ state: 'done', question: 'How many [email 1]?', answer: { result: 'none' }, step: null })
    expect(steps).toEqual([{ do: 'read', source: 'CRM ü' }, { do: 'count', source: 'CRM ü' }])
    expect(sent.map(({ body }) => body)).toEqual([{ id, question: 'How many customers do we have?', follows: null, timeZone: 'Europe/Berlin' }])
  })
  test('a step that this page has no word for is one of looking', async () => {
    const { book, end, now } = bookOf([() => response(line({ step: { do: 'plan', source: 'CRM' } }), line({ answer: answer('00000000-0000-4000-8000-000000000001') }))])
    const seen: unknown[] = []
    book.subscribe(() => seen.push(now('00000000-0000-4000-8000-000000000001').step))
    await end(book.ask('One?'))
    expect(seen).toContainEqual({ do: 'read', source: null })
  })
  test('pressed twice it is one question, and another one while it is answered is its own', async () => {
    const { book, sent, end } = bookOf([({ body }) => response(line({ answer: answer(body.id) })), ({ body }) => response(line({ answer: answer(body.id) }))])
    const id = book.ask('How many?')
    expect(book.ask('How  many? ')).toBe(id)
    const other = book.ask('How much?')
    expect(other).not.toBe(id)
    await Promise.all([end(id), end(other)])
    expect(sent).toHaveLength(2)
  })
})

describe('a line that breaks', () => {
  test.each([
    ['ends without an answer', () => response(line({ step: { do: 'read', source: null } }))],
    ['breaks in the middle', () => response(line({ step: { do: 'read', source: null } }), new Error('reset'))],
    ['says nothing any more', () => response('\n', 'hangs')],
    ['cannot be opened', () => { throw new TypeError('Failed to fetch') }],
    ['meets a platform that restarts', () => { throw refused('unavailable', 503) }],
    ['meets a mistake of the platform', () => { throw refused('internal', 500) }],
  ] as Array<[string, () => Response]>)('%s: it goes again with the same id, and is answered', async (_, broken) => {
    const { book, sent, waited, end } = bookOf([broken, ({ body }) => response(line({ answer: answer(body.id) }))], { quietMs: 20 })
    const id = book.ask('How many?')
    expect((await end(id)).state).toBe('done')
    expect(sent.map(({ body }) => body.id)).toEqual([id, id])
    expect(sent[1]!.body).toEqual(sent[0]!.body)
    expect(waited).toEqual([500])
  })
  test('it does not go for ever: the words stay, and "Try again" sends them again', async () => {
    const away = () => { throw refused('network', 0) }
    const { book, sent, waited, end } = bookOf([away, away, away, away, away, ({ body }) => response(line({ answer: answer(body.id) }))])
    const id = book.ask('How many?')
    expect(await end(id)).toMatchObject({ state: 'failed', question: 'How many?', problem: { key: 'companyMap.ask.problem.away' } })
    expect(waited).toEqual([500, 3_000, 10_000, 20_000])
    book.again(id)
    expect((await end(id)).state).toBe('done')
    expect(sent.at(-1)!.body).toMatchObject({ id, question: 'How many?' })
  })
  test('what the platform refuses is not sent again, and says what to do', async () => {
    for (const [error, problem] of [
      [refused('forbidden', 403), { key: 'companyMap.ask.problem.access', isFinal: true }],
      [refused('not_found', 404), { key: 'companyMap.ask.problem.gone', isGone: true }],
      [refused('not_found', 404, { reason: 'before' }), { key: 'companyMap.ask.problem.before', isFinal: true }],
      [refused('feature_disabled', 403), { key: 'web.flags.disabled', isOff: true, isFinal: true }],
      [Object.assign(refused('rate_limited', 429), { retryAfterSeconds: 7 }), { key: 'web.common.rateLimited', values: { seconds: 7 } }],
    ] as const) {
      const { book, sent, end } = bookOf([() => { throw error }])
      expect((await end(book.ask('How many?'))).problem).toEqual(problem as never)
      expect(sent).toHaveLength(1)
    }
  })
  test('each reason that the platform gives has its words, and one that is new has those of the model', () => {
    for (const code of ['no_model', 'credentials', 'balance', 'limited', 'timeout', 'too_long', 'filtered', 'access', 'steps', 'rules', 'source', 'unavailable', 'provider']) expect(problemOf(code).key).toMatch(/^companyMap\.ask\.problem\.[a-zA-Z]+$/)
    expect(problemOf('something_new').key).toBe('companyMap.ask.problem.model')
    expect(problemOf('toString').key).toBe('companyMap.ask.problem.model')
    expect(refusalOf(refused('conflict', 409)).key).toBe('companyMap.ask.problem.away')
  })
})

describe('what somebody does meanwhile', () => {
  test('stopped: the request ends, the words stay, and it can go again', async () => {
    let first: AbortSignal | undefined
    const { book, end, now } = bookOf([({ signal }) => { first = signal; return response('hangs') }, ({ body }) => response(line({ answer: answer(body.id) }))], { quietMs: 5_000 })
    const id = book.ask('How many?')
    await Promise.resolve()
    book.stop(id)
    expect(first!.aborted).toBe(true)
    expect(now(id)).toMatchObject({ state: 'stopped', question: 'How many?' })
    book.again(id)
    expect((await end(id)).state).toBe('done')
  })
  test('the same one asked again keeps the answer of the newer request, also when the older one comes later', async () => {
    let late: (value: Response) => void = () => {}
    const { book, end, now } = bookOf([() => new Promise<Response>((resolve) => { late = resolve }), ({ body }) => response(line({ answer: answer(body.id, { seconds: 2 }) }))])
    const id = book.ask('How many?')
    await Promise.resolve()
    book.stop(id)
    book.again(id)
    await end(id)
    late(response(line({ answer: answer(id, { seconds: 1 }) })))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(now(id)).toMatchObject({ state: 'done', answer: { seconds: 2 }, problem: null })
  })
  test('deleted: it is gone from the page, its request ends, and the page does not open with it', async () => {
    const { book, sent } = bookOf([() => response('hangs')], { quietMs: 5_000 })
    const id = book.ask('How many?')
    book.last = id
    await Promise.resolve()
    expect(sent[0]!.signal.aborted).toBe(false)
    book.forget([id])
    expect(sent[0]!.signal.aborted).toBe(true)
    expect(book.snapshot().size).toBe(0)
    expect(book.last).toBeNull()
  })
  test('a line of their list stands for each time that its words were asked after the same question', async () => {
    const asked = [['How many?', null], ['how  many', null], ['And in France?', 0], ['How much?', null]] as const
    const { book, end } = bookOf(asked.map(([question]) => ({ body }) => response(line({ answer: answer(body.id, { question, follows: body.follows ?? null }) }))))
    const ids: string[] = []
    for (const [words, follows] of asked) {
      ids.push(book.ask(words, { follows: follows === null ? null : ids[follows]! }))
      await end(ids.at(-1)!)
    }
    expect(book.withTheWordsOf({ id: ids[1]!, question: 'How many?', follows: null })).toEqual([ids[1]!, ids[0]!])
    expect(book.withTheWordsOf({ id: 'of another tab', question: 'HOW MANY', follows: null })).toEqual(['of another tab', ids[0]!, ids[1]!])
    expect(book.withTheWordsOf({ id: 'alone', question: 'And in France?', follows: null })).toEqual(['alone'])
    expect(book.withTheWordsOf({ id: 'after', question: 'And in France?', follows: { id: ids[0]! } })).toEqual(['after', ids[2]!])
  })
  test('a follow-up goes on from the one before; the chain of both is what the page shows', async () => {
    const { book, sent, end } = bookOf([({ body }) => response(line({ answer: answer(body.id) })), ({ body }) => response(line({ answer: answer(body.id, { question: 'And in France?', follows: body.follows ?? null }) }))])
    const one = book.ask('How many customers do we have?')
    await end(one)
    const two = book.ask('And in France?', { follows: one })
    await end(two)
    expect(sent[1]!.body).toMatchObject({ question: 'And in France?', follows: one })
    expect(book.chain(two).map(({ id }) => id)).toEqual([one, two])
    expect(book.chain(one).map(({ id }) => id)).toEqual([one])
    expect(book.chain(null)).toEqual([])
  })
  test('one of before is opened by its id alone: its words do not travel, and come back with the answer', async () => {
    const id = '00000000-0000-4000-8000-0000000000aa'
    const { book, sent, end } = bookOf([() => response(line({ answer: answer(id, { question: 'How many customers?' }) }))])
    book.open(id)
    book.open(id)
    expect((await end(id)).question).toBe('How many customers?')
    expect(sent.map(({ body }) => body)).toEqual([{ id, timeZone: 'Europe/Berlin' }])
  })
  test('one that a link of a channel names with its words: they stand there, do not travel, and somebody else can ask it themselves', async () => {
    const id = '00000000-0000-4000-8000-0000000000ac'
    const { book, sent, end } = bookOf([() => response(line({ error: 'limited' })), () => { throw Object.assign(new Error('taken'), { code: 'conflict', status: 409, details: { reason: 'id_taken' } }) }])
    book.open(id, 'How many customers?')
    expect((await end(id)).state).toBe('failed')
    book.again(id)
    expect(await end(id)).toMatchObject({ state: 'failed', question: 'How many customers?', problem: { isGone: true } })
    expect(sent[0]!.body).toEqual({ id, timeZone: 'Europe/Berlin' })
  })
  test('asked again after an answer it goes by its id alone, and after a failure with its words, which the platform may not have', async () => {
    const { book, sent, end } = bookOf([({ body }) => response(line({ answer: answer(body.id) })), () => response(line({ error: 'limited' })), ({ body }) => response(line({ answer: answer(body.id) }))])
    const id = book.ask('How many customers do we have?')
    await end(id)
    book.again(id)
    expect((await end(id)).state).toBe('failed')
    book.again(id)
    expect((await end(id)).state).toBe('done')
    expect(sent.map(({ body }) => body.question)).toEqual(['How many customers do we have?', undefined, 'How many customers do we have?'])
  })
})

describe('the rules for messages', () => {
  const key = 'k'.repeat(43)
  const found = 'f'.repeat(22)
  const other = 'o'.repeat(22)
  test('one that asks first: the words wait, go on with the word of the person, and are not asked about again in a follow-up', async () => {
    const of = '00000000-0000-4000-8000-0000000000ab'
    const { book, sent, end } = bookOf([
      () => response(line({ ruled: 'asks', of, asked: [found], key, rules: ['Addresses'] })),
      ({ body }) => response(line({ ruled: 'kept', did: 'let_through', message: 'Is ana@lumina.test a customer?', key, through: [found], rules: ['Addresses'] }), line({ answer: answer(body.id) })),
      ({ body }) => response(line({ ruled: 'kept', did: 'let_through', message: body.question!, key, through: [other], rules: ['Addresses'] }), line({ answer: answer(body.id, { follows: body.follows ?? null }) })),
      ({ body }) => response(line({ answer: answer(body.id, { follows: body.follows ?? null }) })),
    ])
    const id = book.ask('Is ana@lumina.test a customer?')
    expect(await end(id)).toMatchObject({ state: 'rule', asks: { rules: ['Addresses'] }, question: 'Is ana@lumina.test a customer?' })
    book.answerRule(id, true)
    expect(await end(id)).toMatchObject({ state: 'done', underRules: { did: 'let_through', rules: ['Addresses'] } })
    expect(sent[1]!.body.rules).toEqual({ key, through: [], said: { of, goesOn: true, asked: [found] } })
    const next = book.ask('And now ben@lumina.test?', { follows: id })
    await end(next)
    expect(sent[2]!.body.rules).toEqual({ key, through: [found] })
    // what was let through there is known beside what was let through here
    await end(book.ask('And both?', { follows: next }))
    expect(sent[3]!.body.rules).toEqual({ key, through: [found, other] })
  })
  test('the person takes it back: nothing goes', async () => {
    const { book, sent, end, now } = bookOf([() => response(line({ ruled: 'asks', of: '00000000-0000-4000-8000-0000000000ab', asked: [], key, rules: ['Addresses'] }))])
    const id = book.ask('Is ana@lumina.test a customer?')
    await end(id)
    book.answerRule(id, null)
    expect(now(id)).toMatchObject({ state: 'stopped', asks: null })
    expect(sent).toHaveLength(1)
  })
  test('refused: the names of the rules, whom to ask, and no other try', async () => {
    const { book, end } = bookOf([() => response(line({ ruled: 'refused', rules: ['Addresses'], contact: 'Ana' }))])
    expect((await end(book.ask('Is ana@lumina.test a customer?'))).problem).toEqual({ key: 'cloud.cowork.direct.refused', values: { count: 1, names: '“Addresses”' }, contact: 'Ana', isFinal: true })
  })
})

test('a stream that somebody left is not read on, and whoever sends it hears that', async () => {
  const stop = new AbortController()
  let isLeft = false
  const stream = new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      controller.enqueue(new TextEncoder().encode(line({ step: { do: 'read', source: null } })))
    },
    cancel() { isLeft = true },
  }, { highWaterMark: 0 }))
  const steps: unknown[] = []
  const reading = readLines(stream, stop.signal, { onStep: (step) => { steps.push(step); stop.abort(new Error('left')) }, onRules: () => {}, quietMs: 2_000 })
  await expect(reading).rejects.toThrow('left')
  expect(steps).toHaveLength(1)
  expect(isLeft).toBe(true)
})
