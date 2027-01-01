/** An organisation with a company map, and its files as a person or a program gets them, changes them and sends them back (USE-9). */
import { expect } from 'bun:test'
import { CompanyMapFilesCompared, CompanyMapFilesTaken, type CompanyMapFileResult } from '@nexgile/platform-client'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, from, type CompanyWorld } from '../../__tests__/company-world.ts'

export type Files = Record<string, string>
/** A person, or a token. */
export type Sender = Person | string
export interface Answer { status: number; bytes: Uint8Array; text: string; body: any; headers: Headers }

export const filesIn = (archive: Uint8Array): Files => Object.fromEntries(Object.entries(unzipSync(archive)).map(([path, bytes]) => [path, strFromU8(bytes)]))
export const zipOf = (files: Record<string, string | Uint8Array>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, typeof text === 'string' ? strToU8(text) : text])))

export async function filesWorld(tag: string, options: Parameters<typeof companyWorld>[1] = {}) {
  const m = await companyWorld(tag, options)
  const { w, c } = m
  let count = 0
  const world = {
    ...m,
    path: (rest = '', orgId = c.orgA.id) => m.url(`/files${rest}`, orgId),
    async request(who: Sender, method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}): Promise<Answer> {
      // 30 a minute are allowed, and no person is that fast
      w.clock.now += 3_000
      const as: Record<string, string> = typeof who === 'string' ? { authorization: `Bearer ${who}` } : method === 'GET' ? { cookie: who.cookie } : authHeaders(who, new URL(c.baseUrl).origin)
      const answer = await w.fetch(`${c.baseUrl}${path}`, { method, headers: { ...as, ...(body && { 'content-type': 'application/zip' }), ...headers }, ...(body && { body: body as Uint8Array<ArrayBuffer> }) })
      const bytes = new Uint8Array(await answer.arrayBuffer())
      const text = (answer.headers.get('content-type') ?? '').includes('json') ? new TextDecoder().decode(bytes) : ''
      return { status: answer.status, bytes, text, body: text ? JSON.parse(text) : null, headers: answer.headers }
    },
    async archive(who: Sender = m.admin, orgId?: string): Promise<Uint8Array> {
      const answer = await world.request(who, 'GET', world.path('', orgId))
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
      return answer.bytes
    },
    out: async (who?: Sender, orgId?: string): Promise<Files> => filesIn(await world.archive(who, orgId)),
    compareAnswer: (files: Record<string, string | Uint8Array> | Uint8Array, who: Sender = m.editor, orgId?: string) => world.request(who, 'POST', world.path('/compare', orgId), files instanceof Uint8Array ? files : zipOf(files)),
    async compare(files: Record<string, string | Uint8Array> | Uint8Array, who?: Sender, orgId?: string): Promise<CompanyMapFilesCompared> {
      const answer = await world.compareAnswer(files, who, orgId)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
      return CompanyMapFilesCompared.parse(answer.body)
    },
    takeAnswer: (files: Record<string, string | Uint8Array> | Uint8Array, seen: string | null, who: Sender = m.editor, { again = false, orgId }: { again?: boolean; orgId?: string } = {}) =>
      world.request(who, 'POST', world.path(`?seen=${seen ?? `sha256:${'0'.repeat(64)}`}${again ? '&again=true' : ''}`, orgId), files instanceof Uint8Array ? files : zipOf(files)),
    /** Compares, and brings in what came out. */
    async take(files: Record<string, string | Uint8Array> | Uint8Array, who?: Sender, more: { again?: boolean; orgId?: string } = {}): Promise<CompanyMapFilesTaken['counts']> {
      const { seen, mistakes } = await world.compare(files, who, more.orgId)
      expect(mistakes).toEqual([])
      const answer = await world.takeAnswer(files, seen, who, more)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text}`)
      return CompanyMapFilesTaken.parse(answer.body).counts
    },
    /** A token of a person, or of the organisation with a role. */
    async token(who: Person, scopes: string[], role?: 'admin' | 'editor' | 'viewer', numbers?: unknown): Promise<string> {
      const answer = await w.call(who, 'POST', role ? `/api/v1/orgs/${c.orgA.id}/api-tokens` : `/api/v1/orgs/${c.orgA.id}/me/api-tokens`, { name: `files ${++count}`, scopes, expiresInDays: 30, ...(role && { role }), ...(numbers !== undefined && { numbers }) })
      if (answer.status !== 201) throw new Error(`${answer.status} ${answer.text}`)
      return answer.body.token as string
    },
    /** How often somebody wrote in the map. */
    writes: async (orgId = c.orgA.id): Promise<number> => Number((await w.t.admin`select changes::int as n from company_maps where org_id = ${orgId}`)[0]?.n ?? 0),
    /** Approves everything that waits, as somebody who did not write it. */
    async approveAll(orgId: string, who: Person): Promise<void> {
      const { entries } = (await w.call(who, 'GET', `${m.url('', orgId)}?state=open&limit=100`)).body as { entries: Array<{ kind: string; id: string; digest: string; revision: number }> }
      for (const { kind, id, digest, revision } of entries) {
        const done = await w.call(who, 'POST', m.url(`/entries/${kind}/${id}`, orgId), { decision: 'approve', seen: digest, revision })
        if (done.status !== 200) throw new Error(`${done.status} ${done.text.slice(0, 1_500)}`)
      }
    },
  }
  return world
}
export type FilesWorld = Awaited<ReturnType<typeof filesWorld>>

const none: Record<CompanyMapFileResult | 'areas' | 'missing', number> = { new: 0, changed: 0, same: 0, waits: 0, older: 0, refused: 0, out: 0, areas: 0, missing: 0 }
export const counted = (some: Partial<typeof none>): typeof none => ({ ...none, ...some })

/** A small map that counts: two tables of the CRM, one of the ERP that only the owner and the admin may ask, a link, a number of each, and a word. */
export async function smallMap(m: CompanyWorld): Promise<void> {
  const crm = await m.source('CRM')
  const erp = await m.source('ERP', [])
  await m.addApproved('object/invoice', { source: from(crm, 'sales.invoice') })
  await m.addApproved('object/customer', { source: from(crm, 'sales.customer') })
  await m.addApproved('object/order', { source: from(erp, 'stock.order') }, m.owner)
  await m.addApproved('link/invoice-customer', { source: from(crm) })
  await m.addApproved('number/turnover', { source: from(crm), description: 'All invoices.\nAlso those that nobody has paid: "open" ones, too.' })
  await m.addApproved('number/in-stock', { object: 'order', source: from(erp) }, m.owner)
  await m.addApproved('thing/customer', { source: from(crm) })
  await m.addApproved('word/client', { source: { kind: 'person', ref: 'the head of Sales' } })
}
