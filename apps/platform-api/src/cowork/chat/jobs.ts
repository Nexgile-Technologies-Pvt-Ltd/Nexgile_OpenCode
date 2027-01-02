/** The jobs of the threads from chat programs (DOR-4), and what they need of the process. */
import type { Db } from '@nexgile/db'
import { isOpenOrg } from '../../authz/halted.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobPlaces, JobRegistry } from '../../jobs/registry.ts'
import { dueWhereOn } from '../../jobs/whose-turn.ts'
import { uuidList } from '../../studio/lists.ts'
import { onThreadChange } from '../threads/service.ts'
import { chatData } from './data/env.ts'
import { answerData } from './data/work.ts'
import { hearPlace } from './desk.ts'
import { chatProgramsOn, chatWorkstreamsOn, type ChatEnv } from './env.ts'
import { checkNow, checksDue } from './health.ts'
import { holdLines } from './lines.ts'
import { chatFetch, chatSocket } from './network.ts'
import { CHECK_JOB, DATA_JOB, enqueueData, enqueueHear, enqueueSend, HEAR_JOB, LIVES_JOB, SEND_JOB, SWEEP_JOB, TIDY_JOB } from './queue.ts'
import { sendPlace } from './say.ts'
import { KEPT_MS } from './store.ts'
import { chatThreadListener } from './threads.ts'
import { registerWorkstreamNews } from './workstreams/news.ts'
import { reportsDue } from './workstreams/report.ts'
import { pushLives } from './workstreams/runner.ts'

const envs = new WeakMap<AppDeps, ChatEnv>()

/** One for a process: a bot keeps what it knows of its workspace for some minutes. */
export function chatEnvOf(deps: AppDeps): ChatEnv {
  const before = envs.get(deps)
  if (before) return before
  const at = deps.config.chatProgramsFakeUrl?.replace(/\/+$/, '')
  const env: ChatEnv = {
    db: deps.db,
    audit: deps.auditSink,
    now: deps.now,
    logger: deps.logger,
    publicUrl: deps.config.publicUrl,
    enabled: (orgId) => chatProgramsOn(deps, orgId),
    workstreams: (orgId) => chatWorkstreamsOn(deps, orgId),
    kinds: new Map(deps.chatProgramKinds.map((kind) => [kind.kind, kind])),
    kindDeps: { fetch: chatFetch(deps.knowledgeConnections.fetchRules, at), socket: chatSocket, now: () => new Date(deps.now()), ...(at === undefined ? {} : { at }) },
    encryptForOrg: (tx, context, plaintext) => deps.keys.encryptForOrg(tx, context, plaintext),
    decryptForOrg: (tx, context, encrypted) => deps.keys.decryptForOrg(tx, context, encrypted),
    runnerCalls: deps.runnerCalls,
    rights: deps.rights,
    data: chatData(deps),
    heard: deps.metrics.coworkChatEvents,
    said: deps.metrics.coworkChatMessages,
  }
  envs.set(deps, env)
  return env
}

/** The messages in a chat follow the thread that belongs to their conversation. Answers how to end that. */
export const watchChatThreads = (deps: AppDeps): (() => void) => onThreadChange('cowork_chat', chatThreadListener(chatEnvOf(deps)))

/** What the workspaces tell of the workstreams that live in a channel (AUT-8). Answers how to end that. */
export const watchWorkstreams = (deps: AppDeps): (() => void) => registerWorkstreamNews(chatEnvOf(deps))

/** The lines to chat programs that cannot reach us, in a process with background jobs. Answers how to end them. */
export const holdChatLines = (deps: AppDeps): (() => Promise<void>) => holdLines(chatEnvOf(deps)).stop

const DAY_MS = 86_400_000
/** What waited so long for a link or an answer goes on no more: its words go. */
export const WORDS_KEPT_MS = 2 * DAY_MS
/** Longer than any job: what is due since then has nobody who works on it. */
const LEFT_MS = 60_000
/** Longer than a question for a number is held (data/work.ts). */
const DATA_LEFT_MS = 10 * 60_000
const BATCH = 5_000
const SWEPT = 200

