/** A made-up package that sends text messages over a service with a web address, for the tests of "Not at night" (docs/agents/night-rest.md) with a whole program and in the browser. */
import { filesOfOffice, FREE } from './google-office.ts'
import { flow, step } from './social-office.ts'

const TEXT = { type: 'string', maxLength: 300 }
const ASKED = { when: 'always', by: 'role:operator', deadline: '24h', stand_in: 'role:administrator' }
/** What everybody of this package has decided before. */
const OWNED = { object: 'paper', connection: 'sms', owner: 'role:operator', state: 'approved', valid: { from: '2026-01-01', until: null }, source: { kind: 'document', ref: 'made-up.pdf', place: 'page 1', quote: 'Customers hear of it.' } }
function sending(id: string, title: string, approval: object): Array<[path: string, text: string]> {
  const fields = { to: TEXT, text: TEXT }
  return [
    [`ontology/actions/${id}.yaml`, JSON.stringify({
      id, title, ...OWNED, call: { method: 'POST', path: `/${id}` }, input: { type: 'object', properties: fields, required: ['to', 'text'] }, effect: 'final', undo: null,
      key: ['${run.caseId}'], key_sent_as: { header: 'Idempotency-Key' }, check: { read: 'sent', expect: 'true' }, limit: FREE.limit, approval,
    })],
    flow(id, title, fields, [step('send', title, { kind: 'action', action: id, with: { to: '${input.to}', text: '${input.text}' } })]),
  ]
}
/** Its workflows, each with the action of its own name. */
export const COURIERS = ['text-at-once', 'text-asked', 'save-customer'] as const
/** `text-at-once` asks nobody, `text-asked` asks an operator, and `save-customer` keeps a number and rings nowhere. */
export const COURIER_FILES: Record<string, string> = filesOfOffice(
  { sms: { app: 'sms' } },
  ['connections.yaml', JSON.stringify({ connections: { sms: { kind: 'http', title: 'Text messages', access: 'itself' } } })],
  ['ontology/reads/sent.yaml', JSON.stringify({ id: 'sent', title: 'What was sent', ...OWNED, call: { method: 'GET', path: '/sent' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { exported: { type: 'integer' } } } })],
  ...sending('text-at-once', 'Send a text message', FREE.approval),
  ...sending('text-asked', 'Send a text message about money', ASKED),
  ...sending('save-customer', 'Save a customer', FREE.approval),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A message goes out', workflow: 'text-at-once', input: { name: 'one', to: '+49 170 1234567', text: 'x' }, must: true, expect: { actions: [{ action: 'text-at-once', times: 1 }] } })],
)
/** The line of the area for the connection. The secret is in `STOCK_KEY` (`stock-service.ts`). */
export const courierLine = (url: string): string => `      sms: { kind: http, settings: { url: '${url}', sign_in: { header: X-Api-Key } }, secret: { env: STOCK_KEY } }\n`

/** Half an hour that begins one to two hours from now by the clock there, so that nothing goes out now whenever this test runs. */
export function laterThere(timeZone: string, now = new Date()): string {
  const hour = (Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now)) + 2) % 24
  return `${String(hour).padStart(2, '0')}:00-${String(hour).padStart(2, '0')}:30`
}
