/** A company map and projects of Studio that take from it and give to it, for the tests of CMP-5: two databases, one of which only some people may ask, and short ways to the routes. */
import { expect } from 'bun:test'
import { parse } from 'yaml'
import {
  CompanyMapUses, StudioGiveEffect, StudioGiven, StudioMapEntriesPage, StudioMapProjects, StudioPackage, StudioProject, StudioProjectCompanyMap, StudioSaved, StudioTakeEffect, type CompanyMapEntry, type StudioFileInput,
  type StudioMapGive, type StudioMapTake, type StudioSharedKey, type StudioTakeEffectBody,
} from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, from, keyOf, type CompanyWorld } from '../../../company-map/__tests__/company-world.ts'
import { example } from '../../ontology/__tests__/map-world.ts'

/** A package without anything of the map. */
export const SMALL: StudioFileInput[] = example('smallest')
export const key = (name: string) => keyOf(name) as StudioSharedKey
type Names = readonly string[]

export interface CopiesWorld {
  m: CompanyWorld
  /** An editor beside the one of the organisation, who may ask the CRM only. */
  other: Person
  call(who: Person, method: string, rest: string, body?: object, org?: string): Promise<Answer>
  ok(who: Person, method: string, rest: string, body?: object, status?: number): Promise<any>
  /** One that has to be refused: its status and its details. */
  refused(answer: Promise<Answer>, status: number, details?: object): Promise<void>
  project(files?: StudioFileInput[], who?: Person, title?: string): Promise<string>
  version(id: string): Promise<number>
  files(id: string): Promise<Map<string, string>>
  /** What the file of an entry says, or the file with this path. */
  file(id: string, name: string): Promise<any>
  save(id: string, files: StudioFileInput[], deleted?: string[], who?: Person): Promise<number>
  /** Replaces words in the file of an entry. */
  edit(id: string, name: string, ...edits: Array<[was: string, is: string]>): Promise<number>
  ofProject(id: string, who?: Person): Promise<StudioProjectCompanyMap>
  /** "number/turnover same", with "changed" behind it. */
  states(id: string, who?: Person): Promise<string[]>
  entries(id: string, query?: string, who?: Person): Promise<StudioMapEntriesPage>
  effect(id: string, names: Names, body?: Partial<StudioTakeEffectBody>, who?: Person): Promise<StudioTakeEffect>
  takeCall(id: string, names: Names, body?: Partial<StudioMapTake>, who?: Person): Promise<Answer>
  /** As the page does it: looks first, and takes what it saw. */
  take(id: string, names: Names, body?: Partial<StudioMapTake>, who?: Person): Promise<StudioSaved>
  given(id: string, names: Names, body?: Partial<StudioMapGive>, who?: Person): Promise<StudioGiveEffect>
  giveCall(id: string, names: Names, body?: Partial<StudioMapGive>, who?: Person): Promise<Answer>
  give(id: string, names: Names, body?: Partial<StudioMapGive>, who?: Person): Promise<StudioGiven>
  projects(who?: Person): Promise<StudioMapProjects>
  uses(name: string, who?: Person): Promise<CompanyMapUses['uses']>
  /** Changes the text that counts, with an approval. */
  change(name: string, content: object): Promise<CompanyMapEntry>
  audits(action: string): Promise<Array<Record<string, any>>>
  /** Takes away every project, and every entry of the map. */
  empty(): Promise<void>
}

export const pathOf = (name: string): string => { const { kind, id } = keyOf(name); return `ontology/${{ object: 'objects', thing: 'things', link: 'links', number: 'numbers', word: 'words', match: 'matches' }[kind as 'word']}/${id}.yaml` }

