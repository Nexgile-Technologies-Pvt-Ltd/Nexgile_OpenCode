/** "Try it here" (TLK-3): what goes out, what is shown of the answer, and where it stops. The Runtime is made up, and takes only what the real one takes. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createClient, createOpenStream } from '../../api/client.ts'
import { type ToTry, tryIt, type Went } from '../try.ts'

const servers: Array<ReturnType<typeof Bun.serve>> = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true)
})
interface Request1 {
  what: string
  body: unknown
}
const BASE = '/api/v1/areas/finance'
const refused = (status: number, code: string): Response => Response.json({ error: { code, message: 'No.', requestId: 'r-1' } }, { status })

/** `answers`: by method and address behind the area, one after the other; the last one stays. */
function setUp(answers: Record<string, Array<(body: unknown) => Response>>) {
  const asked: Request1[] = []
  const left = Object.fromEntries(Object.entries(answers).map(([what, all]) => [what, [...all]]))
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const what = `${request.method} ${pathname.replace(BASE, '')}`
      const raw = await request.text()
      const body: unknown = request.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(raw) : raw
      asked.push({ what: `${what}${search}`, body })
      const all = left[what]
      if (!all) return refused(404, 'not_found')
      return (all.length > 1 ? all.shift()! : all[0]!)(body)
    },
  })
  servers.push(server)
  const options = { base: server.url.href, onAnswer: () => {} }
  const shown: Went[] = []
  const stop = new AbortController()
  const go = (one: Partial<ToTry>, more: { longestMs?: number } = {}): Promise<Went> =>
    tryIt({ area: 'finance', of: { kind: one.say ? 'agent' : 'workflow', package: 'refund', name: 'refund' }, way: 'wait', ...one }, { client: createClient(options), openStream: createOpenStream(options), signal: stop.signal, everyMs: 5, ...more }, (went) => shown.push(went))
  return { asked, shown, stop, go }
}
const START: NonNullable<ToTry['start']> = { trigger: 'by-hand', input: () => ({ order: 'o-1' }), files: [], hook: null, answer: null }
const SAY: NonNullable<ToTry['say']> = { text: 'Hello', reply: 'And then?', file: null }
const json = (value: unknown, status = 200) => () => Response.json(value, { status })
const events = (state: string, ...all: Array<{ type: string } & Record<string, unknown>>) => json({ state, events: all.map(({ number, ...event }, index) => ({ number: (number as number) ?? index + 1, at: '2027-01-04T07:00:00.000Z', values: 'shown', event: { v: 1, ...event } })) })
const RUN = '/runs/r-1/events'

