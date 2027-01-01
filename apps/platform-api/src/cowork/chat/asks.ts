/**
 * What somebody presses in a chat (DOR-4). A button says only which message it stands in and which of its answers it is; what the thread asks now, who may
 * answer it and whether somebody was first is looked up at the press.
 *
 * An approval goes to the thread's workspace, which takes only what the chat showed whole and never a merge (`packages/shared/src/threads/outside-asks.ts`).
 * A press counts once: the message says who was first before the workspace hears of it.
 */
import type { AnswerOutsideAskResult } from '@nexgile/shared/threads/outside-asks'
import type { ReadOutsideThreadResult } from '@nexgile/shared/threads/outside-read'
import type { OrgTx } from '@nexgile/db'
import { memberAllows } from '../../authz/policy.ts'
import { isApiError } from '../../http/errors.ts'
import { workspacePeopleWho } from '../../modules/runners/access.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { whatIsMissing } from '../threads/refused.ts'
import { actingFor, COWORK_DOORS_SERVICE, mayWork, sendMessage } from '../threads/service.ts'
import { hasEnded, readThreadRow, type ThreadRow } from '../threads/store.ts'
import { isDataPress, pressedData } from './data/desk.ts'
import { callerOf, choose, type Desk, endIn, inOrg, type Linked, noteRefused, nowOf, say, sayHourly, stop } from './desk.ts'
import { enqueueSend } from './queue.ts'
import { repositoriesFor } from './repositories.ts'
import { changeMessage, type MessageRow, namesOf, readConversation, readMessage } from './store.ts'
import { askSlot, wantAsk } from './threads.ts'
import { isWorkstreamPress, pressedWorkstream, recordAsked, releaseCard } from './workstreams/desk.ts'
import { callWorkstream, roomNameOf } from './workstreams/runner.ts'
import { heldOf, type HomeRow, readHome } from './workstreams/store.ts'
import { HOME_WORDS } from './workstreams/words.ts'
import { ANSWER_FIELD, type Contents, isAnswerable, showsOf, WORDS } from './words.ts'

/** The service of the runner that takes a yes or no, and nothing else. */
export const COWORK_CHAT_SERVICE = 'cowork-chat'
const ANSWER_MS = 25_000
/** So long nobody else presses while one answer is on its way. */
const PRESSED_MS = 2 * 60_000
const ANSWERS = { ok: 'approve', always: 'allow_thread', no: 'deny' } as const
const SAID = { ok: 'Approved once', always: 'Allowed for this thread', no: 'Denied' } as const

const NOT_HEARD = 'The workspace did not hear this answer. Press once more, or answer in the app.'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Ask = Contents['ask']

async function change(tx: OrgTx, d: Desk, m: MessageRow, content: Ask): Promise<void> {
  await changeMessage(tx, m.id, { ...content }, nowOf(d))
  await enqueueSend(tx, { programId: d.program.id, place: m.place })
}

export async function pressed(d: Desk, linked: Linked): Promise<void> {
  const [what = '', id = '', ...rest] = d.event.choice!.split(':')
  const which = rest.join(':')
  if (!UUID.test(id)) return inOrg(d, 'unknown_button', (tx) => endIn(tx, d, 'unknown_button'))
  if (what === 'stop') {
    // the button of a conversation that has begun something else since stops nothing
    if (linked.conversation?.id !== id) return inOrg(d, 'unknown_button', (tx) => endIn(tx, d, 'unknown_button'))
    return stop(d, linked)
  }
  if (isDataPress(what)) return pressedData(d, linked, what, id, which)
  if (isWorkstreamPress(what) && d.env.workstreams(d.orgId)) return pressedWorkstream(d, linked, what, id, which === '' ? -1 : Number(which), messageIn)
  if (what === 'repo') return repository(d, linked, id, Number(which))
  if (what === 'q' || what === 'write' || what === 'answer') return question(d, linked, id, what, which)
  if (what === 'ok' || what === 'always' || what === 'no') return approval(d, linked, id, what, which)
  return inOrg(d, 'unknown_button', (tx) => endIn(tx, d, 'unknown_button'))
}

