/** The made-up SAP with the small company of `random-questions.ts` in a service that somebody has made for it, with German names and in both versions of OData. */
import { type FakeApps, type World } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SAP } from '../../../../../../../infra/dev/fake-apps/sap.ts'
import { ownPath } from '../../../../../../../infra/dev/fake-apps/sap/own-services.ts'
import type { OwnField } from '../../../../../../../infra/dev/fake-apps/sap/tables.ts'
import { Sap } from '../sap.ts'
import { NOW } from './compare.ts'
import { addedAs, isRate, type MadeUpTable } from './made-up-app.ts'

/** What the fields of the small company are called there. */
export const NAMES = {
  Account: 'Kunden', Person: 'Mitarbeiter', Opportunity: 'Auftraege', Id: 'Nummer', Name: 'Bezeichnung', Region__c: 'Region', Revenue: 'Umsatz', IsActive: 'Aktiv', CreatedDate: 'AngelegtAm', ParentId: 'Konzern', City: 'Ort', AccountId: 'Kunde', StageName: 'Status',
  Amount: 'Netwr', CloseDate: 'Liefertermin', IsWon: 'Gewonnen', OwnerId: 'Verkaeufer', Seats: 'Plaetze', Notes: 'Notiz', Chance: 'Wahrsch', Level: 'Stufe', Invoice: 'Rechnung', Moved: 'NeueNummer', Entered: 'ErfasstAm',
  ...addedAs((name) => `Abgleich_${name}`),
} as const
const LABELS: Readonly<Record<string, string>> = { Netwr: 'Nettowert', Kunde: 'Auftraggeber', Wahrsch: 'Wahrscheinlichkeit in %', AngelegtAm: 'Angelegt am' }
export const SERVICE = 'Z_VERTRIEB_SRV'
export type Version = 2 | 4

/** Numbers and boxes always have a value there, and only version 4 has a word for the others. */
export const asInSap = (tables: readonly MadeUpTable[], version: Version): MadeUpTable[] => tables.map((table) => ({
  ...table, rows: table.rows.map((row) => row.map((cell, at) => { const { type } = table.fields[at]!; return cell !== null ? cell : type === 'yes_no' ? 'false' : version === 2 && ['decimal', 'whole', 'double'].includes(type) ? '0' : null })),
}))

/** As `begin` of the made-up SAP takes it. */
export function startOf(tables: readonly MadeUpTable[], version: Version, more: { page?: number; sums?: boolean } = {}) {
  const named = (name: string): string => NAMES[name as keyof typeof NAMES]
  const typeOf = (type: string): OwnField => {
    switch (type) {
      case 'decimal': return { type: 'Edm.Decimal', precision: 15, scale: 2, nullable: version === 4 }
      case 'whole': return { type: 'Edm.Int32', nullable: version === 4 }
      case 'double': return { type: 'Edm.Double', nullable: version === 4 }
      case 'yes_no': return { type: 'Edm.Boolean' }
      case 'day': return version === 2 ? { type: 'Edm.DateTime', precision: 0, format: 'Date' } : { type: 'Edm.Date', nullable: true }
      case 'moment': return { type: 'Edm.DateTimeOffset', precision: 0, nullable: true }
      default: return { type: 'Edm.String', length: 40 }
    }
  }
  const sets = Object.fromEntries(tables.map(({ name, fields, rows }) => [named(name), {
    key: ['Nummer'], ...more, label: { Account: 'Kunde', Person: 'Mitarbeiter', Opportunity: 'Auftrag' }[name]!,
    fields: Object.fromEntries(fields.map((field) => [named(field.name), { ...typeOf(field.type), ...(isRate(field) && { precision: field.digits![0], scale: field.digits![1] }), label: LABELS[named(field.name)] ?? named(field.name), ...(field.not?.has('filter') && { filterable: false, sortable: false }) }])),
    refs: Object.fromEntries(fields.flatMap(({ name: field, to }) => (to ? [[named(field), { set: named(to[0]!.table), to: 'Nummer' }]] : []))),
    rows: rows.map((row) => Object.fromEntries(fields.flatMap((field, at) => { const value = row[at] ?? null; return value === null ? [] : [[named(field.name), field.type === 'yes_no' ? value === 'true' : value]] }))),
  }]))
  return { sap: { services: { [SERVICE]: { version, sets } } } }
}

export interface SapWorld {
  world: World
  app: Sap
  /** One more, which has asked nothing yet. */
  another(change?: { user?: string; fetch?: typeof fetch; services?: readonly string[]; password?: string }): Sap
}
const KEYS: Readonly<Record<string, string>> = { [DEV_SAP.user]: 'adam', MIA: 'mia', VICTOR: 'victor' }
export function sapWorld(apps: FakeApps, start: Record<string, unknown>, services: readonly string[] = [ownPath(SERVICE, 2)]): SapWorld {
  const world = apps.openWorld(start)
  const another: SapWorld['another'] = ({ user = DEV_SAP.user, fetch: by = fetch, services: some = services, password = deskToken('sap', KEYS[user]!) } = {}) =>
    new Sap({ base: world.at(DEV_SAP.host), services: some, client: DEV_SAP.client, around: { fetch: by, now: () => NOW, kept: new Map() }, signIn: async () => ({ authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }) })
  return { world, app: another(), another }
}
export { ownPath }
