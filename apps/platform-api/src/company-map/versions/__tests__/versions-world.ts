/** The company map of two organisations with its versions, for the tests of CMP-7. */
import { expect } from 'bun:test'
import {
  CompanyMapBackConflict, CompanyMapEntry, CompanyMapUses, CompanyMapVersionChanges, CompanyMapVersions, CompanyMapWentBack, type CompanyMapBack, type CompanyMapRefusal,
} from '@nexgile/platform-client'
import { countingEntries } from '../../counting.ts'
import { standingIn } from '../../../authz/own-roles.ts'
import { companyWorld, type CompanyWorld } from '../../__tests__/company-world.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { createProject as createStudioProject } from '../../../studio/projects/service.ts'
import { studioEnv } from '../../../studio/env.ts'
import type { UsingPart } from '../places.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'

export interface VersionsWorld extends CompanyWorld {
  versions(query?: string, who?: Person): Promise<CompanyMapVersions>
  changes(query?: string, who?: Person): Promise<CompanyMapVersionChanges>
  entryThen(entry: string, at: string, who?: Person): Promise<CompanyMapEntry>
  uses(entries: string, who?: Person): Promise<CompanyMapUses>
  sendBack(body: CompanyMapBack, who?: Person): ReturnType<CompanyWorld['w']['call']>
  back(body: CompanyMapBack, who?: Person): Promise<CompanyMapWentBack>
  /** That nothing goes back, and why. */
  notBack(answer: ReturnType<CompanyWorld['w']['call']>): Promise<CompanyMapBackConflict & { reason: CompanyMapRefusal }>
  /** A place of each part of the product that can use an entry, and its id. `by`: whose it is. */
  place(part: UsingPart, title: string, options?: { by?: Person; connection?: string; private?: boolean }): Promise<string>
  /** When the version that counts now was made, as the owner sees it. */
  now(): Promise<string>
  /** Changes an approved entry, and approves the change. */
  alter(entry: string, content: Record<string, unknown>, options?: { by?: Person; approver?: Person; note?: string }): Promise<string>
  /** What every answer rests on: what counts, with its digest, in the order of the names. */
  counting(who?: Person): Promise<string[]>
}

let count = 0
/** How a kept answer is drawn. */
export const LOOK = { question: 'How many?', unit: null, period: null, dataUntil: null, why: null, valueColumn: 'n', labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: null }

