/**
 * The made-up systems in the machine of a trial (HST-1, HST-2; docs/agents/trial-runtime.md; infra/trial/index.ts starts them): the accounting and the service desk of fake-business.ts, and the
 * systems for customers of fake-apps.ts, which start when a release needs one. They listen on this machine alone, and their keys are made up and in the repository.
 */
import type { SystemsBeside } from '../../apps/agent-runtime/src/trial/machine.ts'
import type { WantedSystem } from '../../apps/agent-runtime/src/trial/releases.ts'
import type { TrialApp } from '../../packages/agent-spec/src/trial/index.ts'
import { DEV_ENTRA, type FakeApps, startFakeApps } from './fake-apps.ts'
import { deskToken } from './fake-apps/desk.ts'
import { DEV_DYNAMICS } from './fake-apps/dynamics.ts'
import { DEV_SALESFORCE } from './fake-apps/salesforce.ts'
import { DEV_LEDGERLY, DEV_SERVICELY, startFakeBusiness } from './fake-business.ts'

/** How somebody signs in at each of them, as the settings of a ready connection say it. */
const APPS: Record<TrialApp, { settings: object; secret: string }> = {
  zendesk: { settings: { sign_in: 'key', fields: { site: 'acme' } }, secret: deskToken('zendesk', 'mia') },
  freshdesk: { settings: { sign_in: 'key', fields: { site: 'acme' } }, secret: deskToken('freshdesk', 'mia') },
  hubspot: { settings: { sign_in: 'key' }, secret: deskToken('hubspot', 'mia') },
  intercom: { settings: { sign_in: 'key', fields: { region: 'api' } }, secret: deskToken('intercom', 'mia') },
  salesforce: { settings: { sign_in: { program: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site } }, secret: DEV_SALESFORCE.clientSecret },
  dynamics: { settings: { sign_in: { program: { client_id: DEV_ENTRA.connections.clientId } }, fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant } }, secret: DEV_ENTRA.connections.clientSecret },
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
  const one = async ({ name, system, begins }: WantedSystem): Promise<{ name: string; connection: object; secret: string; ownData: boolean }> => {
    if (system === 'ledgerly') {
      const { url, test, ownData } = ofBusiness('ledgerly', begins)
      return { name, connection: { kind: 'http', settings: { url, sign_in: { header: 'X-Api-Key' } }, test }, secret: DEV_LEDGERLY.apiKeys.clerk, ownData }
    }
    if (system === 'servicenow') {
      const { url, test, ownData } = ofBusiness('servicely', begins)
      return { name, connection: { kind: 'servicenow', settings: { url, sign_in: { basic: { user: DESK_USER } } }, test }, secret: DEV_SERVICELY.users[DESK_USER].password, ownData }
    }
    const all = (apps ??= await startFakeApps({ port: 0 }))
    const { settings, secret } = APPS[system]
    const { world, ownData } = beginWith((start) => all.openWorld(start), system, begins)
    return { name, connection: { kind: 'app', settings: { app: system, ...settings, made_up: world.url }, test: true }, secret, ownData }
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
