/**
 * LIV-1: what an answer of Ask the agent did while it was written: its steps (`spec_agent_chat_steps`) and the agent's to-do
 * list (`spec_agent_chat_messages.todo`), migration 0421.
 *
 * - The instance that holds the turn gets them from the runner (turns.ts) and writes them at once, with the text that waits:
 *   `TurnSteps` collects, `writeProgress` stores. Everything that is stored takes the answer's next `seq`: the text one, each
 *   step one when it starts and one when it ends, the list one. So `seq` puts all that a page is sent in one order.
 * - The first `AGENT_CHAT_STEP_LIMITS.steps` steps of an answer are kept; every one is counted (`step_count`).
 * - `progressSince` gives the events after a `seq`, for the answer stream (events.ts): a page that comes back gets each once,
 *   in order. Of the list only the last state is kept, so a page gets it as it is now.
 * - LIV-3: what changes of the answer's helpers goes the same way (helpers.ts); a step of a helper says whose it is.
 * - When an answer ends, `endSteps` ends what still goes on: `stopped`, or `done` when the answer ended well.
 * - `stepsPage` is the list of an answer's steps for the chat's owner (`specs.agentChats.steps`).
 */
import type { OrgTx } from '@nexgile/db'
import {
  AGENT_CHAT_LIMITS,
  AGENT_CHAT_STEP_LIMITS,
  type AgentChatHelper,
  type AgentChatStep,
  type AgentChatStepKind,
  type AgentChatStepState,
  type AgentChatTodo,
} from '@nexgile/platform-client'
import type { SpecAgentChatHelper } from '@nexgile/shared/specs/agent-helpers'
import { specAgentStepName, stepToolOf, type SpecAgentChatStep, type SpecAgentChatStepTarget, type SpecAgentChatTodo } from '@nexgile/shared/specs/agent-chat-steps'
import { ApiError } from '../../http/errors.ts'
import { helperId, helperPosition, helpersSince, TurnHelpers, writeHelpers, type HelperChange, type HelperRow } from './helpers.ts'
import { lookUpTargets, targetReader, type StepReader, type StoredTarget } from './step-targets.ts'
import { notifyAnswer, ownChat, readMessage } from './store.ts'
import { ofPart } from './work.ts'

/** A step as it is stored. */
export interface StepRow {
  position: number
  kind: AgentChatStepKind
  tool: string
  targetKind: StoredTarget['kind'] | null
  targetId: string | null
  targetPath: string | null
  targetLine: number | null
  targetCommit: string | null
  /** LIV-3: the helper whose step it is (null: the agent's own). */
  helper: number | null
  state: AgentChatStepState
  startedSeq: number
  endedSeq: number | null
  startedAt: Date
  endedAt: Date | null
}

const stepColumns = (tx: OrgTx) =>
  tx.fragment`position, kind, tool, target_kind as "targetKind", target_id as "targetId", target_path as "targetPath", target_line as "targetLine",
    target_commit as "targetCommit", helper, state, started_seq as "startedSeq", ended_seq as "endedSeq", started_at as "startedAt", ended_at as "endedAt"`

// ── while the answer is written ─────────────────────────────────────────────

type Change =
  | { is: 'start'; position: number; tool: string; target?: SpecAgentChatStepTarget; helper?: number; at: number }
  | { is: 'end'; position: number; state: Exclude<AgentChatStepState, 'running'>; at: number }
  | { is: 'todo'; todo: SpecAgentChatTodo }
  | HelperChange

/** What waits to be written. */
export interface StepChanges {
  changes: Change[]
  /** Every step of the answer so far. */
  count: number
}

/** The steps of one turn, as its runner tells them. Its places are given here, so a write that is tried again writes the same. */
export class TurnSteps {
  private readonly places = new Map<string, number>()
  private count: number
  private counted: number
  private waiting: Change[] = []
  private readonly helpers: TurnHelpers

