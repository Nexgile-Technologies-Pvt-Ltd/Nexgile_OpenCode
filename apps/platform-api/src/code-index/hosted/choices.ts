/**
 * Which repositories have an index on the platform (WIS-1): all that are connected, or those that an administrator picked (`org_git_settings.code_index_scope`), with a
 * word of its own for each repository (`choice`), and no more than the plan has room for. `settleIndexes` puts every row where that says, under one lock for the
 * organisation: the sweep calls it each minute for what changed by itself (a repository was connected or removed, the plan was changed), and each change by a person at once.
 *
 * A repository that a rule of the organisation keeps out of our cloud (MCH-10) has none, whatever was picked: its row says `kept_out`, and takes no room of the plan.
 *
 * What has no place any more loses its files in the same transaction: its rows, the bytes in the storage, the clone in the machine, and the machine with the last one.
 */
import type { OrgTx } from '@nexgile/db'
import type { HostedCodeEnv } from './env.ts'
import { connectedRepositories, dropFiles, dropRow, isWanted, lockChoices, putState, readRow, readScope, removedRepositories, type HostedState } from './store.ts'

const HAS_NONE: ReadonlySet<HostedState | null> = new Set([null, 'off', 'over_limit'])

export interface Settled {
  begun: number
  ended: number
  /** To do once the transaction is over (`afterSettling`): machines to look after, and what was on its way into the storage. */
  kick: string[]
  uploads: Array<{ uploadId: string; objectId: string }>
}

/** `onlyEnds`: with the switch off nothing begins, but what was removed goes. */
export async function settleIndexes(env: Pick<HostedCodeEnv, 'now' | 'limit' | 'machines' | 'objects'>, tx: OrgTx, { onlyEnds = false } = {}): Promise<Settled> {
  await lockChoices(tx)
  const at = new Date(env.now())
  const [scope, max] = [await readScope(tx), await env.limit(tx)]
  const settled: Settled = { begun: 0, ended: 0, kick: [], uploads: [] }
  const end = async (repositoryId: string) => {
    await takeAway(env, tx, repositoryId, settled.kick)
    settled.ended++
  }
  for (const repositoryId of await removedRepositories(tx)) {
    await end(repositoryId)
    const upload = await dropRow(tx, repositoryId)
    if (upload) settled.uploads.push(upload)
  }
  if (onlyEnds) return settled
  const connected = await connectedRepositories(tx)
  const keptOut = await env.machines?.keptOut(tx, connected.map((r) => r.id))
  let held = 0
  for (const { id, choice, state, isKeptOut } of connected) {
    const target = !isWanted(scope, choice) ? 'off' : keptOut?.has(id) ? 'kept_out' : max !== null && held >= max ? 'over_limit' : 'waiting'
    const hasNone = HAS_NONE.has(state) || isKeptOut
    if (target === 'waiting') {
      held++
      if (!hasNone) continue
      settled.begun++
    } else if (target === (isKeptOut ? 'kept_out' : state)) continue
    else if (!hasNone) await end(id)
    await putState(tx, id, target, at)
  }
  return settled
}

/**
 * The files, the bytes and the clone of a repository. A worker that has the row at this moment finds its claim gone when it stores. The clone first: the machines are
 * locked before the row everywhere, as when a build begins.
 */
async function takeAway(env: Pick<HostedCodeEnv, 'machines' | 'objects'>, tx: OrgTx, repositoryId: string, kick: string[]): Promise<void> {
  if (env.machines) kick.push(...(await env.machines.leave(tx, repositoryId)))
  await readRow(tx, repositoryId, { lock: true })
  for (const objectId of await dropFiles(tx, repositoryId)) await env.objects.delete(tx, tx.orgId, objectId)
}

export async function afterSettling(env: Pick<HostedCodeEnv, 'machines' | 'objects'>, orgId: string, { kick, uploads }: Pick<Settled, 'kick' | 'uploads'>): Promise<void> {
  for (const id of new Set(kick)) await env.machines?.kick(orgId, id)
  for (const upload of uploads) await env.objects.dropServerUpload({ orgId, class: 'code_index', ...upload }).catch(() => {})
}
