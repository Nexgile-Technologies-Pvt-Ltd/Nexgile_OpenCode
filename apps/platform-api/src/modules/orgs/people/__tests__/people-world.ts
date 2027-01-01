/** Members and invitations of an organisation for the tests of SEE-5, with an app that is put together as the service puts it together. */
import { PeoplePage, type PeopleRequest } from '@nexgile/platform-client'
import { MemoryEmailProvider } from '../../../../notifications/email/providers/memory.ts'
import { allWorld, type AllWorld } from '../../../../studio/all-runtimes/__tests__/all-world.ts'
import type { Answer, Person, WorldApp } from '../../../../../test/helpers/two-orgs.ts'

export const DAY = 86_400_000

export interface DaysOf { signed_in_on: string | null; signed_in_by: string | null; used_on: string | null; token_used_on: string | null }
export interface PeopleWorld extends AllWorld {
  /** The authorizer is the service's own here, and not the one of the tests, so that a day is written as in the service. */
  app: WorldApp
  mail: MemoryEmailProvider
  /** Below the organisation. */
  ask(who: Person | null, method: string, rest: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  list(query?: PeopleRequest, who?: Person): Promise<PeoplePage>
  /** What stands in the database once everything is written. */
  days(person: Pick<Person, 'userId'>, orgId?: string): Promise<DaysOf>
  since(orgId?: string): Promise<string | null>
  /** Later, so that nobody has asked too often and everybody is looked at again. */
  later(ms?: number): void
  invite(email: string, role?: 'admin' | 'editor' | 'viewer', who?: Person): Promise<string>
}

export async function peopleWorld(tag: string): Promise<PeopleWorld> {
  const s = await allWorld(tag)
  // Always six in the morning of tomorrow: the tests go on by some minutes again and again, and near midnight the last 30 days would be others in their middle
  s.w.clock.now = (Math.floor(Date.now() / DAY) + 1) * DAY + 6 * 3_600_000
  const mail = new MemoryEmailProvider()
  const app = s.w.app({ deps: { authorizer: undefined, emailProvider: mail } })
  const { admin } = s.w.t
  const ask: PeopleWorld['ask'] = async (who, method, rest, body, headers) => {
    const answer = await app.call(who, method, `/api/v1/orgs/${s.A}${rest}`, body, headers)
    await app.deps.memberDays.settled()
    return answer
  }
  return {
    ...s, app, mail, ask,
    async list(query = {}, who = s.c.members.A.owner) {
      const answer = await ask(who, 'GET', `/people?${new URLSearchParams(Object.entries(query).map(([key, value]): [string, string] => [key, String(value)]))}`)
      if (answer.status !== 200) throw new Error(`the list answered ${answer.status} ${answer.text}`)
      return PeoplePage.parse(answer.body)
    },
    async days({ userId }, orgId = s.A) {
      await app.deps.memberDays.settled()
      const [row] = await admin`select signed_in_on::text, signed_in_by, used_on::text, token_used_on::text from memberships where org_id = ${orgId} and user_id = ${userId}`
      return { ...(row as DaysOf) }
    },
    async since(orgId = s.A) {
      const [row] = await admin`select member_days_since::text as since from organizations where id = ${orgId}`
      return (row as { since: string | null }).since
    },
    later(ms = 11 * 60_000) { s.w.clock.now += ms },
    async invite(email, role = 'editor', who = s.c.members.A.owner) {
      s.w.clock.now += 1_000
      const answer = await app.call(who, 'POST', `/api/v1/orgs/${s.A}/invitations`, { email, role })
      if (answer.status !== 201) throw new Error(`the invitation answered ${answer.status} ${answer.text}`)
      return answer.body.invitation.id
    },
  }
}
