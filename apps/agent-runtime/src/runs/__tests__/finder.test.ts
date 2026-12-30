import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import type { Caller } from '../../http/caller.ts'
import { asksMore, edgesOf, FINDER, finderOf, KeptFilter, MOST_BARS, periodFor, timesOf } from '../finder.ts'

const BERLIN = 'Europe/Berlin'
const now = new Date('2026-12-28T09:30:00Z')
const texts = (times: { from?: Date; to?: Date }) => [times.from?.toISOString(), times.to?.toISOString()]
const read = (raw: Record<string, string>) => z.object(FINDER).parse(raw)
const refusal = (work: () => unknown): string => {
  try {
    work()
    return 'taken'
  } catch (error) {
    return (error as Error).message
  }
}

describe('the time of a filter', () => {
  test('the last days are those of the area, with today; the last hours end with this one', () => {
    expect(texts(timesOf({ last: '7d' }, BERLIN, now))).toEqual(['2026-12-21T23:00:00.000Z', '2026-12-28T23:00:00.000Z'])
    expect(texts(timesOf({ last: '7d' }, 'America/New_York', now))).toEqual(['2026-12-22T05:00:00.000Z', '2026-12-29T05:00:00.000Z'])
    expect(texts(timesOf({ last: '24h' }, BERLIN, now))).toEqual(['2026-12-27T10:00:00.000Z', '2026-12-28T10:00:00.000Z'])
    // an hour of Nepal begins at a quarter past
    expect(texts(timesOf({ last: '24h' }, 'Asia/Kathmandu', now))).toEqual(['2026-12-27T10:15:00.000Z', '2026-12-28T10:15:00.000Z'])
    expect(texts(timesOf({ last: '30d' }, BERLIN, new Date('2026-04-10T10:00:00Z')))).toEqual(['2026-03-11T23:00:00.000Z', '2026-04-10T22:00:00.000Z'])
  })

  test('from a day until another one holds both, and a moment is a moment', () => {
    expect(texts(timesOf({ from: '2026-12-25', to: '2026-12-25' }, BERLIN, now))).toEqual(['2026-12-24T23:00:00.000Z', '2026-12-25T23:00:00.000Z'])
    expect(texts(timesOf({ from: '2026-12-25' }, BERLIN, now))).toEqual(['2026-12-24T23:00:00.000Z', undefined])
    expect(texts(timesOf({ from: '2026-12-25T10:00:00.000Z', to: '2026-12-25T11:00:00.000Z' }, BERLIN, now))).toEqual(['2026-12-25T10:00:00.000Z', '2026-12-25T11:00:00.000Z'])
    expect(timesOf({}, BERLIN, now)).toEqual({})
  })

  test('two ways to say it, or an end before the beginning, are refused', () => {
    expect(refusal(() => timesOf({ last: '7d', from: '2026-12-25' }, BERLIN, now))).toContain('not both')
    expect(refusal(() => timesOf({ from: '2026-12-25', to: '2026-12-24' }, BERLIN, now))).toContain('not after its beginning')
    expect(refusal(() => timesOf({ from: '2026-12-25T10:00:00.000Z', to: '2026-12-25T10:00:00.000Z' }, BERLIN, now))).toContain('not after its beginning')
  })
})

