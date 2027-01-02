/** The daily job of people's accounts at Git servers, with the jobs that it orders, as the worker runs them one after the other. */
import type { Db } from '@nexgile/db'
import { type JobContext, JobRegistry } from '../../src/jobs/registry.ts'
import { PERSON_ACCOUNTS_SWEEP_JOB, registerPersonGitJobs } from '../../src/modules/git/person/jobs.ts'

type Deps = Parameters<typeof registerPersonGitJobs>[1]
interface Ordered {
  kind: string
  orgId: string
  payload: Record<string, unknown>
}

/** What each ordered job came to: null when it went well. By the organisation, in the order of the jobs. */
export async function sweepAccounts(deps: Deps & { logger: JobContext['log'] }, db: Db, now: () => number, limits?: Parameters<typeof registerPersonGitJobs>[2]): Promise<Map<string, unknown>> {
  const registry = new JobRegistry()
  registerPersonGitJobs(registry, deps, limits)
  const ordered: Ordered[] = []
  const ctx = { orgId: null, db, now: () => new Date(now()), log: deps.logger, signal: new AbortController().signal, queue: { enqueue: async (one: Ordered) => void ordered.push(one) } }
  await registry.get(PERSON_ACCOUNTS_SWEEP_JOB)!.handler({}, ctx as unknown as JobContext)
  const ends = new Map<string, unknown>()
  for (const { kind, orgId, payload } of ordered) {
    const end = await registry.get(kind)!.handler(payload, { ...ctx, kind, orgId } as unknown as JobContext).then(() => null, (err: unknown) => err)
    ends.set(orgId, end)
  }
  return ends
}
