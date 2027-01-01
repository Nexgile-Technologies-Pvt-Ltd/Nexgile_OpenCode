/**
 * The answer stream of a chat (SAG-09 step 2): `GET /api/v1/orgs/:orgId/agent-chats/:chatId/events`, Server-Sent
 * Events for the chat's owner (anyone else gets 404, as for every chat route).
 *
 * - `event: delta` `{ messageId, seq, offset, text }`: the text of a streaming answer from `offset` (0 when the stream
 *   does not know what the page has: a new stream, a reconnect, a new answer), then `event: done` `{ message }` once
 *   the answer ended (its citations, proposals, cost and status, and AGT-2.4's `changes`). The SSE `id` is
 *   `<messageId>:<seq>`.
 * - LIV-1: `event: step` `{ messageId, seq, step }` when a step of the agent starts and when it ends, and `event: todo`
 *   `{ messageId, seq, todo }` when its to-do list changed (steps.ts). Each has a `seq` of its own, in one order with the text,
 *   so the events of an answer go up in `seq` and a page that comes back gets those it did not have, each once; of the list it gets
 *   the last state. A page that knows neither ignores them.
 * - RPO-5.1: a delta also carries `codeRead` when what the answer read of the code changed (a repository is opened);
 *   its text may then be empty. TIM-1: so it does `work` (how a longer answer stands: its part, cost and pages) and `proposals` (its cards).
 * - Delivery: the instance that holds a turn writes its text with `seq` + 1 and notifies `agent_chat` with
 *   `<chatId>:<messageId>:<seq>` in the same transaction (turns.ts; finishing does the same, service.ts). Each instance
 *   listens once and wakes the chat's streams, which read the row; every stream also reads every 5 s (notifications
 *   are hints, PLT-02), so a lost notification only delays text.
 * - Resume: `Last-Event-ID` (or `?lastEventId=`) `<messageId>:<seq>`: an answer at a later `seq` is sent again whole
 *   (offset 0), then `done` when it ended; an answer at that `seq` already is not sent again. A new stream sends the
 *   text of an answer that streams now (offset 0) and nothing of finished ones (the page read them with the chat). The web
 *   app names the answer it follows from its first stream on, so one that ended before the stream was open is not missed.
 * - A heartbeat comment every 25 s; at most 5 open streams per person on an instance (the 6th answers 429
 *   `rate_limited`). Each read checks the chat again: a chat deleted, or no longer the person's project, ends the stream.
 */
import type { OrgTx } from '@nexgile/db'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { turnChanges } from './changes.ts'
import { answerForGuest, helperForGuest, workForGuest } from './guest-limit.ts'
import { progressSince, type ProgressEvent } from './steps.ts'
import { AGENT_CHAT_CHANNEL, messageJson, ownChat, readChat, readMessage, shownProposals, type AgentChatMessageRow } from './store.ts'
import { AnswerStreams, type AnswerSource, type AnswerStreamsDeps } from './streams.ts'
import { workJson } from './work.ts'

export { CHAT_EVENT_ID, CHAT_EVENTS_HEARTBEAT_MS, CHAT_EVENTS_POLL_MS, CHAT_STREAMS_PER_PERSON, TooManyChatStreams } from './streams.ts'

/** `connections`: `specs_agent_chat_sse_connections`. */
export type AgentChatStreamsDeps = AnswerStreamsDeps

/** What goes with the text of an answer while it is written. TIM-1: of a longer one how it stands, and its cards: a page is read while it grows. */
function moving(a: AgentChatMessageRow, guest: boolean): Record<string, unknown> | null {
  const work = a.work && workJson(a.work, a)
  return {
    ...(a.codeRead ? { codeRead: a.codeRead } : {}),
    ...(work ? { work: guest ? workForGuest(work) : work, proposals: shownProposals(a.proposals) } : {}),
    // NXT-2: how many models have answered and judged
    ...(a.several ? { several: a.several } : {}),
  }
}

const SPECS_CHATS: AnswerSource<AgentChatMessageRow> = {
  name: 'specs.agent_chat',
  channel: AGENT_CHAT_CHANNEL,
  own: ownChat,
  latest: latestAnswer,
  async read(tx, { id, userId }, at) {
    const chat = await readChat(tx, id)
    if (!chat || chat.deletedAt || chat.userId !== userId) return null
    const project = await findLiveProject(tx, chat.projectId)
    const may = project ? await allowedSpecsActions(tx, { userId }, project) : null
    if (!may?.allowed.includes('project.view')) return null
    // the answer the page follows (when it did not end for the page yet), then the newest
    const answers: AgentChatMessageRow[] = []
    if (at && !at.done) {
      const followed = await readMessage(tx, at.messageId)
      if (followed && followed.chatId === chat.id && followed.role === 'agent') answers.push(followed)
    }
    const latest = await latestAnswer(tx, chat.id)
    if (latest && !answers.some((a) => a.id === latest.id)) answers.push(latest)
    // AGT-2.4: what an answer that ended changed goes with its `done`, read only while `done` is still to be sent
    const ending = answers.filter((a) => a.status !== 'streaming' && !(at?.messageId === a.id && at.done))
    const changes = ending.length > 0 ? await turnChanges(tx, chat.id, ending.map((a) => a.id)) : null
    // LIV-1, LIV-3: what the page did not get of the steps, the to-do list and the helpers
    const events = new Map<string, ProgressEvent[]>()
    for (const a of answers) {
      const since = at?.messageId === a.id ? at.seq : 0
      if (!(at?.messageId === a.id && at.done) && Math.max(a.stepsSeq ?? 0, a.todoSeq ?? 0, a.helpersSeq ?? 0) > since) {
        const seen = await progressSince(tx, { userId, projectId: chat.projectId, owner: true }, a, since)
        events.set(a.id, may.guest ? seen.map((e) => ('helper' in e.data ? { ...e, data: { ...e.data, helper: helperForGuest(e.data.helper) } } : e)) : seen)
      }
    }
    return {
      answers,
      events,
      done: (a) => {
        const message = messageJson(a, changes?.get(a.id))
        return { message: may.guest ? answerForGuest(message) : message }
      },
      extra: (a) => moving(a, may.guest === true),
    }
  },
  extra: (a) => moving(a, false),
}

/** The open answer streams of this instance, and the one listener that wakes them. */
export class AgentChatStreams extends AnswerStreams<AgentChatMessageRow> {
  constructor(deps: AgentChatStreamsDeps) {
    super(deps, SPECS_CHATS)
  }
}

/** The chat's newest answer, or null. */
async function latestAnswer(tx: OrgTx, chatId: string): Promise<AgentChatMessageRow | null> {
  const rows = await tx.named('specs.agent_chat.latest_answer')<{ id: string }>`
    select id from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId} and role = 'agent' order by created_at desc, id desc limit 1`
  return rows[0] ? readMessage(tx, rows[0].id) : null
}
