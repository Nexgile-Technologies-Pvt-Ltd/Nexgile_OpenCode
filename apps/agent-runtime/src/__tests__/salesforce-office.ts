/**
 * The package of a sales team that works in Salesforce (ACT-6), for tests with a whole program: the report of the week becomes a campaign with a mail
 * from a template, and the companies of somebody who leaves go to others by a table.
 */
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { type Decided, entry, filesOfOffice, FREE } from './google-office.ts'

const [TEXT, NAME] = [{ type: 'string', maxLength: 18 }, { type: 'string', maxLength: 80 }]
/** An entry of the business map that is about this object: what an action rests on are the reads of its own object. */
export function crm(object: string, id: string, action: string, title: string, more: Partial<Decided> = {}): [path: string, text: string] {
  const [path, text] = entry(id, { app: 'salesforce', values: {}, limit: 200, action, title, ...more })
  return [path, JSON.stringify({ ...JSON.parse(text), object })]
}
const object = (id: string, title: string, key: string): [path: string, text: string] => [`ontology/objects/${id}.yaml`, JSON.stringify({
  id, title, description: `${title} in Salesforce.`, key: [key], fields: { [key]: { type: 'string' } }, source: { kind: 'service', ref: 'salesforce' }, valid: { from: '2026-01-01', until: null }, state: 'approved', owner: 'role:shop-lead',
})]
/** A question of the package in SOQL, whose values are lists of numbers. */
export function soql(about: string, id: string, title: string, kinds: string[], question: string, lists: string[]): [path: string, text: string] {
  const [path, text] = crm(about, id, 'ask-in-soql', title)
  const { call, ...read } = JSON.parse(text)
  const input = { type: 'object', properties: Object.fromEntries(lists.map((name) => [name, { type: 'array', maxItems: 200, items: TEXT }])), required: lists }
  return [path, JSON.stringify({ ...read, input, call: { ...call, values: { kinds, question, ...(lists.length > 0 && { values: lists.map((name) => ({ name, values: `\${input.${name}}` })) }) } } })]
}
/** A change that nobody has to say yes to here, and whose answer says that it happened. */
const back = (key: string[], more: object = {}) => ({ key, ...FREE, ...more })
const free = (key: string[], more: object = {}) => ({ ...back(key, more), effect: 'final', undo: null })
const ASKED = { when: 'always', by: 'role:operator', deadline: '1h', stand_in: 'role:administrator' }

const step = (id: string, title: string, more: object) => ({ id, title, ...more })
const workflow = (id: string, title: string, key: string, fields: Record<string, object>, steps: object[], more: object = {}): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title, time_zone: 'Europe/Berlin', case: { key }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: fields, required: Object.keys(fields) }, steps, deadline: '1d', ...more,
})]

/** The companies that were changed last: with it, a program sees who has them now. */
export const LAST_CHANGED = crm('company', 'last-changed', 'find-companies', 'The companies that were changed last', { takes: [], values: { conditions: [{ field: 'Name', is: 'not_empty' }], sortBy: 'changedAt' } })
export const IS_HANDED_OVER = { read: 'last-changed', expect: 'len(merge(${output}, ${input.records}, "company = record, owner = owner", "both")) > 0' }
export const salesFiles = (...own: Array<[path: string, text: string]>): Record<string, string> => filesOfOffice({ salesforce: { kind: 'app', app: 'salesforce', title: 'Salesforce', access: 'itself' } },
  object('report', 'Report', 'report'), object('campaign', 'Campaign', 'campaign'), object('company', 'Company', 'company'), object('call', 'Call', 'task'), object('mail', 'Mail', 'mail'), object('lead', 'Lead', 'lead'), object('note', 'Note', 'note'),
  ...own)

