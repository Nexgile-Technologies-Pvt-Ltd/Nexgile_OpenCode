/** Two organisations, people at Nexgile who check, and projects that go from one to the other (LIB-4). Every answer is parsed with its schema. */
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import {
  type GivenCheckList, GivenForChecker, GivenForCheckers, GivenToRead, StudioGivenList, StudioGivenOne, StudioGiving, StudioGivingProject, type StudioGivingSend, StudioPackage, StudioProject, StudioProjectOrigin, StudioSaved, StudioStoreEntry,
  type StudioFileInput,
} from '@nexgile/platform-client'
import { type Answer, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { GIVEN_ENDED_JOB, registerStudioGivenJobs } from '../jobs.ts'

const decoder = new TextDecoder()
export const ABOUT = { title: 'Late delivery', description: 'Answers customers whose parcel is late.', area: 'customer-service' as const }
export const SEND = { industry: 'shop', licence: 'MIT', confirmed: true } as const
export const RULES = 'documents/rules.md'

/** The files of a ready project, with some of them changed. A file that is not there begins empty. */
export async function filesWith(change: Record<string, (text: string) => string> = {}, of: Parameters<typeof filesOfReady>[0] = 'leave-request'): Promise<StudioFileInput[]> {
  const files = [...(await filesOfReady(of))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
  for (const path of Object.keys(change)) if (!files.some((file) => file.path === path)) files.push({ path, content: '' })
  return files.map((file) => ({ ...file, content: (change[file.path] ?? ((text) => text))(file.content) }))
}
export const document = (words: string) => () => `---\nid: rules\ntitle: Rules\n---\n\n${words}\n`

export interface GivenWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  B: string
  /** Two people of Nexgile who belong to no organisation. */
  checker: Person
  second: Person
  studio(orgId?: string): string
  project(files: StudioFileInput[], who?: Person): Promise<string>
  save(projectId: string, base: number, files: StudioFileInput[]): Promise<number>
  /** A project of A in A's own store, approved there. */
  inStore(files: StudioFileInput[], more?: object): Promise<{ entry: StudioStoreEntry; projectId: string }>
  /** Its next version, approved in A's own store. */
  nextInStore(at: { entry: StudioStoreEntry; projectId: string }, files: StudioFileInput[], more?: object): Promise<number>
  allow(allowed?: boolean, who?: Person): Promise<Answer>
  send(body: Partial<StudioGivingSend> & { entryId: string }, who?: Person): Promise<Answer>
  sent(body: Partial<StudioGivingSend> & { entryId: string }, who?: Person): Promise<StudioGivingProject>
  decide(givenId: string, number: number, body?: object, who?: Person): Promise<Answer>
  /** A project that everybody sees. */
  given(change?: Record<string, (text: string) => string>, about?: object): Promise<{ id: string; entry: StudioStoreEntry; projectId: string }>
  giving(who?: Person): Promise<StudioGiving>
  takeBack(givenId: string, body?: object, who?: Person): Promise<Answer>
  /** What somebody of B sees. */
  list(query?: string, who?: Person, orgId?: string): Promise<StudioGivenList>
  one(givenId: string, who?: Person, orgId?: string): Promise<StudioGivenOne>
  checks(list?: GivenCheckList, who?: Person): Promise<GivenForCheckers>
  read(givenId: string, number: number, who?: Person): Promise<GivenToRead>
  use(givenId: string, number: number, who?: Person, orgId?: string, title?: string): Promise<Answer>
  used(givenId: string, number: number, who?: Person, orgId?: string, title?: string): Promise<string>
  originOf(projectId: string, who?: Person, orgId?: string): Promise<StudioProjectOrigin['origin']>
  textsOf(projectId: string, version: number, who?: Person, orgId?: string): Promise<Map<string, string>>
  /** Runs the jobs that tell the people who have a copy. Answers how many there were. */
  tell(): Promise<number>
  audits(givenId: string): Promise<string[]>
  notices(type: string): Promise<Array<{ userId: string; payload: Record<string, unknown> }>>
  emails(type: string): Promise<Array<{ to: string; data: Record<string, unknown> }>>
  switched(key: string, isOn: boolean): Promise<void>
  clear(): Promise<void>
  close(): Promise<void>
}

export const errorOf = (answer: Answer) => (answer.body as { error: { code: string; message: string; details?: Record<string, unknown> } }).error
export const reasonOf = (answer: Answer) => [answer.status, errorOf(answer).details?.reason ?? errorOf(answer).details?.limit ?? errorOf(answer).code]

export async function givenWorld(tag: string): Promise<GivenWorld> {
  const names = [uniqueEmail(`check-one-${tag}`, 'nexgile.test'), uniqueEmail(`check-two-${tag}`, 'nexgile.test')] as const
  const w = await orgsWorld({ config: { givenCheckers: names } })
  const c = await twoOrgs(w, tag)
  const [checker, second] = [await w.signIn(names[0]), await w.signIn(names[1])]
  const [A, B] = [c.orgA.id, c.orgB.id]
  const { owner, admin, editor } = c.members.A
  const studio = (orgId = A) => `/api/v1/orgs/${orgId}/studio`
  const ok = async (who: Person, method: string, path: string, body?: unknown): Promise<unknown> => {
    const answer = await w.call(who, method, path, body)
    if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text.slice(0, 800)}`)
    return answer.body
  }
  const registry = new JobRegistry()
  registerStudioGivenJobs(registry, () => ({ notifier: w.deps.notifier, now: () => w.clock.now }))

  const s: GivenWorld = {
    w, c, A, B, checker, second, studio,
    project: async (files, who = editor) => StudioProject.parse(await ok(who, 'POST', `${studio()}/projects`, { title: 'Late', files })).id,
    save: async (projectId, base, files) => StudioSaved.parse(await ok(editor, 'POST', `${studio()}/projects/${projectId}/versions`, { base, files })).version.version,
    async inStore(files, more = {}) {
      const projectId = await s.project(files)
      const entry = StudioStoreEntry.parse(await ok(editor, 'POST', `${studio()}/store`, { ...ABOUT, projectId, version: 1, ...more }))
      return { projectId, entry: StudioStoreEntry.parse(await ok(admin, 'POST', `${studio()}/store/${entry.id}/versions/1/decide`, { decision: 'approve' })) }
    },
    async nextInStore({ entry, projectId }, files, more = {}) {
      const [{ version }] = (await w.t.admin`select max(version)::int as version from studio_versions where project_id = ${projectId}`) as [{ version: number }]
      const next = await s.save(projectId, version, files)
      const { open } = StudioStoreEntry.parse(await ok(editor, 'POST', `${studio()}/store`, { ...ABOUT, projectId, version: next, entryId: entry.id, ...more }))
      await ok(admin, 'POST', `${studio()}/store/${entry.id}/versions/${open!.number}/decide`, { decision: 'approve' })
      return open!.number
    },
    allow: (allowed = true, who = owner) => w.call(who, 'PUT', `${studio()}/giving`, { allowed }),
    send: (body, who = admin) => w.call(who, 'POST', `${studio()}/giving`, { ...SEND, number: 1, ...body }),
    async sent(body, who) {
      const answer = await s.send(body, who)
      if (answer.status !== 201) throw new Error(`not sent: ${answer.status} ${answer.text.slice(0, 1500)}`)
      return StudioGivingProject.parse(answer.body)
    },
    decide: (givenId, number, body = { decision: 'approve' }, who = checker) => w.call(who, 'POST', `/api/v1/me/given/${givenId}/versions/${number}/decide`, body),
    async given(change = {}, about = {}) {
      await s.allow()
      const made = await s.inStore(await filesWith(change), about)
      const { id } = await s.sent({ entryId: made.entry.id })
      GivenForChecker.parse((await s.decide(id, 1)).body)
      return { id, ...made }
    },
    giving: async (who = admin) => StudioGiving.parse(await ok(who, 'GET', `${studio()}/giving`)),
    takeBack: (givenId, body = {}, who = admin) => w.call(who, 'POST', `${studio()}/giving/${givenId}/take-back`, body),
    list: async (query = '', who = c.members.B.viewer, orgId = B) => StudioGivenList.parse(await ok(who, 'GET', `${studio(orgId)}/given${query}`)),
    one: async (givenId, who = c.members.B.viewer, orgId = B) => StudioGivenOne.parse(await ok(who, 'GET', `${studio(orgId)}/given/${givenId}`)),
    checks: async (list = 'waiting', who = checker) => GivenForCheckers.parse(await ok(who, 'GET', `/api/v1/me/given?list=${list}`)),
    read: async (givenId, number, who = checker) => GivenToRead.parse(await ok(who, 'GET', `/api/v1/me/given/${givenId}/versions/${number}`)),
    use: (givenId, number, who = c.members.B.editor, orgId = B, title = 'Our late parcels') => w.call(who, 'POST', `${studio(orgId)}/store/use`, { from: { givenId, number }, title }),
    async used(...args) {
      const answer = await s.use(...args)
      if (answer.status !== 201) throw new Error(`not used: ${answer.status} ${answer.text.slice(0, 800)}`)
      return StudioProject.parse(answer.body).id
    },
    originOf: async (projectId, who = c.members.B.viewer, orgId = B) => StudioProjectOrigin.parse(await ok(who, 'GET', `${studio(orgId)}/projects/${projectId}/store`)).origin,
    textsOf: async (projectId, version, who = c.members.B.viewer, orgId = B) =>
      new Map(StudioPackage.parse(await ok(who, 'GET', `${studio(orgId)}/projects/${projectId}/versions/${version}/package`)).files.map(({ path, content }) => [path, content])),
    async tell() {
      const jobs = (await w.t.admin`delete from jobs where kind = ${GIVEN_ENDED_JOB} returning payload`) as Array<{ payload: unknown }>
      const { handler } = registry.get(GIVEN_ENDED_JOB)!
      for (const { payload } of jobs) await handler(payload as never, { db: w.t.db, log: createCapturingLogger().logger, signal: new AbortController().signal } as unknown as JobContext)
      return jobs.length
    },
    audits: async (givenId) => ((await w.t.admin`select action from audit_events where target_id = ${givenId} order by occurred_at, id`) as Array<{ action: string }>).map(({ action }) => action),
    notices: async (type) => [...(await w.t.admin`select user_id::text as "userId", payload from notifications where type = ${type} order by created_at, id`)] as never,
    emails: async (type) => [...(await w.t.admin`select to_address as "to", data from email_outbox where template = ${type} order by created_at, id`)] as never,
    async switched(key, isOn) {
      await w.t.admin`delete from feature_flags where key = ${key}`
      if (!isOn) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: false }}::jsonb, now(), 'test')`
      await w.deps.flags.refresh()
    },
    async clear() {
      w.clock.now += 61_000
      const { admin: sql } = w.t
      for (const table of ['studio_giving', 'studio_given_projects', 'studio_given_reports', 'studio_projects', 'studio_store_entries', 'notifications', 'email_outbox']) await sql`delete from ${sql(table)}`
      await sql`delete from jobs where kind = ${GIVEN_ENDED_JOB}`
    },
    close: () => w.close(),
  }
  return s
}
