/** Deciding on what people ask an administrator for, without React (`__tests__/requests.test.ts`). */
import type { InvitableRole, PlatformClient } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { LONGEST_PAUSE_SECONDS, pauseFor } from '../invite/invite-all'
import { membersProblem, type MembersProblem } from './members-model'

type Client = Pick<PlatformClient, 'call'>

export function joinRequestProblem(error: unknown): MembersProblem {
  const reason = reasonOf(error)
  if (reason === 'address_changed') return { key: 'web.settings.joinRequests.addressChanged' }
  // let in, or invited, somewhere else: the list is read again
  if (reason === 'already_member') return { key: 'web.settings.members.alreadyMember', gone: true }
  return membersProblem(error)
}

export function roleRequestProblem(error: unknown): MembersProblem {
  // the company's directory gives them their role since they asked: they are not listed any more
  return reasonOf(error) === 'role_from_group' ? { key: 'web.settings.roleRequests.fromGroup', gone: true } : membersProblem(error)
}

export interface AllAccepted {
  accepted: number
  /** What stopped it, such as no free seat; null when everybody who asked was tried. */
  stopped: MembersProblem | null
}

interface Requests {
  read(cursor: string | null): Promise<{ items: readonly { id: string }[]; nextCursor: string | null }>
  accept(id: string): Promise<unknown>
  problemOf(error: unknown): MembersProblem
}

/**
 * Accepts everybody who asks now, one call each, the one who waited longest first. Somebody who cannot be accepted (another
 * address by now, decided on in another tab) is left where they are; no free seat, or no right any more, stops it.
 */
async function acceptAll({ read, accept, problemOf }: Requests, onAccepted: (count: number) => void, pause: typeof pauseFor): Promise<AllAccepted> {
  const tried = new Set<string>()
  let accepted = 0
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof read>> = await read(cursor)
    for (const { id } of page.items) {
      if (tried.has(id)) continue
      tried.add(id)
      try {
        await accept(id).catch(async (error: unknown) => {
          const wait = problemOf(error).retryAfterSeconds
          if (!wait || wait > LONGEST_PAUSE_SECONDS) throw error
          await pause(wait)
          await accept(id)
        })
        onAccepted(++accepted)
      } catch (error) {
        const problem = problemOf(error)
        if (!problem.gone && problem.key !== 'web.settings.joinRequests.addressChanged') return { accepted, stopped: problem }
      }
    }
    cursor = page.nextCursor
  } while (cursor)
  return { accepted, stopped: null }
}

const pageOf = (cursor: string | null) => ({ limit: 100, ...(cursor ? { cursor } : {}) })

/** Lets everybody in who asks to be let in, with one role. */
export const letAllIn = (client: Client, orgId: string, role: InvitableRole, onLetIn: (count: number) => void = () => {}, pause = pauseFor): Promise<AllAccepted> =>
  acceptAll({
    read: cursor => client.call('orgs.joinRequests.list', { params: { orgId }, query: pageOf(cursor) }),
    accept: requestId => client.call('orgs.joinRequests.accept', { params: { orgId, requestId }, body: { role } }),
    problemOf: joinRequestProblem,
  }, onLetIn, pause)

/** Gives the role Editor to every viewer who asks for it. */
export const makeAllEditors = (client: Client, orgId: string, onGiven: (count: number) => void = () => {}, pause = pauseFor): Promise<AllAccepted> =>
  acceptAll({
    read: cursor => client.call('orgs.roleRequests.list', { params: { orgId }, query: pageOf(cursor) }),
    accept: requestId => client.call('orgs.roleRequests.accept', { params: { orgId, requestId } }),
    problemOf: roleRequestProblem,
  }, onGiven, pause)
