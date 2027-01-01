/** Salesforce, SAP, ServiceNow and Dynamics 365 for the browser tests (ACR-8), each at a machine of its own and with what the made-up ones have from the start. They start with the first test that asks for one. */
import type { AppSystem } from '@nexgile/agent-runtime/connectors/sql'
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_ENTRA, DYNAMICS_HOST, LOGIN_HOST } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { DEV_SALESFORCE } from '../../../../infra/dev/fake-apps/salesforce.ts'
import { DEV_SAP } from '../../../../infra/dev/fake-apps/sap.ts'
import { DEV_SERVICELY, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { type FakeDoor, openDoor } from '../../../../infra/dev/fake-door.ts'

interface Source { door: FakeDoor; others?: FakeDoor[]; settings: object; secret: string; query: string; /** How many there are from the start. */ rows: number }
interface MadeUp { apps: FakeApps; business: FakeBusiness }

const SOURCES: Readonly<Record<AppSystem, (madeUp: MadeUp) => Promise<Source>>> = {
  async salesforce({ apps }) {
    const own = apps.openWorld({})
    await own.do('salesforce', 'program', { person: 'victor' })
    return { door: openDoor(own.at(`${DEV_SALESFORCE.site}.my.salesforce.com`)), settings: { client_id: DEV_SALESFORCE.clientId }, secret: DEV_SALESFORCE.clientSecret, query: 'select count(*) as rows from Opportunity', rows: 1 }
  },
  sap: async ({ apps }) => ({
    door: openDoor(apps.openWorld({}).at(DEV_SAP.host)), settings: { services: '/sap/opu/odata/sap/API_SALES_ORDER_SRV', client: DEV_SAP.client, user: 'VICTOR' }, secret: deskToken('sap', 'victor'), query: 'select count(*) as rows from A_SalesOrder', rows: 2,
  }),
  servicenow: async ({ business }) => ({
    door: openDoor(business.openWorld({}).urls.servicely), settings: { sign_in: 'oauth', client_id: DEV_SERVICELY.oauth.clientId }, secret: DEV_SERVICELY.oauth.clientSecret, query: 'select count(*) as rows from incident', rows: 12,
  }),
  async dynamics({ apps }) {
    const own = apps.openWorld({})
    await own.do('dynamics', 'role', { person: 'app', writes: false })
    const door = openDoor(own.at(DYNAMICS_HOST))
    // the sign-in service gives a token for a machine with its real name
    const signIn = openDoor(own.at(LOGIN_HOST), { means: { [encodeURIComponent(`https://${door.host}/`)]: encodeURIComponent(`https://${DYNAMICS_HOST}/`) } })
    return { door, others: [signIn], settings: { tenant: DEV_ENTRA.tenantId, client_id: DEV_ENTRA.connections.clientId, sign_in_url: signIn.url }, secret: DEV_ENTRA.connections.clientSecret, query: 'select count(*) as rows from opportunity', rows: 1 }
  },
}

export class AppSourcesDesk {
  private readonly opened = new Map<AppSystem, Promise<Source>>()
  constructor(private readonly madeUp: () => MadeUp) {}

  private of(system: AppSystem): Promise<Source> {
    const source = this.opened.get(system) ?? SOURCES[system](this.madeUp())
    this.opened.set(system, source)
    return source
  }
  async open(system: AppSystem): Promise<{ settings: object; secret: string; query: string; answer: object[] }> {
    const { door, settings, secret, query, rows } = await this.of(system)
    return { settings: { system, host: door.host, port: door.port, tls: 'off', ...settings }, secret, query, answer: [{ rows }] }
  }
  async seen(system: AppSystem): Promise<string[]> {
    const { door, others = [] } = await this.of(system)
    return [door, ...others].flatMap(({ seen }) => seen)
  }
  async close(): Promise<void> {
    for (const { door, others = [] } of await Promise.all(this.opened.values())) await Promise.all([door, ...others].map((one) => one.stop()))
  }
}
