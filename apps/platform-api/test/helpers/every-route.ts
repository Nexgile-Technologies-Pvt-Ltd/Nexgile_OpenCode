/** The world in which every route of ROUTES answers by its fixture of `isolation-fixtures.ts`: whatever a route needs to be bound is on. */
import { trialsConfig } from '../../src/studio/hosted/__tests__/trials-world.ts'
import { hostedConfig } from '../../src/studio/hosted/real/__tests__/hosted-world.ts'
import { createHandlers } from '../../src/handlers.ts'
import { configureCallbacks } from '../../src/cowork/threads/api/callbacks.ts'
import { callbacksEnvOf, coworkThreadsEnvOf } from '../../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../../src/cowork/threads/service.ts'
import { FLAGS } from '../../src/flags/registry.ts'
import { unreachableGitHubConfig } from './github.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './two-orgs.ts'

export interface EveryRoute {
  w: OrgsWorld
  ctx: TwoOrgContext
  handlers: Record<string, unknown>
  close(): Promise<void>
}

export async function everyRoute(name: string, options: Pick<NonNullable<Parameters<typeof orgsWorld>[0]>, 'observer'> = {}): Promise<EveryRoute> {
  // The GitHub routes need the App to be configured; none of them reaches GitHub for a member of B. Operator routes are
  // bound only with an operator token, so the signed-out pass reaches them.
  const w = await orgsWorld({ ...options, config: { github: unreachableGitHubConfig(), operatorToken: 'isolation-operator-token', trials: trialsConfig(), hosted: hostedConfig(), givenCheckers: ['check@nexgile.test'] } })
  // A route behind a rollout flag is reached, not refused for the flag. The closed beta stays off: it would let none of these people in.
  for (const flag of FLAGS.filter((f) => !f.killSwitch && f.key !== 'cloud.beta_allowlist')) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag.key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await w.deps.flags.refresh()
  // CTL-4: as the service does at its start; before, nobody is let in who might be refused
  await w.deps.addressLists.reread()
  const ctx = await twoOrgs(w, name)
  // as main.ts does: the routes of threads, and of the hosts that hear of them
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  configureCallbacks(callbacksEnvOf(w.deps))
  return {
    w, ctx, handlers: createHandlers(w.deps) as unknown as Record<string, unknown>,
    async close() {
      configureCoworkThreads(null)
      configureCallbacks(null)
      await w.close()
    },
  }
}
