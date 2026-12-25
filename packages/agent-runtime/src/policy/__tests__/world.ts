/** A small package with policies, and a question about it. */
import type { AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import type { PolicyAnswer, PolicyQuestion, Principal } from '../../contracts/index.ts'
import { Policies } from '../index.ts'

const text: DataSchema = { type: 'string' }
const refund: DataSchema = {
  type: 'object',
  properties: {
    amount: { type: 'string', format: 'decimal', currency: 'EUR' }, country: text, reason: { type: 'string', nullable: true }, day: { type: 'string', format: 'date' }, count: { type: 'integer' }, tags: { type: 'array', items: text },
    rate: { type: 'string', format: 'decimal' }, buyer: { type: 'object', properties: { vip: { type: 'boolean' }, credit: { type: 'string', format: 'decimal' } } },
  },
}
export const packageWith = (policies: string | Record<string, string>): AgentPackage =>
  ({
    policies: typeof policies === 'string' ? { refund: policies } : policies,
    objects: { invoice: {}, 'customer-record': {} },
    actions: { 'book-refund': { object: 'invoice', input: refund }, 'close-customer': { object: 'customer-record', input: refund } },
    reads: { 'get-invoice': { object: 'invoice', input: refund }, 'find-text': { input: refund } },
  }) as unknown as AgentPackage

const OBJECTS: Record<string, string | null> = { 'book-refund': 'invoice', 'close-customer': 'customer-record', 'get-invoice': 'invoice', 'find-text': null }
const READS = new Set(['get-invoice', 'find-text'])
/** `agent:reader`, `workflow:refund` or `person:lea finance-lead approver`. */
export function principalOf(who: string): Principal {
  const [, kind, id = '', roles = ''] = /^(\w+):(\S+)(?: (.*))?$/.exec(who)!
  return kind === 'person' ? { kind, id, roles: roles.split(' ').filter(Boolean) } : { kind: kind as 'agent', id }
}
export function question(who: string, tool: string, input: PolicyQuestion['input'] = {}, more: Partial<PolicyQuestion> = {}): PolicyQuestion {
  return { areaId: 'finance', releaseDigest: 'a'.repeat(64), principal: principalOf(who), tool: { kind: READS.has(tool) ? 'read' : 'action', id: tool }, object: OBJECTS[tool] ?? null, input, mode: 'as_itself', person: null, time: '2027-01-04T09:00:00.000Z', ...more }
}
export const ask = (policies: string | Record<string, string>, ...asked: Parameters<typeof question>): PolicyAnswer => new Policies(packageWith(policies)).decide(question(...asked))
