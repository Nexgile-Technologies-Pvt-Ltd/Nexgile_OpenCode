/**
 * TRC-3: what a source is asked about originals that are gone, against the clock and without a database: a few at once, not
 * for longer than a while, and never the reason that nothing is withdrawn, but for a connection that may read nothing more.
 */
import { describe, expect, test } from 'bun:test'
import { ConnectorError, type SourceReader } from '../../connectors/connector.ts'
import { ASKED_AT_ONCE, whyGone } from '../ask-source.ts'

const gone = (count: number) => Array.from({ length: count }, (_, i) => ({ externalId: `g${i}`, attachedTo: null }))
const reader = (answer?: NonNullable<SourceReader['whyGone']>): SourceReader => ({
  changes: () => Promise.reject(new Error('not asked')),
  read: () => Promise.reject(new Error('not asked')),
  ...(answer ? { whyGone: answer } : {}),
})
const signal = () => new AbortController().signal

describe('whyGone', () => {
  test('each original once, a few at a time, with the source\'s answers; null says nothing', async () => {
    let at = 0
    let most = 0
    const asked: string[] = []
    const why = await whyGone(
      reader(async ({ externalId }) => {
        asked.push(externalId)
        most = Math.max(most, ++at)
        await Bun.sleep(1)
        at--
        return externalId === 'g3' ? null : 'archived'
      }),
      gone(9),
      signal(),
    )
    expect([asked.sort(), most]).toEqual([gone(9).map((g) => g.externalId), ASKED_AT_ONCE])
    expect([why.size, why.get('g3'), why.get('g8')]).toEqual([8, undefined, 'archived'])
  })

  test('a source that cannot say why is not asked, and none is asked about nothing', async () => {
    expect((await whyGone(reader(), gone(3), signal())).size).toBe(0)
    expect((await whyGone(reader(() => Promise.reject(new Error('asked'))), [], signal())).size).toBe(0)
  })

  test('one that never answers, also not to the end of the time, keeps nobody waiting', async () => {
    const started = performance.now()
    const why = await whyGone(reader(({ externalId }) => (externalId === 'g0' ? Promise.resolve('deleted') : new Promise(() => undefined))), gone(9), signal(), 60)
    expect([...why]).toEqual([['g0', 'deleted']])
    expect(performance.now() - started).toBeLessThan(5_000)
  })

  test('one that asks for time or fails is not asked again; the answers until then count', async () => {
    for (const error of [new ConnectorError('throttled'), new ConnectorError('unavailable'), new Error('broken')]) {
      let asked = 0
      const why = await whyGone(reader(() => (++asked === 1 ? Promise.resolve('deleted') : Promise.reject(error))), gone(40), signal())
      expect([why.size, asked <= ASKED_AT_ONCE + 1]).toEqual([1, true])
    }
  })

  test('a connection that may read nothing any more ends the run, unless the worker stops', async () => {
    for (const code of ['unauthorized', 'place_gone'] as const) await expect(whyGone(reader(() => Promise.reject(new ConnectorError(code))), gone(3), signal())).rejects.toMatchObject({ code })
    expect((await whyGone(reader(() => Promise.reject(new ConnectorError('unauthorized'))), gone(3), AbortSignal.abort())).size).toBe(0)
  })
})