/** A message of this place, with its thread as it stands now. Null: it is nothing of this place. */
async function messageIn(tx: OrgTx, d: Desk, id: string): Promise<MessageRow | null> {
  const m = await readMessage(tx, { id }, { lock: true })
  return m && m.programId === d.program.id && m.place === d.event.place.id ? m : null
}

/** What a question belongs to: a thread that began in the chat, or one of a workstream that lives in the channel (AUT-8). */
type Behind = { thread: ThreadRow; home?: undefined } | { thread?: undefined; home: HomeRow; runnerThread: string }
const workspaceOf = (of: Behind): string => (of.home ? of.home.workspaceId : of.thread.workspaceId)

async function repository(d: Desk, { account, who }: Linked, id: string, n: number): Promise<void> {
  await inOrg(d, 'choose', async (tx) => {
    const m = await messageIn(tx, d, id)
    const content = m?.kind === 'repository' ? (m.content as unknown as Contents['repository'] | null) : null
    const option = content?.options[n]
    const c = m?.conversationId ? await readConversation(tx, { id: m.conversationId }, { lock: true }) : null
    if (!content || !option || !c) return endIn(tx, d, 'unknown_button')
    if (content.chosen) return endIn(tx, d, 'over')
    if (!memberAllows(who, 'cowork.threads.start') || !(await repositoriesFor(d.env, tx, account.userId, who)).some((r) => r.id === option.id)) {
      await sayHourly(tx, d, 'not_answer', WORDS.repository_unknown(option.name))
      return endIn(tx, d, 'not_allowed')
    }
    await choose(tx, d, c, option, { name: (await namesOf(tx, [account.userId])).get(account.userId) ?? account.name })
    return endIn(tx, d, 'chosen')
  })
}

interface Open {
  m: MessageRow
  content: Ask
  of: Behind
  by: string
  /** This press was under way when its process was stopped. */
  isAgain: boolean
}

/** The question behind a button, when it still waits and this person may answer it. Null: the event has ended. */
async function openAsk(tx: OrgTx, d: Desk, { account }: Linked, id: string, forApproval: boolean): Promise<Open | null> {
  const over = async (result: string, words?: string): Promise<null> => {
    if (words) await sayHourly(tx, d, result, words)
    await endIn(tx, d, result)
    return null
  }
  const m = await messageIn(tx, d, id)
  const content = m?.kind === 'ask' ? (m.content as unknown as Ask | null) : null
  const c = m?.conversationId ? await readConversation(tx, { id: m.conversationId }) : null
  const home = c?.homeId && c.runnerThread && d.env.workstreams(d.orgId) ? await readHome(tx, c.homeId) : null
  if (!m || !content || !c || (!c.threadId && !home) || isAnswerable(content.question) === forApproval) return over('unknown_button')
  const thread = home || !c.threadId ? null : await readThreadRow(tx, c.threadId)
  const of: Behind | null = home ? { home, runnerThread: c.runnerThread! } : thread ? { thread } : null
  const may = of !== null && (forApproval ? (await workspacePeopleWho(tx, workspaceOf(of), 'cowork.approve')).includes(account.userId) : await mayWork(tx, workspaceOf(of), account.userId))
  if (of && !may) {
    const why = forApproval && (await mayWork(tx, workspaceOf(of), account.userId)) ? 'rights' : await whatIsMissing(tx, account.userId, 'workspace')
    await noteRefused(tx, d, account.userId, 'answer', why, { threadId: thread?.id, workspaceId: workspaceOf(of) })
  }
  if (!of || !may) return over('not_answer', WORDS.not_answer)
  const held = of.home ? await heldOf(tx, of.home) : null
  if (of.home && held) return over('held', HOME_WORDS.held(of.home.name, held))
  const by = (await namesOf(tx, [account.userId])).get(account.userId) ?? account.name
  if (content.pressed?.event === d.row.id) return { m, content, of, by, isAgain: true }
  const isPressed = content.pressed && nowOf(d).getTime() - Date.parse(content.pressed.at) < PRESSED_MS
  // the message itself says who was first
  if (content.answered || isPressed) return over('over')
  // those of a workstream are closed as soon as its workspace says that they wait no more
  const isNow = !thread || (thread.state === 'needs_you' && !hasEnded(thread) && (m.slot === askSlot(c.round, thread) || m.slot === askSlot(c.round, thread, content.asks?.[0]?.id)))
  if (!isNow) {
    await change(tx, d, m, { ...content, answered: 'app' })
    return over('over')
  }
  return { m, content, of, by, isAgain: false }
}

