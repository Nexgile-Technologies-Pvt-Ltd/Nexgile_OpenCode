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
  /** The call that makes it: its method, and a part of its address or of what it says. */
  call: { method: 'POST' | 'PUT'; path?: string; says?: string }
  /** The read that shows it, what it gets, and when it is there. */
  seen: [read: string, input: Record<string, unknown>, isThere: string]
  /** What each order works on, when it needs one of its own: `of` in its input. */
  own?(apps: FakeApps): Promise<string>
  /** How often the thing with this title is there. */
  count(state: any, title: string): number
}
/** What the made-up Stripe has at the beginning, with the same number each time. */
const PAYMENT = 'ch_K69HR7KD5RH2QKVLKSNHSFWY'
/** And the folder of the made-up Box that is shared with the program. */
const INVOICES = '316395344'
export const BUSINESS: Readonly<Record<string, BusinessSystem>> = {
  sap: {
    app: 'sap-s4hana', settings: { sign_in: 'key', fields: { host: DEV_SAP.host, client: DEV_SAP.client, user: DEV_SAP.user } }, key: deskToken('sap', 'adam'),
    makes: ['post-supplier-invoice', { supplier: '17300001', company: '1010', number: '${input.title}', invoicedOn: '2026-12-01', currency: 'EUR', total: '119.00', accounts: [{ account: '61003000', costCenter: '10101301', amount: '100.00', taxCode: 'V1' }] }],
    call: { method: 'POST', path: 'A_SupplierInvoice' },
    seen: ['find-supplier-invoices', { number: '${input.title}' }, 'len(${output}) > 0'],
    count: ({ invoices }, title) => invoices.filter((one: any) => one.SupplierInvoiceIDByInvcgParty === title).length,
  },
  stripe: {
    // the same payment each time, of 120 euros: each order gets one of them back
    app: 'stripe', settings: { sign_in: 'key', fields: { account: DEV_STRIPE.account } }, key: stripeKey('adam'),
    makes: ['make-refund', { payment: PAYMENT, amount: '1.00', currency: 'EUR', fields: [{ name: 'case', value: '${input.title}' }] }],
    call: { method: 'POST', path: '/v1/refunds' },
    seen: ['find-refunds', { payment: PAYMENT, fields: [{ name: 'case', value: '${input.title}' }] }, 'len(${output}) > 0'],
    count: ({ refunds }, title) => refunds.filter((one: any) => one.metadata.case === title).length,
  },
  shopify: {
    app: 'shopify', settings: { sign_in: 'key', fields: { shop: DEV_SHOPIFY.shop } }, key: shopifyToken('adam'),
    makes: ['make-refund', { order: '${input.of}', amount: '1.00', currency: 'EUR', note: '${input.title}' }],
    call: { method: 'POST', says: 'refundCreate' },
    own: async (apps) => ((await apps.do('shopify', 'order', { customer: 'kim', reserve: false })) as { order: string }).order,
    seen: ['find-refunds', { order: '${input.of}' }, 'len(where(${output}, "note", "==", ${input.title})) > 0'],
    count: ({ orders }, title) => orders.flatMap(({ refunds }: any) => refunds).filter(({ note }: any) => note.startsWith(title)).length,
  },
  box: {
    // the program is a user of its own there, and says for which company it asks
    app: 'box', settings: { sign_in: { program: { client_id: DEV_BOX.clientId } }, fields: { enterprise: DEV_BOX.enterprise } }, key: DEV_BOX.clientSecret,
    makes: ['make-folder', { name: '${input.title}', folder: INVOICES }],
    call: { method: 'POST', path: '/2.0/folders' },
    seen: ['find-files', { folder: INVOICES }, 'len(where(${output}, "name", "==", ${input.title})) > 0'],
    count: ({ items }, title) => items.filter((one: any) => one.name.startsWith(title) && one.path.startsWith('Invoices/')).length,
  },
  workday: {
    // each order is another day of the same person, and nothing runs out
    app: 'workday', settings: { sign_in: { certificate: { client_id: DEV_WORKDAY.clientId, user: DEV_WORKDAY.account } }, fields: { host: DEV_WORKDAY.host, pages: DEV_WORKDAY.pages, tenant: DEV_WORKDAY.tenant } },
    key: async (apps) => ((await apps.do('workday', 'certificate')) as { private_key: string }).private_key,
    makes: ['ask-absence', { person: workdayPerson('mia'), type: 'Sick', from: '${input.day}', to: '${input.day}', comment: '${input.title}' }],
    call: { method: 'POST', path: '/requestTimeOff' },
    seen: ['find-absences', { person: workdayPerson('mia'), from: '${input.day}', to: '${input.day}' }, 'len(${output}) > 0'],
    count: ({ entries }, title) => entries.filter((one: any) => one.comment === title).length,
  },
  successfactors: {
    app: 'successfactors', settings: { sign_in: { certificate: { client_id: DEV_SUCCESSFACTORS.clientId, user: DEV_SUCCESSFACTORS.user } }, fields: { host: DEV_SUCCESSFACTORS.host, company: DEV_SUCCESSFACTORS.company } },
    key: async (apps) => ((await apps.do('successfactors', 'certificate')) as { secret: string }).secret,
    makes: ['ask-absence', { person: successfactorsPerson('mia'), type: 'Sick', from: '${input.day}', to: '${input.day}', comment: '${input.title}' }],
    call: { method: 'POST', path: '/upsert' },
    seen: ['find-absences', { person: successfactorsPerson('mia'), from: '${input.day}', to: '${input.day}' }, 'len(${output}) > 0'],
    count: ({ absences }, title) => absences.filter((one: any) => one.comment === title).length,
  },
  dropbox: {
    // it knows no program that signs in for itself, so somebody has agreed for the area
    app: 'dropbox', settings: { sign_in: { area: { client_id: DEV_DROPBOX.clientId } } }, key: DEV_DROPBOX.clientSecret, agreesAs: 'mia',
    makes: ['make-folder', { name: '${input.title}', folder: '/Finance/Invoices' }],
    call: { method: 'POST', path: '/files/create_folder' },
    seen: ['find-files', { folder: '/Finance/Invoices' }, 'len(where(${output}, "name", "==", ${input.title})) > 0'],
    count: ({ items }, title) => items.filter((one: any) => one.name.startsWith(title) && one.path.startsWith('/Finance/Invoices/')).length,
  },
  docusign: {
    // it works as Mia, who has agreed over there. A draft that nobody has got is no envelope that went out twice
    app: 'docusign', settings: { sign_in: { certificate: { client_id: DEV_DOCUSIGN.clientId, user: docusignUser('mia') } }, fields: { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account } },
    key: async (apps) => ((await apps.do('docusign', 'rsa_key')) as { private_key: string }).private_key,
    makes: ['send-template', { template: 'NDA', people: [{ role: 'Partner', name: 'Kim Kunde', mail: 'kim@kunde.test' }], subject: '${input.title}' }],
    // the draft goes out with it
    call: { method: 'PUT', path: '/envelopes/' },
    seen: ['find-envelopes', { words: '${input.title}', state: 'open' }, 'len(where(${output}, "subject", "==", ${input.title})) > 0'],
    count: ({ mails }, title) => mails.filter((one: any) => one.about === title).length,
  },
}
export const BUSINESS_NAMES = Object.keys(BUSINESS)

