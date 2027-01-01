/**
 * JSY-1.2 (#1088): what the tickets of a copied project become. A mapping says it for each type, status and
 * resolution of the project; a person keeps it on the page **What the tickets become** (mappings.ts stores it), and until
 * then the first proposal here counts.
 *
 * A project of a kind that is known has a ready mapping (JSY-4: the four processes of Azure DevOps, `azure/processes.ts`),
 * which is its first proposal where it says something. Else the proposal goes by what a tracker means, not by its words, which are in any language: a status by its category, a type
 * by whether other tickets are in it. Only where that says too little do words of a few languages decide: a bug, a review,
 * a ticket that was dropped.
 *
 * `outcomeOf` puts each ticket into exactly one of the numbers a person sees (`TrackerNumbers`), so that they always add up
 * to the tickets of the copy. Nothing here reads the database, and the skills' harness uses the same functions.
 */
import type { TrackerCategory, TrackerFieldRef, TrackerLeftOut, TrackerLevel, TrackerMapping, TrackerNumbers, TrackerStatusTarget, TrackerTypeTarget, WorkItemPriority, WorkItemStatus, WorkItemType } from '@nexgile/platform-client'
import type { ReadyMapping } from './client.ts'

export interface FoundType {
  id: string
  name: string
  level: TrackerLevel
}
export interface FoundStatus {
  id: string
  name: string
  category: TrackerCategory | null
}

/** Names are compared without case, accents' composition and repeated spaces. */
export const nameKey = (name: string): string => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

// ── the first proposal ───────────────────────────────────────────────────────

const BUG = /\bbugs?\b|defect|\bdefekt|fehler|störung|mangel|incident|vorfall|\berror|erreur|anomalie|dysfonction|\bfallo|incidencia|problem|problème|バグ|不具合|障害|缺陷|错误/
const TASK = /\btasks?\b|aufgabe|\bchore|tâche|\btarea|to-?do|wartung|maintenance|mantenimiento|タスク|任务/
const GROUP = /\bepics?\b|\bepos\b|épopée|\bépica|エピック|史诗|\binitiative|\bcapabilit/

export function typeProposal(type: Pick<FoundType, 'name' | 'level'>): TrackerTypeTarget {
  const name = nameKey(type.name)
  if (type.level === 'epic' || (type.level === 'item' && GROUP.test(name))) return 'feature'
  if (BUG.test(name)) return 'bug'
  return type.level === 'part' || TASK.test(name) ? 'task' : 'story'
}

