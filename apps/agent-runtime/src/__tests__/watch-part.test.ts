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
  const seen = { identities: 0, keys: 0, pages: 0, access: 0, tools: [] as boolean[], sources: 0 }
  const warned: Array<[string, unknown]> = []
  let fails = true
  let isAborted = false
  const part = watchPart({
    settings: { areas: [{ id: 'finance' }] } as unknown as Settings,
    identities: { round: async () => void seen.identities++ } as unknown as Identities,
    accessKeys: { round: async () => void seen.keys++ },
    pages: { round: async () => void seen.pages++ },
    personAccess: { round: async () => void seen.access++ } as unknown as PersonAccess,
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
  expect(seen).toEqual({ identities: 4, keys: 4, pages: 4, access: 4, tools: [true, false, false, false], sources: 181 })
  expect(warned).toHaveLength(181)
  expect(warned[0]).toEqual(['sources_not_looked_at', expect.objectContaining({ area: 'finance' })])
  // the log never gets the text of an error
  expect(JSON.stringify(warned)).not.toContain('no database')

  fails = false
  await clock.advance(60_000)
  await part.stop(clock.now())
  expect([isAborted, seen.sources]).toEqual([true, 182])
  await clock.advance(3_600_000)
  expect(seen.sources).toBe(182)
})
