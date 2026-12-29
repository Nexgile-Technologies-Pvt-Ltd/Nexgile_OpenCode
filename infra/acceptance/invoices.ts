/**
 * What company E of the acceptance has beside the systems of the others (docs/agents/acceptance.md): an invoice desk with a made-up SAP S/4HANA, the list
 * of the buyers in a database, a made-up Slack for the yes of the finance lead, mail for the supplier, and the service that prints a letter as a PDF.
 * The recognition of the scans and all that decides is the real thing. The model only says what stands in the papers.
 */
import { SQL } from 'bun'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { type FakeApps, startFakeApps, type World } from '../dev/fake-apps.ts'
import { deskToken } from '../dev/fake-apps/desk.ts'
import { DEV_SAP } from '../dev/fake-apps/sap.ts'
import { START } from '../dev/fake-apps/sap/tables.ts'
import { DEV_SLACK_APP } from '../dev/fake-apps/slack.ts'
import { DEV_FILELY } from '../dev/fake-business.ts'
import { ORDERS, SUPPLIERS } from './invoice-papers.ts'

const BUYING_PASSWORD = 'made-up-buying'
export const INVOICES_SECRETS = {
  ACCEPTANCE_ARCHIVE_KEY: DEV_FILELY.apiKeys.clerk, ACCEPTANCE_BOOKS_KEY: deskToken('sap', 'adam'), ACCEPTANCE_BUYING_PASSWORD: BUYING_PASSWORD,
  ACCEPTANCE_SLACK_TOKEN: DEV_SLACK_APP.botToken, ACCEPTANCE_SLACK_SIGNING: DEV_SLACK_APP.signingSecret,
}

/** The finance system with the suppliers, their orders, and what of them has come. Two of its suppliers and one invoice were there before. */
function books(): Record<string, unknown> {
  const mine = Object.values(SUPPLIERS).filter(({ number }) => number !== '')
  const partner = START.A_BusinessPartner![0]!
  return {
    A_BusinessPartner: mine.map(({ number, name }) => ({ ...partner, BusinessPartner: number, Supplier: number, BusinessPartnerFullName: name, OrganizationBPName1: name, SearchTerm1: name.split(' ')[0]!.toUpperCase(), BusinessPartnerIsBlocked: number === SUPPLIERS.salam.number })),
    A_BusinessPartnerAddress: mine.map(({ number, street, houseNumber, code, city, country }) => ({ BusinessPartner: number, AddressID: `9${number.slice(-4)}`, StreetName: street, HouseNumber: houseNumber, PostalCode: code, CityName: city, Region: '', Country: country, Person: '' })),
    A_AddressEmailAddress: mine.map(({ number, mail }) => ({ AddressID: `9${number.slice(-4)}`, Person: '', OrdinalNumber: '1', EmailAddress: mail })),
    A_AddressPhoneNumber: [],
    A_BusinessPartnerTaxNumber: mine.map(({ number, vat, country }) => ({ BusinessPartner: number, BPTaxType: `${country}0`, BPTaxNumber: vat })),
    A_BusinessPartnerBank: mine.map(({ number, name, account, country, city }) => ({ BusinessPartner: number, BankIdentification: '0001', BankCountryKey: country, BankName: 'Musterbank', BankNumber: '37040044', BankAccountHolderName: name, IBAN: account, BankAccount: '', CityName: city })),
    A_PurchaseOrder: ORDERS.map(({ number, supplier, currency }) => ({ ...START.A_PurchaseOrder![0]!, PurchaseOrder: number, Supplier: SUPPLIERS[supplier].number, DocumentCurrency: currency, PurchaseOrderDate: '2026-11-20', CreationDate: '2026-11-20' })),
    A_PurchaseOrderItem: ORDERS.flatMap(({ number, currency, taxPercent, items }) => items.map(({ item, text, quantity, price, priceFor }) => ({
      ...START.A_PurchaseOrderItem![0]!, PurchaseOrder: number, PurchaseOrderItem: item.padStart(5, '0'), PurchaseOrderItemText: text, OrderQuantity: String(quantity), NetPriceAmount: price, NetPriceQuantity: String(priceFor), DocumentCurrency: currency, TaxCode: taxPercent === 0 ? 'V0' : 'V1',
    }))),
    // the warehouse has counted what came
    A_MaterialDocumentHeader: ORDERS.map(({ number }) => ({ MaterialDocumentYear: '2026', MaterialDocument: `50${number.slice(2)}`, DocumentDate: '2026-11-30', PostingDate: '2026-11-30', CreationDate: '2026-11-30', CreatedByUser: 'MIA', MaterialDocumentHeaderText: '', ReferenceDocument: `LS-${number.slice(-4)}`, GoodsMovementCode: '01' })),
    A_MaterialDocumentItem: ORDERS.flatMap(({ number, supplier, items }) => items.filter(({ came }) => came > 0).map(({ item, came }, index) => ({
      MaterialDocumentYear: '2026', MaterialDocument: `50${number.slice(2)}`, MaterialDocumentItem: String(index + 1), Material: 'TG11', Plant: '1010', StorageLocation: '101A', Batch: '', GoodsMovementType: '101', InventoryStockType: '', Supplier: SUPPLIERS[supplier].number, Customer: '',
      PurchaseOrder: number, PurchaseOrderItem: item.padStart(5, '0'), GoodsMovementRefDocType: 'B', EntryUnit: 'PC', QuantityInEntryUnit: String(came), IsCompletelyDelivered: false, MaterialDocumentItemText: '', GoodsMovementIsCancelled: false, ReversedMaterialDocumentYear: '', ReversedMaterialDocument: '',
    }))),
  }
}

