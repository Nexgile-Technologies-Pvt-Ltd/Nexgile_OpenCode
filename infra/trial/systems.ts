/**
 * The made-up systems in the machine of a trial (HST-1, HST-2; docs/agents/trial-runtime.md): the accounting and the service desk of infra/dev/fake-business.ts, and the systems for customers of
 * infra/dev/fake-apps.ts, which start when a release needs one. They listen on this machine alone, and their keys are made up and in the repository.
 */
import type { SystemsBeside } from '../../apps/agent-runtime/src/trial/machine.ts'
import type { WantedSystem } from '../../apps/agent-runtime/src/trial/releases.ts'
import type { TrialApp } from '../../packages/agent-spec/src/trial/index.ts'
import { DEV_ENTRA, type FakeApps, startFakeApps } from '../dev/fake-apps.ts'
import { deskToken } from '../dev/fake-apps/desk.ts'
import { DEV_DYNAMICS } from '../dev/fake-apps/dynamics.ts'
import { DEV_SALESFORCE } from '../dev/fake-apps/salesforce.ts'
import { DEV_LEDGERLY, DEV_SERVICELY, startFakeBusiness } from '../dev/fake-business.ts'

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

  const ofBusiness = (system: 'ledgerly' | 'servicely', begins: WantedSystem['begins']): { url: string; test: object } => {
    const url = worldWith(business.openWorld(begins === null ? {} : { [system]: begins })).urls[system]
    return { url, test: { worlds: `${business.url}/_dev/worlds`, system } }
  }
  const one = async ({ name, system, begins }: WantedSystem): Promise<{ name: string; connection: object; secret: string }> => {
    if (system === 'ledgerly') {
      const { url, test } = ofBusiness('ledgerly', begins)
      return { name, connection: { kind: 'http', settings: { url, sign_in: { header: 'X-Api-Key' } }, test }, secret: DEV_LEDGERLY.apiKeys.clerk }
    }
    if (system === 'servicenow') {
      const { url, test } = ofBusiness('servicely', begins)
      return { name, connection: { kind: 'servicenow', settings: { url, sign_in: { basic: { user: DESK_USER } } }, test }, secret: DEV_SERVICELY.users[DESK_USER].password }
    }
    apps ??= await startFakeApps({ port: 0 })
    const { settings, secret } = APPS[system]
    const { url } = worldWith(apps.openWorld(begins === null ? {} : { [system]: begins }))
    return { name, connection: { kind: 'app', settings: { app: system, ...settings, made_up: url }, test: true }, secret }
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
