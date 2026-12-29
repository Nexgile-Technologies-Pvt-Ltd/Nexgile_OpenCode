/**
 * The package of an office that works in Microsoft 365 (CNX-4), for tests with a whole program and the made-up Microsoft. A program works in the mailbox for
 * invoices and in the site Finance, and in no other place.
 */
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { type Decided, entryOf, filesOfOffice } from './google-office.ts'

export const MICROSOFT = 'microsoft-365'
export const [INVOICES, DESK] = ['invoices@fabrikam.test', 'service-desk@fabrikam.test'] as const
/** The rights that an administrator of the company gives the program: the library and the lists of a site need its own yes too. */
export const RIGHTS = ['Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', 'Sites.Selected', 'Tasks.ReadWrite.All', 'User.Read.All']
const [CLIENT, FIELDS] = [DEV_ENTRA.connections.clientId, `fields: { tenant: ${DEV_ENTRA.tenantId} }`]

/** `fixed`: what the package says to Microsoft, such as the mailbox, and no agent chooses. */
export const entry = (id: string, { fixed = {}, connection, ...decided }: Omit<Decided, 'who'> & { fixed?: Record<string, string>; connection?: string }): [path: string, text: string] => entryOf(MICROSOFT, id, decided, fixed, connection)

/** What the package says of the connection with which its program works by itself. */
export const OFFICE = { kind: 'app', app: MICROSOFT, title: 'Microsoft of the office', access: 'itself' }
export const microsoftFiles = (...own: Array<[path: string, text: string]>): Record<string, string> => filesOfOffice({
  office: OFFICE,
  mine: { kind: 'app', app: MICROSOFT, title: 'My own Microsoft', access: 'person' },
}, ...own)

/** The lines of the area: the connection of the program, which hears of new mails at once, and that with which each person signs in. `only`: what fields may hold. */
export const microsoftLines = ({ url }: Pick<FakeApps, 'url'>, only: Record<string, Record<string, string[]>> = {}): string =>
  `      office: { kind: app, settings: { app: ${MICROSOFT}, sign_in: { program: { client_id: ${CLIENT}, acts_for: [${INVOICES}] } }, ${FIELDS}, only: ${JSON.stringify(only)}, made_up: "${url}" }, secret: { env: GRAPH_SECRET }, events: { secret: { env: MAIL_EVENTS } }, test: true }
      mine: { kind: app, settings: { app: ${MICROSOFT}, sign_in: { person: { client_id: ${CLIENT} } }, ${FIELDS}, actions: [find-events], made_up: "${url}" }, secret: { env: GRAPH_SECRET }, test: true }`

export const MAIL_EVENTS = 'made-up-secret-of-the-office-0123456789'
/** The company says yes to the program, and so does the site Finance. Gives the secrets of the connection, and the numbers of the library and of a list in it. */
export async function microsoftCompany(apps: FakeApps): Promise<{ env: Record<string, string>; library: string; list: string }> {
  await apps.do('microsoft', 'app', { application_permissions: RIGHTS })
  await apps.do('microsoft', 'site', { site: 'Finance', app: 'write' })
  const { drive } = (await apps.do('microsoft', 'file', { in: 'Finance', path: 'Invoices/2026/Read me.txt', text: 'Invoices of the company.' })) as { drive: string }
  const { sites, lists } = apps.state('microsoft') as { sites: Array<{ name: string; id: string }>; lists: Record<string, { id: string }> }
  const list = `${sites.find(({ name }) => name === 'Finance')!.id}/${lists.Approvals!.id}`
  return { env: { GRAPH_SECRET: DEV_ENTRA.connections.clientSecret, MAIL_EVENTS }, library: drive, list }
}
