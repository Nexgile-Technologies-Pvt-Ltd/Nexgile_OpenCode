/**
 * CTL-7 (#2387): whose sign-in a call of a workspace may use. The runner says for whom a call is, and here it is looked at whether that
 * can be: a workspace that several people share runs programs of them all, and none of these may work as somebody who is not there.
 *
 * - **A person** whose message or thread it serves: they work in the workspace now, or did in the last 24 hours, and may write there
 *   (`worksHere`; somebody who only looks on has no message, and so no call).
 * - **Work that nobody waits for**: the person who asked for the cloud run (`run:<id>`), or else the owner of the workspace, who alone
 *   makes its schedules. An administrator allows this for each source (`person_sources.unattended`). The person needs the right to write
 *   there too, and nobody else stands in for them.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonSourceFor } from '@nexgile/platform-client/internal'
import { mayThere } from '@nexgile/platform-client'
import { COWORK_PRESENCE_HOURS, worksHere } from '../../cowork/access.ts'
import { placeFor } from '../runners/access.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Null: nobody's. */
export async function whoseSignIn(tx: OrgTx, workspaceId: string, asked: PersonSourceFor, now: Date): Promise<string | null> {
  const person = 'person' in asked ? asked.person.toLowerCase() : await ownerOfWork(tx, workspaceId, asked.work, now)
  if (!person) return null
  if (!mayThere(await placeFor(tx, workspaceId, person), 'cowork.sources.use')) return null
  return 'work' in asked || (await worksHere(tx, workspaceId, person, now)) ? person : null
}

async function ownerOfWork(tx: OrgTx, workspaceId: string, work: string, now: Date): Promise<string | null> {
  if (work.startsWith('run:')) {
    const id = work.slice('run:'.length).toLowerCase()
    if (!UUID.test(id)) return null
    const [run] = await tx.named('person_sources.run')<{ person: string | null }>`
      select requested_by as person from work_item_runs
      where org_id = ${tx.orgId} and id = ${id} and workspace_id = ${workspaceId} and (finished_at is null or finished_at > ${new Date(now.getTime() - COWORK_PRESENCE_HOURS * 3_600_000)})`
    return run?.person ?? null
  }
  const [workspace] = await tx.named('person_sources.owner')<{ person: string }>`select owner_user_id as person from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  return workspace?.person ?? null
}