describe('the bars', () => {
  const days = (from: string, to: string) => edgesOf(...(Object.values(timesOf({ from, to }, BERLIN, now)) as [Date, Date]), 'day', BERLIN).map((edge) => edge.toISOString())
  test('of a day in which the clocks change have 23 and 25 hours', () => {
    expect(days('2026-03-28', '2026-03-30')).toEqual(['2026-03-27T23:00:00.000Z', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z', '2026-03-30T22:00:00.000Z'])
    expect(days('2026-10-24', '2026-10-26')).toEqual(['2026-10-23T22:00:00.000Z', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z', '2026-10-26T23:00:00.000Z'])
    const hours = (day: string) => edgesOf(...(Object.values(timesOf({ from: day, to: day }, BERLIN, now)) as [Date, Date]), 'hour', BERLIN).length - 1
    expect([hours('2026-03-29'), hours('2026-10-25'), hours('2026-12-25')]).toEqual([23, 25, 24])
  })

  test('begin and end where the filter does, also in the middle of an hour or a week', () => {
    const [from, to] = [new Date('2026-12-28T09:40:00Z'), new Date('2026-12-28T11:20:00Z')]
    expect(edgesOf(from, to, 'hour', BERLIN).map((edge) => edge.toISOString().slice(11, 16))).toEqual(['09:40', '10:00', '11:00', '11:20'])
    expect(edgesOf(from, to, 'week', BERLIN)).toEqual([from, to])
    expect(edgesOf(from, new Date('2027-01-05T00:00:00Z'), 'week', BERLIN).map((edge) => edge.toISOString())).toEqual(['2026-12-28T09:40:00.000Z', '2027-01-03T23:00:00.000Z', '2027-01-05T00:00:00.000Z'])
  })

  test('are as long as people can tell them apart, and never too many', () => {
    const after = (length: number) => periodFor(now, new Date(now.getTime() + length * 86_400_000))
    expect([1, 2, 3, 7, 92, 95, 365, 800, 5000].map(after)).toEqual(['hour', 'hour', 'day', 'day', 'day', 'week', 'week', 'month', 'month'])
    expect(refusal(() => edgesOf(new Date('2020-01-01T00:00:00Z'), now, 'hour', BERLIN))).toContain(`more than ${MOST_BARS} bars`)
  })
})

describe('the filter', () => {
  const person = (roles: string[]): Caller => ({ kind: 'person', id: 'ada', areas: new Map([['finance', new Set(roles)]]) }) as unknown as Caller
  const options = (roles: string[]) => ({ caller: person(roles), area: 'finance', timeZone: BERLIN, now })

  test('is read from an address as it was written into it', () => {
    expect(finderOf(read({ state: 'failed,overdue', who: 'person:a:b', longerThanMs: '10000', dearerThanUsd: '0.50', tag: ' look again ', search: ' INV-1 ', endedWithinHours: '24', release: 'r-1' }), options(['auditor']))).toEqual({
      states: ['failed', 'overdue'], who: { kind: 'person', id: 'a:b' }, longerThanMs: 10_000, dearerThanUsd: '0.50', tag: 'look again', text: 'INV-1', endedAfter: new Date('2026-12-27T09:30:00Z'), releaseId: 'r-1',
      package: undefined, workflow: undefined, agent: undefined, startedBy: undefined, model: undefined, tool: undefined, error: undefined,
    })
  })

  test('of somebody whose role only a package names is about their own runs, and a tag finds none of them', () => {
    expect(finderOf(read({ last: '7d' }), options(['employee']))).toMatchObject({ forPerson: 'ada', states: undefined })
    expect(finderOf(read({ tag: 'fraud' }), options(['employee']))).toMatchObject({ forPerson: 'ada', states: [], tag: undefined })
    expect(finderOf(read({ tag: 'fraud' }), options(['employee', 'builder']))).toMatchObject({ tag: 'fraud', states: undefined })
    // nor does a score, which they do not see anywhere
    expect(finderOf(read({ has: 'score' }), options(['employee']))).toMatchObject({ forPerson: 'ada', states: [] })
    expect(finderOf(read({ has: 'tokens', state: 'done' }), options(['employee']))).toMatchObject({ forPerson: 'ada', states: ['done'], has: 'tokens' })
    expect(finderOf(read({ has: 'score' }), options(['auditor']))).toMatchObject({ states: undefined, has: 'score' })
  })

  test('says what is not right in it', () => {
    const wrong = { last: '8d', from: '2026-02-30', to: 'yesterday', state: 'done,gone', who: 'ada', startedBy: 'magic', longerThanMs: '-1', dearerThanUsd: '1,5', tag: '', release: '', endedWithinHours: '169', proof: 'roles', has: 'luck' }
    for (const [field, value] of Object.entries(wrong)) expect([field, z.object(FINDER).safeParse({ [field]: value }).error?.issues.map(({ path }) => path[0])]).toEqual([field, [field]])
  })

  test('that could be asked before is told from one that needs the counted facts', () => {
    expect(['search', 'state', 'package', 'workflow', 'endedWithinHours'].map((field) => asksMore(read({ [field]: { state: 'done', endedWithinHours: '3' }[field] ?? 'x' })))).toEqual([false, false, false, false, false])
    for (const [field, value] of Object.entries({ last: '7d', from: '2026-12-01', to: '2026-12-01', agent: 'a', release: 'r', who: 'api:k', startedBy: 'api', model: 'm/x', tool: 't', longerThanMs: '0', dearerThanUsd: '0', error: 'e', tag: 't', proof: 'texts', has: 'tokens' })) expect([field, asksMore(read({ [field]: value }))]).toEqual([field, true])
  })

  test('of a view holds only fields that there are, and never what people have typed to find a case', () => {
    expect(KeptFilter.safeParse({ last: '7d', state: 'failed', longerThanMs: '10000' }).success).toBe(true)
    for (const wrong of [{ search: 'INV-1' }, { last: '8d' }, { colour: 'red' }, { longerThanMs: 10_000 }, { before: 'x' }]) expect([wrong, KeptFilter.safeParse(wrong).success]).toEqual([wrong, false])
  })
})
