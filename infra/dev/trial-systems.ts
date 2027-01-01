/**
 * The made-up systems in the machine of a trial (HST-1, HST-2; docs/agents/trial-runtime.md; infra/trial/index.ts starts them): the accounting and the service desk of fake-business.ts, and the
 * ready connections of fake-apps.ts, which start when a release needs one. They listen on this machine alone, and their keys are made up and in the repository.
 */
import type { GivenAccount } from '../../packages/agent-runtime/src/connectors/person/index.ts'
import type { SystemsBeside } from '../../apps/agent-runtime/src/trial/machine.ts'
import type { WantedSystem } from '../../apps/agent-runtime/src/trial/releases.ts'
import type { TrialApp } from '../../packages/agent-spec/src/trial/index.ts'
import { asanaToken, DEV_ASANA, DEV_BOX, DEV_ENTRA, DEV_GOOGLE, DEV_INSTAGRAM, DEV_JIRA, DEV_LINKEDIN, DEV_SHOPIFY, DEV_STRIPE, DEV_TRELLO, DEV_X, type FakeApps, jiraToken, shopifyToken, startFakeApps, stripeKey, trelloToken } from './fake-apps.ts'
import { apolloKey } from './fake-apps/apollo.ts'
import { deskToken } from './fake-apps/desk.ts'
import { DEV_DOCUSIGN, docusignUser } from './fake-apps/docusign.ts'
import { DEV_DYNAMICS } from './fake-apps/dynamics.ts'
import { DEV_GOOGLE_MAPS, googleMapsKey } from './fake-apps/google-maps.ts'
import { instantlyKey } from './fake-apps/instantly.ts'
import { algoliaKey, DEV_ALGOLIA } from './fake-apps/algolia.ts'
import { contentfulToken, DEV_CONTENTFUL } from './fake-apps/contentful.ts'
import { DEV_N8N, n8nKey, n8nPassphrase } from './fake-apps/n8n.ts'
import { DEV_SALESFORCE } from './fake-apps/salesforce.ts'
import { DEV_SAP } from './fake-apps/sap.ts'
import { DEV_SUCCESSFACTORS } from './fake-apps/successfactors.ts'
import { DEV_WORKDAY } from './fake-apps/workday.ts'
import { DEV_LEDGERLY, DEV_SERVICELY, startFakeBusiness } from './fake-business.ts'

type World = ReturnType<FakeApps['openWorld']>
interface MadeUpApp {
  /** Its name in fake-apps.ts, where that is another one than in the catalogue. */
  service?: 'google' | 'google_maps' | 'hacker_news' | 'sap'
  settings: object
  /** Or the key whose other half an administrator registers over there, in each world anew. */
  secret: string | null | ((world: World) => Promise<string>)
  /** Whose account the area has there, where an administrator would agree to it in a browser. */
  account?: string
}
/** A connection with the app of the company at a system, where an administrator agrees to the account. */
const agreed = (client: string, secret: string, account = 'mia'): MadeUpApp => ({ settings: { sign_in: { area: { client_id: client } } }, secret, account })
/** The answer of a command of the made-up services, such as the key that it has made. */
const saidBy = async (world: World, service: 'docusign' | 'successfactors' | 'workday', command: string, field: string): Promise<string> => ((await world.do(service, command)) as Record<string, string>)[field]!