const DROPPED =
  /won['’]?t|will not|\bnot (?:do|fix|a bug|needed|planned)|duplicat|duplikat|doppelt|doublon|duplicad|reproduc|reproduzier|reproduir|obsolet|obsolète|hinfällig|declin|reject|abgelehnt|verworfen|rejeté|refusé|rechazad|descartad|cancel|storniert|abgebrochen|annulé|abandon|invalid|ungültig|withdrawn|zurückgezogen|incomplete|unvollständig|wird nicht|nicht (?:beheb|erledig|umsetz|reproduz)|重複|却下|取消|重复|拒绝/
const BLOCKED = /block|on hold|\bhold\b|wait|wartet|wartend|pausier|angehalten|zurückgestellt|en attente|bloqu|en espera|保留|阻塞/
const REVIEW = /review|\bqa\b|\btest|verif|validat|valid(?:ation|ierung)|prüf|abnahme|acceptance|approv|freigabe|recette|revis|レビュー|评审|测试/
const READY = /ready|selected|bereit|ausgewählt|\bprêt|\blist[oa]\b/

export function statusProposal(status: Pick<FoundStatus, 'name' | 'category'>): TrackerStatusTarget {
  const name = nameKey(status.name)
  if (status.category === 'done') return DROPPED.test(name) ? 'canceled' : 'done'
  if (DROPPED.test(name)) return 'canceled'
  if (BLOCKED.test(name)) return 'blocked'
  if (status.category === 'doing') return REVIEW.test(name) ? 'in_review' : 'in_progress'
  return READY.test(name) ? 'ready' : 'backlog'
}

/** Whether a resolution means that the ticket was closed without being built. */
export const droppedProposal = (resolution: string): boolean => DROPPED.test(nameKey(resolution))

const PRIORITIES: ReadonlyArray<[WorkItemPriority, RegExp]> = [
  ['none', /^(?:none|no priority|not set|undefined|unprioriti[sz]ed|keine?|aucune|ninguna|なし|无)$/],
  ['urgent', /highest|urgent|blocker|critical|immediate|kritisch|dringend|höchste|critique|bloquante?|crítica|muy alta|最高|緊急|紧急/],
  ['low', /lowest|\blow\b|minor|trivial|niedrig|gering|unwesentlich|\bbasse\b|mineure|\bbaja\b|menor|低/],
  ['high', /\bhigh\b|major|\bhoch\b|schwer|haute|majeure|\balta\b|mayor|importante?|高/],
  ['medium', /medium|normal|mittel|moyenne|media|中/],
]
/** What a priority's name means; null for one that says nothing, such as `P2`. */
export const priorityProposal = (name: string): WorkItemPriority | null => PRIORITIES.find(([, words]) => words.test(nameKey(name)))?.[0] ?? null

const ACCEPTANCE = /acceptance|akzeptanz|abnahmekriteri|critères? d['’]acceptation|criterios? de aceptación|受け入れ|验收/
const ESTIMATE = /story ?points?|estimat|schätzung|aufwand|estimación/
const REQUIREMENT = /requirement|anforderung|exigence|requisito|要件|需求/

export function fieldsProposal(copied: readonly TrackerFieldRef[], ready?: Pick<ReadyMapping, 'fields'>): TrackerMapping['fields'] {
  const taken = new Set<string>()
  const first = (words: RegExp, kinds: ReadonlyArray<TrackerFieldRef['kind']>, known?: TrackerFieldRef | null) => {
    const found = known ?? copied.find((f) => kinds.includes(f.kind) && !taken.has(f.id) && words.test(nameKey(f.name)))
    if (!found) return null
    taken.add(found.id)
    return { id: found.id, name: found.name }
  }
  return { acceptance: first(ACCEPTANCE, ['text'], ready?.fields.acceptance), estimate: first(ESTIMATE, ['number', 'choice', 'text'], ready?.fields.estimate), requirement: first(REQUIREMENT, ['text']) }
}

// ── a mapping for this project ───────────────────────────────────────────────

/** What a project has now: the names its tracker knows, and those only its tickets have. */
export interface Found {
  types: readonly FoundType[]
  statuses: readonly FoundStatus[]
  /** Those its tickets have. */
  resolutions: readonly string[]
  copied: readonly TrackerFieldRef[]
  /** The ids of the statuses that say so themselves (`TrackerShape.dropped`). */
  dropped?: readonly string[] | undefined
  ready?: ReadyMapping | undefined
}

/** `decided`: a person said so; else it is Nexgile's proposal, also for a type that came after the mapping was kept. */
export interface ResolvedMapping {
  types: Array<FoundType & { to: TrackerTypeTarget; decided: boolean }>
  statuses: Array<FoundStatus & { to: TrackerStatusTarget; decided: boolean }>
  resolutions: Array<{ name: string; dropped: boolean; decided: boolean }>
  fields: TrackerMapping['fields']
  notChangedSince: string | null
  groupBy: TrackerMapping['groupBy']
}

/** By the id, else by the name: a set of another project knows neither its ids nor all its names. */
const lookup = <T extends { id: string; name: string }>(kept: readonly T[]) => {
  const byId = new Map(kept.map((k) => [k.id, k]))
  const byName = new Map(kept.toReversed().map((k) => [nameKey(k.name), k]))
  // an id of another Jira may belong to something else: with another name it counts only when that name is nowhere
  return (of: { id: string; name: string }, names: ReadonlySet<string>) => {
    const same = byId.get(of.id)
    if (same && (nameKey(same.name) === nameKey(of.name) || !names.has(nameKey(same.name)))) return byName.get(nameKey(of.name)) ?? same
    return byName.get(nameKey(of.name))
  }
}

/** The value of a name that came from outside: `constructor` is none. */
const own = <T>(of: Record<string, T> | undefined, name: string): T | undefined => (of && Object.hasOwn(of, name) ? of[name] : undefined)

/** `ofSet`: `kept` is a set, perhaps of a project with other fields. One that is not here is no choice against the one that is. */
export function resolveMapping(found: Found, kept: TrackerMapping | null, { ofSet = false } = {}): ResolvedMapping {
  const { ready } = found
  const readyDropped = new Set(ready?.dropped.map(nameKey))
  const [type, status] = [lookup(kept?.types ?? []), lookup(kept?.statuses ?? [])]
  const [typeNames, statusNames] = [new Set(found.types.map((t) => nameKey(t.name))), new Set(found.statuses.map((s) => nameKey(s.name)))]
  const dropped = new Map(kept?.resolutions.map((r) => [nameKey(r.name), r.dropped]))
  const proposed = fieldsProposal(found.copied, ready)
  const field = (use: keyof TrackerMapping['fields']) => {
    const wanted = kept?.fields[use] ?? null
    const there = wanted && (found.copied.find((f) => f.id === wanted.id && nameKey(f.name) === nameKey(wanted.name)) ?? found.copied.find((f) => nameKey(f.name) === nameKey(wanted.name)) ?? found.copied.find((f) => f.id === wanted.id))
    return there ? { id: there.id, name: there.name } : ofSet && wanted ? proposed[use] : null
  }
  return {
    types: found.types.map((t) => {
      const said = type(t, typeNames)
      return { ...t, to: said?.to ?? own(ready?.types, t.id) ?? typeProposal(t), decided: said !== undefined }
    }),
    statuses: found.statuses.map((s) => {
      const said = status(s, statusNames)
      return { ...s, to: said?.to ?? own(ready?.statuses, s.id) ?? (found.dropped?.includes(s.id) ? 'canceled' : statusProposal(s)), decided: said !== undefined }
    }),
    resolutions: found.resolutions.map((name) => {
      const said = dropped.get(nameKey(name))
      return { name, dropped: said ?? (readyDropped.has(nameKey(name)) || droppedProposal(name)), decided: said !== undefined }
    }),
    fields: kept ? { acceptance: field('acceptance'), estimate: field('estimate'), requirement: field('requirement') } : proposed,
    notChangedSince: kept?.notChangedSince ?? null,
    groupBy: kept?.groupBy ?? 'epic',
  }
}

/** The mapping as it is kept. */
export const keptOf = (m: ResolvedMapping): TrackerMapping => ({
  types: m.types.map(({ id, name, to }) => ({ id, name, to })),
  statuses: m.statuses.map(({ id, name, to }) => ({ id, name, to })),
  resolutions: m.resolutions.map(({ name, dropped }) => ({ name, dropped })),
  fields: m.fields,
  notChangedSince: m.notChangedSince,
  groupBy: m.groupBy,
})

// ── a ticket under a mapping ─────────────────────────────────────────────────

/** What decides about a ticket. */
export interface MappedTicket {
  typeId: string
  type: string
  statusId: string
  status: string
  category: TrackerCategory | null
  resolution: string | null
  /** Nobody changed it since the day of the mapping. */
  old: boolean
  /** A work item of the project, not canceled, links it. */
  imported: boolean
}

export type Outcome =
  | { is: 'propose'; type: WorkItemType; startIn: Exclude<WorkItemStatus, 'done' | 'canceled'> }
  | { is: 'imported' | 'done' | 'feature' }
  | { is: 'left_out'; why: TrackerLeftOut }

const WORK_ITEM_TYPE = { story: 'feature', task: 'chore', bug: 'bug' } as const satisfies Partial<Record<TrackerTypeTarget, WorkItemType>>

/** What a ticket's status and resolution become, whatever its type and age. */
export function stateOf(m: ResolvedMapping): (ticket: Pick<MappedTicket, 'statusId' | 'status' | 'category' | 'resolution'>) => TrackerStatusTarget {
  const statuses = new Map(m.statuses.map((s) => [s.id, s.to]))
  const dropped = new Map(m.resolutions.map((r) => [nameKey(r.name), r.dropped]))
  return (ticket) =>
    ticket.resolution !== null && (dropped.get(nameKey(ticket.resolution)) ?? droppedProposal(ticket.resolution)) ? 'canceled' : (statuses.get(ticket.statusId) ?? statusProposal({ name: ticket.status, category: ticket.category }))
}

export const isOpen = (status: TrackerStatusTarget): boolean => status !== 'done' && status !== 'canceled'
/** The status of a project that has only one for everything that is not closed (GitHub and GitLab without statuses of their own); null for others. */
export function onlyOpenOf<T>(statuses: ReadonlyArray<T & { means: TrackerStatusTarget }>): (T & { means: TrackerStatusTarget }) | null {
  const open = statuses.filter((s) => isOpen(s.means))
  return open.length === 1 && open.length < statuses.length ? open[0]! : null
}

/** Of open and closed alone, the status of all that is closed: it does not say whether a ticket was built. Null where there is more. */
export function onlyClosedOf<T>(statuses: ReadonlyArray<T & { means: TrackerStatusTarget }>): (T & { means: TrackerStatusTarget }) | null {
  return statuses.length === 2 && onlyOpenOf(statuses) ? statuses.find((s) => !isOpen(s.means))! : null
}

/** What a ticket's type becomes. A ticket may have a type or status that the project's list does not name any more. */
export function typeOf(m: ResolvedMapping): (ticket: Pick<MappedTicket, 'typeId' | 'type'>) => TrackerTypeTarget {
  const byId = new Map(m.types.map((t) => [t.id, t.to]))
  return (ticket) => byId.get(ticket.typeId) ?? typeProposal({ name: ticket.type, level: 'item' })
}

export function outcomeOf(m: ResolvedMapping): (ticket: MappedTicket) => Outcome {
  const type = typeOf(m)
  const stateIn = stateOf(m)
  return (ticket) => {
    // first, so that a mapping that changes later moves no accepted ticket to another number
    if (ticket.imported) return { is: 'imported' }
    const to = type(ticket)
    if (to === 'left_out') return { is: 'left_out', why: 'type' }
    if (to === 'feature') return { is: 'feature' }
    if (ticket.old) return { is: 'left_out', why: 'old' }
    const state = stateIn(ticket)
    if (state === 'canceled') return { is: 'left_out', why: 'dropped' }
    if (state === 'done') return { is: 'done' }
    return { is: 'propose', type: WORK_ITEM_TYPE[to], startIn: state }
  }
}

export const noNumbers = (): TrackerNumbers => ({ read: 0, propose: 0, imported: 0, done: 0, features: 0, leftOut: { type: 0, old: 0, dropped: 0 } })

export function count(numbers: TrackerNumbers, outcome: Outcome, tickets = 1): void {
  numbers.read += tickets
  if (outcome.is === 'left_out') numbers.leftOut[outcome.why] += tickets
  else numbers[outcome.is === 'feature' ? 'features' : outcome.is] += tickets
}
