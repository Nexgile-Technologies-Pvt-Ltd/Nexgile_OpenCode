/** Every new change of Jira is made once, whatever becomes of its answer, and not at all where Jira or the connection refuses it (ACT-4, #2138). */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import type { JsonObject } from '../../../../contracts/index.ts'
import { JIRA_CHANGES, JIRAS, type JiraChange, jiraWorld, type JiraWorld } from './jira-world.ts'

/** Without the moments, which are later when something has waited. */
const still = (value: unknown): JsonObject => JSON.parse(JSON.stringify(value).replace(/"\d{4}-\d\d-\d\dT[^"]*"|\b1[78]\d{11}\b/g, '"then"')) as JsonObject
/** What the company has, but for the list of who did what. */
const has = (world: JiraWorld): JsonObject => {
  const { changes: _, ...all } = world.state()
  return still(all)
}
const personOf = ({ needs }: JiraChange): string => (needs === 'jira' ? 'olivia' : 'mia')

test('every new action that changes something is in the list of these tests', () => {
  const isNew = ({ added }: { added?: string }) => added !== undefined && added >= '2026-12-31'
  for (const { app } of JIRAS) expect(Object.entries(APPS[app]!.actions).filter(([, one]) => one.changes && isNew(one)).map(([id]) => id).toSorted()).toEqual(JIRA_CHANGES.map(({ action }) => action).toSorted())
})

describe.each(JIRAS)('$app', (kind) => {
  describe.each(JIRA_CHANGES)('$action', (change) => {
    const { action, input, sends, needs } = change
    const world = jiraWorld(kind, { person: personOf(change) })
    const { call, write, untilDone, fault } = world
    const isSentTwice = action !== 'tell-about-issue'

    /** What it does when nothing goes wrong, and what it gives. */
    const usual = async () => {
      const wants = await input(world)
      const { output } = await world.good(action, wants)
      const after = has(world)
      world.apps.reset()
      return { output, after }
    }

    if (isSentTwice) test('an answer that is lost, and a server that fails before it does anything: it is done once, and says the same', async () => {
      const { output, after } = await usual()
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
    else test('whose answer is lost is not sent again: nobody can say whether it went out', async () => {
      const wants = call(action, await input(world))
      fault({ fault: 'lost_answer', ...sends[0]!, times: 1 })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      expect(world.state().notices).toHaveLength(1)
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
      await world.does('role', { person: personOf(change), only_reads: true, administers: false, without: ['ADMINISTER_PROJECTS'] })
      const before = has(world)
      if (needs !== 'reads') {
        const refused = await write(action, wants)
        expect({ code: (refused as { code: string }).code, kind: refused.kind }).toEqual({ code: 'not_allowed', kind: 'refused' })
        expect(has(world)).toEqual(before)
      }
      fault({ fault: 'token_ended', times: 9 })
      expect(await write(action, wants)).toMatchObject({ code: 'sign_in_needed' })
      expect(has(world)).toEqual(before)
    })
  })

  describe('a connection that is held to the project HELP', () => {
    const world = jiraWorld(kind, { person: 'olivia', projects: 'HELP' })
    // what the test needs before stands there because somebody without the limit has made it
    const free = jiraWorld(kind, { person: 'olivia' })
    test.each(JIRA_CHANGES)('$action changes nothing in another one', async ({ action, input }) => {
      const wants = await input(free)
      // the two worlds are the same until here, but for what the first one has got ready
      const before = has(world)
      const outcome = await world.write(action, wants)
      expect({ code: (outcome as { code?: string }).code, kind: outcome.kind, message: (outcome as { message?: string }).message }).toEqual({ code: 'not_allowed', kind: 'refused', message: expect.stringContaining('works only in the projects that its setting "projects" names') as unknown as string })
      expect(has(world)).toEqual(before)
    })
  })

  describe('whoever moves issues out of a sprint', () => {
    const world = jiraWorld(kind, { person: 'mia' })
    test('hears at once that they are out of it, also while the search does not know it yet, and never that they are when one is still in it', async () => {
      await world.does('sprint', { sprint: 'Sprint 15', issues: ['PAY-1', 'PAY-3'] })
      world.later(120_000)
      const wants = world.call('move-to-backlog', { issues: ['PAY-1', 'PAY-3'] })
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'found', output: { issues: ['PAY-1', 'PAY-3'] } })
      await world.does('sprint', { sprint: 'Sprint 15', issues: ['PAY-3'] })
      expect((await world.connector.findWrite!(wants))?.kind).toBe('not_found')
    })
  })
})