/**
 * What a process that was stopped has left behind goes on. Some of it stays as it is, because its organisation is halted or its job ends with an error each time:
 * those are left out, or come in any order, so that two hundred of them do not stand before everybody else in every minute.
 */
export async function sweepChats(db: Db, now: number, enabled: (orgId: string) => boolean, most = SWEPT): Promise<number> {
  const since = new Date(now - LEFT_MS)
  const at = new Date(now)
  const left = await dueWhereOn(most, enabled, (without) => db.system(
    'cowork_chat.due',
    (tx) => tx.named('cowork_chat.left_behind')<{ orgId: string; programId: string; place: string; what: 'hear' | 'say' | 'data' }>`
      (select org_id as "orgId", program_id as "programId", place, 'hear' as what from cowork_chat_events
        where done_at is null and heard_at < ${since} and coalesce(due_at, heard_at) < ${since} and (held_until is null or held_until < ${at}) and org_id <> all(${uuidList(tx, without)}) and ${isOpenOrg(tx, tx.fragment`org_id`)}
        group by 1, 2, 3 order by random() limit ${most})
      union all
      (select m.org_id, m.program_id, m.place, 'say' from cowork_chat_messages m join cowork_chat_programs p on p.org_id = m.org_id and p.id = m.program_id
        where m.due_at < ${since} and (m.held_until is null or m.held_until < ${at}) and (p.sends_after is null or p.sends_after < ${since}) and m.org_id <> all(${uuidList(tx, without)}) and ${isOpenOrg(tx, tx.fragment`m.org_id`)}
        group by 1, 2, 3 order by random() limit ${most})
      union all
      (select m.org_id, m.program_id, m.id::text, 'data' from cowork_chat_messages m
        where m.kind = 'data' and m.content is not null and m.content->'end' = 'null'::jsonb and m.due_at is null and m.sent_at < ${new Date(now - DATA_LEFT_MS)} and (m.held_until is null or m.held_until < ${at}) and m.org_id <> all(${uuidList(tx, without)}) and ${isOpenOrg(tx, tx.fragment`m.org_id`)}
        order by random() limit ${most})`,
    { name: 'cowork_chat.left_behind' },
  ))
  for (const { orgId, programId, place, what } of left) {
    await db.withOrg(orgId, (tx) => (what === 'data' ? enqueueData(tx, place) : (what === 'hear' ? enqueueHear : enqueueSend)(tx, { programId, place })), { name: 'cowork_chat.sweep' })
  }
  return left.length
}

/** Across all organisations: nothing of what people wrote stays longer than it is needed, and no row longer than a month. */
export async function tidyChats(db: Db, now: number): Promise<{ words: number; events: number; messages: number }> {
  const batches = async (name: string, one: (tx: Parameters<Parameters<Db['system']>[1]>[0]) => Promise<unknown[]>): Promise<number> => {
    for (let total = 0; ; ) {
      const { length } = await db.system('retention.sweep', one, { name })
      total += length
      if (length < BATCH) return total
    }
  }
  const words = await batches('cowork_chat.forget_words', (tx) => tx.named('cowork_chat.forget_words')`
    update cowork_chat_events set content = null where id in (select id from cowork_chat_events where content is not null and done_at < ${new Date(now - WORDS_KEPT_MS)} limit ${BATCH}) returning id`)
  const events = await batches('cowork_chat.forget_events', (tx) => tx.named('cowork_chat.forget_events')`
    delete from cowork_chat_events where id in (select id from cowork_chat_events where done_at < ${new Date(now - KEPT_MS)} limit ${BATCH}) returning id`)
  // the message of a thread that still works, and that of a pull request that is still open, are younger than their last change
  const messages = await batches('cowork_chat.forget_messages', (tx) => tx.named('cowork_chat.forget_messages')`
    delete from cowork_chat_messages where id in (select id from cowork_chat_messages where greatest(created_at, sent_at) < ${new Date(now - KEPT_MS)} and due_at is null limit ${BATCH}) returning id`)
  await batches('cowork_chat.forget_installs', (tx) => tx.named('cowork_chat.forget_installs')`
    delete from cowork_chat_installs where id in (select id from cowork_chat_installs where expires_at <= ${new Date(now)} limit ${BATCH}) returning id`)
  return { words, events, messages }
}

