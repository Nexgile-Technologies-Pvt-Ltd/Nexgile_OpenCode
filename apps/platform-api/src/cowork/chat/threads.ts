/**
 * What the bot is to say of a thread, written down in the transaction in which the thread changes (DOR-4). Nobody is asked anything here: `say.ts` sends it.
 *
 * A round goes from a start, or from a message after the end, to the next end. In each round one message changes while the thread works (`state:<round>`),
 * each question is one of its own (`ask:…`), and so is the end (`end:<round>`), which changes when its pull request or the checks do.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { workspacePeopleWho } from '../../modules/runners/access.ts'
import type { ThreadListener } from '../threads/service.ts'
import { hasEnded, linkOf, type ThreadRow } from '../threads/store.ts'
import type { ChatEnv } from './env.ts'
import { enqueueSend } from './queue.ts'
import { changeMessage, type ConversationRow, messagesOf, namesOf, readConversation, readMessage, readRoom, saveConversation, wantMessage } from './store.ts'
import { type Contents, shownOf } from './words.ts'

/** A message that is there changes at most so often because of the thread; more would only cost what a chat program lets a bot do. */
export const CHANGES_EVERY_MS = 10_000
const PEOPLE_NAMED = 4

export const threadLink = (row: ThreadRow, publicUrl: string): string =>
  linkOf(row, publicUrl) ?? `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(row.orgSlug)}/agents/w/${encodeURIComponent(row.workspaceId)}`

/** How the app names a channel that only its members may know. */
export const privateName = (title: string): string => `a private channel of ${title}`

/** "Eddie Editor or Mia Member"; more than a few: "Eddie Editor, Mia Member or 3 others". */
export async function peopleNamed(tx: OrgTx, userIds: readonly string[]): Promise<string | null> {
  const names = [...(await namesOf(tx, userIds.slice(0, 50))).values()].sort()
  if (names.length === 0) return null
  const shown = names.slice(0, names.length > PEOPLE_NAMED ? PEOPLE_NAMED - 1 : PEOPLE_NAMED)
  const last = names.length > shown.length ? `${userIds.length - shown.length} others` : shown.pop()!
  return shown.length === 0 ? last : `${shown.join(', ')} or ${last}`
}

export const askSlot = (round: number, thread: Pick<ThreadRow, 'stateAt' | 'question'>, askId = ''): string =>
  `ask:${round}:${thread.stateAt.getTime()}:${createHash('sha256').update(JSON.stringify([thread.question, askId])).digest('hex').slice(0, 24)}`

/** The message with what the thread asks now. */
export async function wantAsk(tx: OrgTx, env: Pick<ChatEnv, 'publicUrl'>, c: ConversationRow, thread: ThreadRow, at: Date, asks: Contents['ask']['asks'] = null): Promise<void> {
  const { question } = thread
  if (!question) return
  const people = await peopleNamed(tx, await workspacePeopleWho(tx, thread.workspaceId, question.needs === 'question' || question.needs === 'blocked' ? 'cowork.threads.start' : 'cowork.approve'))
  const content: Contents['ask'] = { title: thread.title, link: threadLink(thread, env.publicUrl), question, people, asks }
  await wantMessage(tx, { programId: c.programId, place: c.place, conversationId: c.id, slot: askSlot(c.round, thread, asks?.[0]?.id), kind: 'ask', content: { ...content } }, at)
}

/** The questions of a conversation that wait for an answer have one, or need none any more. `but`: the slot of the one that waits still. */
export async function closeAsks(tx: OrgTx, c: ConversationRow, at: Date, { but, how = 'app' }: { but?: string; how?: 'app' | 'over' } = {}): Promise<void> {
  for (const m of await messagesOf(tx, c.id, ['ask'])) {
    const content = m.content as unknown as Contents['ask']
    if (m.slot === but || content.answered) continue
    // `pressed` stays: whoever pressed may have been the one, and the next moment says so
    const { writes: _writes, problem: _problem, ...rest } = content
    await changeMessage(tx, m.id, { ...rest, answered: how } satisfies Contents['ask'], at)
  }
}

const SAME = 200
/** It has worked again and ended, in so short a time that nobody heard of the start. A report may only be cut at another place than before. */
const endedAnew = (before: ThreadRow, after: ThreadRow): boolean =>
  hasEnded(before) && hasEnded(after) && before.report !== null && after.report !== null && before.report.slice(0, SAME) !== after.report.slice(0, SAME)

export function chatThreadListener(env: Pick<ChatEnv, 'publicUrl' | 'now' | 'kinds' | 'enabled'>): ThreadListener {
  return async (tx, { before, after }) => {
    if (![...env.kinds.values()].some((kind) => kind.door === after.door) || !env.enabled(tx.orgId)) return
    const found = await readConversation(tx, { threadId: after.id }, { lock: true })
    if (!found) return
    const now = new Date(env.now())
    const isOver = hasEnded(after)
    const isAgain = before !== null && ((hasEnded(before) && !isOver) || endedAnew(before, after))
    const c = isAgain ? await saveConversation(tx, found, { round: found.round + 1 }, now) : found
    const room = c.roomId === null ? null : await readRoom(tx, c.roomId)
    const slot = { programId: c.programId, place: c.place }
    const state = await readMessage(tx, { ...slot, slot: `state:${c.round}` }, { lock: true })
    const since = new Date((state?.content as unknown as Contents['state'] | null)?.thread.since ?? (isAgain ? now : after.createdAt))
    const isDefault = room !== null && c.repositoryId === null && room.repositoryId !== null && room.repositoryId === after.repositoryId
    const thread = shownOf(after, { since, isDefault, link: threadLink(after, env.publicUrl) }, now)

    const content: Contents['state'] = { thread, conversationId: c.id, round: c.round, isOver }
    if (state) await changeMessage(tx, state.id, { ...content }, isOver ? now : new Date(Math.max(now.getTime(), (state.sentAt?.getTime() ?? 0) + CHANGES_EVERY_MS)))
    else if (!isOver) await wantMessage(tx, { ...slot, conversationId: c.id, slot: `state:${c.round}`, kind: 'state', content: { ...content } }, now)

    const asks = !isOver && after.state === 'needs_you' && after.question !== null
    await closeAsks(tx, c, now, { ...(asks ? { but: askSlot(c.round, after) } : {}), how: after.state === 'stopped' || after.state === 'failed' ? 'over' : 'app' })
    if (asks) await wantAsk(tx, env, c, after, now)

    if (isOver) {
      const end = await readMessage(tx, { ...slot, slot: `end:${c.round}` }, { lock: true })
      if (end?.content) {
        const was = end.content as unknown as Contents['end']
        if (JSON.stringify(was.thread) !== JSON.stringify(thread)) await changeMessage(tx, end.id, { ...was, thread } satisfies Contents['end'], now)
      } else if (!end) {
        const words: Contents['end'] = { thread, files: null, report: null, isRead: false }
        await wantMessage(tx, { ...slot, conversationId: c.id, slot: `end:${c.round}`, kind: 'end', content: { ...words } }, now)
      }
    }
    await enqueueSend(tx, slot)
  }
}
