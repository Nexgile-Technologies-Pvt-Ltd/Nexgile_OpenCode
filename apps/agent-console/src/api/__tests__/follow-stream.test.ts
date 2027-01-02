/**
 * What `follow` does with the request of a stream. Safari forgets a signal of `AbortSignal.any` while the answer is still read, so that nothing ends
 * the request any more (seen in WebKit on 2026-12-31: four of four stayed open). Here it never says that it was ended, as there.
 */
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { follow, type Source } from '../follow-stream.ts'

const any = AbortSignal.any.bind(AbortSignal)
beforeEach(() => {
  AbortSignal.any = () => new AbortController().signal
})
afterEach(() => {
  AbortSignal.any = any
})

type Said = { type: string; number: number }
const TIMES = { firstMs: 60, silentMs: 60, shortMs: 0, askEveryMs: 5, streamAgainMs: 60_000, againMs: 5 }
const until = async (isSo: () => boolean): Promise<void> => {
  const end = performance.now() + 2_000
  while (!isSo() && performance.now() < end) await Bun.sleep(5)
}

/** A stream that says `first` and then nothing more, and stays open until its request is ended. */
function silent(first: string) {
  const signals: AbortSignal[] = []
  const asked: number[] = []
  const source: Source<Said> = {
    open: async (_last, signal) => {
      signals.push(signal)
      return new ReadableStream<Uint8Array>({
        start(stream) {
          if (first !== '') stream.enqueue(new TextEncoder().encode(first))
          signal.addEventListener('abort', () => stream.error(signal.reason))
        },
      })
    },
    ask: async (last) => {
      asked.push(last)
      return { events: [], last }
    },
    means: () => 'cut',
  }
  return { source, signals, asked }
}

test('the request of a stream ends when nobody follows it any more, and no other one begins', async () => {
  const { source, signals, asked } = silent('event: said\ndata: {"type":"said","number":4}\n\n')
  const come: number[] = []
  const close = follow(source, 3, { onEvents: (events) => come.push(...events.map(({ number }) => number)), onEnd: () => {} }, { ...TIMES, silentMs: 60_000 })
  await until(() => come.length === 1)
  expect(come).toEqual([4])
  close()
  expect(signals.map(({ aborted }) => aborted)).toEqual([true])
  await Bun.sleep(40)
  expect([signals.length, asked.length]).toEqual([1, 0])
})

for (const [name, first, last] of [['of which nothing comes', '', 3], ['that is silent after its first words', 'event: said\ndata: {"type":"said","number":4}\n\n', 4]] as const) {
  test(`a stream ${name} is given up, its request ends, and the page asks instead`, async () => {
    const { source, signals, asked } = silent(first)
    const close = follow(source, 3, { onEvents: () => {}, onEnd: () => {} }, TIMES)
    await until(() => asked.length > 1)
    close()
    expect(signals.map(({ aborted }) => aborted)).toEqual([true])
    expect(asked.slice(0, 2)).toEqual([last, last])
  })
}

test('a stream that is open when the computer goes to sleep is opened anew when it wakes up, from where it was', async () => {
  const { source, signals, asked } = silent('event: said\ndata: {"type":"said","number":4}\n\n')
  const from: number[] = []
  const come: number[] = []
  const open: typeof source.open = (last, signal) => (from.push(last), source.open(last, signal))
  const close = follow({ ...source, open }, 3, { onEvents: (events) => come.push(...events.map(({ number }) => number)), onEnd: () => {} }, { ...TIMES, firstMs: 60_000, silentMs: 60_000 })
  try {
    await until(() => come.length === 1)
    setSystemTime(new Date(Date.now() + 14 * 3_600_000))
    await Bun.sleep(2_200)
    // what comes a second time is known already
    expect([from, come, asked]).toEqual([[3, 4], [4], []])
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, false])
  } finally {
    setSystemTime()
    close()
  }
})
