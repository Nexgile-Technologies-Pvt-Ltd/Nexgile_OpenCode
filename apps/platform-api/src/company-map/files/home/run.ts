/**
 * One look at the home of the map (USE-9): first what changed in the repository comes into the map, then what people approved in the map goes into the repository. One program at a time does it for an
 * organisation. Nothing that it reads at the host stays in memory, and no transaction is open while the host is asked.
 */
import type { OrgTx } from '@nexgile/db'
import { COMPANY_MAP_HOME_LIMITS as L } from '@nexgile/platform-client'
import { GitHostBranchMovedError, type GitHostClient, type RepoRef } from '../../../specs/repo-sync/git-host.ts'
import { ownerAndName } from '../../../specs/repo-sync/store.ts'
import { writing } from '../../../studio/git/commit.ts'
import { comeIn, type Tree } from './come-in.ts'
import type { HomeEnv } from './env.ts'
import { isPassing, NotMine, problemOf, Stopped } from './out-of-step.ts'
import { bringRequest } from './request.ts'
import { finishLook, LEASE_MS, stillMine, takeHome, unheardFiles, type HomeProblem, type HomeRow } from './store.ts'

export interface Head {
  commitSha: string
  treeSha: string
}
export interface Look {
  env: HomeEnv
  orgId: string
  home: HomeRow
  host: GitHostClient
  ref: RepoRef
  provider: string
  /** The page of the map. */
  mapUrl: string
  /** What the host said already in this look. */
  trees: Map<string, Tree | Promise<Tree>>
  inOrg<T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T>
  /** Throws when another program works on it by now, or somebody chose another home. */
  assertMine(tx: OrgTx): Promise<void>
  /** Changes something at the host, as long as no other program works on it. */
  change<T>(work: () => Promise<T>): Promise<T>
}
/** `nobody`: no home, or another program is at it. */
export type Outcome = 'nobody' | 'in_step' | HomeProblem['code']

/** When something that goes by itself is tried again. */
const SOON_MS = 2 * 60_000
/** Somebody pushed while it looked. */
const ROUNDS = 3

interface Repository { provider: string; fullName: string; installationId: string; isRemoved: boolean; slug: string }

export async function lookAtHome(env: HomeEnv, orgId: string): Promise<Outcome> {
  if (!env.isOn(orgId)) return 'nobody'
  const inOrg: Look['inOrg'] = (name, work) => env.db.withOrg(orgId, work, { name })
  const leaseId = crypto.randomUUID()
  const taken = await inOrg('company_map_home.take', async (tx) => {
    const home = await takeHome(tx, leaseId, new Date(env.now()))
    if (!home) return null
    const [repository] = await tx.named('company_map_home.repository')<Repository>`
      select r.provider, r.full_name as "fullName", r.installation_id as "installationId", (r.removed_at is not null) as "isRemoved", o.slug
      from repositories r join organizations o on o.id = r.org_id where r.org_id = ${tx.orgId} and r.id = ${home.repositoryId}`
    return { home, repository: repository! }
  })
  if (!taken) return 'nobody'
  const { home, repository } = taken
  const assertMine: Look['assertMine'] = async (tx) => { if (!(await stillMine(tx, leaseId, new Date(env.now())))) throw new NotMine() }
  // a large folder takes minutes, and nobody else shall begin meanwhile
  const beat = setInterval(() => void inOrg('company_map_home.beat', (tx) => stillMine(tx, leaseId, new Date(env.now()))).catch(() => undefined), LEASE_MS / 4)
  let changes: number | null = null
  let problem: HomeProblem | null = null
  try {
    try {
      changes = await rounds({
        env, orgId, home, inOrg, mapUrl: `${env.publicUrl}/o/${repository.slug}/map`, trees: new Map(), ...hostOf(env, orgId, home, repository),
        assertMine, async change(work) { await inOrg('company_map_home.still_mine', assertMine); return writing(work) },
      })
    } catch (error) {
      if (error instanceof NotMine) return 'nobody'
      const found = problemOf(error, false)
      if (!found) throw error
      problem = { ...found, since: home.problem?.code === found.code && home.problem.commit === found.commit ? home.problem.since : new Date(env.now()).toISOString() }
      env.log[isPassing(found.code) ? 'info' : 'warn']('The home of a company map is not in step with it', { event: 'company_map.home_problem', org_id: orgId, code: found.code })
    }
  } finally {
    clearInterval(beat)
    const at = env.now()
    const again = problem?.retryAt ? Date.parse(problem.retryAt) : at + (problem && isPassing(problem.code) ? SOON_MS : L.lookMinutes * 60_000)
    // after a mistake of ours the job is tried again, and nobody has to wait until this program counts as gone
    await inOrg('company_map_home.finish', (tx) => finishLook(tx, leaseId, { at: new Date(at), nextAt: new Date(Math.min(again, at + 24 * 3_600_000)), problem: problem ?? (changes === null ? home.problem : null), changes }))
  }
  return problem?.code ?? 'in_step'
}

function hostOf(env: HomeEnv, orgId: string, home: HomeRow, { provider, fullName, installationId, isRemoved }: Repository): Pick<Look, 'host' | 'ref' | 'provider'> {
  if (isRemoved) throw new Stopped({ code: 'repository_removed' })
  if (!env.isHostOn(orgId, provider)) throw new Stopped({ code: 'turned_off' })
  return { provider, ref: { orgId, repositoryId: home.repositoryId, ...ownerAndName(fullName) }, host: env.host(orgId, { installationId, gitRepositoryId: home.repositoryId, provider }) }
}

async function rounds(at: Look): Promise<number> {
  for (let round = 1; ; round++) {
    const head = await at.host.getBranchHead(at.ref, at.home.branch)
    if (!head) {
      // the host's own 404 when it is the repository that is gone
      await at.host.assertReadable?.(at.ref)
      throw new Stopped({ code: 'no_branch' })
    }
    const unheard = await at.inOrg('company_map_home.unheard', unheardFiles)
    if (head.commitSha !== at.home.commit || unheard.length > 0) {
      await comeIn(at, head, new Set(unheard))
      at.home.commit = head.commitSha
    }
    try {
      return await bringRequest(at, head)
    } catch (error) {
      if (!(error instanceof GitHostBranchMovedError) || round === ROUNDS) throw error instanceof GitHostBranchMovedError ? new Stopped({ code: 'not_answering' }) : error
    }
  }
}