  /** `before`: the steps and the helpers of the answer's earlier parts (TIM-1). */
  constructor(
    private readonly now: () => number,
    private readonly before: { steps: number; helpers: number } = { steps: 0, helpers: 0 },
  ) {
    this.count = before.steps
    this.counted = before.steps
    this.helpers = new TurnHelpers(before.helpers)
  }

  get pending(): boolean {
    return this.waiting.length > 0 || this.count > this.counted
  }

  /** Something a page is shown waits: it is written at once, not with the next text. */
  get urgent(): boolean {
    return this.waiting.length > 0
  }

  step(step: SpecAgentChatStep): void {
    const at = this.now()
    if (step.state === 'running') {
      if (this.places.has(step.id)) return
      const position = ++this.count
      this.places.set(step.id, position)
      if (position > AGENT_CHAT_STEP_LIMITS.steps) return
      const helper = step.helper === undefined ? null : helperPosition(step.helper, this.before.helpers)
      this.waiting.push({ is: 'start', position, tool: step.tool, ...(step.target ? { target: step.target } : {}), ...(helper === null ? {} : { helper }), at })
      return
    }
    const position = this.places.get(step.id)
    // a step ends once; the place stays taken
    if (position === undefined || position === 0) return
    this.places.set(step.id, 0)
    if (position <= AGENT_CHAT_STEP_LIMITS.steps) this.waiting.push({ is: 'end', position, state: step.state, at })
  }

  todo(todo: SpecAgentChatTodo): void {
    // only the last one of those that wait is kept
    this.waiting = this.waiting.filter((c) => c.is !== 'todo')
    this.waiting.push({ is: 'todo', todo })
  }

  /** LIV-3: only the last state of each one that waits is kept, at its place. */
  helper(helper: SpecAgentChatHelper): void {
    const change = this.helpers.change(helper, this.now())
    if (!change) return
    this.waiting = this.waiting.filter((c) => c.is !== 'helper' || c.position !== change.position)
    this.waiting.push(change)
  }

  take(): StepChanges {
    const taken = { changes: this.waiting, count: this.count }
    this.waiting = []
    this.counted = this.count
    return taken
  }

  /** The write did not happen: what it was to write waits again, before what came since. */
  giveBack(taken: StepChanges): void {
    const later = this.waiting
    const isLater = (c: Change) => later.some((l) => (c.is === 'todo' && l.is === 'todo') || (c.is === 'helper' && l.is === 'helper' && l.position === c.position))
    this.waiting = [...taken.changes.filter((c) => !isLater(c)), ...later]
    this.counted = -1
  }
}

export interface Progress extends StepChanges {
  text: string
  /** What the answer held before a request to the model that was cut off: the text goes after it. */
  from: string | null
}

/**
 * Writes text, steps and the list into the streaming answer, in one transaction, and tells the streams; null when the answer is
 * not streaming any more, or another part of it runs (then nothing was written).
 */
