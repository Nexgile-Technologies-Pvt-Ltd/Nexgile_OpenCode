/** Two organisations with a company map, sources that only some people may ask, and people with each of the rights, for the tests of the map (CMP-1). */
import { expect } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import {
  CompanyMapConflict, CompanyMapDecided, CompanyMapEntry, CompanyMapList, RIGHT_IDS, type CompanyMapDecide, type CompanyMapKind, type CompanyMapRefusal, type RightId,
} from '@nexgile/platform-client'
import { sourcesEnv } from '../sources/env.ts'
import { takeInWhatIsNew } from '../sources/jobs.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'

export const COMPANY_MAP_FLAG = 'cloud.company_map'
type Content = Record<string, unknown>

export interface CompanyWorld {
  w: OrgsWorld
  c: TwoOrgContext
  owner: Person
  admin: Person
  /** Writes, and may ask the sources that are open for them. */
  editor: Person
  /** A Viewer who may ask databases (`data.ask`), and nothing else. */
  viewer: Person
  url(rest?: string, orgId?: string): string
  /** A database of A, or of this organisation. `people`: only these may ask it. Entries name it by the key that is given back. */
  source(name: string, people?: readonly Person[], orgId?: string): Promise<string>
  /** Who may ask the source from now on. */
  openFor(key: string, people: readonly Person[] | 'everyone'): Promise<void>
  /** Gives somebody these rights with a role of their own. */
  give(who: Person, rights: readonly RightId[]): Promise<void>
  takeRights(who: Person): Promise<void>
  /** A new entry, `object/invoice`, with these words. */
  add(key: string, content?: Content, who?: Person): Promise<CompanyMapEntry>
  /** The same, approved by the admin. */
  addApproved(key: string, content?: Content, who?: Person): Promise<CompanyMapEntry>
  entry(key: string, who?: Person): Promise<CompanyMapEntry>
  list(query?: string, who?: Person): Promise<CompanyMapList>
  send(key: string, body: CompanyMapDecide, who?: Person): ReturnType<OrgsWorld['call']>
  decide(key: string, body: CompanyMapDecide, who?: Person): Promise<CompanyMapDecided>
  approve(key: string, who?: Person): Promise<CompanyMapDecided>
  /** A decision that has to be refused with 409, and why. */
  refused(answer: ReturnType<OrgsWorld['call']>): Promise<CompanyMapConflict & { reason: CompanyMapRefusal }>
  inA<T>(fn: (tx: OrgTx) => Promise<T>): Promise<T>
}

/** The least that an entry of each kind says to be complete. The entries that they name have to be there. */
export const WORDS: Record<CompanyMapKind, (id: string) => Content> = {
  object: (id) => ({
    title: `Object ${id}`, description: 'Made up for a test.', table: `sales.${id.replaceAll('-', '_')}`, key: ['number'],
    fields: { number: { type: 'string', title: 'Number' }, customer: { type: 'string', title: 'Customer' }, amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Amount', agents_may: ['show', 'add_up'] }, day: { type: 'string', format: 'date', title: 'Day', agents_may: ['show', 'group'] } },
  }),
  link: (id) => ({ title: `belongs to ${id}`, from: { object: 'invoice', fields: ['customer'] }, to: { object: 'customer', fields: ['number'] }, many: 'from' }),
  number: (id) => ({ title: `Number ${id}`, description: 'The sum of all invoices.', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'day' }),
  example: (id) => ({ title: `Question ${id}`, question: 'How many invoices are there?', query: 'SELECT count() FROM invoice' }),
  /** An action names the read `get-invoice`. */
  read: (id) => ({ title: `Read ${id}`, object: 'invoice', connection: 'crm', call: { method: 'GET', path: '/invoices' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { amount: { type: 'string', format: 'decimal', currency: 'EUR' } } } }),
  rule: (id) => ({
    title: `Rule ${id}`, description: 'Who may have a refund.', input: { type: 'object', properties: { paid: { type: 'boolean' } }, required: ['paid'] }, output: { type: 'object', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] },
    table: { fits: 'one', rows: [{ id: 'paid', when: { paid: true }, then: { allowed: true } }, { id: 'open', when: { paid: false }, then: { allowed: false } }] },
  }),
  action: (id) => ({
    title: `Action ${id}`, object: 'invoice', connection: 'crm', call: { method: 'POST', path: '/refunds' }, input: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] },
    output: { type: 'object', properties: { refundId: { type: 'string' } }, required: ['refundId'] }, effect: 'final', undo: null, key: ['${run.caseId}', '${input.invoiceId}'], key_sent_as: { header: 'Idempotency-Key' },
    check: { read: 'get-invoice', expect: "${output.amount} != ''" }, limit: { max: 'none', reason: 'Somebody approves each one.' }, approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' },
  }),
  thing: (id) => ({ title: `Thing ${id}`, description: 'One and the same in several systems.', in: { crm: { object: 'customer', key: 'number' } }, leading: 'crm' }),
  word: (id) => ({ title: `Word ${id}`, description: 'What people say for it.', stands_for: { thing: 'customer' } }),
  /** Both objects have to say in which database they lie, and that lists may be joined by the name. */
  match: (id) => ({ title: `Match ${id}`, from: { object: 'client' }, to: { object: 'customer' }, compare: [{ as: 'name', from: ['name'], to: ['name'] }] }),
}
export const keyOf = (key: string): { kind: CompanyMapKind; id: string } => ({ kind: key.split('/')[0] as CompanyMapKind, id: key.slice(key.indexOf('/') + 1) })
export const from = (source: string, place?: string): Content => ({ kind: 'database', ref: source, ...(place && { place }) })

