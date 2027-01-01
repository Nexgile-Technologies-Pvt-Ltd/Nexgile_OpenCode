/** What the databases that a chat can ask need of the running service (WIS-4; docs/cloud/data-connections.md). */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { isDataApp } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { chatProgramsOn } from '../cowork/chat/env.ts'
import type { AppDeps } from '../http/deps.ts'
import { type DecryptForOrg, type EncryptForOrg, unpackEncrypted } from '../notifications/email-data.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Logger } from '../observability/logger.ts'
import { refusals } from '../relay/systems/rules.ts'
import { systemOfDatabase } from '../relay/systems/store.ts'
import type { LineRules } from './line.ts'
import { relayedOf } from './relayed.ts'
import { type OpenPlace, DataSessions } from './sessions.ts'
import { type OwnAccount, OWN_ACCOUNT_LABEL, secretOfAccount } from './own-accounts.ts'
import { type ConnectionRow, secretOfConnection } from './store.ts'

export const DATA_FLAG = 'cloud.data_agent'
export const MAP_FLAG = 'cloud.company_map'
/** What binds a stored secret to its column (modules/keys/sealed-columns.ts). */
export const SECRET_LABEL = 'data-connection'

export interface DataEnv {
  db: Db
  now: () => number
  log: Logger
  queue: JobQueue
  audit: Pick<AuditSink, 'record'>
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  rules: LineRules
  sessions: DataSessions
  isOn: (orgId: string) => boolean
  /** ACR-5: whose rows a question gets can be chosen (`cloud.company_map`). What was chosen holds whatever this says. */
  mapIsOn: (orgId: string) => boolean
  /** WIS-5: where an answer that is asked by the clock goes. */
  notifier: Pick<Notifier, 'notify'>
  chatsOn: (orgId: string) => boolean
  publicUrl: string
  /** So often it is written down that somebody waits for a question, and looked whether they may still have its rows. */
  seenEveryMs: number
}

/** ACR-8: a system that is no database is there only while the company map is on. Without it the connection is kept and neither shown nor asked nor checked. */
export const isThere = (env: Pick<DataEnv, 'mapIsOn'>, orgId: string, { system }: Pick<ConnectionRow, 'system'>): boolean => !isDataApp(system) || env.mapIsOn(orgId)

const envs = new WeakMap<AppDeps, DataEnv>()

/** One for each running service: the routes, the chats and the jobs share the open connections. */
export function dataEnv(deps: AppDeps): DataEnv {
  const before = envs.get(deps)
  if (before) return before
  const rules: LineRules = { allowPrivate: deps.config.dataHosts.allowPrivateAddresses }
  const env: DataEnv = {
    db: deps.db, now: deps.now, log: deps.logger, queue: createJobQueue(deps.db), audit: deps.auditSink, rules, 
    sessions: new DataSessions(rules, deps.now, (database, to, signal) => deps.relays.systems.tunnels.dial(database, to, signal)),
    encryptForOrg: (tx, of, text) => deps.keys.encryptForOrg(tx, of, text), decryptForOrg: (tx, of, value) => deps.keys.decryptForOrg(tx, of, value),
    isOn: (orgId) => deps.flags.isEnabled(DATA_FLAG, { orgId }), mapIsOn: (orgId) => deps.flags.isEnabled(MAP_FLAG, { orgId }), seenEveryMs: 10_000,
    notifier: deps.notifier, chatsOn: (orgId) => chatProgramsOn(deps, orgId), publicUrl: deps.config.publicUrl,
  }
  envs.set(deps, env)
  deps.lifecycle.onShutdown('data.sessions', async () => env.sessions.close())
  return env
}

/** A connection as the sessions take it. The secret is read when somebody signs in, and only that of this place. */
export function openPlace(env: Pick<DataEnv, 'db' | 'decryptForOrg'>, orgId: string, { id, system, way, settings, placeVersion, limits, calls, relaySystemId }: Pick<ConnectionRow, 'id' | 'system' | 'way' | 'settings' | 'placeVersion' | 'limits' | 'calls' | 'relaySystemId'>): OpenPlace {
  return {
    orgId, id, place: { system, way, settings }, placeVersion: String(placeVersion), limits: { seconds: limits.seconds, bytes: limits.bytes, calls: calls?.question ?? null }, personId: null,
    secret: () => env.db.withOrg(orgId, async (tx: OrgTx) => {
      const value = await secretOfConnection(tx, id, placeVersion)
      return value === null ? '' : new TextDecoder().decode(await env.decryptForOrg(tx, { label: SECRET_LABEL, id }, unpackEncrypted(value)))
    }, { name: 'data.secret' }),
    relayed: relaySystemId === null ? null : async () => {
      const found = await env.db.withOrg(orgId, (tx) => systemOfDatabase(tx, id), { name: 'data.relayed' })
      if (!found?.isOpen) throw new SqlFailure('not_sent', 'not_reachable', refusals.notChosen(String(settings.host)).note, false)
      return relayedOf(found)
    },
  }
}

/** The same place with the account of one person (ACR-5). */
export function openWithOwn(env: Pick<DataEnv, 'db' | 'decryptForOrg'>, orgId: string, row: Parameters<typeof openPlace>[2], { id, userId, account }: OwnAccount): OpenPlace {
  const open = openPlace(env, orgId, row)
  return {
    ...open, personId: userId, placeVersion: `${open.placeVersion}/${id}`, place: { ...open.place, settings: { ...open.place.settings, user: account } },
    secret: () => env.db.withOrg(orgId, async (tx: OrgTx) => {
      const value = await secretOfAccount(tx, id)
      return value === null ? '' : new TextDecoder().decode(await env.decryptForOrg(tx, { label: OWN_ACCOUNT_LABEL, id }, unpackEncrypted(value)))
    }, { name: 'data.own_secret' }),
  }
}
