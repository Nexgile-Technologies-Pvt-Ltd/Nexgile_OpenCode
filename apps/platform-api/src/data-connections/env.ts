/** What the databases that a chat can ask need of the running service (WIS-4; docs/cloud/data-connections.md). */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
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
import { type ConnectionRow, secretOfConnection } from './store.ts'

export const DATA_FLAG = 'cloud.data_agent'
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
  /** WIS-5: where an answer that is asked by the clock goes. */
  notifier: Pick<Notifier, 'notify'>
  chatsOn: (orgId: string) => boolean
  publicUrl: string
  /** So often it is written down that somebody waits for a question, and looked whether they may still have its rows. */
  seenEveryMs: number
}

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
    isOn: (orgId) => deps.flags.isEnabled(DATA_FLAG, { orgId }), seenEveryMs: 10_000,
    notifier: deps.notifier, chatsOn: (orgId) => chatProgramsOn(deps, orgId), publicUrl: deps.config.publicUrl,
  }
  envs.set(deps, env)
  deps.lifecycle.onShutdown('data.sessions', async () => env.sessions.close())
  return env
}

/** A connection as the sessions take it. The secret is read when somebody signs in, and only that of this place. */
export function openPlace(env: Pick<DataEnv, 'db' | 'decryptForOrg'>, orgId: string, { id, system, way, settings, placeVersion, limits, relaySystemId }: Pick<ConnectionRow, 'id' | 'system' | 'way' | 'settings' | 'placeVersion' | 'limits' | 'relaySystemId'>): OpenPlace {
  return {
    orgId, id, place: { system, way, settings }, placeVersion, limits,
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
