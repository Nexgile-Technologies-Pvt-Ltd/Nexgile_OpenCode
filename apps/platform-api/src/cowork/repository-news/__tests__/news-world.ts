/**
 * What the tests of the events of Git hosts share (AUT-3): the five made-up hosts of the review with a real Git repository each (`review/__tests__/host-review-world.ts`),
 * whose webhooks come in over the product's own routes, and the tasks that wait for them (`task-triggers/__tests__/triggers-world.ts`), all with one clock.
 */
import type { RepositoryEventType, RepositoryFilter, ShownTaskTrigger } from '@nexgile/platform-client'
import type { TaskStart } from '@nexgile/shared/threads/task-starts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { AZURE_WEBHOOK_JOB } from '../../../modules/git/azure-devops/webhooks.ts'
import { BITBUCKET_WEBHOOK_JOB } from '../../../modules/git/bitbucket/webhooks.ts'
import { WEBHOOK_JOB } from '../../../modules/git/github/webhooks.ts'
import { GITLAB_WEBHOOK_JOB } from '../../../modules/git/gitlab-webhooks.ts'
import { OTTO, type ReviewHostDriver, type Writer } from '../../../review/__tests__/host-review-world.ts'
import { CommandsWorld } from '../../commands/__tests__/commands-world.ts'
import { triggersWorld } from '../../task-triggers/__tests__/triggers-world.ts'
import { newsEnvOf } from '../env.ts'
import { LOOK_JOB, LOOK_SWEEP_JOB } from '../look.ts'

const WEBHOOKS = [WEBHOOK_JOB, GITLAB_WEBHOOK_JOB, AZURE_WEBHOOK_JOB, BITBUCKET_WEBHOOK_JOB]
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
/** Somebody who may only read, and says so in a comment. */
export const EVE: Writer = { id: '7002', name: 'eve-reader' }

export async function newsWorld(tag: string) {
  const H = await new CommandsWorld().start(tag)
  const T = await triggersWorld(tag, { on: { w: H.w, c: H.c, deps: { gitTokens: H.az.gitTokens } }, newsEnv: (deps) => newsEnvOf(deps, { mayPersonPush: H.commands.rights.mayPersonPush }) })
  const { w } = H
  // one clock for the hosts, the service and the tests
  // (GitHub's sign-in keeps the real one, because the App signs with it)
  H.gh.state.iso = () => new Date(w.clock.now).toISOString()
  const world = {
    H,
    T,
    get now(): number {
      return w.clock.now
    },
    later(ms: number): void {
      w.clock.now += ms
      H.skew = w.clock.now - Date.now()
    },
    /** A task that waits for one kind of event of a repository. */
    async waits(h: ReviewHostDriver, type: RepositoryEventType, o: { filters?: RepositoryFilter[]; anybody?: boolean; who?: Person; ws?: string; taskId?: string } = {}): Promise<{ ws: string; trigger: ShownTaskTrigger }> {
      const ws = o.ws ?? (await T.tasks())
      const trigger = await T.add(ws, o.taskId ?? 't1', { type, repositoryId: h.repositoryId, filters: o.filters ?? [], requireWriteAccess: !o.anybody }, o.who)
      // the first look, after which everything is news
      await world.settle()
      // past the few seconds that share one look
      world.later(4_000)
      return { ws, trigger }
    },
    /** What the hosts told, the looks that follow, and the starts. `isAway`: a host answers nothing now, and what it told waits as every job does. */
    async settle({ isAway = false }: { isAway?: boolean } = {}): Promise<void> {
      for (let i = 0; i < 10; i++) {
        let done = 0
        for (const kind of WEBHOOKS) {
          const errors = await H.run(kind)
          const [first] = errors.filter((e) => e !== null)
          if (first && !isAway) throw first
          done += errors.length
        }
        await T.settle()
        if (done === 0) return
      }
      throw new Error('the hosts never end')
    },
    /** The clock of the platform goes on, and with it the looks that nobody asked for. */
    async tick(ms = 16 * MINUTE, o: { isAway?: boolean } = {}): Promise<void> {
      world.later(ms)
      await w.t.admin`insert into jobs (id, kind, payload, max_attempts, run_at) values (${Bun.randomUUIDv7()}, ${LOOK_SWEEP_JOB}, '{}'::jsonb, 1, now())`
      await T.w.t.admin`update jobs set run_at = ${new Date(w.clock.now)} where kind = ${LOOK_SWEEP_JOB} and status = 'queued'`
      await T.jobs(LOOK_SWEEP_JOB)
      await world.settle(o)
    },
    titles: (ws: string, taskId = 't1'): string[] => T.runs(ws, taskId).map((one) => one.title ?? ''),
    /** The fields of the run that began last. */
    last(ws: string): Record<string, string> {
      const run: TaskStart | undefined = T.runs(ws).at(-1)
      if (!run) throw new Error('no run began')
      return T.fields(run)
    },
    look: async (h: Pick<ReviewHostDriver, 'repositoryId'>): Promise<Array<{ part: string; looked_at: Date | null; next_look_at: Date; problem: string | null; failures: number; missed_from: Date | null; missed_to: Date | null }>> =>
      (await w.t.admin`select part, looked_at, next_look_at, problem, problem_about, failures, missed_from, missed_to from cowork_repository_looks where repository_id = ${h.repositoryId} order by part`) as never,
    async close(): Promise<string[]> {
      await T.close()
      return H.close()
    },
  }
  return world
}
export type NewsWorld = Awaited<ReturnType<typeof newsWorld>>
export { LOOK_JOB, OTTO }
