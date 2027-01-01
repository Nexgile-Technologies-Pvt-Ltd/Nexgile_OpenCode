/**
 * What the workspace tells of a workstream that lives in a channel (AUT-8: the event `workstream.news`), and what the bot is to say of it. Written down in
 * the transaction in which the event is kept; `../say.ts` sends it.
 *
 * Told at once: a thread that asks something or ended, each in a conversation of its own; what the coordinator answered to words from the channel, in their
 * conversation; a card that waits for a press; what became of its goal. That a thread began or works is not told: the summary says what matters of it.
 *
 * What the workspace says again after a restart is known, and nothing is said twice: the platform keeps how each thread stood (`work`).
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { WorkstreamNewsData } from '@nexgile/platform-client/internal'
import type { WorkstreamNews, WorkstreamThreadNow } from '@nexgile/shared/threads/outside-workstream'
import { redactSecretsInMarkdown } from '@nexgile/shared/utils/redaction-in-markdown'
import type { z } from 'zod'
import { workspacePeopleWho } from '../../../modules/runners/access.ts'
import { registerRunnerEventSink } from '../../../modules/runners/event-sinks.ts'
import { STATES } from '../../threads/sync.ts'
import { linkOf } from '../../threads/store.ts'
import type { ChatEnv } from '../env.ts'
import { enqueueLives, enqueueSend } from '../queue.ts'
import { changeMessage, type ConversationRow, messagesOf, nameOf, readConversation, readMessage, saveConversation } from '../store.ts'
import { closeAsks, peopleNamed } from '../threads.ts'
import { type Contents, isAnswerable, type ShownThread } from '../words.ts'
import { beginConversation, conversationOfThread, heldOf, type HomeRow, homesWhere, messagesOfHome, noteHome, placeIn, slotIn, wantIn } from './store.ts'
import { baselineAt } from './runner.ts'
import type { SeenThread, SeenWork } from './summary.ts'
import type { TalkState, WorkstreamContents } from './words.ts'

type Env = Pick<ChatEnv, 'publicUrl' | 'now' | 'workstreams' | 'enabled'>

export const linkOfHome = (h: Pick<HomeRow, 'orgSlug' | 'workspaceId' | 'now'>, publicUrl: string, runnerThread?: string): string => {
  const slug = h.now?.slug ?? null
  const page = `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(h.orgSlug)}/agents/w/${encodeURIComponent(h.workspaceId)}`
  if (slug === null) return page
  return runnerThread === undefined
    ? `${page}?route=${encodeURIComponent(`projects/project/${slug}`)}`
    : linkOf({ orgSlug: h.orgSlug, workspaceId: h.workspaceId, runnerProjectSlug: slug, runnerThreadId: runnerThread, state: 'working' }, publicUrl)!
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24)
const clean = redactSecretsInMarkdown
const later = (a: string, b: Date): boolean => Date.parse(a) >= b.getTime()
/** So many threads of one workstream are kept, those that ended first go first. */
const THREADS_KEPT = 300
const ENDED: ReadonlySet<string> = new Set(['finished', 'failed', 'stopped'])
const hasEnded = (state: SeenThread['state']): boolean => ENDED.has(STATES[state])
const FORGET_MS = 60 * 86_400_000

/** How it stands now, from what the workspace says and what was known before. `at`: when that is. */
export function seenThread(before: SeenThread | undefined, t: WorkstreamThreadNow, h: Pick<HomeRow, 'startedAt'>, at: Date): SeenThread {
  const isMerged = t.pr?.state === 'merged'
  // one that was merged before it lived here is no news
  const mergedAt = !isMerged ? undefined : (before?.mergedAt ?? (before === undefined && !later(t.since, h.startedAt) ? t.since : at.toISOString()))
  return {
    title: nameOf(t.title, 200), state: t.state, since: t.since,
    ...(t.question ? { needs: t.question.needs, asked: digest(t.question) } : {}),
    ...(t.pr ? { pr: { number: t.pr.number, state: t.pr.state } } : {}),
    ...(mergedAt ? { mergedAt } : {}),
    ...(t.worksFor ? { worksFor: t.worksFor } : {}),
    ...(t.report ? { mark: digest(t.report.slice(0, 200)) } : {}),
  }
}
export function workWith(work: SeenWork, threadId: string, seen: SeenThread, at: Date): SeenWork {
  const threads = Object.entries({ ...work.threads, [threadId]: seen }).filter(([id, one]) => id === threadId || !hasEnded(one.state) || at.getTime() - Date.parse(one.since) < FORGET_MS)
  const over = threads.length - THREADS_KEPT
  const gone = over <= 0 ? [] : threads.filter(([id, one]) => id !== threadId && hasEnded(one.state)).toSorted(([, a], [, b]) => (a.since < b.since ? -1 : 1)).slice(0, over).map(([id]) => id)
  return { ...work, threads: Object.fromEntries(threads.filter(([id]) => !gone.includes(id))) }
}

