/** A package that makes one thing in each of the systems of CNX-9 (#2017): an invoice, a refund, an absence, a file, an envelope. No model does anything in it. */
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { entryFromApp } from '@nexgile/agent-spec/apps'
import { DEV_BOX, DEV_DROPBOX, DEV_SHOPIFY, DEV_STRIPE, type FakeApps, shopifyToken, stripeKey } from '../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_DOCUSIGN, docusignUser } from '../../../../infra/dev/fake-apps/docusign.ts'
import { DEV_SAP } from '../../../../infra/dev/fake-apps/sap.ts'
import { DEV_SUCCESSFACTORS, successfactorsPerson } from '../../../../infra/dev/fake-apps/successfactors.ts'
import { DEV_WORKDAY, workdayPerson } from '../../../../infra/dev/fake-apps/workday.ts'
import { APPROVED, CHECKED, file, FINAL, FREE, TEXT } from './customer-files.ts'
import type { FallingSystem } from './programs-with-systems.ts'

interface BusinessSystem {
  app: string
  settings: object
  /** Its secret, or how the made-up services give one. */
  key: string | ((apps: FakeApps) => Promise<string>)
  /** With whose account over there an administrator of the area agrees. */
  agreesAs?: string
  /** The action, and what it gets for an order with this title, which has a day of its own. */
  makes: [action: string, input: Record<string, unknown>]
  /** The read that shows it, what it gets, and when it is there. */
  seen: [read: string, input: Record<string, unknown>, isThere: string]
  /** How often the thing with this title is there. */
  count(state: any, title: string): number
}
/** What the made-up Stripe has at the beginning, with the same number each time. */
const PAYMENT = 'ch_K69HR7KD5RH2QKVLKSNHSFWY'
/** And the first order of the made-up Shopify, of 214.80 euros. */
const ORDER = '5400000000001'
/** And the folder of the made-up Box that is shared with the program. */
const INVOICES = '316395344'
export const BUSINESS: Readonly<Record<string, BusinessSystem>> = {
  sap: {
    app: 'sap-s4hana', settings: { sign_in: 'key', fields: { host: DEV_SAP.host, client: DEV_SAP.client, user: DEV_SAP.user } }, key: deskToken('sap', 'adam'),
    makes: ['post-supplier-invoice', { supplier: '17300001', company: '1010', number: '${input.title}', invoicedOn: '2026-12-01', currency: 'EUR', total: '119.00', accounts: [{ account: '61003000', costCenter: '10101301', amount: '100.00', taxCode: 'V1' }] }],
    seen: ['find-supplier-invoices', { number: '${input.title}' }, 'len(${output}) > 0'],
    count: ({ invoices }, title) => invoices.filter((one: any) => one.SupplierInvoiceIDByInvcgParty === title).length,
  },
  stripe: {
    // the same payment each time, of 120 euros: each order gets one of them back
    app: 'stripe', settings: { sign_in: 'key', fields: { account: DEV_STRIPE.account } }, key: stripeKey('adam'),
    makes: ['make-refund', { payment: PAYMENT, amount: '1.00', currency: 'EUR', fields: [{ name: 'case', value: '${input.title}' }] }],
    seen: ['find-refunds', { payment: PAYMENT, fields: [{ name: 'case', value: '${input.title}' }] }, 'len(${output}) > 0'],
    count: ({ refunds }, title) => refunds.filter((one: any) => one.metadata.case === title).length,
  },
  shopify: {
    app: 'shopify', settings: { sign_in: 'key', fields: { shop: DEV_SHOPIFY.shop } }, key: shopifyToken('adam'),
    makes: ['make-refund', { order: ORDER, amount: '1.00', currency: 'EUR', note: '${input.title}' }],
    seen: ['find-refunds', { order: ORDER }, 'len(where(${output}, "note", "==", ${input.title})) > 0'],
    count: ({ orders }, title) => orders.flatMap(({ refunds }: any) => refunds).filter(({ note }: any) => note.startsWith(title)).length,
  },
  box: {
    // the program is a user of its own there, and says for which company it asks
    app: 'box', settings: { sign_in: { program: { client_id: DEV_BOX.clientId } }, fields: { enterprise: DEV_BOX.enterprise } }, key: DEV_BOX.clientSecret,
    makes: ['make-folder', { name: '${input.title}', folder: INVOICES }],
    seen: ['find-files', { folder: INVOICES }, 'len(where(${output}, "name", "==", ${input.title})) > 0'],
    count: ({ items }, title) => items.filter((one: any) => one.name.startsWith(title) && one.path.startsWith('Invoices/')).length,
  },
  workday: {
    // each order is another day of the same person, and nothing runs out
    app: 'workday', settings: { sign_in: { certificate: { client_id: DEV_WORKDAY.clientId, user: DEV_WORKDAY.account } }, fields: { host: DEV_WORKDAY.host, pages: DEV_WORKDAY.pages, tenant: DEV_WORKDAY.tenant } },
    key: async (apps) => ((await apps.do('workday', 'certificate')) as { private_key: string }).private_key,
    makes: ['ask-absence', { person: workdayPerson('mia'), type: 'Sick', from: '${input.day}', to: '${input.day}', comment: '${input.title}' }],
    seen: ['find-absences', { person: workdayPerson('mia'), from: '${input.day}', to: '${input.day}' }, 'len(${output}) > 0'],
    count: ({ entries }, title) => entries.filter((one: any) => one.comment === title).length,
  },
  successfactors: {
    app: 'successfactors', settings: { sign_in: { certificate: { client_id: DEV_SUCCESSFACTORS.clientId, user: DEV_SUCCESSFACTORS.user } }, fields: { host: DEV_SUCCESSFACTORS.host, company: DEV_SUCCESSFACTORS.company } },
    key: async (apps) => ((await apps.do('successfactors', 'certificate')) as { secret: string }).secret,
    makes: ['ask-absence', { person: successfactorsPerson('mia'), type: 'Sick', from: '${input.day}', to: '${input.day}', comment: '${input.title}' }],
    seen: ['find-absences', { person: successfactorsPerson('mia'), from: '${input.day}', to: '${input.day}' }, 'len(${output}) > 0'],
    count: ({ absences }, title) => absences.filter((one: any) => one.comment === title).length,
  },
  dropbox: {
    // it knows no program that signs in for itself, so somebody has agreed for the area
    app: 'dropbox', settings: { sign_in: { area: { client_id: DEV_DROPBOX.clientId } } }, key: DEV_DROPBOX.clientSecret, agreesAs: 'mia',
    makes: ['make-folder', { name: '${input.title}', folder: '/Finance/Invoices' }],
    seen: ['find-files', { folder: '/Finance/Invoices' }, 'len(where(${output}, "name", "==", ${input.title})) > 0'],
    count: ({ items }, title) => items.filter((one: any) => one.name.startsWith(title) && one.path.startsWith('/Finance/Invoices/')).length,
  },
  docusign: {
    // it works as Mia, who has agreed over there. A draft that nobody has got is no envelope that went out twice
    app: 'docusign', settings: { sign_in: { certificate: { client_id: DEV_DOCUSIGN.clientId, user: docusignUser('mia') } }, fields: { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account } },
    key: async (apps) => ((await apps.do('docusign', 'rsa_key')) as { private_key: string }).private_key,
    makes: ['send-template', { template: 'NDA', people: [{ role: 'Partner', name: 'Kim Kunde', mail: 'kim@kunde.test' }], subject: '${input.title}' }],
    seen: ['find-envelopes', { words: '${input.title}', state: 'open' }, 'len(where(${output}, "subject", "==", ${input.title})) > 0'],
    count: ({ mails }, title) => mails.filter((one: any) => one.about === title).length,
  },
}
export const BUSINESS_NAMES = Object.keys(BUSINESS)