describe('a workflow', () => {
  test('starts by hand, in the name of the person, and shows its result', async () => {
    const { asked, shown, go } = setUp({
      'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: true }, 201)],
      [`GET ${RUN}`]: [events('running', { type: 'run.started' }), events('done', { type: 'run.finished', number: 2, result: 'done', output: { paid: '9.00' } })],
    })
    const went = await go({ start: START })
    expect(asked[0]).toEqual({ what: 'POST /workflows/refund/runs', body: { input: { order: 'o-1' }, package: 'refund', trigger: 'by-hand', inMyName: true } })
    expect(asked.slice(1).map(({ what }) => what)).toEqual([`GET ${RUN}?after=0&limit=200`, `GET ${RUN}?after=1&limit=200`])
    expect(went).toMatchObject({ status: 201, run: 'r-1', end: 'over', isOld: false, isHidden: false, conversation: null, lines: [{ event: 'run.finished', data: '{"result":"done","output":{"paid":"9.00"}}' }] })
    expect(went.request).toEqual({ line: `POST ${BASE}/workflows/refund/runs`, body: JSON.stringify(asked[0]!.body, null, 2) })
    expect(went.ms).toBeGreaterThan(0)
    // the request is there before its answer
    expect(shown[0]).toMatchObject({ status: null, lines: [] })
  })
  test('shows every step where somebody follows each one, also when there are more than one answer takes', async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({ type: 'step.started', number: index + 1, step: `s-${index}` }))
    const { go } = setUp({ 'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: true }, 201)], [`GET ${RUN}`]: [events('done', ...many), events('done', { type: 'run.finished', number: 201 })] })
    const { lines, end } = await go({ way: 'stream', start: START })
    expect(end).toBe('over')
    expect(lines).toHaveLength(202)
    expect(lines.map(({ event }) => event).filter((event) => event !== 'step.started')).toEqual(['started', 'run.finished'])
  })
  test('says that the case had its run before', async () => {
    const { go } = setUp({ 'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: false })], [`GET ${RUN}`]: [events('done', { type: 'run.finished' })] })
    expect(await go({ start: START })).toMatchObject({ status: 200, isOld: true, end: 'over' })
  })
  test('says that the role of the person does not show the result', async () => {
    const hidden = { state: 'done', events: [{ number: 1, at: '2027-01-04T07:00:00.000Z', values: 'hidden', event: { v: 1, type: 'run.finished', output: null } }] }
    const { go } = setUp({ 'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: true }, 201)], [`GET ${RUN}`]: [json(hidden)] })
    expect(await go({ start: START })).toMatchObject({ isHidden: true, end: 'over' })
  })
  test('names the address that is called back', async () => {
    const { asked, go } = setUp({ 'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: true }, 201)], [`GET ${RUN}`]: [events('done', { type: 'run.finished' })] })
    await go({ way: 'told', start: { ...START, hook: 'https://shop.example.com/done' } })
    expect(asked[0]!.body).toMatchObject({ webhook: { address: 'https://shop.example.com/done' } })
  })
  test('hands in its files first, and waits until they are looked at', async () => {
    const { asked, go } = setUp({
      'POST /files': [json({ id: 'f-1', state: 'comes', problem: null }, 201)], 'PATCH /files/f-1': [json({ id: 'f-1', state: 'looked_at', problem: null })], 'PUT /files/f-1': [json({ id: 'f-1', state: 'looked_at', problem: null })],
      'GET /files/f-1': [json({ id: 'f-1', state: 'looked_at', problem: null }), json({ id: 'f-1', state: 'ready', problem: null })],
      'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: true }, 201)], [`GET ${RUN}`]: [events('done', { type: 'run.finished' })],
    })
    const file = { field: 'photo', name: 'example.txt', type: 'text/plain', bytes: { text: 'This is an example.' } } as unknown as NonNullable<ToTry['start']>['files'][number]
    await go({ way: 'file', start: { ...START, files: [file], input: (numberOf) => ({ photo: numberOf(file) }) } })
    expect(asked[0]!.what).toStartWith('POST /files?')
    expect(asked.some(({ body }) => String(body).includes('This is an example.'))).toBe(true)
    expect(asked.filter(({ what }) => what === 'GET /files/f-1')).toHaveLength(2)
    expect(asked.find(({ what }) => what.startsWith('POST /workflows'))!.body).toMatchObject({ input: { photo: 'f-1' } })
  })

  const question = { type: 'question.asked', number: 1, questionId: 'q-1', title: 'Is it sure?' }
  const asks = { 'POST /workflows/refund/runs': [json({ runId: 'r-1', isNew: true }, 201)] }
  test('answers its question as the person, and goes on to the end', async () => {
    const { asked, go } = setUp({
      ...asks, 'POST /questions/q-1/answer': [json({ outcome: 'taken', problem: null, question: {} })],
      // for a moment it still says that it waits
      [`GET ${RUN}`]: [events('waiting', question), events('waiting', { type: 'question.answered', number: 2 }), events('done', { type: 'run.finished', number: 3 })],
    })
    const went = await go({ way: 'answer', start: { ...START, answer: { note: 'Yes' } } })
    expect(asked.find(({ what }) => what.startsWith('POST /questions'))!.body).toEqual({ answer: { note: 'Yes' } })
    expect(went.end).toBe('over')
    expect(went.lines.map(({ event }) => event)).toEqual(['question.asked', 'answered', 'run.finished'])
  })
  for (const [name, answer] of [['refused', json({ outcome: 'refused', problem: { code: 'not_asked', message: 'No.' }, question: {} })], ['not shown', () => refused(404, 'not_found')], ['forbidden', () => refused(403, 'forbidden')]] as const) {
    test(`leaves a question open that is for others: ${name}`, async () => {
      const { go } = setUp({ ...asks, 'POST /questions/q-1/answer': [answer], [`GET ${RUN}`]: [events('waiting', question)] })
      expect(await go({ way: 'answer', start: { ...START, answer: { note: 'Yes' } } })).toMatchObject({ end: 'waits', run: 'r-1', lines: [{ event: 'question.asked' }] })
    })
  }
  test('answers nothing where nobody wants to answer, and nothing that is an approval', async () => {
    for (const [way, first] of [['wait', question], ['answer', { type: 'approval.asked', number: 1, approvalId: 'a-1' }]] as const) {
      const { asked, go } = setUp({ ...asks, [`GET ${RUN}`]: [events('waiting', first)] })
      expect((await go({ way, start: { ...START, answer: { note: 'Yes' } } })).end).toBe('waits')
      expect(asked.filter(({ what }) => what.startsWith('POST'))).toHaveLength(1)
    }
  })
  test('stops looking after a while, and the run goes on', async () => {
    const { go } = setUp({ ...asks, [`GET ${RUN}`]: [events('running')] })
    expect(await go({ start: START }, { longestMs: 30 })).toMatchObject({ end: 'works', run: 'r-1' })
  })
  test('gives the refusal of the Runtime, with the request that was refused', async () => {
    const { shown, go } = setUp({ 'POST /workflows/refund/runs': [() => refused(409, 'too_many_runs')] })
    await expect(go({ start: START })).rejects.toMatchObject({ status: 409, code: 'too_many_runs' })
    expect(shown.at(-1)).toMatchObject({ status: 409, run: null, end: null })
    expect(shown.at(-1)!.request).not.toBeNull()
  })
  test('ends when the page is left', async () => {
    const { stop, go } = setUp({ ...asks, [`GET ${RUN}`]: [events('running')] })
    const going = go({ start: START })
    setTimeout(() => stop.abort(new Error('left')), 30)
    await expect(going).rejects.toThrow()
  })
  test('shows a long line only in part', async () => {
    const { go } = setUp({ ...asks, [`GET ${RUN}`]: [events('done', { type: 'run.finished', output: { letter: 'x'.repeat(5000) } })] })
    const { data } = (await go({ start: START })).lines[0]!
    expect(data.length).toBeLessThan(700)
    expect(data).toEndWith('…')
  })
})

describe('as an MCP tool', () => {
  const said = { state: 'done', run: 'r-9', output: { paid: '9.00' } }
  const rpc = { jsonrpc: '2.0', id: 1, result: { content: [], structuredContent: said } }
  for (const [name, answer] of [['one answer', json(rpc)], ['a stream with one event', () => new Response(`event: message\ndata: ${JSON.stringify(rpc)}\n\n`, { headers: { 'content-type': 'text/event-stream' } })]] as const) {
    test(`calls the tool at its address, and reads ${name}`, async () => {
      const { asked, go } = setUp({ 'POST /workflows/refund/refund/mcp': [answer] })
      const went = await go({ way: 'mcp', start: START })
      expect(asked).toEqual([{ what: 'POST /workflows/refund/refund/mcp', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'refund', arguments: { order: 'o-1' } } } }])
      expect(went).toMatchObject({ status: 200, run: 'r-9', end: 'over', lines: [{ event: 'message', data: JSON.stringify(said) }] })
    })
  }
  test('shows what the protocol says when there is no result', async () => {
    const { go } = setUp({ 'POST /workflows/refund/refund/mcp': [json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'The input does not fit.' } })] })
    expect((await go({ way: 'mcp', start: START })).lines[0]!.data).toContain('The input does not fit.')
  })
})

describe('an agent', () => {
  const talk = (turn: number, first: number) => [
    { type: 'turn.began', number: first, turn }, { type: 'text', number: first + 1, turn, from: 0, text: `Answer ${turn}` }, { type: 'text', number: first + 2, turn, from: 8, text: '.' }, { type: 'turn.ended', number: first + 3, turn, state: 'answered' },
  ]
  const stream = (...all: Array<Record<string, unknown>>) => () => new Response(all.map((event) => `${'number' in event ? `id: ${String(event['number'])}\n` : ''}event: ${String(event['type'])}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  const TALK = '/conversations/c-1/events'
  const began = { 'POST /conversations': [json({ conversation: 'c-1', turn: 1, run: 'r-1', isNew: true }, 201)] }

  test('answers in pieces', async () => {
    const { asked, go } = setUp({ ...began, [`GET ${TALK}`]: [stream(...talk(1, 1))] })
    const went = await go({ way: 'stream', say: SAY })
    expect(asked[0]).toEqual({ what: 'POST /conversations', body: { package: 'refund', agent: 'refund', text: 'Hello' } })
    expect(went).toMatchObject({ status: 201, conversation: 'c-1', run: null, end: 'over' })
    expect(went.lines.map(({ event }) => event)).toEqual(['began', 'turn.began', 'text', 'text', 'turn.ended'])
  })
  test('shows the whole answer where nobody wants pieces', async () => {
    const { go } = setUp({ ...began, [`GET ${TALK}`]: [stream(...talk(1, 1))] })
    expect((await go({ say: SAY })).lines).toEqual([{ event: 'answer', data: '{"text":"Answer 1."}' }])
  })
  test('gets a second message in the same conversation', async () => {
    const { asked, go } = setUp({ ...began, 'POST /conversations/c-1/turns': [json({ turn: 2 }, 201)], 'POST /conversations/c-1/messages': [json({ turn: 2 }, 201)], [`GET ${TALK}`]: [stream(...talk(1, 1)), stream(...talk(2, 5))] })
    const went = await go({ way: 'answer', say: SAY })
    expect(asked.filter(({ what }) => what.startsWith('POST')).map(({ body }) => (body as { text: string }).text)).toEqual(['Hello', 'And then?'])
    expect(went.lines.map(({ data }) => data)).toEqual(['{"text":"Answer 1."}', '{"text":"Answer 2."}'])
  })
  test('stops where a person has to say yes', async () => {
    const { go } = setUp({ ...began, [`GET ${TALK}`]: [stream({ type: 'turn.began', number: 1, turn: 1 }, { type: 'approval', number: 2, turn: 1, approval: 'a-1', state: 'open' })] })
    expect(await go({ way: 'stream', say: SAY })).toMatchObject({ end: 'waits', conversation: 'c-1' })
  })
  test('says so when the conversation is refused', async () => {
    const { go } = setUp({ 'POST /conversations': [() => refused(403, 'forbidden')] })
    await expect(go({ say: SAY })).rejects.toMatchObject({ status: 403 })
  })
})
