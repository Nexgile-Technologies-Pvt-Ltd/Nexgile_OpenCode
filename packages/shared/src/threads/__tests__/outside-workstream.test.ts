/** AUT-8: what a workstream that lives in a channel is asked, and what it tells within the size of an event. */
import { describe, expect, test } from 'bun:test'
import { goalSchema, type GoalFile, type GoalMeasure, type GoalValue } from '../goals.ts'
import { goalNow, newsWithin, readWorkstreamCall, type WorkstreamNews, type WorkstreamNow } from '../outside-workstream.ts'

const size = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length
const MAX = 7_000
const NOW: WorkstreamNow = {
  projectId: 'prj_1', slug: 'faster-builds', name: 'Faster builds', isPaused: false, isArchived: false, spentUsd: 12.5, homes: [{ id: 'h1', report: 'r1' }],
  goal: { id: 'g1', title: 'Builds under 10 minutes', state: 'active', way: 'under', target: 10, unit: 'minutes', values: Array.from({ length: 100 }, (_, i) => ({ at: '2026-12-30T08:00:00.000Z', value: 100.123456 - i })), report: { at: '2026-12-30T08:00:00.000Z', text: '構築は速くなりました。'.repeat(130) } },
}

describe('what a call asks', () => {
  const person = { id: 'u1', name: 'Dana' }
  const say = { do: 'say', projectId: 'prj_1', key: 'k1', person, door: 'slack', home: 'h1', conversation: 'c1', room: '# build in Slack', text: 'How is it going?' }
  test('is read whole, or refused with the field that is wrong', () => {
    expect(readWorkstreamCall(say)).toEqual({ call: say } as never)
    for (const [wrong, field] of [[{ ...say, person: undefined }, 'person'], [{ ...say, door: '<script>' }, 'door'], [{ ...say, room: '' }, 'room'], [{ ...say, do: 'merge' }, 'do'], [null, 'The request'], [{ do: 'pause', projectId: 'p', key: 'k', person, door: 'slack', on: 'yes' }, 'on'], [{ do: 'card', projectId: 'p', key: 'k', person, door: 'slack', cardId: 'c', press: 'approve' }, 'press']] as const) {
      const answer = readWorkstreamCall(wrong)
      expect('problem' in answer && answer.problem).toStartWith(field)
    }
  })
})

describe('the goal of a workstream, for a channel', () => {
  const value = (id: string, number: number, meanings?: Record<string, string>): GoalValue => ({ id, at: '2027-01-01T08:00:00Z', commit: 'abcdef0', value: number, measured: 'x', round: 1, ...(meanings ? { meanings } : {}) })
  const file = (measure: GoalMeasure, values: GoalValue[]): GoalFile => ({
    version: 1, tries: [], stepUsd: 0, values, rounds: values.map(({ id, value: number }, at) => ({ n: at + 1, at: '2027-01-01T08:00:00Z', state: 'done', usd: 0, value: id, report: `It is at ${number}.` })),
    goal: goalSchema.parse({ id: 'g1', title: 'On time', measure, runs: 1, unit: '%', way: 'over', target: 95, guards: [], every: 'day', at: '08:00', timeZone: 'UTC', weeklyUsd: 20, state: 'active', setAt: '2027-01-01T00:00:00Z', version: 1 }),
  })
  const COMMAND: GoalMeasure = { kind: 'command', command: './measure.sh' }
  const NUMBER: GoalMeasure = { kind: 'map', number: 'on-time', title: 'Delivered on time', days: 7 }
  test('has its values and what was said of them', () => {
    expect(goalNow(file(COMMAND, [value('v1', 90), value('v2', 92)]))).toMatchObject({ target: 95, values: [{ value: 90 }, { value: 92 }], report: { text: 'It is at 92.' } })
  })
  test('has none of a number of the company map: a channel has people who may not ask for it (#2470)', () => {
    const now = goalNow(file(NUMBER, [value('v1', 90, { 'on-time': 'm1' })]))
    expect(now).toMatchObject({ title: 'On time', target: 95, values: [] })
    expect(now.report).toBeUndefined()
    const guarded = file(COMMAND, [value('v1', 90, { 'on-time': 'm1' })])
    guarded.goal.guards = [{ name: 'On time', measure: NUMBER, way: 'not_below' }]
    expect(goalNow(guarded)).toMatchObject({ values: [] })
  })
  test('that is measured another way today keeps the values of the number of before to itself', () => {
    const now = goalNow(file(COMMAND, [value('v1', 90, { 'on-time': 'm1' }), value('v2', 50)]))
    expect(now.values).toMatchObject([{ value: 50 }])
    expect(now.report?.text).toBe('It is at 50.')
    expect(goalNow(file(COMMAND, [value('v1', 90, { 'on-time': 'm1' })])).report).toBeUndefined()
  })
})

describe('news within the size of an event', () => {
  test('is left as it is when it has room', () => {
    const news: WorkstreamNews = { kind: 'said', id: 'm1', conversation: 'c1', text: 'The cache helped.' }
    expect(newsWithin(news, MAX)).toBe(news)
  })
  test('loses the end of its longest words, and says so where a person reads it', () => {
    const said = newsWithin({ kind: 'said', id: 'm1', conversation: 'c1', text: '🛠️ 速い '.repeat(700) }, MAX)
    expect(size(said)).toBeLessThanOrEqual(MAX)
    expect(said).toMatchObject({ kind: 'said', isCut: true })
    expect(said.kind === 'said' && said.text.isWellFormed() && said.text.length > 1_000).toBe(true)
  })
  test('keeps the newest values, what a thread asks, and every option of a card', () => {
    const now = newsWithin({ kind: 'now', now: NOW }, MAX)
    expect(size(now)).toBeLessThanOrEqual(MAX)
    expect(now.kind === 'now' && now.now.goal!.values.at(-1)).toEqual(NOW.goal!.values.at(-1)!)
    expect(now.kind === 'now' && now.now.homes).toEqual(NOW.homes)
    const card = newsWithin({ kind: 'card', card: { id: 'c1', what: 'choice', text: '選択'.repeat(2_000), options: ['A 選択'.repeat(60), 'B 選択'.repeat(60), 'C'] } }, MAX)
    expect(size(card)).toBeLessThanOrEqual(MAX)
    expect(card.kind === 'card' && card.card.options.map((one) => one[0])).toEqual(['A', 'B', 'C'])
    const thread = newsWithin({ kind: 'thread', thread: { threadId: 't1', title: 'T', state: 'needs_you', at: 'x', since: 'x', startedAt: 'x', spentUsd: 0, report: '報告'.repeat(1_500), question: { needs: 'question', text: '質問'.repeat(1_500), choices: ['Yes', 'No'] } } as never }, MAX)
    expect(size(thread)).toBeLessThanOrEqual(MAX)
    expect(thread.kind === 'thread' && thread.thread.question!.choices).toEqual(['Yes', 'No'])
  })
})
