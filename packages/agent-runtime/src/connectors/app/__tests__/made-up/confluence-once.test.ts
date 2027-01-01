/** Every new change of Confluence is made once, whatever becomes of its answer, and not at all where Confluence refuses it (ACT-5, #2139). */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import type { JsonObject } from '../../../../contracts/index.ts'
import { CONFLUENCE_CHANGES, CONFLUENCES, confluenceWorld, type ConfluenceWorld } from './confluence-world.ts'

/** Without the moments, and without the number of the attempt that a change writes into the history. */
const still = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value).replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '"then"').replace(/\[[\w-]{20,}\]/g, '[attempt]')) as JsonObject
const has = (world: ConfluenceWorld): JsonObject => {
  const { sign_ins: _, ...all } = world.state()
  return still(all)
}
const NEW = '2026-12-31'

test('every new action that changes something is in the list of these tests', () => {
  for (const { app } of CONFLUENCES) {
    const isNew = ({ added, version }: { added?: string; version: string }) => version !== '1' || (added !== undefined && added >= NEW)
    expect(Object.entries(APPS[app]!.actions).filter(([, one]) => one.changes && isNew(one)).map(([id]) => id).toSorted()).toEqual(CONFLUENCE_CHANGES.filter(({ own }) => app === 'confluence' || own !== null).map(({ action }) => action).toSorted())
  }
})

describe.each(CONFLUENCES)('$app', (kind) => {
  const { isCloud } = kind
  describe.each(CONFLUENCE_CHANGES.filter(({ cloud, own }) => (isCloud ? cloud : own) !== null))('$action', ({ action, input, cloud, own }) => {
    const world = confluenceWorld(kind)
    const { call, write, untilDone, fault } = world
    const sends = (isCloud ? cloud : own)!

    test('an answer that is lost, and a server that fails before it does anything: it is done once, and says the same', async () => {
      const { output } = await world.good(action, await input(world))
      const after = has(world)
      for (const kindOfFault of ['lost_answer', 'error_500'] as const) {
        for (const one of sends) {
          world.apps.reset()
          const wants = call(action, await input(world))
          fault({ fault: kindOfFault, ...one, times: 1 })
          const { outcome } = await untilDone(wants)
          expect({ kindOfFault, ...one, after: has(world), output: still(outcome.output) }).toEqual({ kindOfFault, ...one, after, output: still(output) })
        }
      }
    })

    test('too many calls: nothing is done, and nobody is asked again at once', async () => {
      const wants = await input(world)
      const before = has(world)
      fault({ fault: 'limit_429', ...sends[0]!, times: 50, retry_after: 90 })
      expect(await write(action, wants)).toMatchObject({ code: 'too_many_calls' })
      expect(has(world)).toEqual(before)
    })

    test('an account that may only read, and an access that has ended, change nothing', async () => {
      const wants = await input(world)
      await world.does('role', { person: 'mia', only_reads: true })
      const before = has(world)
      const refused = await write(action, wants)
      expect({ kind: refused.kind, code: (refused as { code: string }).code }).toEqual({ kind: 'refused', code: expect.stringMatching(/^(not_allowed|not_found)$/) })
      expect(has(world)).toEqual(before)
      fault({ fault: 'token_ended', times: 9 })
      expect(await write(action, wants)).toMatchObject({ code: 'sign_in_needed' })
      expect(has(world)).toEqual(before)
    })
  })
})