let count = 0
export async function companyWorld(tag: string, options: Parameters<typeof orgsWorld>[0] = {}): Promise<CompanyWorld> {
  const w = await orgsWorld(options)
  for (const flag of [COMPANY_MAP_FLAG, 'cloud.own_roles']) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag}, ${{ enabled: true, percent: 100 }}, now(), 'test')`
  await w.deps.flags.refresh()
  const c = await twoOrgs(w, tag)
  const { owner, admin, editor, viewer } = c.members.A
  const url = (rest = '', orgId = c.orgA.id) => `/api/v1/orgs/${orgId}/company-map${rest}`
  const ok = async (call: ReturnType<OrgsWorld['call']>, status = 200) => {
    const answer = await call
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body as unknown
  }
  const sql = w.t.admin
  const world: CompanyWorld = {
    w, c, owner, admin, editor, viewer, url,
    async source(name, people, orgId = c.orgA.id) {
      const id = Bun.randomUUIDv7()
      await sql`
        insert into data_connections (org_id, id, name, system, way, settings, secret_encrypted, secret_set_at, max_seconds, max_rows, max_bytes, person_day_bytes, audience, created_at, updated_at)
        values (${orgId}, ${id}, ${name}, 'postgresql', 'password', '{"host": "db.example.test"}'::text::jsonb, ${crypto.getRandomValues(new Uint8Array(48))}, now(), 60, 1000, 1000000000, 1000000000, 'everyone', now(), now())`
      const key = name.toLowerCase().replaceAll(' ', '-')
      await takeInWhatIsNew(sourcesEnv(w.deps))
      expect((await sql`select source_id is not null as there from company_source_keys where org_id = ${orgId} and key = ${key}`)[0]).toEqual({ there: true })
      if (people) await world.openFor(key, people)
      return key
    },
    async openFor(key, people) {
      const [row] = (await sql`update data_connections set audience = ${people === 'everyone' ? 'everyone' : 'people'} where org_id = ${c.orgA.id} and replace(lower(name), ' ', '-') = ${key} returning id`) as unknown as Array<{ id: string }>
      await sql`delete from data_connection_people where org_id = ${c.orgA.id} and connection_id = ${row!.id}`
      if (people !== 'everyone') for (const one of people) await sql`insert into data_connection_people (org_id, connection_id, user_id) values (${c.orgA.id}, ${row!.id}, ${one.userId})`
    },
    async give(who, rights) {
      const roleId = crypto.randomUUID()
      await sql`insert into org_roles (org_id, id, name, description, rights, known) values (${c.orgA.id}, ${roleId}, ${`Role ${++count}`}, '', ${[...rights]}, ${[...RIGHT_IDS]})`
      await sql`insert into org_role_grants (org_id, id, role_id, user_id) values (${c.orgA.id}, ${crypto.randomUUID()}, ${roleId}, ${who.userId})`
    },
    takeRights: async (who) => { await sql`delete from org_role_grants where org_id = ${c.orgA.id} and user_id = ${who.userId}` },
    async add(key, content = {}, who = editor) {
      const { kind, id } = keyOf(key)
      const source = (content.source as { kind?: string; ref?: string } | undefined)
      // a table that questions go to, in the source that it is from
      const asked = kind === 'object' && source?.kind === 'database' ? { questions: { connection: source.ref, rows: [{ who: 'role:sales', all: true }] } } : {}
      return CompanyMapDecided.parse(await ok(w.call(who, 'POST', url('/entries'), { kind, content: { id, ...WORDS[kind](id), ...asked, ...content } }), 201)).entry
    },
    async addApproved(key, content, who) {
      await world.add(key, content, who)
      return (await world.approve(key)).entry
    },
    entry: async (key, who = admin) => CompanyMapEntry.parse(await ok(w.call(who, 'GET', url(`/entries/${key}`)))),
    list: async (query = '', who = admin) => CompanyMapList.parse(await ok(w.call(who, 'GET', url(query)))),
    send: (key, body, who = admin) => w.call(who, 'POST', url(`/entries/${key}`), body),
    decide: async (key, body, who) => CompanyMapDecided.parse(await ok(world.send(key, body, who))),
    async approve(key, who) {
      const now = await world.entry(key, who)
      return world.decide(key, { decision: 'approve', seen: now.digest, revision: now.revision }, who)
    },
    async refused(call) {
      const answer = await call
      expect([answer.status, answer.body.error?.code, answer.text.slice(0, 400)]).toEqual([409, 'conflict', expect.any(String)])
      return CompanyMapConflict.parse(answer.body.error.details)
    },
    inA: (fn) => w.t.db.withOrg(c.orgA.id, fn, { name: 'test' }),
  }
  await world.give(viewer, ['data.ask'])
  return world
}
