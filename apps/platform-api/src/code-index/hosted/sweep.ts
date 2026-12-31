/**
 * What changes by itself (WIS-1), looked at once a minute: a repository was connected or removed, the plan has room for more or for fewer, a rule of the
 * organisation keeps a repository out of our cloud, the switch was turned off,
 * the bytes of a file are gone or belong to nobody, a new release reads code in another way. Every organisation is settled again once an hour, those with a new or a removed repository
 * or a changed rule at once.
 *
 * With the switch off, the machines go and nothing is built or searched; the files stay, so that nothing has to be made again when it was off by mistake. They go with
 * their repositories, whether it is on or not.
 */
import { INDEX_FORMAT_VERSION } from '@nexgile/shared/codebase-index'
import { afterSettling, settleIndexes } from './choices.ts'
import type { HostedCodeEnv } from './env.ts'
import { askForLost, askForOlder, filesOfNobody, orgsToSettle, orgsWithIndexes } from './store.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** A rule for our cloud that was changed since then is looked at: longer than two looks lie apart. */
const RULES_MS = 5 * 60_000
/** Bytes of nobody that one look deletes at most. */
const PER_LOOK = 500

export interface Swept {
  begun: number
  ended: number
  lost: number
  older: number
  files: number
  machines: number
  failed: number
}

/** `everybody`: also those where nothing was connected or removed. */
export async function sweepIndexes(env: HostedCodeEnv, everybody: boolean, signal?: AbortSignal): Promise<Swept> {
  const swept: Swept = { begun: 0, ended: 0, lost: 0, older: 0, files: 0, machines: 0, failed: 0 }
  const { indexed, machines } = await orgsWithIndexes(env.db)
  const has = new Set(indexed)
  const orgs = new Set((await orgsToSettle(env.db, new Date(env.now() - RULES_MS))).filter((id) => env.flagOn(id) || has.has(id)))
  if (everybody) for (const id of indexed) orgs.add(id)
  const tried = async (orgId: string, work: () => Promise<void>) => {
    try {
      await work()
    } catch (error) {
      swept.failed++
      env.logger.error('The code indexes of an organisation could not be settled', { event: 'hosted_code.settle_failed', org_id: orgId, error_message: error instanceof Error ? error.message.slice(0, 300) : 'error' })
    }
  }
  for (const orgId of orgs) {
    if (signal?.aborted) return swept
    await tried(orgId, async () => {
      const settled = await env.db.withOrg(
        orgId,
        async (tx) => {
          const done = await settleIndexes(env, tx, { onlyEnds: !env.flagOn(orgId) })
          if (everybody && env.flagOn(orgId)) {
            const at = new Date(env.now())
            swept.lost += await askForLost(tx, at)
            swept.older += await askForOlder(tx, INDEX_FORMAT_VERSION, at, new Date(env.now() - DAY_MS))
          }
          return done
        },
        { name: 'hosted_code.settle' },
      )
      swept.begun += settled.begun
      swept.ended += settled.ended
      await afterSettling(env, orgId, settled)
    })
  }
  for (const orgId of machines) {
    if (env.flagOn(orgId) || !env.machines) continue
    await tried(orgId, async () => {
      const kick = await env.db.withOrg(orgId, (tx) => env.machines!.retireAll(tx), { name: 'hosted_code.retire' })
      swept.machines += kick.length
      await afterSettling(env, orgId, { kick, uploads: [] })
    })
  }
  for (const { orgId, id } of await filesOfNobody(env.db, new Date(env.now() - HOUR_MS), PER_LOOK)) {
    if (signal?.aborted) return swept
    await tried(orgId, async () => {
      await env.db.withOrg(orgId, (tx) => env.objects.delete(tx, orgId, id), { name: 'hosted_code.file_of_nobody' })
      swept.files++
    })
  }
  return swept
}