/** Somebody waits for an answer, and a model and a database of somebody else take their time: half of the places stay free for everything else. */
const DATA_PLACES: JobPlaces = { most: (concurrency) => Math.max(1, Math.floor(concurrency / 2)), isInTurn: true, isWaiting: true }
const DATA_TRIES = 6

export function registerCoworkChatJobs(registry: JobRegistry, env: ChatEnv): void {
  const sample = { programId: '01a2273d-97a2-7000-9e62-918f72541c90', place: 'C0123/1700000000.000100' }
  const placeOf = (payload: Record<string, unknown>) => ({ programId: String(payload.programId ?? ''), place: String(payload.place ?? '') })
  registry.register(HEAR_JOB, {
    samplePayload: sample,
    async handler(payload, ctx) {
      if (ctx.orgId) await hearPlace(env, ctx.orgId, placeOf(payload), ctx.jobId, ctx.signal)
    },
  })
  registry.register(SEND_JOB, {
    samplePayload: sample,
    async handler(payload, ctx) {
      if (ctx.orgId) await sendPlace(env, ctx.orgId, placeOf(payload), ctx.jobId, ctx.signal)
    },
  })
  registry.register(DATA_JOB, {
    samplePayload: { messageId: sample.programId },
    maxAttempts: DATA_TRIES,
    places: DATA_PLACES,
    async handler(payload, ctx) {
      if (ctx.orgId) await answerData(env, ctx.orgId, String(payload.messageId ?? ''), { worker: ctx.jobId, signal: ctx.signal, isLast: ctx.attempt >= ctx.maxAttempts })
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: 60 },
    async handler(_payload, ctx) {
      await checksDue(ctx.db, ctx.now().getTime(), env.enabled)
      const said = await reportsDue(ctx.db, env)
      if (said > 0) ctx.log.info('Workstreams have said their summary in a channel', { event: 'cowork_chat.reported', homes: said })
      const n = await sweepChats(ctx.db, ctx.now().getTime(), env.enabled)
      if (n > 0) ctx.log.info('Chats that a stopped process left behind go on', { event: 'cowork_chat.swept', places: n })
    },
  })
  registry.register(LIVES_JOB, {
    samplePayload: { workspaceId: sample.programId, projectId: 'project_1' },
    maxAttempts: 8,
    async handler({ workspaceId, projectId, wake }, ctx) {
      if (!ctx.orgId || !env.workstreams(ctx.orgId)) return
      try {
        await pushLives(env, ctx.orgId, { workspaceId: String(workspaceId ?? ''), projectId: String(projectId ?? '') }, { wake: wake === true })
      } catch (error) {
        // a workspace that sleeps hears of it when it says something the next time
        if (wake === true) throw error
        ctx.log.info('A workspace did not hear where its workstream lives', { event: 'cowork_chat.lives_not_heard', workspace_id: String(workspaceId), reason: error instanceof Error ? error.name : 'unknown' })
      }
    },
  })
  registry.register(CHECK_JOB, {
    samplePayload: { programId: sample.programId },
    maxAttempts: 1,
    async handler(payload, ctx) {
      if (ctx.orgId) await checkNow(env, ctx.orgId, String(payload.programId ?? ''))
    },
  })
  registry.register(TIDY_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: 3_600 },
    async handler(_payload, ctx) {
      const done = await tidyChats(ctx.db, ctx.now().getTime())
      if (done.words + done.events + done.messages > 0) ctx.log.info('What is old of the chats is gone', { event: 'cowork_chat.tidied', ...done })
    },
  })
}
