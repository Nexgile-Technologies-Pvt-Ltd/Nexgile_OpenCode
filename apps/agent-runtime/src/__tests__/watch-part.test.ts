/** The loops of the watch: one that fails holds up nothing, and none goes on after the end. */
import type { Identities } from '@nexgile/agent-runtime/identity'
import type { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import type { SourceWatch, ToolWatch } from '@nexgile/agent-runtime/watch'
import { expect, test } from 'bun:test'
import type { Log } from '../log.ts'
import type { Settings } from '../settings.ts'
import { watchPart } from '../watch-part.ts'

test('tools are looked at once an hour and sources once a minute, a failure is written down, and the end stops a look on its way', async () => {
  const clock = new ManualClock()
  const seen = { identities: 0, keys: 0, secretEnds: 0, pages: 0, access: 0, ready: 0, tools: [] as boolean[], sources: 0, models: 0, ends: 0, names: 0, listens: 0 }
  const warned: Array<[string, unknown]> = []
  let fails = true
  let isAborted = false
  const part = watchPart({
    settings: { areas: [{ id: 'finance', features: [] }], studio: null } as unknown as Settings,
    signs: { round: async () => ({ asked: 0 }) },
    modelTests: { round: async (area) => {
      if (area === 'finance' && ++seen.models % 2 === 0) throw new Error('the database')
    } },
    modelEnds: { round: async () => void seen.ends++, listen: () => (seen.listens++, () => void seen.listens--) },
    namesGone: { round: async () => void seen.names++, listen: () => (seen.listens++, () => void seen.listens--) },
    identities: { round: async () => void seen.identities++ } as unknown as Identities,
    accessKeys: { round: async () => void seen.keys++ },
    secretEnds: { round: async () => void seen.secretEnds++ },
    pages: { round: async () => void seen.pages++ },
    personAccess: { round: async () => void seen.access++ } as unknown as PersonAccess,
    readyConnections: { round: async () => void seen.ready++ },
    tools: { round: async (_: string, { isStart }: { isStart: boolean }) => (seen.tools.push(isStart), { looked: 0, changed: 0, failed: 0 }) } as unknown as ToolWatch,
    sources: {
      round: async (area: string, signal: AbortSignal) => {
        seen.sources++
        if (fails) throw new TypeError(`no database for ${area}`)
        // a look that takes long: it ends with the program
        await new Promise<void>((done) => signal.addEventListener('abort', () => (isAborted = true, done()), { once: true }))
      },
    } as unknown as SourceWatch,
    clock,
    log: { warn: (event: string, more: unknown) => warned.push([event, more]) } as unknown as Log,
  })
  await part.start()
  await clock.advance(3 * 3_600_000)
  expect(seen).toEqual({ identities: 4, keys: 4, secretEnds: 4, pages: 4, access: 4, ready: 4, tools: [true, false, false, false], sources: 181, models: 181, ends: 4, names: 4, listens: 2 })
  expect(warned.map(([event]) => event).filter((event) => event === 'models_not_tested')).toHaveLength(90)
  expect(warned).toHaveLength(181 + 90)
  expect(warned[0]).toEqual(['sources_not_looked_at', expect.objectContaining({ area: 'finance' })])
  // the log never gets the text of an error
  expect(JSON.stringify(warned)).not.toContain('no database')

  fails = false
  await clock.advance(60_000)
  await part.stop(clock.now())
  expect([isAborted, seen.sources, seen.listens]).toEqual([true, 182, 0])
  await clock.advance(3_600_000)
  expect(seen.sources).toBe(182)
})

test('agents are asked once a minute whether they answer, in the areas that have it for real work, and only when there is a Studio to hear of it', async () => {
  const part = (studio: object | null) => {
    const clock = new ManualClock()
    const asked: string[] = []
    const warned: Array<[string, unknown]> = []
    const none = { round: async () => ({ looked: 0, changed: 0, failed: 0 }) }
    const areas = [{ id: 'finance', features: ['signs'] }, { id: 'sales', features: ['runs'] }, { id: 'trials', features: ['signs'], forTests: true }, { id: 'stores', features: ['signs'] }]
    return {
      clock, asked, warned,
      part: watchPart({
        settings: { areas, studio } as unknown as Settings, identities: none as unknown as Identities, accessKeys: none as never, modelEnds: { round: async () => {}, listen: () => () => {} }, namesGone: { round: async () => {}, listen: () => () => {} }, secretEnds: none as never, pages: none as never, personAccess: none as unknown as PersonAccess, readyConnections: { round: async () => {} }, tools: none as unknown as ToolWatch, sources: none as unknown as SourceWatch, modelTests: { round: async () => {} },
        signs: {
          round: async (area) => {
            asked.push(area)
            if (area === 'finance') throw new TypeError('the answer of the model')
            return { asked: 1 }
          },
        },
        clock, log: { warn: (event: string, more: unknown) => warned.push([event, more]) } as unknown as Log,
      }),
    }
  }
  const one = part({ address: 'https://studio.test' })
  await one.part.start()
  await one.clock.advance(2 * 60_000)
  await one.part.stop(one.clock.now())
  expect(one.asked).toEqual(['finance', 'stores', 'finance', 'stores', 'finance', 'stores'])
  expect(one.warned.map(([event, more]) => [event, (more as { area: string }).area])).toEqual(Array(3).fill(['agents_not_asked', 'finance']))
  expect(JSON.stringify(one.warned)).not.toContain('the answer')

  const alone = part(null)
  await alone.part.start()
  await alone.clock.advance(5 * 60_000)
  await alone.part.stop(alone.clock.now())
  expect(alone.asked).toEqual([])
})
