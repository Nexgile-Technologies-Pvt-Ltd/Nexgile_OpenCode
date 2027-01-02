/** Each of the four systems with the small company of `random-questions.ts`, as a connection with the settings and the secret that a company would have. */
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import type { FakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { DEV_ENTRA, DYNAMICS_HOST, LOGIN_HOST } from '../../../../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import { DEV_SAP } from '../../../../../../../infra/dev/fake-apps/sap.ts'
import { DEV_SERVICELY, type FakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { type FakeDoor, openDoor } from '../../../../../../../infra/dev/fake-door.ts'
import { type AppSystem, type SqlSettings, SqlSettingsSchema } from '../../settings.ts'
import * as dynamics from './dynamics-world.ts'
import { internetOf } from './internet.ts'
import type { MadeUpTable } from './made-up-app.ts'
import { company, ticked } from './random-questions.ts'
import * as salesforce from './salesforce-world.ts'
import * as sap from './sap-world.ts'
import * as serviceNow from './servicenow-world.ts'

export interface AppConnection {
  settings: SqlSettings
  password: string
  /** What the tables and fields of `random-questions.ts` are called there. */
  names: Readonly<Record<string, string>>
  tables: readonly MadeUpTable[]
  ignoresCase: boolean
  /** An amount has more digits than people see. */
  digits?: typeof DIGITS
  fetch: ReturnType<typeof internetOf>
  /** What was asked, with its address. */
  seen: string[]
  /** Where the made-up one answers, for each machine of it. */
  at: Readonly<Record<string, string>>
  /** From now on its account may change something there, or this is another one that may. Not for a system that tells nobody what an account may. */
  mayWrite?: () => Promise<Partial<Pick<AppConnection, 'settings' | 'password'>>>
  /** What an administrator does over there (`POST /_dev/…`). */
  command?: (name: string, input: Record<string, unknown>) => Promise<unknown>
}
export type OpenedApps = { apps: FakeApps; business: FakeBusiness }
const SALESFORCE = `${DEV_SALESFORCE.site}.my.salesforce.com`
const SERVICENOW = 'fabrikam.service-now.com'
const DIGITS = [22, 6] as const

/** `own`: other rows and fields in place of the small company. Each of them has a name of it, because each system has a place for those. */
export const CONNECTIONS: Readonly<Record<AppSystem, (opened: OpenedApps, more?: object, own?: readonly MadeUpTable[]) => Promise<AppConnection>>> = {
  async salesforce({ apps }, more = {}, own = company(3, 320, salesforce.idOf)) {
    const tables = ticked(own)
    const world = apps.openWorld(salesforce.startOf(tables))
    await world.do('salesforce', 'program', { person: 'victor' })
    return {
      settings: settingsOf({ system: 'salesforce', host: SALESFORCE, client_id: DEV_SALESFORCE.clientId, ...more }), password: DEV_SALESFORCE.clientSecret,
      command: (name, input) => world.do('salesforce', name, input), names: salesforce.NAMES, tables, ignoresCase: true, digits: DIGITS, mayWrite: () => world.do('salesforce', 'program', { person: 'adam' }).then(() => ({})), ...over({ [SALESFORCE]: world.at(SALESFORCE) }),
    }
  },
  sap({ apps }, more = {}, own = company(3, 320)) {
    const tables = sap.asInSap(own, 2)
    const world = apps.openWorld(sap.startOf(tables, 2))
    return Promise.resolve({
      settings: settingsOf({ system: 'sap', host: DEV_SAP.host, services: sap.ownPath(sap.SERVICE, 2), client: DEV_SAP.client, user: 'VICTOR', ...more }), password: deskToken('sap', 'victor'),
      command: (name, input) => world.do('sap', name, input), names: sap.NAMES, tables, ignoresCase: false, ...over({ [DEV_SAP.host]: world.at(DEV_SAP.host) }),
    })
  },
  servicenow({ business }, more = {}, tables = company(3, 320, serviceNow.idOf)) {
    const world = business.openWorld({ servicely: serviceNow.startOf(tables) } as never)
    return Promise.resolve({
      mayWrite: () => Promise.resolve({ settings: settingsOf({ system: 'servicenow', host: SERVICENOW, sign_in: 'password', user: 'olivia.owner', ...more }), password: 'made-up-servicely-olivia-password' }),
      settings: settingsOf({ system: 'servicenow', host: SERVICENOW, sign_in: 'oauth', client_id: DEV_SERVICELY.oauth.clientId, ...more }), password: DEV_SERVICELY.oauth.clientSecret,
      names: serviceNow.NAMES, tables, ignoresCase: true, digits: DIGITS, ...over({ [SERVICENOW]: world.urls.servicely }),
    })
  },
  async dynamics({ apps }, more = {}, own = company(3, 320, dynamics.idOf)) {
    const tables = dynamics.asInDynamics(own)
    const world = apps.openWorld(dynamics.startOf(tables))
    await world.do('dynamics', 'role', { person: 'app', writes: false })
    return {
      settings: settingsOf({ system: 'dynamics', host: DYNAMICS_HOST, tenant: DEV_ENTRA.tenantId, client_id: DEV_ENTRA.connections.clientId, ...more }), password: DEV_ENTRA.connections.clientSecret,
      command: (name, input) => world.do('dynamics', name, input), names: dynamics.NAMES, tables, ignoresCase: true, digits: DIGITS, mayWrite: () => world.do('dynamics', 'role', { person: 'app', writes: true }).then(() => ({})), ...over({ [DYNAMICS_HOST]: world.at(DYNAMICS_HOST), [LOGIN_HOST]: world.at(LOGIN_HOST) }),
    }
  },
}
const settingsOf = (settings: object): SqlSettings => SqlSettingsSchema.parse(settings)
function over(at: Readonly<Record<string, string>>): Pick<AppConnection, 'at' | 'fetch' | 'seen'> {
  const seen: string[] = []
  return { at, seen, fetch: internetOf(at, seen) }
}

/** The same connection for a program that reaches only this machine: each machine of the system has a door here. */
export function behindDoors({ settings, at }: Pick<AppConnection, 'settings' | 'at'>): { settings: SqlSettings; doors: FakeDoor[]; stop(): Promise<void> } {
  const { host: own } = settings as { host: string }
  const { [own]: base, ...others } = at
  const door = openDoor(base!)
  // the sign-in service gives a token for a machine with its real name
  const signIn = Object.values(others).map((one) => openDoor(one, { means: { [encodeURIComponent(`https://${door.host}/`)]: encodeURIComponent(`https://${own}/`) } }))
  const doors = [door, ...signIn]
  return {
    settings: settingsOf({ ...settings, host: door.host, port: door.port, tls: 'off', ...(signIn.length > 0 && { sign_in_url: signIn[0]!.url }) }),
    doors, stop: async () => { await Promise.all(doors.map((one) => one.stop())) },
  }
}
