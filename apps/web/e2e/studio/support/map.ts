/** Entries of a made-up business map for the browser tests (ONT-6), as `draft-map` writes them into its file. */
import type { APIRequestContext } from '@playwright/test'
import type { StudioMapDrafts, StudioMapKey, StudioProject } from '@nexgile/platform-client'
import { platformClient } from '../../support/platform.ts'
import type { StudioOrg } from './studio.ts'

export type Draft = StudioMapDrafts['entries'][number]

const COMMON = { owner: 'role:finance-lead', valid: { from: '2027-01-01', until: null } }
const database = { kind: 'database', ref: 'shop', place: 'table orders', read_at: '2026-12-20T08:00:00Z', found_by: { method: 'key' } }

/** An object with so many fields. */
export function objectDraft(id: string, title: string, fields = 3, over: Record<string, unknown> = {}): Draft {
  const names = ['orderId', 'customerId', 'amount', ...Array.from({ length: Math.max(0, fields - 3) }, (_, index) => `field${index + 4}`)].slice(0, fields)
  return {
    kind: 'object',
    content: {
      id, title, description: 'An order of a customer in the shop.', ...COMMON, key: ['orderId'], source: database,
      fields: Object.fromEntries(names.map(name => [name, name === 'amount' ? { type: 'string', format: 'decimal' } : { type: 'string' }])), ...over,
    },
  }
}

/** A rule about money, with a sentence of a document behind it. */
export const ruleDraft = (id: string, title: string, over: Record<string, unknown> = {}): Draft => ({
  kind: 'rule',
  content: {
    id, title, description: 'Up to this amount nobody is asked.', ...COMMON,
    input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } }, required: ['amount'] },
    output: { type: 'object', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] },
    expressions: { allowed: 'decimal(${input.amount}) <= 500' },
    source: { kind: 'document', ref: 'refund-policy.pdf', place: 'page 4', quote: 'Refunds above 500 euros need a second person.' }, ...over,
  },
})

/** An action that cannot be taken back. */
export const actionDraft = (id: string, title: string, over: Record<string, unknown> = {}): Draft => ({
  kind: 'action',
  content: {
    id, title, description: 'Pays money back to a customer.', ...COMMON, object: 'order', effect: 'final', undo: null, connection: 'shop',
    input: { type: 'object', properties: { orderId: { type: 'string' }, amount: { type: 'string', format: 'decimal' } }, required: ['orderId', 'amount'] },
    output: { type: 'object', properties: { refundId: { type: 'string' } }, required: ['refundId'] },
    call: { method: 'POST', path: '/refunds' }, key: ['${input.orderId}'], key_sent_as: { header: 'Idempotency-Key' },
    limit: { sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' },
    approval: { when: 'decimal(${input.amount}) > 500', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' },
    check: { read: 'get-refund', expect: "${output.status} == 'booked'", late: '5m' },
    source: { kind: 'service', ref: 'shop', place: 'POST /refunds', found_by: { method: 'description' } }, ...over,
  },
})

export async function sendDrafts(request: APIRequestContext, org: StudioOrg, project: StudioProject, entries: Draft[]) {
  const client = platformClient(request)
  // Without its token the service refuses at once, while the development server still passes the megabytes on
  client.setCsrfToken((await client.call('me.get', {})).csrfToken)
  return client.call('studio.map.drafts', { params: { orgId: org.id, projectId: project.id }, body: { from: 'draft-map', entries } })
}

/** The address of the map of a project, as `studioProjectPath` of apps/web/src/studio/paths.ts makes it. */
export const mapPath = (org: StudioOrg, project: { id: string }, { entry, ...query }: { entry?: StudioMapKey } & Record<string, unknown> = {}): string => {
  const search = new URLSearchParams({ ...(query as Record<string, string>), ...(entry && { entry: `${entry.kind}/${entry.id}` }) }).toString()
  return `/o/${org.slug}/studio/projects/${project.id}/map${search && `?${search}`}`
}
