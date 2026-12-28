/** A page follows a conversation (#1984) through whatever stands between it and the Runtime: a stream, a proxy that holds it back, one that cuts it, and none at all. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createClient, createOpenStream } from '../api/client.ts'
import { answerAfter, followTalk, type FollowTimes, type LiveAnswer, type TalkEvent } from '../api/follow-talk.ts'

const TIMES: FollowTimes = { firstMs: 80, silentMs: 300, shortMs: 60, askEveryMs: 20, streamAgainMs: 60_000, againMs: 10 }
const servers: Array<ReturnType<typeof Bun.serve>> = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true)
})

const text = (number: number, from: number, words: string): TalkEvent => ({ type: 'text', number, turn: 1, from, text: words })
const ended = (number: number): TalkEvent => ({ type: 'turn.ended', number, turn: 1, state: 'answered' })
const refusal = (status: number, code: string) => Response.json({ error: { code, message: 'No.', requestId: 'r-1' } }, { status })
const written = (event: TalkEvent): string => `${'number' in event ? `id: ${event.number}\n` : ''}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
const ALIVE = 'retry: 1000\n\nevent: alive\ndata: {}\n\n'

type Stream = (behind: number, count: number) => Response | Promise<Response>
/** A Runtime whose events are in `there`, and how its streams come through. */
function setUp(stream: Stream, times: Partial<FollowTimes> = {}) {
  const there: TalkEvent[] = []
  const asked = { streams: [] as number[], lists: [] as number[] }
  const heard: string[] = []
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(request) {
      const url = new URL(request.url)
      if (url.searchParams.get('as') === 'list') {
        const after = Number(url.searchParams.get('after'))
        asked.lists.push(after)
        const events = there.filter((event) => !('number' in event) || event.number > after)
        return Response.json({ events, last: Math.max(after, ...events.map((event) => ('number' in event ? event.number : 0))) })
      }
      asked.streams.push(Number(request.headers.get('last-event-id')))
      return stream(asked.streams.at(-1)!, asked.streams.length)
    },
  })
  servers.push(server)
  const options = { base: new URL('/agents/', server.url).href, onAnswer: ({ reached, signedOut }: { reached: boolean; signedOut: boolean }) => void heard.push(signedOut ? 'signed out' : reached ? 'reached' : 'lost') }
  const got: TalkEvent[] = []
  const ends: string[] = []
  let answer: LiveAnswer = { text: '', sources: [] }
  const close = followTalk({ client: createClient(options), openStream: createOpenStream(options) }, { area: 'finance', conversation: 'c-1', after: 0 }, {
    onEvents: (events) => {
      got.push(...events)
      for (const event of events) answer = answerAfter(answer, event)
    },
    onEnd: ({ code }) => void ends.push(code),
  }, { ...TIMES, ...times })
  return { there, asked, heard, got, ends, close, text: () => answer.text }
}
/** Sends these pieces so far apart from each other, and leaves it open or ends it. */
const pieces = (all: string[], { everyMs = 5, stays = true } = {}): Response =>
  new Response(new ReadableStream({
    async start(controller) {
      for (const piece of all) {
        controller.enqueue(new TextEncoder().encode(piece))
        await Bun.sleep(everyMs)
      }
      if (!stays) controller.close()
    },
  }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
async function until(is: () => boolean): Promise<void> {
  for (const end = performance.now() + 3_000; !is(); await Bun.sleep(2)) if (performance.now() > end) throw new Error('Waited in vain')
}

describe('a stream that comes through', () => {
  test('brings each event as it comes, also in pieces that are cut anywhere, and nobody asks beside it', async () => {
    const all = [ALIVE, ...[text(1, 0, 'It is paid, '), text(2, 12, 'Zażółć 😀\n\nand '), { type: 'state', turn: 1, state: 'works', asks: [] } satisfies TalkEvent, text(3, 12, 'gone.'), ended(4)].map(written)].join('')
    const bytes = new TextEncoder().encode(all)
    const { got, asked, close, text: words, heard } = setUp(() => new Response(new ReadableStream({
      async start(controller) {
        for (let at = 0; at < bytes.length; at += 7) {
          controller.enqueue(bytes.slice(at, at + 7))
          if (at % 70 === 0) await Bun.sleep(1)
        }
      },
    }), { headers: { 'content-type': 'text/event-stream' } }))
    await until(() => got.length === 5)
    close()
    expect([words(), got.map(({ type }) => type)]).toEqual(['It is paid, gone.', ['text', 'text', 'state', 'text', 'turn.ended']])
    expect([asked, heard]).toEqual([{ streams: [0], lists: [] }, ['reached']])
  })

  test('that was cut goes on behind the last event, and what comes again is left out', async () => {
    const { got, asked, close, text: words } = setUp((after, count) => (count === 1
      ? pieces([ALIVE, written(text(1, 0, 'It is ')), written(text(2, 6, 'paid')), 'id: 3\nevent: te'], { everyMs: 30, stays: false })
      : pieces([ALIVE, written(text(2, 6, 'paid')), written(text(3, 10, ' and gone.')), written(ended(4))])))
    await until(() => got.length === 4)
    close()
    expect([words(), got.map((event) => 'number' in event && event.number), asked]).toEqual(['It is paid and gone.', [1, 2, 3, 4], { streams: [0, 2], lists: [] }])
  })

  test('ends with its page: nothing comes any more, and nobody asks', async () => {
    const { got, asked, close } = setUp(() => pieces([ALIVE, ...Array.from({ length: 50 }, (_, n) => written(text(n + 1, n, 'x')))]))
    await until(() => got.length > 3)
    close()
    const count = got.length
    await Bun.sleep(150)
    expect([got.length, asked.streams.length, asked.lists.length]).toEqual([count, 1, 0])
  })
})

describe('a proxy', () => {
  test('that holds the pieces back: after some seconds the page asks every second', async () => {
    const { there, got, asked, close, text: words } = setUp(() => pieces([], { stays: true }))
    there.push(text(1, 0, 'It is '))
    await until(() => got.length === 1)
    there.push(text(2, 6, 'paid.'), ended(3))
    await until(() => got.length === 3)
    close()
    expect([words(), asked.streams]).toEqual(['It is paid.', [0]])
  })

  test('that holds even the head of the answer back', async () => {
    const { there, got, asked, close } = setUp(() => new Promise<Response>(() => {}))
    there.push(text(1, 0, 'It is paid.'), ended(2))
    await until(() => got.length === 2)
    close()
    expect(asked.streams).toEqual([0])
  })

  test('that lets the first piece through and then nothing', async () => {
    const { there, got, asked, close } = setUp(() => pieces([ALIVE]), { silentMs: 60 })
    there.push(text(1, 0, 'It is paid.'), ended(2))
    await until(() => got.length === 2)
    close()
    expect(asked.streams).toEqual([0])
  })

  test('that cuts each stream at once: after three of them the page asks, and tries a stream again later', async () => {
    let isGood = false
    const { there, got, asked, close } = setUp(() => (isGood ? pieces([ALIVE, written(ended(2))]) : pieces([ALIVE], { stays: false })), { streamAgainMs: 200 })
    there.push(text(1, 0, 'It is paid.'))
    await until(() => got.length === 1)
    await Bun.sleep(100)
    expect(asked.streams).toEqual([0, 0, 0])
    isGood = true
    await until(() => got.length === 2)
    close()
    expect(asked.streams).toEqual([0, 0, 0, 1])
  })

  test('that answers with a page of its own is no Runtime: it is tried again, and later there it is', async () => {
    const { got, close, heard } = setUp((_, count) => (count < 3 ? new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }) : pieces([ALIVE, written(ended(1))])))
    await until(() => got.length === 1)
    close()
    expect(heard).toEqual(['lost', 'lost', 'reached'])
  })
})

describe('the Runtime says', () => {
  test('that there is no such conversation, or that nobody is signed in: the page hears it once, and it is over', async () => {
    for (const [status, code, says] of [[404, 'not_found', 'reached'], [401, 'not_signed_in', 'signed out']] as const) {
      const { ends, asked, heard } = setUp(() => refusal(status, code))
      await until(() => ends.length === 1)
      await Bun.sleep(80)
      expect([ends, heard, asked]).toEqual([[code], [says], { streams: [0], lists: [] }])
    }
  })

  test('that this person has too many pages open: this one asks every second', async () => {
    const { there, got, ends, asked, close } = setUp(() => refusal(429, 'too_many'))
    there.push(ended(1))
    await until(() => got.length === 1)
    close()
    expect([ends, asked.streams]).toEqual([[], [0]])
  })

  test('that its database is away: the page tries again, less and less often', async () => {
    const { got, close, heard } = setUp((_, count) => (count < 4 ? refusal(503, 'unavailable') : pieces([ALIVE, written(ended(1))])))
    const began = performance.now()
    await until(() => got.length === 1)
    close()
    expect(performance.now() - began).toBeGreaterThan(65)
    expect(heard).toEqual(['lost', 'lost', 'lost', 'reached'])
  })
})
