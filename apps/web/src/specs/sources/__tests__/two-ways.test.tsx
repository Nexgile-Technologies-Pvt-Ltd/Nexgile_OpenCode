/** #2547: a day and an amount of a source that can be two: both readings in the Sources tab, who may say which is meant, and what goes to the server. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { RequirementSource } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { sayOfCopied, saySourceMeans, settlesOthers, sourceValuesIn } from '../means'
import { sourceProblem } from '../model'
import { SourceItem, type SourceItemProps } from '../SourceList'
import { createSourcesStore } from '../store'
import { ORG, source } from './fixtures'

type TwoWays = NonNullable<RequirementSource['twoWays']>
const noop = () => undefined
const DAY: TwoWays['values'][number] = { kind: 'day', written: '03/04/2027', readings: ['3 April 2027', '4 March 2027'], values: ['2027-04-03', '2027-03-04'] }
const AMOUNT: TwoWays['values'][number] = { kind: 'amount', written: '1.500', readings: ['1,500', '1.50'], values: ['1500 EUR', '1.5 EUR'] }
const SAID = { byName: 'Eddie Editor', at: '2027-01-02T10:00:00.000Z' }
const item = (twoWays: TwoWays, over: Partial<SourceItemProps> = {}) =>
  render(createElement(SourceItem, { orgId: ORG, source: source({ twoWays }), pathname: '/o/acme/specs/SHOP/s/refunds/requirements', onRemove: null, onMeans: noop, ...over } as unknown as SourceItemProps))

describe('in the Sources tab', () => {
  test('each value has both readings, and a button for each', () => {
    const markup = item({ values: [DAY, AMOUNT] })
    expect(textOf(markup)).toContain('03/04/2027 can be read in two ways: as 3 April 2027, or as 4 March 2027.')
    expect(textOf(markup)).toContain('1.500 can be read in two ways: as 1,500, or as 1.50.')
    expect([...markup.matchAll(/data-source-means="([^"]+)"/g)].map((m) => m[1])).toEqual(['2027-04-03', '2027-03-04', '1500 EUR', '1.5 EUR'])
    expect(markup).toContain('role="group" aria-label="What 03/04/2027 means"')
    expect(markup).toContain('data-source-two-ways="2"')
  })

  test('once it is said, what it means, who said it, and the other one for whoever knows better', () => {
    const markup = item({ values: [{ ...DAY, meant: '2027-03-04' }, AMOUNT], said: SAID })
    expect(textOf(markup)).toContain('03/04/2027 means 4 March 2027.')
    expect(textOf(markup)).toContain('Eddie Editor said so on Jan 2, 2027.')
    expect([...markup.matchAll(/data-source-means="([^"]+)"/g)].map((m) => m[1])).toEqual(['2027-04-03', '1500 EUR', '1.5 EUR'])
    expect(textOf(item({ values: [{ ...DAY, meant: '2027-03-04' }], said: { ...SAID, byName: null } }))).toContain('Deleted user said so')
  })

  test('said of another value of the file: why it counts for this one too, and the other one for whoever knows better', () => {
    const markup = item({ values: [{ ...DAY, meant: '2027-03-04', like: '05/06/2027' }], said: SAID })
    expect(textOf(markup)).toContain('03/04/2027 means 4 March 2027, read in the same way as 05/06/2027.')
    expect(textOf(markup)).toContain('Eddie Editor said so on Jan 2, 2027.')
    expect([...markup.matchAll(/data-source-means="([^"]+)"/g)].map((m) => m[1])).toEqual(['2027-04-03'])
  })

  test('who may not say it reads it, and while it is on its way nothing else is sent', () => {
    const markup = item({ values: [DAY] }, { onMeans: null })
    expect(markup).not.toContain('data-source-means')
    expect(textOf(markup)).toContain('can be read in two ways')
    const one = source({ twoWays: { values: [DAY] } })
    expect(item({ values: [DAY] }, { source: one, confirming: one.id }).match(/aria-disabled="true"/g)).toHaveLength(2)
  })
})

describe('saying it', () => {
  const store = (answer: () => unknown) => {
    const asked: Array<[string, unknown]> = []
    const client = { call: async (route: string, input: { body?: unknown }) => (asked.push([route, input.body]), route === 'specs.sources.list' ? { items: [], nextCursor: null } : answer()) } as never
    return { asked, client, store: createSourcesStore({ client, orgId: ORG, documentId: 'd', win: null }) }
  }

  test('sends the value for a program, with what was said before, and reads the other sources of the file again', async () => {
    const s = store(() => source({ twoWays: { values: [{ ...DAY, meant: '2027-04-03' }], said: SAID } }))
    await saySourceMeans(s.client, s.store, source(), DAY, 0)
    await saySourceMeans(s.client, s.store, source(), { ...DAY, meant: '2027-04-03' }, 1)
    expect(s.asked.filter(([route]) => route === 'specs.sources.confirm').map(([, body]) => body)).toEqual([{ reading: { written: '03/04/2027', value: '2027-04-03' } }, { reading: { written: '03/04/2027', value: '2027-03-04', instead: '2027-04-03' } }])
    expect(s.asked.some(([route]) => route === 'specs.sources.list')).toBe(true)
  })

  test('a refusal says why, and reads what is there now', async () => {
    for (const [reason, key] of [['said_otherwise', 'specs.sources.errors.saidOtherwise'], ['no_such_value', 'specs.sources.errors.noSuchValue'], ['removed', 'specs.sources.errors.removed']] as const) {
      const s = store(() => {
        throw Object.assign(new Error('conflict'), { status: 409, code: 'conflict', details: { reason } })
      })
      const error = await saySourceMeans(s.client, s.store, source(), DAY, 0).catch((e: unknown) => e)
      expect(sourceProblem(error).key).toBe(key)
      expect(s.asked.some(([route]) => route === 'specs.sources.list')).toBe(true)
    }
  })
})

describe('one answer for more than one place', () => {
  const FILE = '00000000-0000-4000-8000-0000000000f1'
  const of = (id: string, values: TwoWays['values'], over: Partial<RequirementSource> = {}) => source({ id: `00000000-0000-4000-8000-0000000000${id}`, kind: 'knowledge', fileId: FILE, fileVersion: 1, twoWays: { values }, ...over })
  const OTHER = { ...DAY, written: '05/06/2027' }

  test('the first answer for a file is one for its other values of the same kind', () => {
    const one = of('01', [DAY])
    expect(settlesOthers([one, of('02', [OTHER])], one, DAY)).toBe(true)
    expect(settlesOthers([of('01', [DAY, OTHER])], one, DAY)).toBe(true)
    for (const others of [[], [of('02', [DAY])], [of('02', [AMOUNT])], [of('02', [OTHER], { fileVersion: 2 })], [of('02', [OTHER], { fileId: null, kind: 'statement' })]]) expect(settlesOthers([one, ...others], one, DAY)).toBe(false)
    // somebody answered before: another answer may contradict that one, and then the rest stays open
    expect(settlesOthers([one, of('02', [OTHER]), of('03', [{ ...DAY, written: '07/08/2027', meant: '2027-08-07' }])], one, DAY)).toBe(false)
    const statement = source({ kind: 'statement', fileId: null, twoWays: { values: [DAY, OTHER] } })
    expect(settlesOthers([statement], statement, DAY)).toBe(false)
  })

  test('what somebody chose on the page is said of the sources it was copied from, and of no other', async () => {
    const all = [of('01', [AMOUNT, DAY]), of('02', [{ ...DAY, meant: '2027-04-03' }]), of('03', [DAY], { fileId: '00000000-0000-4000-8000-0000000000f2' }), of('04', [DAY])]
    const sent: unknown[] = []
    const store = { orgId: ORG, documentId: 'd', snapshot: () => ({ active: all }), put: noop, refresh: async () => undefined } as never
    const client = { call: async (_: string, { params, body }: { params: { sourceId: string }; body: unknown }) => {
      sent.push([params.sourceId, body])
      if (params.sourceId === all[0]!.id) throw Object.assign(new Error('conflict'), { status: 409 })
      return source()
    } } as never
    await sayOfCopied(client, store, [all[0]!.id, all[1]!.id, all[2]!.id, 'gone'], '03/04/2027', 1)
    // one that was refused keeps its question, and the next is told all the same
    expect(sent).toEqual([[all[0]!.id, { reading: { written: '03/04/2027', value: '2027-03-04' } }], [all[2]!.id, { reading: { written: '03/04/2027', value: '2027-03-04' } }]])
  })
})

test('the checks get each source where it stands now, and none while the list is not read', () => {
  const one = source({ twoWays: { values: [{ ...DAY, meant: '2027-03-04' }] } })
  const snapshot = { status: 'ready' as const, active: [one, source({ id: '00000000-0000-4000-8000-0000000000aa' })], anchors: null, places: new Map() }
  expect(sourceValuesIn(snapshot)).toEqual([{ sourceId: one.id, anchor: one.anchor, name: one.name ?? '', values: [{ ...DAY, meant: 1 }] }])
  expect(sourceValuesIn({ ...snapshot, status: 'loading' })).toEqual([])
})