/** The access of somebody there, as the sign-in service gives it to whoever has agreed. */
async function accountIn({ url }: World, system: string, account: string): Promise<GivenAccount> {
  const answer = await fetch(`${url}/_dev/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system, account }) })
  if (!answer.ok) throw new Error(`the made-up ${system} gives no account: ${await answer.text()}`)
  const { access_token: access, refresh_token: refresh = null, expires_in: seconds = null } = (await answer.json()) as { access_token: string; refresh_token?: string; expires_in?: number }
  return { access, refresh, seconds }
}

/** How somebody signs in at each of them, as the settings of a ready connection say it. */
const APPS: Record<TrialApp, MadeUpApp> = {
  apollo: { settings: { sign_in: 'key' }, secret: apolloKey('fabrikam') },
  asana: { settings: { sign_in: 'key', fields: { workspace: DEV_ASANA.workspace } }, secret: asanaToken('olivia') },
  jira: { settings: { sign_in: 'key', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site } }, secret: jiraToken('olivia', true) },
  trello: { settings: { sign_in: 'key', fields: { api_key: DEV_TRELLO.key } }, secret: trelloToken('olivia') },
  instantly: { settings: { sign_in: 'key' }, secret: instantlyKey('fabrikam') },
  instagram: agreed(DEV_INSTAGRAM.clientId, DEV_INSTAGRAM.clientSecret),
  algolia: { settings: { sign_in: 'key', fields: { app: DEV_ALGOLIA.fabrikam, region: 'us' } }, secret: algoliaKey() },
  contentful: { settings: { sign_in: 'key', fields: { host: 'contentful.com', space: DEV_CONTENTFUL.fabrikam, environments: 'master' } }, secret: contentfulToken() },
  n8n: { settings: { sign_in: 'key', fields: { host: DEV_N8N.host } }, secret: JSON.stringify({ key: n8nKey(), signing_key: n8nPassphrase() }) },
  linkedin: agreed(DEV_LINKEDIN.clientId, DEV_LINKEDIN.clientSecret),
  x: agreed(DEV_X.clientId, DEV_X.clientSecret),
  youtube: { service: 'google', ...agreed(DEV_GOOGLE.client.clientId, DEV_GOOGLE.client.clientSecret) },
  arxiv: { settings: { sign_in: 'none' }, secret: null },
  'hacker-news': { service: 'hacker_news', settings: { sign_in: 'none' }, secret: null },
  'google-maps': { service: 'google_maps', settings: { sign_in: 'key', fields: { project: DEV_GOOGLE_MAPS.project } }, secret: googleMapsKey() },
  zendesk: { settings: { sign_in: 'key', fields: { site: 'acme' } }, secret: deskToken('zendesk', 'mia') },
  freshdesk: { settings: { sign_in: 'key', fields: { site: 'acme' } }, secret: deskToken('freshdesk', 'mia') },
  hubspot: { settings: { sign_in: 'key' }, secret: deskToken('hubspot', 'mia') },
  intercom: { settings: { sign_in: 'key', fields: { region: 'api' } }, secret: deskToken('intercom', 'mia') },
  salesforce: { settings: { sign_in: { program: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site } }, secret: DEV_SALESFORCE.clientSecret },
  dynamics: { settings: { sign_in: { program: { client_id: DEV_ENTRA.connections.clientId } }, fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant } }, secret: DEV_ENTRA.connections.clientSecret },
  'sap-s4hana': { service: 'sap', settings: { sign_in: 'key', fields: { host: DEV_SAP.host, client: DEV_SAP.client, user: DEV_SAP.user } }, secret: deskToken('sap', 'adam') },
  stripe: { settings: { sign_in: 'key', fields: { account: DEV_STRIPE.account } }, secret: stripeKey('adam') },
  shopify: { settings: { sign_in: 'key', fields: { shop: DEV_SHOPIFY.shop } }, secret: shopifyToken('adam') },
  box: { settings: { sign_in: { program: { client_id: DEV_BOX.clientId } }, fields: { enterprise: DEV_BOX.enterprise } }, secret: DEV_BOX.clientSecret },
  workday: {
    settings: { sign_in: { certificate: { client_id: DEV_WORKDAY.clientId, user: DEV_WORKDAY.account } }, fields: { host: DEV_WORKDAY.host, pages: DEV_WORKDAY.pages, tenant: DEV_WORKDAY.tenant } },
    secret: (world) => saidBy(world, 'workday', 'certificate', 'private_key'),
  },
  successfactors: {
    settings: { sign_in: { certificate: { client_id: DEV_SUCCESSFACTORS.clientId, user: DEV_SUCCESSFACTORS.user } }, fields: { host: DEV_SUCCESSFACTORS.host, company: DEV_SUCCESSFACTORS.company } },
    secret: (world) => saidBy(world, 'successfactors', 'certificate', 'secret'),
  },
  docusign: {
    settings: { sign_in: { certificate: { client_id: DEV_DOCUSIGN.clientId, user: docusignUser('mia') } }, fields: { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account } },
    secret: (world) => saidBy(world, 'docusign', 'rsa_key', 'private_key'),
  },
}
const DESK_USER = 'svc.agents'

export interface TrialSystems extends SystemsBeside {
  stop(): Promise<void>
}

export async function startSystems(): Promise<TrialSystems> {
  const business = await startFakeBusiness({ port: 0 })
  let apps: FakeApps | null = null
  let worlds: Array<{ close(): void }> = []
  const worldWith = <T extends { close(): void }>(world: T): T => (worlds.push(world), world)

  /**
   * A system with the data that the examples of a package bring. Somebody wrote those for a test, where nobody asks whether this system could hold them: it may lack a field that they have.
   * Then it begins with its own data, because a release is worth trying without them too.
   */
  const beginWith = <T extends { close(): void }>(open: (start: Record<string, unknown>) => T, system: string, begins: WantedSystem['begins']): { world: T; ownData: boolean } => {
    if (begins !== null) {
      try {
        return { world: worldWith(open({ [system]: begins })), ownData: false }
      } catch {
        // what is wrong with it says the test of the package, and nothing was opened
      }
    }
    return { world: worldWith(open({})), ownData: begins !== null }
  }
  const ofBusiness = (system: 'ledgerly' | 'servicely', begins: WantedSystem['begins']): { url: string; test: object; ownData: boolean } => {
    const { world, ownData } = beginWith((start) => business.openWorld(start), system, begins)
    return { url: world.urls[system], test: { worlds: `${business.url}/_dev/worlds`, system }, ownData }
  }
  const one = async ({ name, system, begins }: WantedSystem): Promise<Awaited<ReturnType<SystemsBeside['connect']>>[number]> => {
    if (system === 'ledgerly') {
      const { url, test, ownData } = ofBusiness('ledgerly', begins)
      return { name, connection: { kind: 'http', settings: { url, sign_in: { header: 'X-Api-Key' } }, test }, secret: DEV_LEDGERLY.apiKeys.clerk, ownData }
    }
    if (system === 'servicenow') {
      const { url, test, ownData } = ofBusiness('servicely', begins)
      return { name, connection: { kind: 'servicenow', settings: { url, sign_in: { basic: { user: DESK_USER } } }, test }, secret: DEV_SERVICELY.users[DESK_USER].password, ownData }
    }
    const all = (apps ??= await startFakeApps({ port: 0 }))
    const { service = system, settings, secret, account } = APPS[system]
    const { world, ownData } = beginWith((start) => all.openWorld(start), service, begins)
    return { name, connection: { kind: 'app', settings: { app: system, ...settings, made_up: world.url }, test: true }, secret: typeof secret === 'function' ? await secret(world) : secret, ownData, ...(account !== undefined && { account: await accountIn(world, service, account) }) }
  }
  return {
    async connect(wanted) {
      const before = worlds
      worlds = []
      const made = []
      for (const want of wanted) made.push(await one(want))
      for (const world of before) world.close()
      return made
    },
    async stop() {
      await Promise.all([business.stop(), apps?.stop()])
    },
  }
}
