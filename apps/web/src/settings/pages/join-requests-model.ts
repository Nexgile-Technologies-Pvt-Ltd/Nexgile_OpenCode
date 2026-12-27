/** Deciding on people who ask to be let in, without React (`__tests__/join-requests.test.ts`). */
import type { InvitableRole, PlatformClient } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { LONGEST_PAUSE_SECONDS, pauseFor } from '../invite/invite-all'
import { membersProblem, type MembersProblem } from './members-model'

export function joinRequestProblem(error: unknown): MembersProblem {
  const reason = reasonOf(error)
  if (reason === 'address_changed') return { key: 'web.settings.joinRequests.addressChanged' }
  // let in, or invited, somewhere else: the list is read again
  if (reason === 'already_member') return { key: 'web.settings.members.alreadyMember', gone: true }
  return membersProblem(error)
}

export interface LetAllInResult {
  letIn: number
  /** What stopped it, such as no free seat; null when everybody who asked was tried. */
  stopped: MembersProblem | null
}

/**
 * Lets everybody in who asks now, one call each, the one who waited longest first. Somebody who cannot be let in (another
 * address by now, decided on in another tab) is left where they are; no free seat, or no right any more, stops it.
 */
export async function letAllIn(client: Pick<PlatformClient, 'call'>, orgId: string, role: InvitableRole, onLetIn: (count: number) => void = () => {}, pause = pauseFor): Promise<LetAllInResult> {
  const tried = new Set<string>()
  let letIn = 0
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof read>> = await read(client, orgId, cursor)
    for (const { id } of page.items) {
      if (tried.has(id)) continue
      tried.add(id)
      const accept = () => client.call('orgs.joinRequests.accept', { params: { orgId, requestId: id }, body: { role } })
      try {
        await accept().catch(async (error: unknown) => {
          const wait = joinRequestProblem(error).retryAfterSeconds
          if (!wait || wait > LONGEST_PAUSE_SECONDS) throw error
          await pause(wait)
          await accept()
        })
        onLetIn(++letIn)
      } catch (error) {
        const problem = joinRequestProblem(error)
        if (!problem.gone && problem.key !== 'web.settings.joinRequests.addressChanged') return { letIn, stopped: problem }
      }
    }
    cursor = page.nextCursor
  } while (cursor)
  return { letIn, stopped: null }
}

const read = (client: Pick<PlatformClient, 'call'>, orgId: string, cursor: string | null) =>
  client.call('orgs.joinRequests.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
