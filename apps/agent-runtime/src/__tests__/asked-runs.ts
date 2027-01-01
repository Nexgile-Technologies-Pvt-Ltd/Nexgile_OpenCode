/** Runs that ask a person on their way, through the pages of a whole program: somebody starts them, and somebody else says yes or no. */
import { expect } from 'bun:test'
import type { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'

/** The files of a package with the operators in the place of whoever looks after it: that is who says yes in this area. */
export const asksOperators = (files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([path, text]) => [path, text.replaceAll('role:shop-lead', 'role:operator')]))

/** `otto` starts and looks, and `olivia` decides: who starts a run cannot say yes to what it wants to do. */
export function askedRuns(world: AccountsWorld, { otto, olivia }: { otto: TestBrowser; olivia: TestBrowser }) {
  const runOf = async (id: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
  return {
    runOf,
    async start(workflow: string, input: object): Promise<string> {
      const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input })
      expect([status, body.error]).toEqual([201, undefined])
      return body.runId
    },
    /** What the run gives when it is done. */
    async over(id: string): Promise<any> {
      let run: any
      await until('the run is over', async () => ['done', 'failed'].includes((run = await runOf(id)).state), 30_000)
      expect([run.state, run.error]).toEqual(['done', null])
      return (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?after=${run.events - 1}&limit=1`)).body.events[0].event.output
    },
    /** What waits for a person in this run, as the page has it. `not`: one that was there before. */
    async waiting(run: string, kind: 'approval' | 'question' = 'approval', not?: string): Promise<any> {
      let found: any
      const isOver = async () => ['done', 'failed', 'needs_person'].includes((await runOf(run)).state)
      await until('somebody is asked', async () => {
        found = (await world.ask(otto, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.kind === kind && one.run === run && one.id !== not)
        return found !== undefined || (await isOver())
      }, 30_000).catch(() => {})
      if (found === undefined) {
        const { state, error } = await runOf(run)
        const attempts = await world.t.owner`select action, state, sends, error from action_attempts where run_id = ${run} order by claimed_at`
        throw new Error(`Nobody is asked: ${JSON.stringify({ state, error, attempts }).slice(0, 3_000)}`)
      }
      return (await world.ask(otto, 'GET', `${AREA}/${kind}s/${found.id}`)).body
    },
    async decide(id: string, answer: 'yes' | 'no'): Promise<void> {
      const { status, body } = await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer, reason: answer === 'no' ? 'Not now' : null })
      expect([status, body.error, body.approval?.state]).toEqual([200, undefined, answer === 'yes' ? 'given' : 'refused'])
    },
  }
}
export type AskedRuns = ReturnType<typeof askedRuns>
