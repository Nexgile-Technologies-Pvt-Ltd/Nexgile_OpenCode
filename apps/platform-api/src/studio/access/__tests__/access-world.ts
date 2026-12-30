/** Projects of Studio that only some people see, for the tests of ORG-1: two organisations, and what each test says and reads about a project. */
import { StudioProject, StudioProjectAccess, type StudioFileInput, type StudioProjectRight } from '@nexgile/platform-client'
import { trialsConfig } from '../../hosted/__tests__/trials-world.ts'
import { hostedConfig } from '../../hosted/real/__tests__/hosted-world.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

export const FILE: StudioFileInput = { path: 'workflows/pay.yaml', content: '# How a bill is paid\nid: pay\ntitle: Pay\nlimit: 100\n' }

export interface AccessWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  B: string
  /** A route of Studio in organisation A. */
  call(who: Person | null, method: string, rest: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  /** The same, for an answer that has to be a success. */
  ok(who: Person, method: string, rest: string, body?: unknown): Promise<any>
  member(name: string, role: 'owner' | 'admin' | 'editor' | 'viewer'): Promise<Person>
  project(title: string, who?: Person, body?: Record<string, unknown>): Promise<string>
  /** Shuts the project: only its maker, and these, see it from then on. */
  shut(id: string, people?: ReadonlyArray<readonly [Person, StudioProjectRight]>): Promise<void>
  access(id: string, who?: Person): Promise<StudioProjectAccess>
  group(name: string, people: readonly Person[]): Promise<string>
  /** A group of the company's directory, as a sync would have written it. */
  directoryGroup(name: string, people: readonly Person[]): Promise<{ id: string; personIds: string[] }>
  close(): Promise<void>
}

export async function accessWorld(tag: string): Promise<AccessWorld> {
  const w = await orgsWorld({ config: { trials: trialsConfig(), hosted: hostedConfig(), givenCheckers: ['check@nexgile.test'] } })
  const c = await twoOrgs(w, tag)
  const [A, B] = [c.orgA.id, c.orgB.id]
  const { editor, admin } = c.members.A
  const call: AccessWorld['call'] = (who, method, rest, body, headers) => w.call(who, method, `/api/v1/orgs/${A}/studio${rest}`, body, headers)
  const ok: AccessWorld['ok'] = async (who, method, rest, body) => {
    const answer = await call(who, method, rest, body)
    if (answer.status >= 300) throw new Error(`${method} ${rest} answered ${answer.status} ${answer.text.slice(0, 500)}`)
    return answer.body
  }
  const access: AccessWorld['access'] = async (id, who = editor) => StudioProjectAccess.parse(await ok(who, 'GET', `/projects/${id}/access`))
  return {
    w, c, A, B, call, ok, access,
    async member(name, role) {
      const person = await w.signIn(uniqueEmail(name, 'a.test'))
      await addMember(w, A, person, role)
      return person
    },
    project: async (title, who = editor, body = {}) => StudioProject.parse(await ok(who, 'POST', '/projects', { title, files: [FILE], ...body })).id,
    async shut(id, people = []) {
      const { access: was } = await access(id)
      if (was === 'everyone') await ok(editor, 'PUT', `/projects/${id}/access`, { access: 'people', was })
      for (const [person, may] of people) await ok(editor, 'POST', `/projects/${id}/access/people`, { kind: 'person', id: person.userId, may })
    },
    async group(name, people) {
      const { group } = await ok(admin, 'POST', '/groups', { name })
      for (const { userId } of people) await ok(admin, 'PUT', `/groups/${group.id}/people/${userId}`)
      return group.id
    },
    async directoryGroup(name, people) {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into org_directory_groups (id, org_id, external_id, display_name) values (${id}, ${A}, ${id}, ${name})`
      const personIds: string[] = []
      for (const { userId, email } of people) {
        const personId = Bun.randomUUIDv7()
        personIds.push(personId)
        await w.t.admin`insert into org_directory_people (id, org_id, external_id, user_name, email, active, user_id) values (${personId}, ${A}, ${personId}, ${email}, ${email}, true, ${userId})`
        await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${A}, ${id}, ${personId})`
      }
      return { id, personIds }
    },
    close: () => w.close(),
  }
}
