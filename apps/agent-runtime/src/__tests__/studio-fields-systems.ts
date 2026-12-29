/** Connections of an area for tests to the made-up systems of infra/dev/fake-apps, for the tests about the fields of a company (CNX-8) and about what it has set up (CNX-7). */
import { DEV_JIRA, jiraToken } from '../../../../infra/dev/fake-apps/atlassian.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { notionToken } from '../../../../infra/dev/fake-apps/notion.ts'
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'
import { DEV_TRELLO, trelloToken } from '../../../../infra/dev/fake-apps/trello.ts'
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'

export const SYSTEM_SECRETS = { SALESFORCE: DEV_SALESFORCE.clientSecret, INTERCOM: deskToken('intercom', 'mia'), WRONG: 'no-key-of-anybody', TODOIST: 'a-made-up-key', JIRA: jiraToken('mia', true), TRELLO: trelloToken('eddie'), NOTION: notionToken('connection'), MICROSOFT: DEV_ENTRA.connections.clientSecret }

/** The company lets the program of Microsoft into one site. */
export async function openSite(apps: FakeApps): Promise<void> {
  await apps.do('microsoft', 'app', { application_permissions: ['Sites.Selected'] })
  await apps.do('microsoft', 'site', { site: 'Finance', app: 'write' })
}

/** As they stand below `connections:`. Seven of them can be asked, one with a wrong key, and three cannot. */
export function systemsOf(madeUp: string): string {
  const site = `fields: { site: ${DEV_SALESFORCE.site} }, made_up: "${madeUp}"`
  const desk = `settings: { app: intercom, sign_in: key, fields: { region: api }, made_up: "${madeUp}" }`
  return `      salesforce: { kind: app, settings: { app: salesforce, sign_in: { program: { client_id: ${DEV_SALESFORCE.clientId} } }, ${site} }, secret: { env: SALESFORCE }, test: true }
      desk: { kind: app, ${desk}, secret: { env: INTERCOM }, test: true }
      wrong-key: { kind: app, ${desk}, secret: { env: WRONG }, test: true }
      each-person: { kind: app, settings: { app: salesforce, sign_in: { person: { client_id: ${DEV_SALESFORCE.clientId} } }, ${site} }, secret: { env: SALESFORCE }, test: true }
      to-dos: { kind: app, settings: { app: todoist, sign_in: key, made_up: "${madeUp}" }, secret: { env: TODOIST }, test: true }
      tickets: { kind: app, settings: { app: jira, sign_in: key, fields: { cloud: ${DEV_JIRA.cloud}, site: ${DEV_JIRA.site} }, made_up: "${madeUp}" }, secret: { env: JIRA }, test: true }
      boards: { kind: app, settings: { app: trello, sign_in: key, fields: { api_key: ${DEV_TRELLO.key} }, made_up: "${madeUp}" }, secret: { env: TRELLO }, test: true }
      notes: { kind: app, settings: { app: notion, sign_in: key, made_up: "${madeUp}" }, secret: { env: NOTION }, test: true }
      office: { kind: app, settings: { app: microsoft-365, sign_in: { program: { client_id: ${DEV_ENTRA.connections.clientId}, acts_for: [invoices@fabrikam.test] } }, fields: { tenant: ${DEV_ENTRA.tenantId} }, made_up: "${madeUp}" }, secret: { env: MICROSOFT }, test: true }
      shop: { kind: http, settings: { url: "https://shop.example.com", sign_in: none } }
`
}
