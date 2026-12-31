/**
 * TIM-1: the message at the end of longer work (work.ts): the person who asked may close the page, and is told once their answer is there, or why it
 * stopped. Told is who did not see it: the job looks a little later, and says nothing when the chat was read since, when its person wrote in it again,
 * or when they stopped the work themselves. An automation's answer and an area of a long recovery run have notifications of their own.
 *
 * It has counts and a code, never the name of a page or a word of the answer.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue } from '@nexgile/db'
import type { AgentWorkEnd } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { asksPerson } from './asked.ts'
import type { AgentChatMessageRow, AgentChatRow } from './store.ts'
import { readChat, readMessage } from './store.ts'
import { pagesJson, titlesLeft } from './written-pages.ts'

/** The PLT-02 job that tells the person (payload `{ messageId }`). */
export const AGENT_CHAT_WORK_NOTICE_JOB = 'agent_chat.work_ended'
/** An open page says within this time that its person saw the answer; after short work they may only be in another tab for a moment. */
export const NOTICE_AFTER_MS = 20_000
export const NOTICE_AFTER_SHORT_WORK_MS = 60_000
const SHORT_WORK_MS = 180_000

/** Jobs are enqueued only in the transaction that needs them, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('Ask the agent enqueues the message at the end of longer work in its transaction only')
    },
  }),
)

/** In the transaction that ends the answer: has the job look whether its person has to be told. */
export async function tellWorkEnded(tx: OrgTx, chat: Pick<AgentChatRow, 'automationRunId'>, message: Pick<AgentChatMessageRow, 'id' | 'createdAt'>, why: AgentWorkEnd | undefined, at: Date): Promise<void> {
  if (why === undefined || why === 'stopped' || chat.automationRunId) return
  const isShort = at.getTime() - message.createdAt.getTime() < SHORT_WORK_MS
  const runAt = new Date(at.getTime() + (isShort ? NOTICE_AFTER_SHORT_WORK_MS : NOTICE_AFTER_MS))
  await IN_TX.enqueue({ kind: AGENT_CHAT_WORK_NOTICE_JOB, payload: { messageId: message.id }, dedupeKey: `agent-chat-work-ended:${message.id}`, maxAttempts: 5, runAt }, tx)
}

/** Tells the person of an answer that ended how it ended, unless they know. Answers whether it did. */
export async function noticeOfWork(tx: OrgTx, notifier: SpecsNotifier, messageId: string): Promise<boolean> {
  const message = await readMessage(tx, messageId)
  const why = message?.work?.endedWhy
  if (!message || !why || why === 'stopped' || message.status === 'streaming' || !message.finishedAt) return false
  const chat = await readChat(tx, message.chatId)
  if (!chat || chat.lastReadAt >= message.finishedAt) return false
  const [since] = await tx.named('specs.agent_chat.wrote_since')<{ wrote: boolean }>`
    select exists (select 1 from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chat.id} and role = 'person' and created_at > ${message.finishedAt}) as wrote`
  if (since!.wrote) return false
  const [project] = await tx.named('specs.agent_chat.notice_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${chat.projectId} and archived_at is null`
  if (!project) return false
  await notifier.notify(tx, {
    type: 'specs.agent_work.ended',
    orgId: tx.orgId,
    recipients: [chat.userId],
    payload: {
      projectId: chat.projectId,
      projectKey: project.key,
      chatId: chat.id,
      why: asksPerson(message) && why === 'done' ? 'asks' : why,
      pages: message.pages.length,
      written: pagesJson(message.pages, []).reduce((n, page) => n + page.written, 0),
      left: message.pages.reduce((n, page) => n + titlesLeft(page).length, 0),
      waiting: message.proposals.filter((p) => !p.applied).length,
    },
    dedupeKey: `agent-work:${message.id}:ended`,
  })
  return true
}

export function registerAgentChatWorkNoticeJob(registry: JobRegistry, notifier: () => SpecsNotifier | undefined): void {
  if (registry.has(AGENT_CHAT_WORK_NOTICE_JOB)) return
  registry.register(AGENT_CHAT_WORK_NOTICE_JOB, {
    samplePayload: { messageId: '01a2273d-97a2-7000-9e62-918f72541c99' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const messageId = typeof payload.messageId === 'string' ? payload.messageId : ''
      const tell = notifier()
      if (!ctx.orgId || messageId === '' || !tell) return
      await ctx.db.withOrg(ctx.orgId, (tx) => noticeOfWork(tx, tell, messageId), { name: 'specs.agent_chat.work_notice' })
    },
  })
}
