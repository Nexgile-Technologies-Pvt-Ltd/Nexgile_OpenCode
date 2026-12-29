/**
 * What a program changed on work items without anybody's press, as the page **What happened** shows it (#1865; the server's part is
 * `apps/platform-api/src/specs/work-items/program-work.ts`): which lines offer **Take back**, and the words of what goes back.
 */
import { PROGRAM_WORK_LIMITS, PROGRAM_WORK_SOURCES, type ProgramWork, type ProgramWorkItem, type ProgramWorkSource, type SpecActivityEntry } from '@nexgile/platform-client'
import { FIELD_KEYS } from '../items/model'

const PAUSE_MS = PROGRAM_WORK_LIMITS.pauseMinutes * 60_000
const DAYS_MS = PROGRAM_WORK_LIMITS.days * 86_400_000
/** The line of a change has the moment when its transaction began, on the database's clock; its row in the item's history a moment later, on the service's. */
const EARLY_MS = 5_000
const CLOCKS_MS = 250
const CHANGES: ReadonlySet<string> = new Set(['specs.work_item.created', 'specs.work_item.updated', 'specs.work_item.canceled', 'specs.work_item.restored'])

export type PieceState = 'offered' | 'taken'

const sourceOf = (entry: SpecActivityEntry): ProgramWorkSource | undefined => PROGRAM_WORK_SOURCES.find((s) => s === entry.source)

/** Whether a line of the history says that the piece of work of `entry` was taken back, all that could be. */
function saysTaken(line: SpecActivityEntry, entry: SpecActivityEntry): boolean {
  if (line.verb !== 'specs.work_items.taken_back' || line.data.more === true) return false
  const { from_source, from_user_id, work_from, work_until } = line.data
  if (from_source !== entry.source || (from_user_id ?? null) !== entry.actorUserId || typeof work_from !== 'string' || typeof work_until !== 'string') return false
  const at = Date.parse(entry.at)
  return at >= Date.parse(work_from) - EARLY_MS && at <= Date.parse(work_until) + CLOCKS_MS
}

/**
 * The lines that offer to take a piece of work back, the entries being the newest first: one for each piece, its newest, so that forty
 * changes have one button. A program's changes are one piece until it pauses for more than half an hour.
 */
export function piecesOf(entries: readonly SpecActivityEntry[], now: number): ReadonlyMap<string, PieceState> {
  const pieces = new Map<string, PieceState>()
  const last = new Map<string, number>()
  const taken = entries.filter((e) => e.verb === 'specs.work_items.taken_back')
  for (const entry of entries) {
    if (entry.objectType !== 'work_item' || !CHANGES.has(entry.verb) || !sourceOf(entry)) continue
    const at = Date.parse(entry.at)
    if (at < now - DAYS_MS) continue
    const whose = `${entry.source} ${entry.actorUserId ?? ''} ${entry.sourceRef ?? ''}`
    const before = last.get(whose)
    last.set(whose, at)
    if (before !== undefined && before - at <= PAUSE_MS) continue
    pieces.set(entry.id, taken.some((line) => saysTaken(line, entry)) ? 'taken' : 'offered')
  }
  return pieces
}

const PROGRAM_KEYS: Readonly<Record<ProgramWorkSource, string>> = {
  agent: 'specs.workItems.programWork.agent',
  automation: 'specs.project.activity.byAutomation',
  mcp: 'specs.workItems.programWork.codingAgent',
  api: 'specs.workItems.programWork.script',
}

type T = (key: string, values?: Record<string, string | number>) => string

/** How the program is called: its own name, or what kind it is. */
export function programOf(work: Pick<ProgramWork, 'source' | 'programName'>, t: T): string {
  if (!work.programName) return t(PROGRAM_KEYS[work.source])
  return work.source === 'automation' ? t('specs.project.activity.byAutomationNamed', { name: work.programName }) : work.programName
}

/** What of a piece of work goes back, wholly or in part, and what stays whole. */
export function splitWork(items: readonly ProgramWorkItem[]): { back: ProgramWorkItem[]; stay: ProgramWorkItem[] } {
  const goes = (i: ProgramWorkItem) => (i.made ? i.made !== 'stays' : i.back.length > 0)
  return { back: items.filter(goes), stay: items.filter((i) => !goes(i)) }
}

const REASON_KEYS = { used: 'specs.workItems.programWork.reason.used', gone: 'specs.workItems.programWork.reason.gone', elsewhere: 'specs.workItems.programWork.reason.elsewhere' } as const

/** The lines under an item: what is as before, and what stays with its reason. */
export function itemLines(item: ProgramWorkItem, t: T, list: (names: string[]) => string): string[] {
  const names = (fields: readonly string[]) => list(fields.map((f) => t(FIELD_KEYS[f] ?? f)))
  if (item.made === 'deleted') return [t('specs.workItems.programWork.deleted')]
  if (item.made === 'canceled') return [t('specs.workItems.programWork.canceled')]
  if (item.made === 'stays') return [t('specs.workItems.programWork.reasonMade')]
  return [
    ...(item.back.length > 0 ? [t('specs.workItems.programWork.fields', { fields: names(item.back) })] : []),
    ...(item.stays.length > 0 ? [t('specs.workItems.programWork.fieldsStay', { fields: names(item.stays), reason: t(REASON_KEYS[item.reason ?? 'used']) })] : []),
  ]
}

/** What is said after the press. */
export function doneWords(work: ProgramWork, t: T): string {
  const { back, stay } = splitWork(work.items)
  if (back.length === 0) return t('specs.workItems.programWork.doneNone')
  const stays = stay.length > 0 ? ` ${t('specs.workItems.programWork.doneStays', { count: stay.length })}` : ''
  // an item goes back in part when somebody has changed a field of it since
  const fields = back.some((i) => i.stays.length > 0) ? ` ${t('specs.workItems.programWork.doneFields')}` : ''
  return t('specs.workItems.programWork.done', { count: back.length }) + fields + stays
}

/** Who worked, for whom and when: a piece of work within one minute has one time. */
export function whenKey(from: string, until: string, person: boolean) {
  if (from === until) return person ? 'specs.workItems.programWork.whenAt' : 'specs.workItems.programWork.whenAloneAt'
  return person ? 'specs.workItems.programWork.when' : 'specs.workItems.programWork.whenAlone'
}
