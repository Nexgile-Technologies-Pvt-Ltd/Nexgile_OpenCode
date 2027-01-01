/** Projects with agents, releases and Runtimes for the tests of the registry (LIB-1), on two organisations through platform-api. Every answer is parsed with its schema. */
import { createHash } from 'node:crypto'
import { expect } from 'bun:test'
import {
  StudioProject, StudioRegistryList, StudioRegistryNoted, StudioSaved, type StudioFileInput, type StudioRegistryItem, type StudioRegistryNote, type StudioRegistryOutside, type StudioRegistryOwn, type StudioRegistryRef,
} from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { forgetFacts } from '../../agents/facts.ts'
import { forgetAgents } from '../../agents/service.ts'

export const agent = (id: string, title: string, more: Record<string, unknown> = {}): StudioFileInput => ({
  path: `agents/${id}.yaml`,
  content: Object.entries({ id, title, role: 'You work here.', instructions: 'Do it.', model: 'main', mode: 'read', tools: [], ...more }).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join(''),
})
export const OUTSIDE = { name: 'Travel desk', platform: 'Another platform', address: 'https://agents.example.test/travel', purpose: 'Books trains.', does: 'acts', sees: 'Names and dates of a trip.', contractUntil: '2027-12-31' }

export const nameOf = (item: StudioRegistryItem): string => (item.kind === 'own' ? (item.agent.title ?? item.agent.id) : item.outside.name)
export const names = ({ items }: StudioRegistryList): string[] => items.map(nameOf)
export const refOf = (item: StudioRegistryItem): StudioRegistryRef =>
  item.kind === 'own' ? { projectId: item.agent.project.id, agent: item.agent.id, revision: item.revision } : { outsideId: item.outside.id, revision: item.revision }

export interface Area {
  id: string
  isTest?: boolean
  active: Array<{ digest: string; package: string; version?: string }>
}
export interface Told {
  area?: string
  package: string
  agent: string
  runs?: number
  failed?: number
  costUsd?: string
  daysAgo?: number
}

