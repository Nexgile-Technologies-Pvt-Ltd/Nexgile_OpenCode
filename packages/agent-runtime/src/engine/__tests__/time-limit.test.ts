/**
 * A limit for something that goes on at the same time is nothing for which a step waits. The clock of a package test goes forward as soon as a run only waits for a time, so a limit that
 * counts as such a wait is over at once: a base that needed a few milliseconds more than another one "gave no answer in time", in one of 60 runs (#2211).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryServices } from '../../agent-memory/service/services.ts'
import { systemClock } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { Drafts } from '../../knowledge-bases/drafts.ts'
import { askGroup, type GroupParts } from '../../knowledge-bases/group/ask.ts'
import { CardVectors } from '../../knowledge-bases/group/cards.ts'
import type { SearchAnswer } from '../../search/index.ts'
import { QuestionVectors } from '../../search/question.ts'
import { SecondReader } from '../../search/second-reader.ts'
import { asStep, stepAtWork } from '../step-at-work.ts'
import { timeLimit } from '../time-limit.ts'

/** As the clock of a package test: a wait of a step is over at once. */
class JumpingClock implements Clock {
  private aheadMs = 0
  readonly now = (): Date => new Date(Date.now() + this.aheadMs)
  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    if (stepAtWork() === null) return systemClock.waitUntil(new Date(time.getTime() - this.aheadMs), signal)
    this.aheadMs += Math.max(0, time.getTime() - this.now().getTime())
    return Promise.resolve()
  }
}
const afterMs = async <T>(ms: number, value: T): Promise<T> => {
  await Bun.sleep(ms)
  return value
}
const inStep = <T>(work: () => Promise<T>): Promise<T> => asStep({ runId: 'run', key: 'answer' }, work)
const clock = new JumpingClock()
const vector = new Float32Array([1, 0])
const model = {
  name: 'slow', called: ['slow'], isHere: true, labels: [], least: null, scale: null, atOnce: 8, sideBySide: 1,
  question: () => afterMs(30, vector),
  passages: (texts: readonly unknown[]) => afterMs(30, { vectors: texts.map(() => vector), tokens: null }),
}
const parts = { clock, forVendor: <T>(_: string, what: T) => Promise.resolve(what) }

describe('in the step of a run, whoever is a little slower is waited for:', () => {
  test('one of several knowledge bases', async () => {
    const none: SearchAnswer = { parts: [], more: false } as unknown as SearchAnswer
    const group: GroupParts = {
      clock, again: null,
      search: { ask: ({ shelf }) => afterMs('owner' in shelf && shelf.owner === 'slow' ? 40 : 0, none) },
      chooser: { choose: ({ bases }) => Promise.resolve({ by: 'all', why: null, model: null, ms: 0, asked: bases.map(({ id }) => ({ base: id, score: null })), left: [] } as never) },
    }
    const base = (id: string) => ({ id, title: id, about: '', examples: [], version: 1, settings: null, reader: [] })
    const { asked } = await inStep(() => askGroup(group, { areaId: 'service', bases: [base('quick'), base('slow')], choosing: { by: 'all', mostUsd: 0 } as never, question: 'bulbs', day: '2026-12-31', timeZone: 'UTC' }))
    expect(asked.map(({ base, trouble }) => [base, trouble])).toEqual([['quick', null], ['slow', null]])
  })

  test('a model that turns a question into numbers', async () => {
    expect(await inStep(() => new QuestionVectors(parts).of({ areaId: 'service' }, model, 'bulbs'))).toMatchObject({ vector })
  })

  test('a model that reads the best parts again', async () => {
    const sorting = { name: 'sorts', called: [], isHere: true, labels: [], reads: 10, letters: null, withinMs: 1000, scores: () => afterMs(30, [0.5]) }
    expect(await inStep(() => new SecondReader({ ...parts, models: { sorting: () => sorting } }).read({ areaId: 'service' }, 'bulbs', [{ place: '', text: 'A bulb.' }], false))).toEqual({ scores: [0.5], model: 'sorts' })
  })

  test('a model that reads what the bases say about themselves', async () => {
    const made = await inStep(() => new CardVectors(parts).of({ areaId: 'service' }, model, [{ id: 'help', title: 'Help', about: 'Bulbs.', examples: [] }]))
    expect(made).toBeInstanceOf(Map)
  })

  test('a model that writes a draft', async () => {
    class SlowDrafts extends Drafts {
      override readonly write = () => afterMs(30, 'A bulb is turned out to the left.')
    }
    expect(await inStep(() => new SlowDrafts({ clock } as never).of({ areaId: 'service', base: 'help', question: 'bulbs', day: '2026-12-31', mostUsd: 1 }))).toMatchObject({ text: 'A bulb is turned out to the left.' })
  })

  test('a memory service', async () => {
    expect(await inStep(() => new MemoryServices({ clock, identities: {} } as never).ask('service', () => afterMs(30, 'found')))).toBe('found')
  })
})

test('the limit is over by the clock all the same, and at once when the work is done', async () => {
  const begun = performance.now()
  await timeLimit(clock, 40)
  expect(performance.now() - begun).toBeGreaterThan(30)
  const done = new AbortController()
  const one = inStep(() => timeLimit(clock, 60_000, done.signal))
  done.abort(new Error('done'))
  await expect(one).rejects.toThrow('done')
})

test('no other limit in this package is a pause of its step', () => {
  const src = join(import.meta.dir, '../..')
  const found = [...new Bun.Glob('**/*.ts').scanSync(src)].filter((file) => !/__tests__|testing/.test(file)).flatMap((file) =>
    readFileSync(join(src, file), 'utf8').split('\n').flatMap((line, at) => (/\b(?:late|slow|slower|tooLate) = pause\(|\bpause\(.*\)\.then\(.*(?:late\b|too long|within)/.test(line) ? [`${file}:${at + 1}`] : [])))
  expect(found).toEqual([])
})