/** Makes the places that can use an entry. */
export function placesIn(m: CompanyWorld): VersionsWorld['place'] {
  const [org, sql] = [m.c.orgA.id, m.w.t.admin]
  const project = async (by: Person, visibility: string) => {
    const id = Bun.randomUUIDv7()
    await sql.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${id}, ${org}, ${`MAP${++count}`}, ${`Project ${count}`}, ${visibility}, ${by.userId})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${org}, ${id}, ${by.userId}, 'owner')`
    })
    return id
  }
  const page = async (title: string, by: Person, connection: string) => {
    const id = Bun.randomUUIDv7()
    await sql`
      insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
      select ${org}, ${id}, c.id, ${title}, 'select 1', ${JSON.stringify(LOOK)}::text::jsonb, 'again', '{}'::jsonb, ${'0'.repeat(64)}, now(), ${by.userId}, now(), now() from data_connections c where c.org_id = ${org} and replace(lower(c.name), ' ', '-') = ${connection}`
    return id
  }
  const places: Record<string, (title: string, by: Person, o: { connection: string; visibility: string }) => Promise<string>> = {
    studio: async (title, by, { visibility }) => {
      const act = { userId: by.userId, audit: { type: 'user' as const, id: by.userId }, meta: { requestId: 'test', ip: null, userAgent: null } }
      const { id } = await m.w.t.db.withOrg(org, (tx) => createStudioProject(studioEnv(m.w.deps), tx, act, { title, description: '', files: [{ path: 'agents/a.yaml', content: 'id: a\n' }], message: '' }), { userId: by.userId })
      // only whoever is named there sees it
      if (visibility === 'private') await sql`update studio_projects set access = 'people' where id = ${id}`
      return id
    },
    answer: (title, by, { connection }) => page(title, by, connection),
    async schedule(title, by, { connection }) {
      const id = Bun.randomUUIDv7()
      await sql`insert into data_schedules (org_id, id, page_id, person_id, days, minute, time_zone, goes_to, when_away, next_at, created_at, updated_at) values (${org}, ${id}, ${await page(title, by, connection)}, ${by.userId}, ${'{1}'}::smallint[], 480, 'UTC', 'me', 'later', now() + interval '1 day', now(), now())`
      return id
    },
    async automation(title, by, { visibility }) {
      const id = Bun.randomUUIDv7()
      await sql`
        insert into automations (id, org_id, project_id, name, enabled, run_as_user_id, run_as_accepted_at, trigger, triggers, action, restrictions, accepted_restrictions)
        values (${id}, ${org}, ${await project(by, visibility)}, ${title}, true, ${by.userId}, now(), ${{ type: 'schedule', cron: '0 8 * * 1', timeZone: 'UTC' }}::jsonb, ${[{ type: 'schedule', cron: '0 8 * * 1', timeZone: 'UTC' }]}::jsonb, ${{ type: 'agent_job', prompt: 'x' }}::jsonb, '{}'::jsonb, '{}'::jsonb)`
      return id
    },
    async term(title, by, { visibility }) {
      const id = Bun.randomUUIDv7()
      await sql`insert into spec_terms (id, org_id, project_id, term, term_key, language, meaning, state, source, created_by) values (${id}, ${org}, ${visibility === 'private' ? await project(by, visibility) : null}, ${title}, ${title.toLowerCase()}, 'en', 'What it means', 'agreed', 'person', ${by.userId})`
      return id
    },
    async document(title, by, { visibility }) {
      const id = Bun.randomUUIDv7()
      await sql`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${id}, ${org}, ${await project(by, visibility)}, ${title}, 'note', 'ready', ${by.userId})`
      return id
    },
    async program(title, by) {
      const at = new Date(m.w.clock.now)
      const { row } = await m.inA((tx) => insertToken(tx, { kind: 'personal', userId: by.userId, name: title, scopes: ['company_map:read'], serviceRole: null, createdBy: by.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) })) as unknown as { row: { id: string } }
      return row.id
    },
  }
  return (part, title, { by = m.owner, connection = 'crm', private: isPrivate = false } = {}) => places[part]!(title, by, { connection, visibility: isPrivate ? 'private' : 'organisation' })
}

export async function versionsWorld(tag: string): Promise<VersionsWorld> {
  const m = await companyWorld(tag)
  const read = async (path: string, who: Person): Promise<unknown> => {
    const answer = await m.w.call(who, 'GET', m.url(path))
    expect([path, answer.status, answer.text.slice(0, 400)]).toEqual([path, 200, expect.any(String)])
    return answer.body
  }
  const world: VersionsWorld = {
    ...m,
    versions: async (query = '', who = m.owner) => CompanyMapVersions.parse(await read(`/versions${query}`, who)),
    changes: async (query = '', who = m.owner) => CompanyMapVersionChanges.parse(await read(`/versions/changes${query}`, who)),
    entryThen: async (entry, at, who = m.owner) => CompanyMapEntry.parse(await read(`/versions/entry?entry=${entry}&at=${at}`, who)),
    uses: async (entries, who = m.owner) => CompanyMapUses.parse(await read(`/uses?entries=${entries}`, who)),
    sendBack: (body, who = m.owner) => m.w.call(who, 'POST', m.url('/versions/back'), body),
    async back(body, who) {
      const answer = await world.sendBack(body, who)
      expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
      return CompanyMapWentBack.parse(answer.body)
    },
    async notBack(call) {
      const answer = await call
      expect([answer.status, answer.body.error?.code, answer.text.slice(0, 400)]).toEqual([409, 'conflict', expect.any(String)])
      return CompanyMapBackConflict.parse(answer.body.error.details)
    },
    place: placesIn(m),
    now: async () => (await world.versions('?limit=1')).versions[0]!.version.at,
    async alter(entry, content, { by = m.editor, approver = m.admin, note = '' } = {}) {
      const now = await m.entry(entry)
      const changed = await m.w.call(by, 'PUT', m.url(`/entries/${entry}`), { revision: now.revision, content: { ...now.content, ...content } })
      expect([changed.status, changed.text.slice(0, 400)]).toEqual([200, expect.any(String)])
      const { digest: seen, revision } = await m.entry(entry)
      return (await m.decide(entry, { decision: 'approve', seen, revision, note }, approver)).version!.at
    },
    counting: async (who = m.owner) => {
      const { entries } = await m.inA(async (tx) => countingEntries(tx, { userId: who.userId, standing: (await standingIn(tx, who.userId))!, isPerson: true }, { now: m.w.clock.now }))
      return entries.map(({ kind, id, digest }) => `${kind}/${id} ${digest}`).sort()
    },
  }
  return world
}