export interface RegistryWorld {
  w: OrgsWorld
  c: TwoOrgContext
  A: string
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
  /** A call under `/studio/registry` of organisation A. */
  call(who: Person, method: string, path?: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  project(title: string, files: StudioFileInput[], who?: Person): Promise<string>
  save(id: string, base: number, body: object): Promise<StudioSaved>
  list(query?: Record<string, string | number | readonly string[]>, who?: Person): Promise<StudioRegistryList>
  one(name: string): Promise<StudioRegistryItem>
  own(name: string): Promise<StudioRegistryOwn>
  outside(name: string): Promise<StudioRegistryOutside>
  /** Notes something about the agents with these names, as they are now. */
  note(named: string[], what: Omit<StudioRegistryNote, 'agents'>, who?: Person): Promise<StudioRegistryNoted>
  folder(name: string): Promise<string>
  release(projectId: string, version: string, more?: { of?: number; forTests?: boolean; state?: 'published' | 'taken_back'; package?: string }): Promise<{ digest: string; package: string; version: string }>
  runtime(name: string, areas: Area[], more?: { lastSeenAt?: Date }): Promise<string>
  tell(runtimeId: string, lines: Told[]): Promise<void>
  heard(runtimeId: string, one: { area?: string; package: string; agent: string; knownSince?: Date; lastUsedAt?: Date | null; answers?: boolean; askedAt?: Date; problem?: string; doors?: string[] }): Promise<void>
  /** Switches the flag of the registry, for everybody. */
  flag(on: boolean): Promise<void>
  /** Leaves both organisations without anything of Studio. */
  empty(): Promise<void>
  audits(action: string): Promise<Array<{ actor: string | null; details: Record<string, unknown> }>>
}

export async function registryWorld(tag: string): Promise<RegistryWorld> {
  const w = await orgsWorld()
  const c = await twoOrgs(w, tag)
  const [A, { owner, admin, editor, viewer }] = [c.orgA.id, c.members.A]
  const key = 'studio.gaps.lib'
  const r: RegistryWorld = {
    w, c, A, owner, admin, editor, viewer,
    call: (who, method, path = '', body, headers) => w.call(who, method, `/api/v1/orgs/${A}/studio/registry${path}`, body, headers),
    async project(title, files, who = editor) {
      const made = await w.call(who, 'POST', `/api/v1/orgs/${A}/studio/projects`, { title, files })
      expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
      return StudioProject.parse(made.body).id
    },
    save: async (id, base, body) => StudioSaved.parse((await w.call(editor, 'POST', `/api/v1/orgs/${A}/studio/projects/${id}/versions`, { base, files: [], ...body })).body),
    async list(query = {}, who = viewer) {
      const answer = await r.call(who, 'GET', `?${new URLSearchParams(Object.entries(query).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((one): [string, string] => [name, String(one)])))}`)
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
      return StudioRegistryList.parse(answer.body)
    },
    async one(name) {
      const found = (await r.list({ search: name })).items.find((item) => nameOf(item) === name)
      if (!found) throw new Error(`there is no agent "${name}"`)
      return found
    },
    own: async (name) => (await r.one(name)) as StudioRegistryOwn,
    outside: async (name) => (await r.one(name)) as StudioRegistryOutside,
    async note(named, what, who = editor) {
      const agents = await Promise.all(named.map(async (name) => refOf(await r.one(name))))
      const answer = await r.call(who, 'POST', '/notes', { agents, ...what })
      expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
      return StudioRegistryNoted.parse(answer.body)
    },
    async folder(name) {
      const made = await r.call(editor, 'POST', '/folders', { name })
      expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
      return made.body.id as string
    },
    async release(projectId, version, { of = 1, forTests = false, state = 'published', package: named = `package-${projectId}` } = {}) {
      const [id, signing, report] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const digest = createHash('sha256').update(id).digest('hex')
      const at = new Date((w.clock.now += 1_000))
      await w.t.admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at, replaced_at) values (${signing}, ${A}, 'Key', 'a public key', ${digest}, now(), now())`
      await w.t.admin`insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_at) values (${report}, ${A}, ${projectId}, ${digest}, 'file', '{}', now())`
      await w.t.admin`
        insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, report_id, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words, statement, signed_with,
          published_at, file_digest, file_bytes, taken_back_at, taken_back_words)
        values (${id}, ${A}, ${projectId}, ${of}, ${named}, ${version}, ${digest}, ${forTests}, ${state}, ${report}, now(), 'Please', ${admin.userId}, now(), 'Yes', '{}'::bytea, ${signing},
          ${at}, ${digest}, 16, ${state === 'taken_back' ? at : null}, ${state === 'taken_back' ? 'Wrong' : null})`
      return { digest, package: named, version }
    },
    async runtime(name, areas, { lastSeenAt = new Date(w.clock.now) } = {}) {
      const id = Bun.randomUUIDv7()
      const said = {
        takes: [], health: { ready: true, parts: [], troubles: [] }, releases: null,
        areas: areas.map(({ id: area, isTest = false, active }) => ({ id: area, isTest, open: 0, active: active.map(({ version = '1.0.0', ...one }) => ({ version, ...one })) })),
      }
      await w.t.admin`
        insert into studio_runtimes (id, org_id, name, said, public_key, paired_at, last_seen_at, version, link)
        values (${id}, ${A}, ${name}, ${JSON.stringify(said)}::text::jsonb, ${createHash('sha256').update(id).digest('base64url')}, ${lastSeenAt}, ${lastSeenAt}, '1.0.0', 1)`
      return id
    },
    async tell(runtimeId, lines) {
      for (const { area = 'finance', package: named, agent: id, runs = 1, failed = 0, costUsd = '0', daysAgo = 0 } of lines) {
        const day = new Date(w.clock.now - daysAgo * 86_400_000).toISOString().slice(0, 10)
        await w.t.admin`
          insert into studio_runtime_agent_numbers (org_id, runtime_id, day, area, package, agent, runs, failed, cost_usd, told_at)
          values (${A}, ${runtimeId}, ${day}::date, ${area}, ${named}, ${id}, ${runs}, ${failed}, ${costUsd}::numeric, now())`
      }
    },
    async heard(runtimeId, { area = 'finance', package: named, agent: id, knownSince = new Date(w.clock.now), lastUsedAt = null, answers, askedAt = new Date(w.clock.now), problem, doors }) {
      const asked = answers === undefined ? null : askedAt
      await w.t.admin`
        insert into studio_runtime_agents (org_id, runtime_id, area, package, agent, known_since, last_used_at, asked_at, answers, took_ms, since, problem, told_at, doors)
        values (${A}, ${runtimeId}, ${area}, ${named}, ${id}, ${knownSince}, ${lastUsedAt}, ${asked}, ${answers ?? null}, ${asked ? 120 : null}, ${asked}, ${problem ?? null}, now(),
          case when ${doors ? 1 : 0} = 1 then array(select jsonb_array_elements_text(${JSON.stringify(doors ?? [])}::text::jsonb)) end)`
    },
    async flag(on) {
      await w.t.admin`delete from feature_flags where key = ${key}`
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
      await w.deps.flags.refresh()
    },
    async empty() {
      w.clock.now += 61_000
      for (const org of [A, c.orgB.id]) {
        await w.t.admin`delete from studio_runtimes where org_id = ${org}`
        await w.t.admin`delete from studio_releases where org_id = ${org}`
        await w.t.admin`delete from studio_projects where org_id = ${org}`
        await w.t.admin`delete from studio_registry_outside where org_id = ${org}`
        await w.t.admin`delete from studio_registry_folders where org_id = ${org}`
        await w.t.admin`delete from studio_registry_fields where org_id = ${org}`
        await w.t.admin`delete from studio_registry_views where org_id = ${org}`
        await w.t.admin`delete from studio_release_settings where org_id = ${org}`
      }
      forgetAgents()
      forgetFacts()
    },
    audits: async (action) => (await w.t.admin`select actor_id as actor, details from audit_events where action = ${action} order by seq, occurred_at, id`) as Array<{ actor: string | null; details: Record<string, unknown> }>,
  }
  await r.flag(true)
  return r
}