const INPUT = { type: 'object', properties: { title: TEXT, day: { type: 'string', format: 'date' } }, required: ['title', 'day'] }
/** What an order brings: its title and a day from Monday to Friday that no other order of this system has. `at` counts them. */
export const orderOf = (title: string, at: number): { title: string; day: string } => ({ title, day: new Date(Date.UTC(2028, 0, 3 + 7 * Math.floor(at / 5) + (at % 5))).toISOString().slice(0, 10) })
function filesOf(name: string): Record<string, string> {
  const { app, makes: [action, given], seen: [read, by, isThere] } = BUSINESS[name]!
  const made = (id: string, does: string, values: object, more: object) => {
    const { part, value } = entryFromApp(ALL_FACTS[app]!, app, does, { connection: name, title: id, day: '2026-01-01', limit: 50 })!
    return { [`ontology/${part}/${id}.yaml`]: file({ id, object: 'thing', ...(value as object), call: { ...(value as { call: object }).call, values }, input: INPUT, ...more, ...APPROVED }) }
  }
  return {
    ...made(`seen-in-${name}`, read, by, {}),
    ...made(`make-in-${name}`, action, given, { key: ['${input.title}'], check: { read: `seen-in-${name}`, expect: isThere, ...CHECKED }, ...FINAL, ...FREE }),
    [`workflows/${name}.yaml`]: file({
      id: name, title: `Work in ${name}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: INPUT,
      steps: [{ id: 'make', title: 'Make it', kind: 'action', action: `make-in-${name}`, with: { title: '${input.title}', day: '${input.day}' }, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' }], deadline: '1d',
    }),
  }
}
export const BUSINESS_FILES: Record<string, string> = {
  'connections.yaml': file({ connections: Object.fromEntries(Object.entries(BUSINESS).map(([name, { app }]) => [name, { kind: 'app', app, title: name, access: 'itself' }])) }),
  'ontology/objects/thing.yaml': file({ id: 'thing', title: 'Thing', description: 'What is made.', key: ['title'], fields: { title: { type: 'string' } }, ...APPROVED }),
  'policies/business.cedar': 'permit (principal is Workflow, action, resource);\n',
  ...Object.assign({}, ...BUSINESS_NAMES.map(filesOf)),
}
export const businessSystems = async (apps: FakeApps): Promise<Record<string, FallingSystem>> =>
  Object.fromEntries(await Promise.all(Object.entries(BUSINESS).map(async ([name, { app, settings, key, agreesAs }]) => [name, { settings: { app, ...settings }, key: typeof key === 'string' ? key : await key(apps), ...(agreesAs !== undefined && { agreesAs }) }])))
export const countIn = (apps: FakeApps, name: string, title: string): number => BUSINESS[name]!.count(apps.state(name as never), title)
