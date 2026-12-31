/**
 * WHL-4: what a helper of a long run does now, by the last step of its answer (`spec_agent_chat_steps`), as one of `RECOVERY_DOING`: the page has
 * the words of each. Pure.
 *
 * A step of an agent takes a tenth of a second, and between two steps the model reads what came back, or writes: that is where the time goes. So
 * the last step is what it does until `THINKS_MS` after it. From then on it puts a page together: the next one that it has to write, once it has
 * handed in one, or read what it needs.
 */
import type { RecoveryDoing } from '@nexgile/platform-client'
import { stepToolOf } from '@nexgile/shared/specs/agent-chat-steps'

/** So long after its last step a helper is not at that step any more. */
export const THINKS_MS = 12_000

/** By the name of the tool. What is not here is said by the kind of the step (`BY_KIND`), so a new tool has words at once. */
const BY_TOOL: Readonly<Record<string, RecoveryDoing>> = {
  read_code_history: 'history',
  list_code_files: 'look',
  search_code: 'look',
  search_code_all: 'look',
  follow_code: 'look',
  run_command: 'look',
  open_repository: 'look',
  list_knowledge_folders: 'find',
  list_spec_documents: 'find',
  read_spec_index: 'find',
  read_knowledge_outline: 'file',
  read_knowledge_file: 'file',
  view_knowledge_image: 'file',
  read_chat_attachment: 'file',
  read_documents: 'file',
  read_ticket_file: 'file',
  read_web_page: 'file',
  list_tracker_items: 'tickets',
  read_tracker_item: 'tickets',
  list_work_items: 'tickets',
  get_work_item: 'tickets',
  read_spec_document: 'page',
  list_document_comments: 'page',
  get_document_changes: 'page',
  list_skills: 'rules',
  read_skill: 'rules',
  list_terms: 'rules',
  list_topics: 'rules',
  read_config_tables: 'rules',
  propose_document: 'write',
  suggest_spec_change: 'write',
  propose_open_point: 'note',
  note_only_on_paper: 'note',
  report_difference: 'note',
  comment_on_document: 'note',
  ask_questions: 'ask',
  propose_question_sets: 'ask',
  propose_merge: 'compare',
}
const BY_KIND: Readonly<Record<string, RecoveryDoing>> = { code: 'code', search: 'find', read: 'page', write: 'note', ask: 'ask', other: 'other' }

export const doingOfTool = (tool: string): RecoveryDoing => (Object.hasOwn(BY_TOOL, tool) ? BY_TOOL[tool]! : (BY_KIND[stepToolOf(tool).kind] ?? 'other'))

export interface LastStep {
  tool: string
  startedAt: Date
  /** Null: it goes on. */
  endedAt: Date | null
}

export interface HelperNow {
  startedAt: Date
  /** It waits for a free machine. */
  inLine: boolean
  last: LastStep | null
  /** Its answer has more steps than are kept: the last one is not the last any more. */
  isBeyond: boolean
  /** It handed in a page. */
  hasPages: boolean
  /** It looks for what is there twice, and writes no page. */
  compares: boolean
}

/** What it does, since when, and whether the name of the step's target belongs to it (`step`), or that of the page it writes next (`next`). */
export function doingNow(now: HelperNow, at: Date): { what: RecoveryDoing; since: Date; names: 'step' | 'next' | null } {
  const { last } = now
  if (now.inLine) return { what: 'line', since: now.startedAt, names: null }
  if (!last) return { what: 'starts', since: now.startedAt, names: null }
  const puts = (since: Date) => (now.compares ? { what: 'compare' as const, since, names: null } : now.hasPages ? { what: 'write' as const, since, names: 'next' as const } : { what: 'think' as const, since, names: null })
  if (now.isBeyond) return puts(last.endedAt ?? last.startedAt)
  if (last.endedAt && at.getTime() - last.endedAt.getTime() > THINKS_MS) return puts(last.endedAt)
  const what = doingOfTool(last.tool)
  return { what, since: last.startedAt, names: what === 'write' ? 'next' : 'step' }
}

/** What reading its code is of the way of a helper; its pages are the rest. */
const READS = 0.35
/** Before it says that it is done, it is not. */
const NEARLY = 97

export interface HowFar {
  state: 'waiting' | 'running' | 'done' | 'failed' | 'left_out'
  /** Files of the code that it read, of those that are its own. */
  read: number
  files: number
  pages: number
  wanted: number | null
}

/** How far a helper is, in percent: it reads first, and its pages come one after the other at the end. */
export function howFar({ state, read, files, pages, wanted }: HowFar): number {
  if (state === 'done') return 100
  const reads = files > 0 ? Math.min(1, read / files) : pages > 0 ? 1 : 0
  // nobody knows how many pages there will be: with the first one it has read enough
  const writes = wanted === null ? (pages > 0 ? 0.5 : 0) : wanted > 0 ? Math.min(1, pages / wanted) : 0
  // who writes has read what it needs, however many files that were
  const share = READS * Math.max(reads, writes) + (1 - READS) * writes
  return Math.min(NEARLY, Math.round(share * 100))
}

/** How far the agents are that compare the rules with the code. */
export const howFarChecked = (rules: { all: number; open: number } | undefined): number => (rules && rules.all > 0 ? Math.min(NEARLY, Math.round(((rules.all - rules.open) / rules.all) * 100)) : 0)

/** Which helpers have a card: those that work, then those that ended last and those that come next, in the order of the run. */
export function onCards<T extends { state: HowFar['state']; position: number; endedAt: Date | null }>(all: readonly T[], room: number): T[] {
  const running = all.filter((h) => h.state === 'running').slice(0, room)
  const ended = all.filter((h) => h.state === 'done' || h.state === 'failed').sort((a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0) || b.position - a.position)
  const waiting = all.filter((h) => h.state === 'waiting').sort((a, b) => a.position - b.position)
  const free = room - running.length
  const behind = Math.min(ended.length, Math.max(free - waiting.length, Math.min(2, free)))
  return [...running, ...ended.slice(0, behind), ...waiting.slice(0, free - behind)].sort((a, b) => a.position - b.position)
}
