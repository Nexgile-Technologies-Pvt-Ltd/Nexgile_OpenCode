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
import { createDataMetrics, type DataMetrics } from './metrics.ts'
import { relayedOf } from './relayed.ts'
import { AT_ONCE, type OpenPlace, DataSessions } from './sessions.ts'
import { type ConnectionRow, secretOfConnection } from './store.ts'
import { SourceTurns } from './turns.ts'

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
  metrics: DataMetrics
  /** ACR-9: who asks a source next, among everybody who asks it. */
  turns: SourceTurns
  isOn: (orgId: string) => boolean
  /** ACR-5: whose rows a question gets can be chosen (`cloud.company_map`). What was chosen holds whatever this says. */
  mapIsOn: (orgId: string) => boolean
  /** WIS-5: where an answer that is asked by the clock goes. */
  notifier: Pick<Notifier, 'notify'>
  chatsOn: (orgId: string) => boolean
  publicUrl: string
  /** So often it is written down that somebody waits for a question, and looked whether they may still have its rows. */
  seenEveryMs: number
  /** So many lines a source gives at most in one portion of a part (company-map/across/parts.ts). Without it, as many as an answer may have at most. */
  linesAtOnce?: number
}

/** ACR-8: a system that is no database is there only while the company map is on. Without it the connection is kept and neither shown nor asked nor checked. */
export const isThere = (env: Pick<DataEnv, 'mapIsOn'>, orgId: string, { system }: Pick<ConnectionRow, 'system'>): boolean => !isDataApp(system) || env.mapIsOn(orgId)

/** For which organisations it is on, as it is when somebody asks. */
export const switchesOf = (deps: { flags: Pick<AppDeps['flags'], 'isEnabled'> }): Pick<DataEnv, 'isOn' | 'mapIsOn'> => ({
  isOn: (orgId) => deps.flags.isEnabled(DATA_FLAG, { orgId }), mapIsOn: (orgId) => deps.flags.isEnabled(MAP_FLAG, { orgId }),
})

const envs = new WeakMap<AppDeps, DataEnv>()

/** One for each running service: the routes, the chats and the jobs share the open connections. */
export function dataEnv(deps: AppDeps): DataEnv {
  const before = envs.get(deps)
  if (before) return before
  const rules: LineRules = { allowPrivate: deps.config.dataHosts.allowPrivateAddresses }
  const [metrics, switches] = [createDataMetrics(deps.metrics.registry), switchesOf(deps)]
  const env: DataEnv = {
    db: deps.db, now: deps.now, log: deps.logger, queue: createJobQueue(deps.db), audit: deps.auditSink, rules, metrics,
    sessions: new DataSessions(rules, deps.now, (database, to, signal) => deps.relays.systems.tunnels.dial(database, to, signal)),
    encryptForOrg: (tx, of, text) => deps.keys.encryptForOrg(tx, of, text), decryptForOrg: (tx, of, value) => deps.keys.decryptForOrg(tx, of, value),
    ...switches, turns: new SourceTurns({ db: deps.db, now: deps.now, log: deps.logger, isOn: switches.mapIsOn, metrics }, AT_ONCE), seenEveryMs: 10_000,
    notifier: deps.notifier, chatsOn: (orgId) => chatProgramsOn(deps, orgId), publicUrl: deps.config.publicUrl,
  }
  env.metrics.reads(() => env.sessions.nowBySystem())
  envs.set(deps, env)
  deps.lifecycle.onShutdown('data.sessions', async () => {
    env.sessions.close()
    await env.turns.close()
  })
  return env
}

/** A connection as the sessions take it. The secret is read when somebody signs in, and only that of this place. */
export function openPlace(env: Pick<DataEnv, 'db' | 'decryptForOrg'>, orgId: string, { id, system, way, settings, placeVersion, limits, calls, relaySystemId }: Pick<ConnectionRow, 'id' | 'system' | 'way' | 'settings' | 'placeVersion' | 'limits' | 'calls' | 'relaySystemId'>): OpenPlace {
  return {
    orgId, id, place: { system, way, settings }, placeVersion: String(placeVersion), limits: { seconds: limits.seconds, bytes: limits.bytes, calls: calls?.question ?? null }, personId: null,
    access: null,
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
