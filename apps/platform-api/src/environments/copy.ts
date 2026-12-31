/**
 * The copy of a good build's disk (MCH-3), which new workspaces start from (`volume-copies.ts`): a job for each try, because a host may take minutes.
 * The machine has stopped before, so nobody has to hold still.
 *
 * The name of the copy stands in the build's row before the copy begins, so whatever a crash leaves behind has a row that names it. A second try
 * begins the same copy from nothing. The job keeps the claim of the build while it waits for the host.
 */
import type { OrgTx } from '@nexgile/db'
import { ENVIRONMENTS_LIMITS } from '@nexgile/platform-client'
import { VolumeCopyError } from '../modules/runners/volume-copies.ts'
import { CLAIM_MS, COPY_TRIES_MAX, end } from './advance.ts'
import type { EnvironmentsEnv } from './env.ts'
import { claimBuild, ClaimLostError, keepClaim, readBuildRow, saveBuild } from './store.ts'

const AGAIN_MS = 15_000

export async function copyDisk(env: EnvironmentsEnv, orgId: string, buildId: string, signal?: AbortSignal): Promise<'kept' | 'again' | 'not_ours'> {
  const { db, machines } = env
  if (!machines) return 'not_ours'
  const taken = await db.withOrg(orgId, (tx) => claimBuild(tx, buildId, new Date(env.now()), CLAIM_MS), { name: 'environments.copy_claim' })
  if (!taken) return 'not_ours'
  const { build, claim } = taken
  if (build.state !== 'copying' || build.copyState !== 'making' || !build.copyRef || !build.diskOf) {
    await db.withOrg(orgId, (tx) => saveBuild(tx, build, claim, {}, new Date(env.now())), { name: 'environments.copy_release' })
    return 'not_ours'
  }
  let isOurs = true
  const keep = setInterval(() => {
    void db
      .withOrg(orgId, (tx) => keepClaim(tx, buildId, claim, new Date(env.now() + CLAIM_MS)), { name: 'environments.copy_keep' })
      .then((kept) => { isOurs = kept })
      .catch(() => {}) // The database is away for a moment: the claim has some time left
  }, CLAIM_MS / 4)
  const started = performance.now()
  try {
    const copy = await machines.copies.begin(build.copyRef, { orgId, workspaceId: build.diskOf, isEnvironment: true })
    await copy.cut()
    await copy.settled()
    signal?.throwIfAborted()
    if (!isOurs) return 'not_ours'
  } catch (error) {
    clearInterval(keep)
    const code = error instanceof VolumeCopyError ? error.code : 'failed'
    env.logger.warn('The disk of a build could not be copied', { event: 'environment_copy_failed', org_id: orgId, build_id: buildId, attempt: build.copyTries, code, error_message: error instanceof Error ? error.message.slice(0, 500) : 'error' })
    // More tries do not make room, and do not bring a disk back
    const isLast = code === 'no_space' || code === 'no_source'
    await release(env, orgId, (tx, at) => saveBuild(tx, build, claim, { errorMessage: messageOf(code), ...(isLast ? { copyTries: COPY_TRIES_MAX } : {}) }, new Date(at.getTime() + (isLast ? 0 : AGAIN_MS))))
    return 'again'
  } finally {
    clearInterval(keep)
  }
  const kick = await release(env, orgId, async (tx, at) => {
    // Somebody may have asked for its end while the host copied
    const now = await readBuildRow(tx, buildId)
    const { kick } = await end({ env, orgId, build, claim }, tx, at, { state: now?.stopAskedAt ? 'stopped' : 'good' })
    await letOldCopiesGo(tx, build.environmentId)
    return kick
  })
  if (!kick) return 'not_ours'
  env.logger.info('The disk of a build was copied', { event: 'environment_copied', org_id: orgId, build_id: buildId, ms: Math.round(performance.now() - started) })
  for (const id of kick) await machines.kick(orgId, id)
  return 'kept'
}

/** Null when the build is another's by now. */
async function release<T>(env: EnvironmentsEnv, orgId: string, work: (tx: OrgTx, at: Date) => Promise<T>): Promise<T | null> {
  try {
    return await env.db.withOrg(orgId, (tx) => work(tx, new Date(env.now())), { name: 'environments.copied' })
  } catch (error) {
    if (error instanceof ClaimLostError) return null
    throw error
  }
}

const messageOf = (code: string): string =>
  code === 'no_space' ? 'The disk of the build could not be copied: the host of the machines has no room for it.' : code === 'no_source' ? 'The disk of the build was gone before it was copied.' : 'The disk of the build could not be copied.'

/** The newest five good builds keep their copy, and the pinned one; the clean-up removes the others (clean.ts). The caller has locked the environment's row. */
export async function letOldCopiesGo(tx: OrgTx, environmentId: string): Promise<void> {
  await tx.named('environments.copies_old')`
    update environment_builds set copy_state = 'going' where org_id = ${tx.orgId} and environment_id = ${environmentId} and state = 'good' and copy_state = 'kept'
      and number is distinct from (select pinned_number from environments where org_id = ${tx.orgId} and id = ${environmentId})
      and number not in (select number from environment_builds where org_id = ${tx.orgId} and environment_id = ${environmentId} and state = 'good' and copy_state = 'kept' order by number desc limit ${ENVIRONMENTS_LIMITS.keptBuilds})`
}