export const SALES_FILES = salesFiles(
  crm('report', 'report', 'run-report', 'The report of the week', { takes: ['report', 'rows'] }),
  crm('campaign', 'people', 'list-people-in-campaign', 'Who is in the campaign', { takes: ['campaign'] }),
  crm('company', 'companies', 'find-companies', 'Companies of a colleague', { takes: ['owner', 'sortBy', 'descending'] }),
  crm('campaign', 'one-campaign', 'read-campaign', 'One campaign', { takes: ['campaign'] }),
  crm('campaign', 'campaigns', 'find-campaigns', 'Campaigns with this name', { takes: ['name'] }),
  crm('call', 'one-task', 'read-task', 'One task', { takes: ['task'] }),
  crm('call', 'calls', 'find-tasks', 'Calls with somebody', { takes: ['person', 'dueFrom', 'dueUntil'] }),
  soql('mail', 'written', 'Mails that are written down today', ['EmailMessageRelation', 'EmailMessage'], 'SELECT RelationId, EmailMessage.Subject FROM EmailMessageRelation WHERE RelationId IN :people AND CreatedDate = TODAY', ['people']),
  LAST_CHANGED,
  crm('campaign', 'campaign', 'make-campaign', 'Make a campaign', { takes: ['name', 'status', 'isActive'], undo: 'campaign-away', decides: back(['${run.caseId}'], { check: { read: 'campaigns', with: { name: '${input.name}' }, expect: 'len(${output}) > 0' } }) }),
  crm('campaign', 'take-in', 'add-to-campaign', 'Take people into it', { takes: ['campaign', 'people'], undo: 'take-out', decides: back(['${input.campaign}'], { check: { read: 'people', with: { campaign: '${input.campaign}' }, expect: 'len(${output}) >= len(${input.people})' } }) }),
  crm('campaign', 'campaign-away', 'delete-campaign', 'Delete the campaign', { takes: ['campaign'], decides: free(['${input.campaign}'], { check: { read: 'one-campaign', with: { campaign: '${input.campaign}' }, expect: 'false' } }) }),
  crm('campaign', 'take-out', 'take-out-of-campaign', 'Take them out again', { decides: free(['${input.campaign}', '${run.caseId}'], { check: { read: 'people', with: { campaign: '${input.campaign}' }, expect: 'len(${output}) == 0' } }) }),
  crm('mail', 'write', 'send-email-from-template', 'Write to them', { takes: ['template', 'to', 'about'], decides: free(['${run.caseId}'], { approval: ASKED, check: { read: 'written', with: { people: '${input.to}' }, expect: 'len(${output.rows}) > 0' } }) }),
  crm('call', 'call', 'write-down-call', 'Write a call down', { takes: ['title', 'calledOn', 'person', 'result'], undo: 'call-away', decides: back(['${run.caseId}', '${input.person}'], { check: { read: 'calls', with: { person: '${input.person}', dueFrom: '${input.calledOn}', dueUntil: '${input.calledOn}' }, expect: 'len(${output}) > 0' } }) }),
  crm('call', 'call-away', 'delete-task', 'Take a call away', { takes: ['task'], decides: free(['${input.task}'], { check: { read: 'one-task', with: { task: '${input.task}' }, expect: 'false' } }) }),
  crm('company', 'hand-over', 'hand-over-records', 'Hand companies over', { decides: free(['${run.caseId}'], { approval: ASKED, check: IS_HANDED_OVER }) }),
  ['ontology/rules/who-gets-it.yaml', JSON.stringify({
    id: 'who-gets-it', title: 'Who gets a company', description: 'By the place where it is.',
    input: { type: 'object', properties: { city: { type: 'string' }, mia: { type: 'string' }, victor: { type: 'string' } }, required: ['city', 'mia', 'victor'] }, output: { type: 'object', properties: { owner: { type: 'string' } }, required: ['owner'] },
    table: { fits: 'one', rows: [{ id: 'north', when: { city: ['Kiel', 'Hamburg'] }, then: { owner: '${input.mia}' } }, { id: 'south', when: { city: ['Ulm', 'München'] }, then: { owner: '${input.victor}' } }] },
    state: 'approved', source: { kind: 'document', ref: 'sales.pdf', place: 'page 1', quote: 'Mia has the north.' }, owner: 'role:shop-lead', valid: { from: '2026-01-01', until: null },
  })],
  workflow('week', 'The best leads of the week', '${input.week}', { week: NAME, report: TEXT, template: TEXT, best: { type: 'integer', minimum: 1, maximum: 50 } }, [
    step('report', 'Run the report', { kind: 'read', read: 'report', with: { report: '${input.report}', rows: '${input.best}' } }),
    step('best', 'Take the best', { kind: 'data', results: { leads: { value: 'pick(where(flatten(${steps.report.output.rows}, "records"), "column", "==", "LAST_NAME"), "record")', schema: { type: 'array', items: { type: 'string' } } } } }),
    step('campaign', 'Make the campaign', { kind: 'action', action: 'campaign', with: { name: 'Best of ${input.week}', status: 'In Progress', isActive: true }, on_failure: 'stop' }),
    step('take-in', 'Take them in', { kind: 'action', action: 'take-in', with: { campaign: '${steps.campaign.output.campaign}', people: '${steps.best.output.leads}' }, on_failure: 'stop' }),
    step('write', 'Write to them', { kind: 'action', action: 'write', with: { template: '${input.template}', to: '${steps.best.output.leads}' }, on_failure: 'stop' }),
    step('called', 'They are called', { kind: 'ask', to: 'role:operator', question: 'Call everybody who got the mail. What came of it?', form: [{ id: 'result', label: 'What came of it', kind: 'text', required: true, max_length: 200 }], deadline: '2d', stand_in: 'role:administrator' }),
    step('calls', 'Write the calls down', { kind: 'each', items: '${steps.write.output.sent}', at_once: 3, max: 50, steps: [
      step('call', 'One call', { kind: 'action', action: 'call', with: { title: 'Asked whether the mail came', calledOn: '2030-03-04', person: '${item.person}', result: '${steps.called.output.result}' }, on_failure: 'stop' }),
    ], output: { task: '${steps.call.output.task}' } }),
  ], { output: { sent: '${steps.write.output.sent}', leftOut: '${steps.write.output.leftOut}', calls: '${steps.calls.output}' } }),
  workflow('leaves', 'Somebody leaves', '${input.name}', { name: NAME, from: TEXT, mia: TEXT, victor: TEXT }, [
    step('find', 'Their companies', { kind: 'read', read: 'companies', with: { owner: '${input.from}', sortBy: 'name', descending: false } }),
    step('each', 'Who gets each', { kind: 'each', items: '${steps.find.output}', at_once: 5, max: 200, steps: [
      step('rule', 'By the table', { kind: 'rule', rule: 'who-gets-it', with: { city: '${item.city}', mia: '${input.mia}', victor: '${input.victor}' } }),
    ], output: { record: '${item.company}', owner: '${steps.rule.output.owner}' } }),
    step('hand-over', 'Hand them over', { kind: 'action', action: 'hand-over', with: { records: '${steps.each.output}' }, on_failure: 'stop' }),
  ], { output: { handedOver: '${steps.hand-over.output.handedOver}', refused: '${steps.hand-over.output.refused}' } }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'Somebody leaves', workflow: 'leaves', input: { name: 'one', from: '1', mia: '2', victor: '3' }, must: true, expect: { actions: [{ action: 'hand-over', times: 1 }] } })],
)

/** The line of the area for the connection, which signs in as a program. */
export const salesLine = ({ url }: Pick<FakeApps, 'url'>, more: object = {}): string =>
  `      salesforce: ${JSON.stringify({ kind: 'app', settings: { app: 'salesforce', ...AT_SALES, made_up: url, ...more }, secret: { env: 'SALESFORCE_SECRET' }, test: true })}`
/** As a program of its own, and not as one of the people. */
export const AT_SALES = { sign_in: { program: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site } }
/** Which kinds of records a question in SOQL may read. */
export const MAY_ASK = { only: { 'ask-in-soql': { kinds: ['EmailMessageRelation', 'EmailMessage', 'Account'] } } }
export const SALES_KEY = { SALESFORCE_SECRET: DEV_SALESFORCE.clientSecret }
