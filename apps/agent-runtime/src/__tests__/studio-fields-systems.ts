/** Connections of an area for tests to the made-up systems of infra/dev/fake-apps, for the tests about the fields of a company (CNX-8). */
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'

export const SYSTEM_SECRETS = { SALESFORCE: DEV_SALESFORCE.clientSecret, INTERCOM: deskToken('intercom', 'mia'), WRONG: 'no-key-of-anybody', TODOIST: 'a-made-up-key' }

/** As they stand below `connections:`. Three of them can be asked for fields, one with a wrong key, and three cannot. */
export function systemsOf(madeUp: string): string {
  const site = `fields: { site: ${DEV_SALESFORCE.site} }, made_up: "${madeUp}"`
  const desk = `settings: { app: intercom, sign_in: key, fields: { region: api }, made_up: "${madeUp}" }`
  return `      salesforce: { kind: app, settings: { app: salesforce, sign_in: { program: { client_id: ${DEV_SALESFORCE.clientId} } }, ${site} }, secret: { env: SALESFORCE }, test: true }
      desk: { kind: app, ${desk}, secret: { env: INTERCOM }, test: true }
      wrong-key: { kind: app, ${desk}, secret: { env: WRONG }, test: true }
      each-person: { kind: app, settings: { app: salesforce, sign_in: { person: { client_id: ${DEV_SALESFORCE.clientId} } }, ${site} }, secret: { env: SALESFORCE }, test: true }
      to-dos: { kind: app, settings: { app: todoist, sign_in: key, made_up: "${madeUp}" }, secret: { env: TODOIST }, test: true }
      shop: { kind: http, settings: { url: "https://shop.example.com", sign_in: none } }
`
}