export async function writeProgress(tx: OrgTx, turn: { chatId: string; messageId: string; projectId: string; userId: string; work?: { part: number } | undefined }, { text, from, changes, count }: Progress): Promise<number | null> {
  const starts = changes.flatMap((c) => (c.is === 'start' ? [c] : []))
  const targets = await lookUpTargets(tx, turn, starts.map((s) => s.target))
  const writesText = text !== '' || from !== null
  const added = (writesText ? 1 : 0) + changes.length
  const lastStep = changes.findLastIndex((c) => c.is === 'start' || c.is === 'end')
  const lastHelper = changes.findLastIndex((c) => c.is === 'helper')
  const listAt = changes.findIndex((c) => c.is === 'todo')
  const list = listAt < 0 ? null : (changes[listAt] as Extract<Change, { is: 'todo' }>).todo
  // the place of a change in `seq`, counted from what the answer had
  const place = (i: number) => (writesText ? 1 : 0) + i + 1
  const [row] = await tx.named('specs.agent_chat.append')<{ seq: number }>`
    update spec_agent_chat_messages set
      text = case when ${writesText} then left(coalesce(${from}, text) || ${text}, ${AGENT_CHAT_LIMITS.textChars}) else text end,
      seq = seq + ${added},
      steps_seq = case when ${lastStep >= 0} then seq + ${place(lastStep)} else steps_seq end,
      helpers_seq = case when ${lastHelper >= 0} then seq + ${place(lastHelper)} else helpers_seq end,
      todo = case when ${list !== null} then ${list ? JSON.stringify(list) : null}::text::jsonb else todo end,
      todo_seq = case when ${list !== null} then seq + ${place(listAt)} else todo_seq end,
      step_count = greatest(step_count, ${count})
    where id = ${turn.messageId} and org_id = ${tx.orgId} and status = 'streaming' and ${ofPart(tx, turn.work?.part)} returning seq`
  if (!row) return null
  const before = row.seq - added
  const rows = new Map<number, Record<string, unknown>>()
  const ends: Array<Record<string, unknown>> = []
  const helpers: Array<HelperChange & { seq: number }> = []
  let started = 0
  changes.forEach((c, i) => {
    if (c.is === 'todo') return
    if (c.is === 'helper') return void helpers.push({ ...c, seq: before + place(i) })
    if (c.is === 'start') {
      const target = targets[started++]
      rows.set(c.position, {
        position: c.position, kind: stepToolOf(c.tool).kind, tool: c.tool, target_kind: target?.kind ?? null, target_id: target?.id ?? null, target_path: target?.path ?? null, target_line: target?.line ?? null,
        helper: c.helper ?? null, state: 'running', started_seq: before + place(i), ended_seq: null, started_at: new Date(c.at).toISOString(), ended_at: null,
      })
      return
    }
    const end = { state: c.state, ended_seq: before + place(i), ended_at: new Date(c.at).toISOString() }
    const same = rows.get(c.position)
    if (same) Object.assign(same, end)
    else ends.push({ position: c.position, ...end })
  })
  if (rows.size > 0) {
    await tx.named('specs.agent_chat.steps_start')`
      insert into spec_agent_chat_steps (org_id, message_id, position, kind, tool, target_kind, target_id, target_path, target_line, helper, state, started_seq, ended_seq, started_at, ended_at)
      select ${tx.orgId}, ${turn.messageId}, r.position, r.kind, r.tool, r.target_kind, r.target_id, r.target_path, r.target_line, r.helper, r.state, r.started_seq, r.ended_seq, r.started_at, r.ended_at
      from jsonb_to_recordset(${JSON.stringify([...rows.values()])}::text::jsonb) as r(position integer, kind text, tool text, target_kind text, target_id uuid, target_path text, target_line integer, helper integer,
        state text, started_seq integer, ended_seq integer, started_at timestamptz, ended_at timestamptz)`
  }
  if (ends.length > 0) {
    await tx.named('specs.agent_chat.steps_end')`
      update spec_agent_chat_steps s set state = r.state, ended_seq = r.ended_seq, ended_at = greatest(r.ended_at, s.started_at)
      from jsonb_to_recordset(${JSON.stringify(ends)}::text::jsonb) as r(position integer, state text, ended_seq integer, ended_at timestamptz)
      where s.org_id = ${tx.orgId} and s.message_id = ${turn.messageId} and s.position = r.position and s.state = 'running'`
  }
  await writeHelpers(tx, turn.messageId, helpers)
  if (added > 0) await notifyAnswer(tx, turn.chatId, turn.messageId, row.seq)
  return row.seq
}

/**
 * The answer ends: a step that still goes on ends with it. Returns how many; each takes one `seq` after the answer's, and the
 * caller gives the answer the one after those. `commits`: where the turn read each repository (by its name in lower case), for
 * the links of its code steps.
 */