/** Closes the sign that it reads what somebody wrote. */
export async function endTalk(tx: OrgTx, c: ConversationRow, state: TalkState, at: Date, more: Pick<WorkstreamContents['talk'], 'until' | 'why'> = {}): Promise<boolean> {
  let any = false
  for (const m of await messagesOf(tx, c.id, ['talk'])) {
    const content = m.content as unknown as WorkstreamContents['talk']
    if (content.state !== 'reads' && content.state !== 'passes') continue
    any = true
    await changeMessage(tx, m.id, { ...content, ...more, state } satisfies WorkstreamContents['talk'], at)
  }
  return any
}

export async function tellNews(tx: OrgTx, env: Env, h: HomeRow, news: WorkstreamNews, at: Date): Promise<void> {
  const held = await heldOf(tx, h)
  const send = (c: ConversationRow) => enqueueSend(tx, { programId: h.programId, place: placeIn(c) })
  const name = h.name
  const link = linkOfHome(h, env.publicUrl)
  switch (news.kind) {
    case 'now': {
      await noteHome(tx, h.id, { now: news.now, ...(h.last ? {} : { last: baselineAt(news.now, h.startedAt) }) }, at)
      const known = news.now.homes.find((one) => one.id === h.id)
      if (!known || (h.last?.report && known.report !== h.last.report.id)) await enqueueLives(tx, h, new Date(at))
      return
    }
    case 'thread':
      return tellThread(tx, env, h, news.thread, held !== null, at)
    case 'said': {
      const c = held ? null : await ownConversation(tx, h, news.conversation)
      if (!c) return
      await endTalk(tx, c, 'read', at)
      await wantIn(tx, c, { slot: `said:${news.id}`, kind: 'said', content: { name, link, text: clean(news.text), ...(news.isCut ? { isCut: true as const } : {}) } satisfies WorkstreamContents['said'] }, at)
      return send(c)
    }
    case 'silent': {
      const c = held ? null : await ownConversation(tx, h, news.conversation)
      if (c && (await endTalk(tx, c, news.why, at, news.until ? { until: news.until } : {}))) await send(c)
      return
    }
    case 'card': {
      const { [news.card.id]: before, ...others } = h.work.cards
      await noteHome(tx, h.id, { work: { ...h.work, cards: news.card.done ? others : { ...others, [news.card.id]: before ?? { what: news.card.what, at: at.toISOString() } } } }, at)
      if (held) return
      const there = (await messagesOfHome(tx, h.id, 'card')).filter((m) => (m.content as unknown as WorkstreamContents['card']).card.id === news.card.id)
      if (there.length === 0) {
        if (news.card.done) return
        const c = news.conversation === undefined ? await beginConversation(tx, h, null, at) : await ownConversation(tx, h, news.conversation)
        if (!c) return
        if (news.conversation !== undefined) await endTalk(tx, c, 'read', at)
        const card = { ...news.card, text: clean(news.card.text), options: news.card.options.map(clean) }
        await wantIn(tx, c, { slot: `card:${news.card.id}`, kind: 'card', content: { name, link, card } satisfies WorkstreamContents['card'] }, at)
        return send(c)
      }
      if (!news.card.done) return
      for (const { id, place, content } of there) {
        const { pressed: _pressed, problem: _problem, ...was } = content as unknown as WorkstreamContents['card']
        if (was.card.done) continue
        await changeMessage(tx, id, { ...was, card: { ...was.card, done: news.card.done } } satisfies WorkstreamContents['card'], at)
        await enqueueSend(tx, { programId: h.programId, place })
      }
      return
    }
    case 'goal': {
      if (held || (await messagesOfHome(tx, h.id, 'goal')).some((m) => (m.content as unknown as WorkstreamContents['goal']).news.id === news.id)) return
      const c = await beginConversation(tx, h, null, at)
      await wantIn(tx, c, { slot: `goal:${news.id}`, kind: 'goal', content: { name, link, news } satisfies WorkstreamContents['goal'] }, at)
      return send(c)
    }
  }
}

async function ownConversation(tx: OrgTx, h: HomeRow, id: string): Promise<ConversationRow | null> {
  const c = await readConversation(tx, { id }, { lock: true })
  return c?.homeId === h.id ? c : null
}

