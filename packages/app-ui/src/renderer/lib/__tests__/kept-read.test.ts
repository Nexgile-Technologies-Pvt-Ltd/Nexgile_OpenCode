/**
 * #1224: a list whose read got no answer kept nothing: "No scheduled tasks in this workstream yet." while two were
 * there, until the page was loaded again.
 */
import { describe, expect, test } from 'bun:test'
import { gotNoAnswer, keepRead, KEPT_READ_WAITS_MS } from '../kept-read'

type Answer = string[] | Error | Promise<string[]>

function setup(answers: Answer[]) {
  const timers: Array<{ id: number; ms: number; fn: () => void }> = []
  let ids = 0
  let reads = 0
  let reconnected: ((isStale: boolean) => void) | null = null
  const screen: Array<string[] | { nothing: string; willRetry: boolean }> = []
  const kept = keepRead({
    read: async (isCurrent) => {
      const answer = answers[Math.min(reads++, answers.length - 1)]!
      if (answer instanceof Error) throw answer
      const list = await answer
      if (isCurrent()) screen.push(list)
    },
    onNothing: (error, willRetry) => { screen.push({ nothing: (error as Error).message, willRetry }) },
    onReconnected: (callback) => { reconnected = callback; return () => { reconnected = null } },
    setTimeout: (fn, ms) => { timers.push({ id: ++ids, ms, fn }); return ids },
    clearTimeout: (id) => { const i = timers.findIndex(timer => timer.id === id); if (i >= 0) timers.splice(i, 1) },
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  return {
    kept, screen, timers, settle,
    reads: () => reads,
    listens: () => reconnected !== null,
    reconnect: async (isStale: boolean) => { reconnected?.(isStale); await settle() },
    tick: async () => { const timer = timers.shift(); if (!timer) throw new Error('no try is due'); timer.fn(); await settle() },
  }
}

const lost = () => new Error('Connection lost')

describe('a read that got no answer', () => {
  test('keeps what is shown and is tried again until the server answers', async () => {
    const t = setup([['a', 'b'], lost(), new Error('Request timeout: automations:get (30000ms)'), ['a', 'b', 'c']])
    await t.kept.refresh()
    await t.kept.refresh()
    expect(t.screen).toEqual([['a', 'b']])
    expect(t.timers.map(timer => timer.ms)).toEqual([KEPT_READ_WAITS_MS[0]!])
    await t.tick()
    expect(t.timers.map(timer => timer.ms)).toEqual([KEPT_READ_WAITS_MS[1]!])
    await t.tick()
    expect(t.screen).toEqual([['a', 'b'], ['a', 'b', 'c']])
    expect(t.timers).toEqual([])
  })

  test('the waits grow to their last one, and start again after an answer', async () => {
    const t = setup([lost(), lost(), lost(), lost(), lost(), ['a'], lost()])
    await t.kept.refresh()
    const waits = [t.timers[0]!.ms]
    for (let i = 0; i < 4; i++) { await t.tick(); waits.push(t.timers[0]!.ms) }
    expect(waits).toEqual([...KEPT_READ_WAITS_MS, KEPT_READ_WAITS_MS.at(-1)!])
    await t.tick()
    await t.kept.refresh()
    expect(t.timers.map(timer => timer.ms)).toEqual([KEPT_READ_WAITS_MS[0]!])
  })

  test('before anything was shown, the screen is told that there is nothing yet and that another try follows', async () => {
    const t = setup([lost(), ['a']])
    await t.kept.refresh()
    expect(t.screen).toEqual([{ nothing: 'Connection lost', willRetry: true }])
    await t.tick()
    expect(t.screen.at(-1)).toEqual(['a'])
  })

  test('is tried at once when the connection is back, and only then', async () => {
    const t = setup([['a'], lost(), ['a', 'b']])
    await t.kept.refresh()
    await t.reconnect(false)
    expect(t.reads()).toBe(1)
    await t.kept.refresh()
    await t.reconnect(false)
    expect(t.screen).toEqual([['a'], ['a', 'b']])
    expect(t.timers).toEqual([])
  })
})

test('after a connection whose events were lost, everything is read again', async () => {
  const t = setup([['a'], ['b']])
  await t.kept.refresh()
  await t.reconnect(true)
  expect(t.screen).toEqual([['a'], ['b']])
})

test('a refusal of the server is an answer: nothing is shown and nothing is tried again', async () => {
  const refused = Object.assign(new Error('Your role does not allow this'), { code: 'FORBIDDEN' })
  const t = setup([['a'], refused])
  await t.kept.refresh()
  await t.kept.refresh()
  expect(t.screen).toEqual([['a'], { nothing: 'Your role does not allow this', willRetry: false }])
  expect(t.timers).toEqual([])
})

test('an older read that answers last shows nothing', async () => {
  let answerFirst!: (list: string[]) => void
  const t = setup([new Promise<string[]>(resolve => { answerFirst = resolve }), ['new']])
  const first = t.kept.refresh()
  await t.kept.refresh()
  answerFirst(['old'])
  await first
  expect(t.screen).toEqual([['new']])
})

test('a screen that went reads no more', async () => {
  const t = setup([lost()])
  await t.kept.refresh()
  t.kept.stop()
  expect(t.timers).toEqual([])
  expect(t.listens()).toBe(false)
  await t.kept.refresh()
  expect(t.reads()).toBe(1)
})

test('a connection error whose words were changed for people counts as no answer', () => {
  expect(gotNoAnswer(Object.assign(new Error('The connection was lost. Try again.'), { connectionLoss: true }))).toBe(true)
  expect(gotNoAnswer(new Error('No handler for: automations:get'))).toBe(false)
})