export interface InvoiceDesk {
  apps: FakeApps
  /** The services as this company has them, with its own orders. */
  world: World
  /** What its area has in the settings of the Runtime. */
  area(businessUrl: string): Record<string, unknown> & { connections: Record<string, object> }
  /** The emails in this folder, the newest last. */
  mails(folder: string): string[]
  /** The database of the buyers gives no answer any more, or gives one again. */
  buyers(areThere: boolean): Promise<void>
  /** Nobody takes the emails for this folder any more, or somebody does again. */
  mailServer(folder: string, isThere: boolean): void
  /** Says in the made-up Slack where the Runtime listens, as somebody writes it on the page of the app. */
  nameTheBot(runtime: string): Promise<void>
  close(): Promise<void>
}
export async function openInvoiceDesk(warehouseUrl: string): Promise<InvoiceDesk> {
  // a try of a draft gets a finance system of its own, with the same suppliers and orders
  const apps = await startFakeApps({ port: 0, worldsBegin: { sap: books() } })
  const world = apps.openWorld({ sap: books() })
  const database = new URL(warehouseUrl)
  // each company has a login of its own, because several may be there at once
  const buyer = `${database.pathname.slice(1)}_buyer`
  const inside = new SQL(warehouseUrl, { max: 1 })
  await inside.unsafe(`create role ${buyer} login password '${BUYING_PASSWORD}'; create schema buying;
    create table buying.suppliers (supplier text primary key, complaints int not null);
    create table buying.currencies (currency text primary key, euros numeric(12, 6) not null, places int not null);
    insert into buying.suppliers values ('${SUPPLIERS.kern.number}', 0), ('${SUPPLIERS.voss.number}', 1), ('${SUPPLIERS.blum.number}', 4), ('${SUPPLIERS.kanda.number}', 0);
    insert into buying.currencies values ('EUR', 1, 2), ('JPY', 0.0061, 0), ('USD', 0.92, 2);
    grant connect on database ${database.pathname.slice(1)} to ${buyer}; grant usage on schema buying to ${buyer}; grant select on all tables in schema buying to ${buyer}`).finally(() => inside.close())
  return {
    apps,
    world,
    mails: (folder) => (existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.txt')).map((name) => join(folder, name)).toSorted((one, other) => statSync(one).mtimeMs - statSync(other).mtimeMs).map((file) => readFileSync(file, 'utf8')) : []),
    // a login that is refused would be something else: then a run waits until an administrator has put the connection right
    async buyers(areThere) {
      const over = new SQL(warehouseUrl, { max: 1 })
      await over.unsafe(`alter role ${buyer} connection limit ${areThere ? -1 : 0}; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${buyer}'`).finally(() => over.close())
    },
    mailServer(folder, isThere) {
      const kept = `${folder}.kept`
      if (isThere) {
        rmSync(folder)
        if (existsSync(kept)) renameSync(kept, folder)
        return
      }
      if (existsSync(folder)) renameSync(folder, kept)
      writeFileSync(folder, 'no folder, so no email can lie in it')
    },
    area: (businessUrl) => ({
      features: ['files', 'memory', 'connections', 'channels', 'chat', 'flows'],
      // a chat program that is made up may only be asked in such an area. There an agent needs nobody who answers for it; companies A and D show how that is given
      forTests: true,
      // an invoice says where the money shall go, and the archive takes it as it came. A model still sees a sign in place of the account
      content: { places: { to_system: { iban: 'let_through' } } },
      connections: {
        books: { kind: 'app', settings: { app: 'sap-s4hana', sign_in: 'key', fields: { host: DEV_SAP.host, client: DEV_SAP.client, user: DEV_SAP.user }, made_up: world.url }, secret: { env: 'ACCEPTANCE_BOOKS_KEY' }, test: { worlds: `${apps.url}/_dev/worlds`, system: 'sap' } },
        buying: { kind: 'sql', settings: { system: 'postgresql', host: database.hostname, port: Number(database.port || 5432), database: database.pathname.slice(1), user: buyer, tls: 'off' }, secret: { env: 'ACCEPTANCE_BUYING_PASSWORD' }, test: true },
        archive: { kind: 'http', settings: { url: `${businessUrl}/filely`, sign_in: { header: 'X-Api-Key' } }, secret: { env: 'ACCEPTANCE_ARCHIVE_KEY' }, test: { worlds: `${businessUrl}/_dev/worlds`, system: 'filely' } },
      },
      channels: {
        slack: { name: 'Finance agents', agents: [], botToken: { env: 'ACCEPTANCE_SLACK_TOKEN' }, signingSecret: { env: 'ACCEPTANCE_SLACK_SIGNING' }, approvals: 'all', alsoForGood: true, questions: true, madeUp: world.url },
      },
      // Olivia looks after the server and is the finance lead, Adam looks after the agents, Mia looks at what is in doubt, Victor reads the records. Eddie has nothing to do with it
      roles: {
        administrator: { people: ['owner@acme.test'] },
        operator: { people: ['admin@acme.test'] },
        builder: { people: ['admin@acme.test'] },
        auditor: { people: ['viewer@acme.test'] },
        approver: { people: ['admin@acme.test'] },
        accounts: { people: ['member@acme.test'] },
        'accounts-lead': { people: ['admin@acme.test'] },
        'finance-lead': { people: ['owner@acme.test'] },
        'finance-head': { people: ['admin@acme.test'] },
        employee: { people: ['editor@acme.test'] },
      },
    }),
    async nameTheBot(runtime) {
      const slack = `${runtime}/api/v1/channels/slack/finance`
      await world.do('slack', 'app', { request_url: slack, interactivity_url: slack, commands_url: slack })
    },
    async close() {
      await apps.stop()
      const last = new SQL(warehouseUrl, { max: 1 })
      await last.unsafe(`drop owned by ${buyer}; drop role ${buyer}`).finally(() => last.close())
    },
  }
}

// ── The model ────────────────────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Plays the reader of the invoice desk. It says what stands in the papers, and nothing else: it counts nothing, and what it cannot find is "?". */
export const playInvoiceReader: FakeResponder = (body) => {
  const messages = (body?.messages ?? []) as Array<{ role: string; content: unknown }>
  if (!messages.some((message) => message.role !== 'user' && messageText(message).includes('You read the papers of an invoice for the people who pay it.'))) return undefined
  const told = messages.filter(({ role }) => role === 'user').map(messageText).join('\n')
  // a table has its cells between lines, a scan has what stands side by side
  const text = told.replace(/ *\| */g, ' ').replace(/^ +/gm, '')
  // what the program was not sure of stands behind its line
  const plain = text.replace(/ ?\[not sure: [^\]\n]*\]/g, '')
  const one = (pattern: RegExp): string => pattern.exec(plain)?.[1]?.trim() ?? '?'
  const [, day, month, year] = /Date\W+(\d{1,2}) (\w+) (\d{4})/.exec(plain) ?? []
  const lines = [...plain.matchAll(/^(45\d{8}) (\d{1,5}) (.+?) (\d+) (\d+(?:\.\d\d)?) (\d+(?:\.\d\d)?)$/gm)].map(([, order, item, what, quantity, price, amount]) => ({ order, item, text: what!.slice(0, 50), quantity, price, amount }))
  const amount = (word: string): string => one(new RegExp(`^${word}\\W+(\\d+(?:\\.\\d\\d)?) ?[A-Z]{3}`, 'm'))
  const total = amount('Total')
  const known = total !== '?'
  const unsure = [...text.matchAll(/\[not sure: ([^\]\n]*)\]/g)].flatMap(([, words]) => words!.split(', '))
  const unread = [...told.matchAll(/not read: ((?:"[^"\n]+"(?:, )?)+)/g)].flatMap(([, names]) => [...names!.matchAll(/"([^"]+)"/g)].map(([, name]) => name!))
  return {
    content: JSON.stringify({
      supplier: one(/^(.+ (?:GmbH|KG|K\.K\.|W\.L\.L\.|Ltd))$/m), tax_number: one(/VAT number\W+(\w+)/).replace('?', '-'), number: one(/^Invoice (\S+)$/m).slice(0, 16),
      day: day ? `${year}-${String(MONTHS.indexOf(month!) + 1).padStart(2, '0')}-${day.padStart(2, '0')}` : '2026-01-01', currency: /^Total\W+[\d.]+ ?([A-Z]{3})/m.exec(plain)?.[1] ?? 'EUR',
      account: one(/pay to the account (.+)$/m).replace('?', '-').slice(0, 40), lines, net: known ? amount('Net') : '0', tax_percent: Number(/^Tax (\d+) ?%/m.exec(plain)?.[1] ?? 0), tax: known ? one(/^Tax \d+ ?%\W+(\d+(?:\.\d\d)?)/m) : '0', total: known ? total : '0',
      unsure: [...new Set(unsure)].slice(0, 50), unread: unread.length > 0 ? [...new Set(unread)] : known ? [] : ['the papers'],
    }),
  }
}