async function tellThread(tx: OrgTx, env: Env, h: HomeRow, t: WorkstreamThreadNow, isHeld: boolean, at: Date): Promise<void> {
  const before = h.work.threads[t.threadId]
  const seen = seenThread(before, t, h, at)
  if (JSON.stringify(before) !== JSON.stringify(seen)) await noteHome(tx, h.id, { work: workWith(h.work, t.threadId, seen, at) }, at)
  if (isHeld) return
  const isOver = hasEnded(t.state)
  const state = STATES[t.state]
  const isAgain = before !== undefined && hasEnded(before.state) && (!isOver || (before.mark !== seen.mark && before.since !== seen.since))
  const found = await conversationOfThread(tx, h.id, t.threadId)
  const isNews = later(t.since, h.startedAt) && (before === undefined || isAgain || before.state !== t.state || before.asked !== seen.asked || before.mark !== seen.mark)
  const asks = state === 'needs_you'
  // somebody stopped it in the app, or its workspace goes to sleep: whoever has not heard of it here need not
  const isWorth = asks || (isOver && (state !== 'stopped' || t.stopReason === 'cost_limit'))
  if (!found && !(isNews && isWorth)) return
  let c = found ?? (await beginConversation(tx, h, t.threadId, at))
  if (isAgain) c = await saveConversation(tx, c, { round: c.round + 1 }, at)
  const link = linkOfHome(h, env.publicUrl, t.threadId)

  const question: Contents['ask']['question'] | null = asks
    ? { needs: t.question?.needs ?? 'approval', text: clean(t.question?.text ?? 'It waits for a person in the app.'), choices: (t.question?.choices ?? []).map(clean) }
    : null
  const slot = `ask:${c.round}:${Date.parse(t.since)}:${digest(question)}`
  await closeAsks(tx, c, at, { ...(asks ? { but: slotIn(c, slot) } : {}), how: state === 'stopped' || state === 'failed' ? 'over' : 'app' })
  if (question && (isNews || found)) {
    const people = await peopleNamed(tx, await workspacePeopleWho(tx, h.workspaceId, isAnswerable(question) ? 'cowork.threads.start' : 'cowork.approve'))
    await wantIn(tx, c, { slot, kind: 'ask', content: { title: seen.title, link, of: h.name, question, people, asks: null } satisfies Contents['ask'] }, at)
  }
  if (isOver) {
    const thread: ShownThread = {
      title: seen.title, state, waitsFor: null, isPaused: false, step: null, repository: null, isDefault: false, since: t.startedAt, endedAt: t.since, spentUsd: t.spentUsd, ...(t.withoutPrice ? { costUnknown: true as const } : {}), report: t.report ? clean(t.report) : null,
      errorCode: null, stoppedBy: null, branch: t.branch ?? null, pullRequest: t.pr ?? null, waitsForPullRequest: false, link, of: h.name,
    }
    const end = await readMessage(tx, { programId: h.programId, place: placeIn(c), slot: slotIn(c, `end:${c.round}`) }, { lock: true })
    if (end?.content) {
      const was = end.content as unknown as Contents['end']
      // its chat may be gone from the workspace by now, and what it cost with it
      if (thread.spentUsd < was.thread.spentUsd) {
        thread.spentUsd = was.thread.spentUsd
        delete thread.costUnknown
      }
      if (JSON.stringify(was.thread) !== JSON.stringify(thread)) await changeMessage(tx, end.id, { ...was, thread } satisfies Contents['end'], at)
    } else if (!end && isNews) await wantIn(tx, c, { slot: `end:${c.round}`, kind: 'end', content: { thread, files: null, report: null, isRead: true } satisfies Contents['end'] }, at)
  }
  await enqueueSend(tx, { programId: h.programId, place: placeIn(c) })
}

/** The news of the workspaces. A workstream that lives nowhere any more is told so. */
export function registerWorkstreamNews(env: Env): () => void {
  return registerRunnerEventSink(['workstream.news'], async (event, { tx, orgId, workspaceId }) => {
    if (!env.workstreams(orgId)) return
    const { projectId, news } = event.data as z.infer<typeof WorkstreamNewsData>
    const at = new Date(env.now())
    const homes = await homesWhere(tx, { workspaceId, projectId }, { lock: true })
    if (homes.length === 0) return news.kind === 'now' ? enqueueLives(tx, { workspaceId, projectId }, at) : undefined
    for (const h of homes) await tellNews(tx, env, h, news as WorkstreamNews, at)
  })
}