// ── a question ──────────────────────────────────────────────────────────

async function question(d: Desk, linked: Linked, id: string, what: 'q' | 'write' | 'answer', which: string): Promise<void> {
  const open = await inOrg(d, 'press', async (tx) => {
    const found = await openAsk(tx, d, linked, id, false)
    if (!found || what !== 'write') return found
    await change(tx, d, found.m, { ...found.content, writes: true })
    return endIn(tx, d, 'writes').then(() => null)
  })
  if (!open) return
  const { m, content, of, by } = open
  const text = what === 'q' ? content.question.choices[Number(which)] : d.event.fields?.[ANSWER_FIELD]?.trim()
  if (!text) {
    return inOrg(d, 'press', async (tx) => {
      if (what === 'answer') await change(tx, d, m, { ...content, problem: 'Write some words first.' })
      await endIn(tx, d, 'no_words')
    })
  }
  const answered = async (tx: OrgTx): Promise<void> => {
    const { writes: _writes, problem: _problem, pressed: _pressed, ...rest } = (await readMessage(tx, { id: m.id }, { lock: true }))!.content as unknown as Ask
    await change(tx, d, m, { ...rest, answered: { by, what: text } })
    await endIn(tx, d, 'answered')
  }
  if (of.home) return tellThread(d, linked, m, of, by, text, answered)
  try {
    const { created } = await sendMessage(callerOf(d, linked.account.userId, linked.room), of.thread.id, { key: `press:${m.id}`, text }, answered)
    // the key is that of the question: whoever pressed a moment earlier has answered it
    if (!created) await inOrg(d, 'press', (tx) => endIn(tx, d, 'over'))
  } catch (error) {
    if (!isApiError(error)) throw error
    await inOrg(d, 'press', async (tx) => {
      await say(tx, d, WORDS.not_passed)
      await endIn(tx, d, 'refused')
    })
  }
}

/** The answer goes to a thread of a workstream that lives here. */
async function tellThread(d: Desk, { account, room }: Linked, m: MessageRow, { home, runnerThread }: Extract<Behind, { home: HomeRow }>, by: string, text: string, answered: (tx: OrgTx) => Promise<void>): Promise<void> {
  const answer = await callWorkstream(d.env, d.orgId, home.workspaceId, {
    do: 'tell', projectId: home.projectId, key: `press:${m.id}`, person: { id: account.userId, name: by }, door: callerOf(d, account.userId, room).door, threadId: runnerThread, room: roomNameOf(d.env, home), text,
  }, { actingFor: { userId: account.userId }, wake: true })
  await inOrg(d, 'press', async (tx) => {
    if (answer.ok && answer.again) return endIn(tx, d, 'over')
    if (answer.ok) {
      await recordAsked(tx, d, account.userId, home, 'tell')
      return answered(tx)
    }
    await say(tx, d, answer.code === 'paused' ? HOME_WORDS.is_paused(home.name) : WORDS.not_passed)
    return endIn(tx, d, 'refused')
  })
}

// ── an approval ──────────────────────────────────────────────────────────

