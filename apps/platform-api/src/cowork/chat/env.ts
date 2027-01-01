/** What the threads from chat programs need of the process around them, and the bot of a program with its login (DOR-4). */
import type { Db, OrgTx } from '@nexgile/db'
import type { Channel } from '@nexgile/agent-runtime/chat'
import type { AuditSink } from '../../audit/sink.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RepositoryRights } from '../../modules/repository-rights/service.ts'
import type { RunnerCallDeps } from '../../modules/runners/call-runner.ts'
import type { Logger } from '../../observability/logger.ts'
import { START_OUTSIDE_FLAG } from '../threads/service.ts'
import type { ChatData } from './data/env.ts'
import type { ChatProgramKind, KindDeps } from './kinds.ts'
import { credentialOf, type ProgramRow } from './store.ts'

export const CHAT_PROGRAMS_FLAG = 'cloud.chat_programs' as const
export const WORKSTREAM_GOAL_FLAG = 'cloud.workstream_goal' as const

export interface ChatEnv {
  db: Db
  audit: AuditSink
  now: () => number
  /** Waits without giving the work away. Tests do not wait. */
  sleep?: (ms: number) => Promise<void>
  logger: Logger
  publicUrl: string
  /** Its own switch, and that of all threads from outside. */
  enabled(orgId: string): boolean
  /** Those, and the one of goals that are a number: a workstream can live in a channel (AUT-8). */
  workstreams(orgId: string): boolean
  kinds: ReadonlyMap<string, ChatProgramKind>
  kindDeps: KindDeps
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  /** CTL-5: which repositories the person of a message may read. */
  rights: Pick<RepositoryRights, 'beforeShowing' | 'shown' | 'isUnread'>
  /** USE-4: questions for a number of the organisation. */
  data: ChatData
  /** `cowork_chat_events_total{kind,result}`, `cowork_chat_messages_total{kind,result}` */
  heard: { inc(labels: { kind: string; result: string }): void }
  said: { inc(labels: { kind: string; result: string }): void }
}

export const chatProgramsOn = ({ flags }: Pick<AppDeps, 'flags'>, orgId: string): boolean => [CHAT_PROGRAMS_FLAG, START_OUTSIDE_FLAG].every((key) => flags.isEnabled(key as typeof CHAT_PROGRAMS_FLAG, { orgId }))
export const chatWorkstreamsOn = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean => chatProgramsOn(deps, orgId) && deps.flags.isEnabled(WORKSTREAM_GOAL_FLAG, { orgId })

/** Where a chat program sends what happens there. */
export const addressOfProgram = (env: Pick<ChatEnv, 'publicUrl'>, id: string): string => `${env.publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/chat/${id}`

/** A bot keeps names and its own number for some minutes, so there is one for each program as long as its login stays the same. */
const MOST_OPEN = 500
const open = new WeakMap<ChatEnv, Map<string, { mark: string; channel: Channel }>>()

/** The bot of a program; null: its kind is not there any more, or it has no login. */
export async function channelOf(env: ChatEnv, tx: OrgTx, program: Pick<ProgramRow, 'id' | 'kind' | 'outsideId' | 'settings'>): Promise<Channel | null> {
  const kind = env.kinds.get(program.kind)
  const found = kind ? await credentialOf(tx, env.decryptForOrg, program.id) : null
  if (!kind || !found) return null
  const all = open.get(env) ?? new Map<string, { mark: string; channel: Channel }>()
  open.set(env, all)
  const mark = `${found.mark} ${JSON.stringify(program.settings)}`
  const kept = all.get(program.id)
  if (kept?.mark === mark) return kept.channel
  const channel = kind.open({ id: program.id, outsideId: program.outsideId, settings: program.settings, credential: found.credential }, env.kindDeps)
  if (all.size >= MOST_OPEN) all.delete(all.keys().next().value!)
  all.set(program.id, { mark, channel })
  return channel
}