const INPUT = { type: 'object', properties: { title: TEXT, day: { type: 'string', format: 'date' }, of: TEXT }, required: ['title', 'day', 'of'] }
export interface BusinessOrder {
  /** The system. */
  name: string
  input: { title: string; day: string; of: string }
}
/** So many orders for each system, each with a title of its own, and a day from Monday to Friday that no other order of this system has. `first`: so many days are taken. */
export const ordersFor = async (apps: FakeApps, word: string, count: number, first = 0): Promise<BusinessOrder[]> =>
  (await Promise.all(BUSINESS_NAMES.map(async (name) => {
    const orders: BusinessOrder[] = []
    for (let at = first; at < first + count; at++) {
      const day = new Date(Date.UTC(2028, 0, 3 + 7 * Math.floor(at / 5) + (at % 5))).toISOString().slice(0, 10)
      orders.push({ name, input: { title: `${name} ${word}${String(at).padStart(3, '0')}`, day, of: (await BUSINESS[name]!.own?.(apps)) ?? 'nothing' } })
    }
    return orders
  }))).flat()
function filesOf(name: string): Record<string, string> {
  const { app, makes: [action, given], seen: [read, by, isThere] } = BUSINESS[name]!
  const made = (id: string, does: string, values: object, more: object) => {
    const { part, value } = entryFromApp(ALL_FACTS[app]!, app, does, { connection: name, title: id, day: '2026-01-01', limit: 100 })!
    return { [`ontology/${part}/${id}.yaml`]: file({ id, object: 'thing', ...(value as object), call: { ...(value as { call: object }).call, values }, input: INPUT, ...more, ...APPROVED }) }
  }
  return {
    ...made(`seen-in-${name}`, read, by, {}),
    ...made(`make-in-${name}`, action, given, { key: ['${input.title}'], check: { read: `seen-in-${name}`, expect: isThere, ...CHECKED }, ...FINAL, ...FREE }),
    [`workflows/${name}.yaml`]: file({
      id: name, title: `Work in ${name}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: INPUT,
      steps: [{ id: 'make', title: 'Make it', kind: 'action', action: `make-in-${name}`, with: { title: '${input.title}', day: '${input.day}', of: '${input.of}' }, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' }], deadline: '1d',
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
/** The orders that are not done, or whose thing is not there once. */
export const wrongOf = (apps: FakeApps, orders: readonly BusinessOrder[], states: Record<string, string>): Array<{ title: string; state: string | undefined; times: number }> =>
  orders.map(({ name, input: { title } }) => ({ title, state: states[title], times: BUSINESS[name]!.count(apps.state(name as never), title) })).filter(({ state, times }) => state !== 'done' || times !== 1)