export async function copiesWorld(tag: string): Promise<CopiesWorld> {
  const m = await companyWorld(tag)
  const { editor, admin } = m
  const org = m.c.orgA.id
  const other = await m.w.signIn(uniqueEmail(`${tag}-other`))
  await addMember(m.w, org, other, 'editor')
  await m.source('CRM')
  await m.source('ERP', [editor, m.owner])
  const t: CopiesWorld = {
    m, other,
    call: (who, method, rest, body, of = org) => m.w.call(who, method, `/api/v1/orgs/${of}/studio${rest}`, body),
    async ok(who, method, rest, body, status = 200) {
      const answer = await t.call(who, method, rest, body)
      expect([answer.status, answer.text.slice(0, 900)]).toEqual([status, expect.any(String)])
      return answer.body
    },
    async refused(call, status, details) {
      const answer = await call
      expect([answer.status, answer.text.slice(0, 900)]).toEqual([status, expect.any(String)])
      if (details) expect(answer.body.error.details).toMatchObject(details)
    },
    project: async (files = SMALL, who = editor, title = 'Sales desk') => StudioProject.parse(await t.ok(who, 'POST', '/projects', { title, files }, 201)).id,
    version: async (id) => StudioProject.parse(await t.ok(m.owner, 'GET', `/projects/${id}`)).version,
    files: async (id) => new Map(StudioPackage.parse(await t.ok(m.owner, 'GET', `/projects/${id}/versions/${await t.version(id)}/package`)).files.map(({ path, content }) => [path, content])),
    async file(id, name) {
      const content = (await t.files(id)).get(name.includes('.') ? name : pathOf(name))
      return content === undefined ? undefined : parse(content)
    },
    save: async (id, files, deleted = [], who = editor) => StudioSaved.parse(await t.ok(who, 'POST', `/projects/${id}/versions`, { base: await t.version(id), files, deleted })).version.version,
    async edit(id, name, ...edits) {
      const path = name.includes('.') ? name : pathOf(name)
      const content = edits.reduce((text, [was, is]) => { expect(text).toContain(was); return text.replace(was, is) }, (await t.files(id)).get(path)!)
      return t.save(id, [{ path, content }])
    },
    ofProject: async (id, who = editor) => StudioProjectCompanyMap.parse(await t.ok(who, 'GET', `/projects/${id}/company-map`)),
    states: async (id, who) => (await t.ofProject(id, who)).copies.map(({ kind, id: entry, state, changed }) => `${kind}/${entry} ${state}${changed ? ' changed' : ''}`).sort(),
    entries: async (id, query = '', who = editor) => StudioMapEntriesPage.parse(await t.ok(who, 'GET', `/projects/${id}/company-map/entries${query}`)),
    effect: async (id, names, body = {}, who = editor) => StudioTakeEffect.parse(await t.ok(who, 'POST', `/projects/${id}/company-map/effect`, { entries: names.map(key), ...body })),
    async takeCall(id, names, body = {}, who = editor) {
      const { connections, decisions, rowsFor, ...more } = body
      const how = { ...(connections && { connections }), ...(decisions && { decisions }), ...(rowsFor !== undefined && { rowsFor }) }
      const seen = await t.effect(id, names, how, who)
      return t.call(who, 'POST', `/projects/${id}/company-map/take`, { entries: seen.entries.map(({ kind, id: entry, at, inPart }) => ({ kind, id: entry, at, ...(inPart && { inPart }) })), base: seen.projectVersion, ...how, ...more })
    },
    async take(id, names, body, who) {
      const answer = await t.takeCall(id, names, body, who)
      expect([answer.status, answer.text.slice(0, 900)]).toEqual([200, expect.any(String)])
      return StudioSaved.parse(answer.body)
    },
    given: async (id, names, body = {}, who = editor) => StudioGiveEffect.parse(await t.ok(who, 'POST', `/projects/${id}/company-map/given`, { entries: names.map(key), ...body })),
    giveCall: async (id, names, body = {}, who = editor) => t.call(who, 'POST', `/projects/${id}/company-map/give`, { entries: names.map(key), base: await t.version(id), ...body }),
    async give(id, names, body, who) {
      const answer = await t.giveCall(id, names, body, who)
      expect([answer.status, answer.text.slice(0, 900)]).toEqual([200, expect.any(String)])
      return StudioGiven.parse(answer.body)
    },
    projects: async (who = editor) => StudioMapProjects.parse(await t.ok(who, 'GET', '/company-map/projects')),
    async uses(name, who = editor) {
      const answer = await m.w.call(who, 'GET', `${m.url('/uses')}?entries=${encodeURIComponent(name)}`)
      expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
      return CompanyMapUses.parse(answer.body).uses.filter(({ part }) => part === 'studio')
    },
    async change(name, content) {
      const { revision, content: now } = await m.entry(name, editor)
      await m.decide(name, { decision: 'change', revision, content: { ...now, ...content } } as never, editor)
      return (await m.approve(name, admin)).entry
    },
    audits: async (action) => (await m.w.t.admin`select details from audit_events where org_id = ${org} and action = ${action} order by id`).map((row: any) => row.details as Record<string, any>),
    async empty() {
      for (const table of ['studio_releases', 'studio_projects', 'company_maps', 'company_map_entries', 'company_map_texts', 'company_map_versions', 'company_map_decisions', 'company_map_uses']) await m.w.t.admin.unsafe(`delete from ${table} where org_id = '${org}'`)
    },
  }
  return t
}

/** An invoice in the ERP with the turnover over it, and the customers of the CRM: the four entries that most tests take. */
export async function fill(t: CopiesWorld): Promise<void> {
  const { m } = t
  const today = { valid: { from: '2026-01-01', until: null } }
  await m.addApproved('object/customer', { source: from('crm', 'sales.customer'), ...today })
  await m.addApproved('object/invoice', { source: from('erp', 'sales.invoice'), ...today })
  await m.addApproved('link/belongs-to', { source: from('erp'), ...today })
  await m.addApproved('number/turnover', { title: 'Turnover', also: ['sales'], source: from('erp'), ...today })
}