export async function endSteps(tx: OrgTx, message: { id: string; seq: number }, end: { state: 'done' | 'stopped'; at: Date; commits?: ReadonlyMap<string, string> }): Promise<number> {
  const ended = await tx.named('specs.agent_chat.steps_end_all')<{ position: number }>`
    update spec_agent_chat_steps s set state = ${end.state}, ended_seq = ${message.seq} + r.n, ended_at = greatest(${end.at}, s.started_at)
    from (select position, (row_number() over (order by position))::int as n from spec_agent_chat_steps where org_id = ${tx.orgId} and message_id = ${message.id} and state = 'running') r
    where s.org_id = ${tx.orgId} and s.message_id = ${message.id} and s.position = r.position
    returning s.position`
  if (end.commits && end.commits.size > 0) {
    const commits = [...end.commits].map(([name, commit]) => ({ name: name.toLowerCase(), commit: commit.toLowerCase() })).filter((c) => /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(c.commit))
    await tx.named('specs.agent_chat.steps_commits')`
      update spec_agent_chat_steps s set target_commit = c.commit
      from jsonb_to_recordset(${JSON.stringify(commits)}::text::jsonb) as c(name text, commit text) join repositories r on lower(r.full_name) = c.name and r.org_id = ${tx.orgId}
      where s.org_id = ${tx.orgId} and s.message_id = ${message.id} and s.target_kind = 'code' and s.target_line is not null and s.target_id = r.id`
  }
  return ended.length
}

// ── reading ─────────────────────────────────────────────────────────────────

export type StoredStep = Pick<StepRow, 'position' | 'tool' | 'kind' | 'targetKind' | 'targetId' | 'targetPath' | 'targetLine' | 'targetCommit' | 'state'> & { helper?: number | null } & { startedAt: Date | string; endedAt: Date | string | null }

/** Steps as `reader` may see them now: each with its name, and its target when they may open it. */
export async function shownSteps(tx: OrgTx, reader: StepReader, steps: readonly StoredStep[]): Promise<AgentChatStep[]> {
  return (await shownStepsOf(tx, reader, [steps]))[0]!
}

/** The same for the steps of several answers of a chat. */
export async function shownStepsOf(tx: OrgTx, reader: StepReader, answers: ReadonlyArray<readonly StoredStep[]>): Promise<AgentChatStep[][]> {
  const read = targetReader(tx, reader)
  const all: AgentChatStep[][] = []
  for (const steps of answers) all.push(await named(read, steps))
  return all
}

async function named(read: ReturnType<typeof targetReader>, steps: readonly StoredStep[]): Promise<AgentChatStep[]> {
  const out: AgentChatStep[] = []
  for (const s of steps) {
    const shown = s.targetKind && s.targetId ? await read({ kind: s.targetKind, id: s.targetId, path: s.targetPath, line: s.targetLine, commit: s.targetCommit }) : null
    out.push({
      position: s.position,
      kind: s.kind,
      name: specAgentStepName(s.tool, s.state, shown?.title ?? null),
      target: shown?.target ?? null,
      state: s.state,
      ...(s.helper ? { helper: helperId(s.helper) } : {}),
      startedAt: new Date(s.startedAt).toISOString(),
      endedAt: s.endedAt === null ? null : new Date(s.endedAt).toISOString(),
    })
  }
  return out
}

/** The steps of an answer after `position`, in their order. */
export async function readSteps(tx: OrgTx, messageId: string, after: number, limit: number): Promise<StepRow[]> {
  return tx.named('specs.agent_chat.steps')<StepRow>`
    select ${stepColumns(tx)} from spec_agent_chat_steps
    where org_id = ${tx.orgId} and message_id = ${messageId} and position > ${after} order by position limit ${limit}`
}

