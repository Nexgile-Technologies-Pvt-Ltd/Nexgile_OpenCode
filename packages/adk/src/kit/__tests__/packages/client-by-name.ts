/** packages/agent-spec/fixtures/v1/client-by-name in TypeScript: one customer in two sources that have no number in common, and the match that finds which one is which. */
import { agentPackage, date, integer, match, object, person, role, text, thing } from '@nexgile/adk'

const SALES = role('sales-head')
const LIVE = { state: 'approved', owner: SALES, valid: { from: '2027-01-01', until: null } } as const
const from = (ref: string, place: string) => ({ ...LIVE, source: { kind: 'database', ref, place } }) as const
const ROWS = [{ who: SALES, all: true }] as const
const [show, join_, group] = [['show'], ['show', 'join'], ['show', 'group', 'join']] as const

const account = object('account', {
  title: 'Accounts of the CRM', description: 'The companies with which the sales people talk.', table: 'accounts', key: ['account_no'],
  fields: { account_no: text({ title: 'Account number', description: 'Such as C-004711.' }), company: text({ title: 'Company' }), town: text({ title: 'Town' }), updated_on: date({ title: 'Changed on' }) },
  questions: { connection: 'crm', rows: ROWS, columns: { account_no: { agentsMay: join_ }, company: { agentsMay: join_ }, town: { agentsMay: group }, updated_on: { agentsMay: show } } },
  ...from('crm', 'accounts'),
})
const caller = object('caller', {
  title: 'Callers of the support', description: 'The companies that have called at least once, as the support wrote them down.', table: 'support.callers', key: ['id'],
  fields: { id: integer({ title: 'Number of the caller', description: 'A number of the support alone.' }), name: text({ title: 'Name' }), town: text({ title: 'Town' }), changed_on: date({ title: 'Changed on' }) },
  questions: { connection: 'support', rows: ROWS, columns: { id: { agentsMay: join_ }, name: { agentsMay: join_ }, town: { agentsMay: group }, changed_on: { agentsMay: show } } },
  ...from('support', 'support.callers'),
})
const callersAndAccounts = match('callers-and-accounts', {
  title: 'Callers and accounts',
  description: 'The same company writes its name in two ways when it calls and when it buys. Nobody typed the number of its account into the support system.',
  from: { object: caller, changed: 'changed_on' }, to: { object: account, changed: 'updated_on' },
  compare: [{ as: 'name', from: ['name'], to: ['company'] }, { as: 'town', from: ['town'], to: ['town'] }],
  sure: '0.9', look: '0.55', companyMap: '2027-01-04T09:00:00Z',
  ...LIVE, source: { kind: 'person', ref: 'The head of the support', quote: 'We look them up by their name and their town.' },
  approved: { by: person('mia@acme.test'), at: '2027-01-04T09:00:00Z', digest: `sha256:${'0123456789abcdef'.repeat(4)}`, tested: true },
})

export default agentPackage({
  name: 'client-by-name', version: '1.0.0', title: 'A client whom only the name tells',
  description: 'How a client of the support becomes a customer of the CRM, although the two systems have no number in common.', owner: SALES,
  connections: { crm: { kind: 'sql', title: 'The CRM', access: 'itself' }, support: { kind: 'sql', title: 'The support system', access: 'itself' } },
  contents: [
    thing('customer', {
      title: 'Customer', description: 'A company with which the sales people have talked. Support knows some of them too, without their number.',
      in: { crm: { object: account, key: 'account_no', fields: { name: 'company' } }, support: { object: caller, key: 'id', match: callersAndAccounts } },
      leading: 'crm', leads: { name: 'crm', town: 'crm' }, ...LIVE, source: { kind: 'person', ref: 'The head of the support' },
    }),
  ],
})
