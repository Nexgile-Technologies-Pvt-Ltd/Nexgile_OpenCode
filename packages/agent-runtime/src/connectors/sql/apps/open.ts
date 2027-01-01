/**
 * Opens a connection to a system that is no database, by its settings (`settings.ts`). Each signs in with an account that can only read, over HTTPS alone, and the first
 * question shows whether the account is taken.
 */
import type { Around, Session } from '../driver.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_SECONDS, servicesIn, type AppSystem, type SettingsOf, wayOf } from '../settings.ts'
import { entraAccess, ofAzure } from '../sqlserver-access.ts'
import { beforeAsking } from '../warehouse/asked.ts'
import { baseOf, byOAuth, trusting } from '../warehouse/service.ts'
import type { App } from './app.ts'
import type { ClientOptions } from './client.ts'
import { Dynamics } from './dynamics.ts'
import { Salesforce } from './salesforce.ts'
import { Sap } from './sap.ts'
import { ServiceNow } from './servicenow.ts'
import { AppSession } from './session.ts'
import { workOut } from './work-out.ts'

type SignIn = ClientOptions['signIn']

const byToken = (token: (refused: boolean) => Promise<string>): SignIn => async (refused) => ({ authorization: `Bearer ${await token(refused)}` })
/** A person who signed in on a page of the system. Whoever keeps their sign-in renews it. */
const byPerson = (access: NonNullable<Around['access']>): SignIn => {
  let last: string | null = null
  return byToken(async (refused) => (last = await access(refused ? last : null)))
}
/** Whoever signed in there, when it is asked with their own sign-in, and the program of the connection otherwise. */
const asPersonOr = (program: SignIn, { access }: Pick<Around, 'access'>): SignIn => (access === undefined ? program : byPerson(access))
const byPassword = (user: string, password: string): SignIn => () => Promise.resolve({ authorization: `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}` })

const opener = <System extends AppSystem>(made: (settings: SettingsOf<System>, secret: DatabaseSecret, at: { base: string; around: Around }) => App) =>
  async (own: SettingsOf<System>, secret: DatabaseSecret, signal: AbortSignal, given: Around): Promise<Session> => {
    const settings: SettingsOf<AppSystem> = own
    const around = { ...given, fetch: trusting(given.fetch, settings) }
    const app = made(own, secret, { base: baseOf(settings), around })
    const session = new AppSession({ app, around, workOut, zone: settings.time_zone ?? 'UTC', mostCalls: settings.most_calls, readMs: (settings.most_seconds ?? MOST_SECONDS) * 1000 })
    try {
      await session.inspect(signal)
      return session
    } catch (error) {
      throw beforeAsking(error)
    }
  }

/** https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_oauth_client_credentials_flow.htm */
export const openSalesforce = opener<'salesforce'>((settings, { password }, { base, around }) => new Salesforce({ base, around, signIn: asPersonOr(byToken(byOAuth('Salesforce', { token_url: `${base}/services/oauth2/token`, client_id: settings.client_id, client_in: 'body' }, password, around)), around) }))

export const openSap = opener<'sap'>((settings, { password }, { base, around }) => new Sap({
  base, around, services: servicesIn(settings.services), client: settings.client, language: settings.language,
  signIn: wayOf(settings) === 'oauth' ? byToken(byOAuth('SAP', { token_url: settings.token_url!, client_id: settings.client_id!, ...(settings.scope !== undefined && { scope: settings.scope }) }, password, around)) : byPassword(settings.user!, password),
}))

/** https://www.servicenow.com/docs/bundle/zurich-platform-security/page/administer/security/concept/c_OAuthApplications.html */
export const openServiceNow = opener<'servicenow'>((settings, { password }, { base, around }) => new ServiceNow({
  base, around, signIn: wayOf(settings) === 'oauth' ? asPersonOr(byToken(byOAuth('ServiceNow', { token_url: `${base}/oauth_token.do`, client_id: settings.client_id!, client_in: 'body' }, password, around)), around) : byPassword(settings.user!, password),
}))

/** The clouds of Microsoft beside the usual one: https://learn.microsoft.com/power-platform/admin/new-datacenter-regions */
export const entraOf = (host: string): string => (/\.microsoftdynamics\.us$/i.test(host) ? 'https://login.microsoftonline.us' : /\.dynamics\.cn$/i.test(host) ? 'https://login.partner.microsoftonline.cn' : 'https://login.microsoftonline.com')
export const openDynamics = opener<'dynamics'>((settings, secret, { base, around }) => {
  const access = entraAccess({ ...settings, sign_in: settings.sign_in ?? 'oauth' }, { signIn: settings.sign_in_url ?? entraOf(settings.host), audience: `https://${settings.host}` }, secret, around)
  let last: string | null = null
  return new Dynamics({ base, around, signIn: asPersonOr(byToken(async (refused) => (last = await access.token(refused ? last : null).catch((error: unknown) => { throw ofAzure(error) }))), around) })
})