async function approval(d: Desk, linked: Linked, id: string, what: keyof typeof ANSWERS, askId: string): Promise<void> {
  const { env, orgId } = d
  const { account, room } = linked
  const open = await inOrg(d, 'press', async (tx) => {
    const found = await openAsk(tx, d, linked, id, true)
    if (!found) return null
    const ask = found.content.asks?.find((one) => one.id === askId && !one.inApp)
    // the channel shows no code any more: nobody approves what they cannot see
    if (!ask || !showsOf(room).code) {
      await sayHourly(tx, d, 'in_app', WORDS.in_app)
      await endIn(tx, d, 'in_app')
      return null
    }
    if (!found.isAgain) await change(tx, d, found.m, { ...found.content, pressed: { by: found.by, at: nowOf(d).toISOString(), event: d.row.id } })
    return found
  })
  if (!open) return
  const { m, of, by } = open
  const target = { orgId, workspaceId: workspaceOf(of) }
  const which = of.home ? { id: of.runnerThread, project: of.home.projectId } : { id: of.thread.id }
  const how = { service: COWORK_CHAT_SERVICE, actingFor: { userId: account.userId }, wake: true, timeoutMs: ANSWER_MS }
  let result: AnswerOutsideAskResult['result'] | 'unknown'
  try {
    const { id: workspace } = await runnerWorkspaceId(env.runnerCalls, target, how)
    result = (await env.runnerCalls.callRunner<AnswerOutsideAskResult>(target, 'threads:answerOutsideAsk', [workspace, { ...which, askId, answer: ANSWERS[what], key: d.row.id }], how))?.result ?? 'unknown'
  } catch (error) {
    env.logger.warn('An approval did not reach its workspace', { event: 'cowork_chat.approval_failed', org_id: orgId, thread_id: which.id, reason: error instanceof Error ? error.name : 'unknown' })
    result = 'unknown'
  }
  // a workstream tells by itself what its thread asks next
  const next = result === 'taken' && of.thread ? await stillAsked(d, of.thread) : null
  await inOrg(d, 'approved', async (tx) => {
    const now = (await readMessage(tx, { id: m.id }, { lock: true }))!.content as unknown as Ask
    const { pressed: _pressed, ...rest } = now
    if (result === 'unknown') await change(tx, d, m, { ...rest, problem: NOT_HEARD })
    else if (result === 'in_app') await change(tx, d, m, { ...rest, asks: rest.asks?.map((one) => (one.id === askId ? { ...one, inApp: true as const } : one)) ?? null })
    else await change(tx, d, m, { ...rest, answered: result === 'taken' ? { by, what: SAID[what] } : 'app' })
    if (result === 'taken' && of.home) await recordAsked(tx, d, account.userId, of.home, ANSWERS[what])
    if (result === 'taken' && of.thread) {
      const { thread } = of
      await env.audit.record({ action: 'cowork_chat.approval_answered', orgId, actor: { type: 'user', id: account.userId }, target: { type: 'cowork_thread', id: thread.id }, outcome: 'success', details: { programId: d.program.id, kind: d.program.kind, workspaceId: thread.workspaceId, answer: ANSWERS[what] } }, tx)
    }
    // it asked for more at the same time, and nothing else says so
    const c = m.conversationId ? await readConversation(tx, { id: m.conversationId }) : null
    const at = c?.threadId ? await readThreadRow(tx, c.threadId) : null
    if (next && c && at?.state === 'needs_you') {
      await wantAsk(tx, env, c, at, nowOf(d), next)
      await enqueueSend(tx, { programId: d.program.id, place: c.place })
    }
    await endIn(tx, d, `approval_${result}`)
  })
}

/** A press that never got through: the button is there again. */
export async function releasePress(tx: OrgTx, d: Desk): Promise<void> {
  const [what = '', id = ''] = d.event.choice?.split(':') ?? []
  if ((!(what in ANSWERS) && !isWorkstreamPress(what)) || !UUID.test(id)) return
  const m = await messageIn(tx, d, id)
  if (m?.kind === 'card') return releaseCard(tx, d, m)
  const content = m?.kind === 'ask' ? (m.content as unknown as Ask | null) : null
  if (!m || content?.pressed?.event !== d.row.id) return
  const { pressed: _pressed, ...rest } = content
  await change(tx, d, m, { ...rest, problem: NOT_HEARD })
}

/** What the thread asks beside what was just answered. */
async function stillAsked(d: Desk, thread: ThreadRow): Promise<Ask['asks']> {
  const target = { orgId: d.orgId, workspaceId: thread.workspaceId }
  const how = { service: COWORK_DOORS_SERVICE, actingFor: actingFor(thread), wake: false, timeoutMs: 5_000 }
  try {
    const { id } = await runnerWorkspaceId(d.env.runnerCalls, target, how)
    const now = await d.env.runnerCalls.callRunner<ReadOutsideThreadResult>(target, 'threads:readOutsideThread', [id, { id: thread.id, what: 'now' }], how)
    return now?.ok && now.what === 'now' && now.asks.length > 0 ? now.asks : null
  } catch {
    return null
  }
}
