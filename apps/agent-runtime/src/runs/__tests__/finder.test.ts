import { describe, expect, test } from 'bun:test'
import type { RunFinder } from '@nexgile/agent-runtime/store'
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
    const asked = (raw: Record<string, string>, roles = ['employee']): Partial<RunFinder> => {
      const { forPerson, states, tag, asks } = finderOf(read(raw), options(roles))
      return { forPerson, states, tag, asks }
    }
    expect(asked({ last: '7d' })).toEqual({ forPerson: 'ada' })
    expect(asked({ tag: 'fraud' })).toEqual({ forPerson: 'ada', asks: [{ by: 'nothing' }] })
    expect(asked({ tag: 'fraud' }, ['employee', 'builder'])).toEqual({ tag: 'fraud' })
    // nor does a score or a mark, which they do not see anywhere, and what has none of it are all of their runs, whatever the truth is
    for (const hidden of [{ has: 'score' }, { scoreFrom: '3' }, { scoreTo: '2' }, { mark: 'bad' }, { tag: 'a\nb' }] as Array<Record<string, string>>) expect(asked(hidden)).toEqual({ forPerson: 'ada', asks: [{ by: 'nothing' }] })
    expect(asked({ has: '-score' })).toEqual({ forPerson: 'ada', asks: [{ by: 'nothing', not: true }] })
    expect(asked({ tag: 'fraud', mark: 'good', not: 'tag,mark' })).toEqual({ forPerson: 'ada', asks: [{ by: 'nothing', not: true }, { by: 'nothing', not: true }] })
    expect(asked({ has: 'tokens', state: 'done' })).toEqual({ forPerson: 'ada', states: ['done'], asks: [{ by: 'has', any: ['tokens'] }] })
    expect(asked({ has: 'score' }, ['auditor'])).toEqual({ asks: [{ by: 'has', any: ['score'] }] })
  })

  test('takes several values with "or" between them, and each field the other way round', () => {
    const asks = (raw: Record<string, string>) => finderOf(read(raw), options(['auditor'])).asks
    expect(asks({ agent: 'refunds/clerk,helper', tool: 'refunds/pay', not: 'tool' })).toEqual([{ by: 'agent', any: [{ package: 'refunds', id: 'clerk' }, { id: 'helper' }] }, { by: 'tool', any: [{ package: 'refunds', id: 'pay' }], not: true }])
    // a tag, a model and a cost centre can hold a comma, so one from before still means what it meant
    expect(finderOf(read({ tag: 'late, again', model: 'own/a,b', costCentre: '47,11' }), options(['auditor']))).toMatchObject({ tag: 'late, again', model: 'own/a,b', costCentre: '47,11' })
    expect(asks({ tag: 'late, again\nurgent', costCentre: '-\n4711' })).toEqual([{ by: 'tag', any: ['late, again', 'urgent'] }, { by: 'costCentre', any: [null, '4711'] }])
    expect(asks({ has: 'file,-wait' })).toEqual([{ by: 'has', any: ['file'] }, { by: 'has', any: ['wait'], not: true }])
    expect(asks({ moreTokensThan: '4000', fewerTokensThan: '9000', moreThinkingThan: '1', firstWordOverMs: '2000', scoreTo: '2.5' })).toEqual([
      { by: 'tokens', more: 4000, less: 9000 }, { by: 'thinking', more: 1 }, { by: 'firstWordMs', more: 2000 }, { by: 'score', from: undefined, to: 2.5 },
    ])
    expect(asks({ channel: 'slack,-', language: 'de', conversation: 'c1', case: 'k1,k2', mark: 'bad', state: 'done', not: 'state,language' })).toEqual([
      { by: 'state', any: ['done'], not: true }, { by: 'conversation', any: ['c1'] }, { by: 'case', any: ['k1', 'k2'] }, { by: 'mark', any: ['bad'] }, { by: 'channel', any: ['slack', null] }, { by: 'language', any: ['de'], not: true },
    ])
    expect(asks({ package: 'refunds', not: 'package' })).toEqual([{ by: 'package', any: ['refunds'], not: true }])
    // what is asked the other way round has to be there
    expect(asks({ not: 'agent' })).toBeUndefined()
    expect(asks({ who: 'person:ada,api:k', startedBy: 'api,event', error: 'timeout,limit', release: 'a,b', proof: 'stops,faults' })?.map((ask) => [ask.by, 'any' in ask && ask.any.length > 1])).toEqual([['release', true], ['who', true], ['startedBy', true], ['error', true], ['events', true]])
  })

  test('says what is not right in it', () => {
    const wrong = { last: '8d', from: '2026-02-30', to: 'yesterday', state: 'done,gone', who: 'ada', startedBy: 'magic', longerThanMs: '-1', dearerThanUsd: '1,5', tag: '', release: '', endedWithinHours: '169', proof: 'roles', has: 'luck', moreTokensThan: 'many', fewerTokensThan: '-1', moreThinkingThan: '1.5', firstWordOverMs: '', scoreFrom: '0', scoreTo: '6', mark: 'fine', language: 'german', channel: '', conversation: '', case: 'a,,b', not: 'last', agent: Array.from({ length: 51 }, (_, n) => `a${n}`).join() }
    for (const [field, value] of Object.entries(wrong)) expect([field, z.object(FINDER).safeParse({ [field]: value }).error?.issues.map(({ path }) => path[0])]).toEqual([field, [field]])
  })

  test('that could be asked before is told from one that needs the counted facts', () => {
    expect(['search', 'state', 'package', 'workflow', 'endedWithinHours'].map((field) => asksMore(read({ [field]: { state: 'done', endedWithinHours: '3' }[field] ?? 'x' })))).toEqual([false, false, false, false, false])
    for (const [field, value] of Object.entries({ last: '7d', from: '2026-12-01', to: '2026-12-01', agent: 'a', release: 'r', who: 'api:k', startedBy: 'api', model: 'm/x', tool: 't', longerThanMs: '0', dearerThanUsd: '0', error: 'e', tag: 't', proof: 'texts', has: 'tokens', conversation: 'c', case: 'c', channel: 'slack', language: 'de', mark: 'bad', moreTokensThan: '0', scoreTo: '3', package: 'a,b', workflow: 'refunds/refund', not: 'state' })) expect([field, asksMore(read({ [field]: value }))]).toEqual([field, true])
  })

  test('of a view holds only fields that there are, and never what people have typed to find a case', () => {
    expect(KeptFilter.safeParse({ last: '7d', state: 'failed', longerThanMs: '10000' }).success).toBe(true)
    for (const wrong of [{ search: 'INV-1' }, { last: '8d' }, { colour: 'red' }, { longerThanMs: 10_000 }, { before: 'x' }]) expect([wrong, KeptFilter.safeParse(wrong).success]).toEqual([wrong, false])
  })
})