/** The steps of a chat's answers, for a copy of the chat (shares.ts). */
export async function stepsOfChat(tx: OrgTx, chatId: string): Promise<Map<string, StoredStep[]>> {
  const rows = await tx.named('specs.agent_chat.steps_of_chat')<StepRow & { messageId: string }>`
    select s.message_id as "messageId", ${stepColumns(tx)} from spec_agent_chat_steps s
    where s.org_id = ${tx.orgId} and s.message_id in (select id from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${chatId})
    order by s.message_id, s.position`
  const out = new Map<string, StoredStep[]>()
  for (const { messageId, startedSeq: _started, endedSeq: _ended, ...step } of rows) {
    const of = out.get(messageId)
    if (of) of.push(step)
    else out.set(messageId, [step])
  }
  return out
}

/** One page of an answer's steps for the chat's owner; 404 for anyone else, and for a message that is no answer of the chat. */
export async function stepsPage(tx: OrgTx, userId: string, chatId: string, messageId: string, page: { limit: number; cursor?: string | undefined }): Promise<{ projectId: string; items: AgentChatStep[]; nextCursor: string | null }> {
  const chat = await ownChat(tx, chatId, userId)
  const message = await readMessage(tx, messageId)
  if (!message || message.chatId !== chat.id || message.role !== 'agent') throw new ApiError('not_found')
  const rows = await readSteps(tx, message.id, page.cursor ? Number(page.cursor) : 0, page.limit + 1)
  const items = await shownSteps(tx, { userId, projectId: chat.projectId, owner: true }, rows.slice(0, page.limit))
  return { projectId: chat.projectId, items, nextCursor: rows.length > page.limit ? String(rows[page.limit - 1]!.position) : null }
}

/** An event of the answer stream beside the text. */
export interface ProgressEvent {
  event: 'step' | 'todo' | 'helper'
  seq: number
  data: { messageId: string; seq: number } & ({ step: AgentChatStep } | { todo: AgentChatTodo } | { helper: AgentChatHelper })
}

/**
 * What happened in an answer after `seq` and up to the one it was read at, in order: a step when it started and when it ended,
 * and the to-do list and each helper as they are now when they changed since.
 */
export async function progressSince(tx: OrgTx, reader: StepReader, answer: { id: string; seq: number; todo: AgentChatTodo | null; todoSeq: number | null; stepsSeq: number | null; helpers: readonly HelperRow[]; helpersSeq: number | null }, seq: number): Promise<ProgressEvent[]> {
  const out: ProgressEvent[] = []
  if (answer.stepsSeq !== null && answer.stepsSeq > seq) {
    const rows = await tx.named('specs.agent_chat.steps_since')<StepRow>`
      select ${stepColumns(tx)} from spec_agent_chat_steps
      where org_id = ${tx.orgId} and message_id = ${answer.id} and (started_seq > ${seq} or ended_seq > ${seq}) order by position`
    const told = rows.flatMap((r) => [
      // it started since, whatever became of it
      ...(r.startedSeq > seq && r.startedSeq <= answer.seq ? [{ at: r.startedSeq, row: { ...r, state: 'running' as const, endedAt: null } }] : []),
      ...(r.endedSeq !== null && r.endedSeq > seq && r.endedSeq <= answer.seq ? [{ at: r.endedSeq, row: r }] : []),
    ])
    const shown = await shownSteps(tx, reader, told.map((t) => t.row))
    told.forEach((t, i) => out.push({ event: 'step', seq: t.at, data: { messageId: answer.id, seq: t.at, step: shown[i]! } }))
  }
  if (answer.todo && answer.todoSeq !== null && answer.todoSeq > seq) out.push({ event: 'todo', seq: answer.todoSeq, data: { messageId: answer.id, seq: answer.todoSeq, todo: answer.todo } })
  for (const { seq: at, helper } of await helpersSince(tx, answer, seq)) out.push({ event: 'helper', seq: at, data: { messageId: answer.id, seq: at, helper } })
  return out.sort((a, b) => a.seq - b.seq)
}
