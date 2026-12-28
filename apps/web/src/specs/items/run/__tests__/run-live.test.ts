/** CWK-2: a run on the page is read again while something of it moves, one question at a time, and an old answer never comes last. */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_POLL_MS } from '../../cloud-run-model'
import { RUN_OVER_POLL_MS, RUN_STEPS_POLL_MS } from '../run-model'
import { AnswerOrder, keepReading, readAgainAfter, type Seen } from '../run-live'
import type { LabelStart } from '@nexgile/platform-client'
import { before, cloudRun, finishedRun, labelStart, NOW, PR_URL, RUN_ID, step } from './fixtures'

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

function tab(isSeen = true) {
  const tell = new Set<() => void>()
  return {
    seen: { now: () => isSeen, onChange: (cb: () => void) => { tell.add(cb); return () => tell.delete(cb) } } satisfies Seen as Seen,
    show(next: boolean) {
      isSeen = next
      for (const cb of tell) cb()
    },
    listeners: () => tell.size,
  }
}

describe('when a run is read again', () => {
  test('soon while a run with steps works, slower without steps, and seldom when it is over: somebody may ask for a change', () => {
    expect(RUN_STEPS_POLL_MS).toBeLessThan(5_000)
    expect(readAgainAfter(cloudRun(), NOW)).toBe(RUN_STEPS_POLL_MS)
    expect(readAgainAfter(cloudRun({ status: 'needs_you' }), NOW)).toBe(RUN_STEPS_POLL_MS)
    expect(readAgainAfter(cloudRun({ steps: [] }), NOW)).toBe(CLOUD_RUN_POLL_MS)
    expect(readAgainAfter(finishedRun(), NOW)).toBe(RUN_OVER_POLL_MS)
    expect(readAgainAfter(cloudRun({ status: 'stopped' }), NOW)).toBe(RUN_OVER_POLL_MS)
    expect(readAgainAfter(finishedRun({ steps: [] }), NOW)).toBeNull()
    expect(readAgainAfter(null, NOW)).toBeNull()
    expect(readAgainAfter(undefined, NOW)).toBeNull()
  })
  test('a run that finished while its last step is still to be reported: as soon as one at work', () => {
    const steps = finishedRun().steps.map((s) => (s.step === 'pull_request' ? step('pull_request', 'running') : s))
    expect(readAgainAfter(finishedRun({ steps }), NOW)).toBe(RUN_STEPS_POLL_MS)
  })
  test('a run that just finished until its pull request is there, and one whose thread goes on', () => {
    expect(readAgainAfter(finishedRun({ prUrl: null, finishedAt: before(0) }), NOW)).toBe(CLOUD_RUN_POLL_MS)
    expect(readAgainAfter(finishedRun({ prUrl: null, finishedAt: before(5) }), NOW)).toBe(RUN_OVER_POLL_MS)
    expect(readAgainAfter(finishedRun({ prUrl: PR_URL, threadState: 'working' }), NOW)).toBe(CLOUD_RUN_POLL_MS)
  })
  test('CWK-6: soon while a label was taken up and its run is not there yet, seldom while it waits for its turn, never for one that started nothing', () => {
    const start = (over: Partial<LabelStart>) => labelStart(over)
    expect(readAgainAfter(null, NOW, start({ state: 'running', runId: null }))).toBe(RUN_STEPS_POLL_MS)
    expect(readAgainAfter(null, NOW, start({}))).toBe(RUN_OVER_POLL_MS)
    // a run of a person on the same item is read as often as ever
    expect(readAgainAfter(cloudRun(), NOW, start({}))).toBe(RUN_STEPS_POLL_MS)
    expect(readAgainAfter(cloudRun(), NOW, start({ state: 'running', runId: RUN_ID }))).toBe(RUN_STEPS_POLL_MS)
    for (const state of ['refused', 'withdrawn', 'ended'] as const) expect(readAgainAfter(null, NOW, start({ state }))).toBeNull()
  })
})

describe('the order of the answers', () => {
  test('an answer to a question that was asked before one that is answered does not count', () => {
    const order = new AnswerOrder()
    const slowRead = order.ask()
    const stop = order.ask()
    expect(stop()).toBe(true)
    expect(slowRead()).toBe(false)
    expect(order.ask()()).toBe(true)
  })
  test('answers that come in turn all count', () => {
    const order = new AnswerOrder()
    const [first, second] = [order.ask(), order.ask()]
    expect([first(), second()]).toEqual([true, true])
  })
})

describe('reading again and again', () => {
  test('the next question waits for the answer, however long it takes', async () => {
    let atOnce = 0
    let most = 0
    let reads = 0
    const end = keepReading(async () => {
      reads++
      most = Math.max(most, ++atOnce)
      await sleep(30)
      atOnce--
    }, 5, tab().seen)
    await sleep(200)
    end()
    expect(most).toBe(1)
    expect(reads).toBeGreaterThan(1)
    const until = reads
    await sleep(60)
    expect(reads).toBe(until)
  })
  test('a read that fails is not the last one', async () => {
    let reads = 0
    const end = keepReading(async () => {
      reads++
      throw new Error('no answer')
    }, 5, tab().seen)
    await sleep(80)
    end()
    expect(reads).toBeGreaterThan(1)
  })
  test('nothing is asked while nobody looks; at once when somebody does, and then on', async () => {
    const t = tab(false)
    let reads = 0
    const end = keepReading(async () => { reads++ }, 20, t.seen)
    await sleep(70)
    expect(reads).toBe(0)
    t.show(true)
    expect(reads).toBe(1)
    await sleep(70)
    expect(reads).toBeGreaterThan(1)
    end()
    expect(t.listeners()).toBe(0)
  })
})
