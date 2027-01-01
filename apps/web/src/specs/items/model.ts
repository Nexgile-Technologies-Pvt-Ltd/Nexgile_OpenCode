/**
 * What the work item views show, as data (SPC-10 step 7), so it is tested without a browser: the words of each status,
 * priority, type and history source; which statuses a person may pick; which fields a task line owns; one history
 * entry as words; how many task lines of a `tasks.md` have no item yet; and the change to send again after a
 * `version_conflict`.
 *
 * Every i18n key is spelt out in full here, so the coverage lint finds it.
 */
import type { CloudRunMode, ModelWord, UpdateWorkItemBody, WorkItem, WorkItemEvent, WorkItemEventSource, WorkItemPriority, WorkItemStatus, WorkItemTicketField, WorkItemType } from '@nexgile/platform-client'
import { TICKET_KIND_NAMES, ticketOfRef, trackerName, WORK_ITEM_KEY_PATTERN, type WORK_ITEM_PR_STATES } from '@nexgile/platform-client'
import { tasksLeftOut } from '@nexgile/spec-model/scope'
import { isPullRequestHost, pullRequestName } from '../prs/model'
import { MODEL_WORD_NAMES } from '../model-words/model-words'
import { wordsForInitials } from '../../initials'

type WorkItemPrState = (typeof WORK_ITEM_PR_STATES)[number]

export const STATUS_KEYS: Readonly<Record<WorkItemStatus, string>> = {
  backlog: 'specs.workItems.status.backlog',
  ready: 'specs.workItems.status.ready',
  blocked: 'specs.workItems.status.blocked',
  in_progress: 'specs.workItems.status.inProgress',
  in_review: 'specs.workItems.status.inReview',
  done: 'specs.workItems.status.done',
  canceled: 'specs.workItems.status.canceled',
}

export const PRIORITY_KEYS: Readonly<Record<WorkItemPriority, string>> = {
  urgent: 'specs.workItems.priority.urgent',
  high: 'specs.workItems.priority.high',
  medium: 'specs.workItems.priority.medium',
  low: 'specs.workItems.priority.low',
  none: 'specs.workItems.priority.none',
}

export const ITEM_TYPE_KEYS: Readonly<Record<WorkItemType, string>> = {
  feature: 'specs.workItems.type.feature',
  bug: 'specs.workItems.type.bug',
  chore: 'specs.workItems.type.chore',
  test: 'specs.workItems.type.test',
  docs: 'specs.workItems.type.docs',
}

export const SOURCE_KEYS: Readonly<Record<WorkItemEventSource, string>> = {
  person: 'specs.workItems.source.person',
  agent: 'specs.workItems.source.agent',
  automation: 'specs.workItems.source.automation',
  mcp: 'specs.workItems.source.mcp',
  api: 'specs.workItems.source.api',
  tasks_md: 'specs.workItems.source.tasksMd',
  github: 'web.gitHost.github',
  gitlab: 'web.gitHost.gitlab',
  azure_devops: 'web.gitHost.azureDevOps',
  bitbucket: 'web.gitHost.bitbucket',
  tracker: 'specs.workItems.source.tracker',
  system: 'specs.workItems.source.system',
}

/**
 * The words of a change's or comment's source (HND-01): "via Claude Code" when it came through MCP and the MCP client's
 * registered name (or a personal API token's name) is known, "Jira · SHOP-12" for a change of the item's ticket (JSY-2),
 * 'Automation "Release notes"' for what the agent of an automation wrote (AUTO-1),
 * the source's own words otherwise ("MCP", "Agent", …).
 */
export function sourceWords(entry: { source: WorkItemEventSource, sourceRef?: string | null }): Words {
  const ref = entry.sourceRef?.trim()
  if (entry.source === 'tracker' && ref) {
    const ticket = ticketOfRef(ref)
    return { key: 'specs.workItems.source.ticket', values: { tracker: TICKET_KIND_NAMES[ticket.kind], key: ticket.key } }
  }
  if (entry.source === 'automation' && ref) return { key: 'specs.workItems.source.automationNamed', values: { name: ref } }
  const client = entry.source === 'mcp' ? ref : ''
  return client ? { key: 'specs.workItems.source.mcpClient', values: { client } } : { key: SOURCE_KEYS[entry.source], values: {} }
}

export const PR_STATE_KEYS: Readonly<Record<WorkItemPrState, string>> = {
  open: 'specs.workItems.pr.open',
  draft: 'specs.workItems.pr.draft',
  merged: 'specs.workItems.pr.merged',
  closed: 'specs.workItems.pr.closed',
}

/** The words of each field a history entry names. */
export const FIELD_KEYS: Readonly<Record<string, string>> = {
  title: 'specs.workItems.field.title',
  status: 'specs.workItems.field.status',
  priority: 'specs.workItems.field.priority',
  type: 'specs.workItems.field.type',
  assignee: 'specs.workItems.field.assignee',
  parent: 'specs.workItems.field.parent',
  phase: 'specs.workItems.field.phase',
  startDate: 'specs.workItems.field.startDate',
  dueDate: 'specs.workItems.field.dueDate',
  labels: 'specs.workItems.field.labels',
  purpose: 'specs.workItems.field.purpose',
  acceptance: 'specs.workItems.field.acceptance',
  outOfScope: 'specs.workItems.field.outOfScope',
  requirementIds: 'specs.workItems.field.requirementIds',
  blockedReason: 'specs.workItems.field.blockedReason',
  spec: 'specs.workItems.field.spec',
  dependencies: 'specs.workItems.field.dependencies',
  links: 'specs.workItems.field.links',
  detached: 'specs.workItems.field.detached',
  context: 'specs.workItems.field.context',
  model: 'specs.modelWord.label',
}

/** The statuses the status menu offers, in the order of the work: Canceled is its own button (cancel and restore). */
export const PICKABLE_STATUSES = ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done'] as const satisfies readonly WorkItemStatus[]

/** The list's status filter: every status, Canceled last. */
export const FILTER_STATUSES = [...PICKABLE_STATUSES, 'canceled'] as const satisfies readonly WorkItemStatus[]

/** What the person may do on an item page, from the project's `allowed`. */
interface ItemRights {
  edit: boolean
  comment: boolean
  remove: boolean
}

export function itemRights(allowed: readonly string[]): ItemRights {
  return { edit: allowed.includes('workItem.write'), comment: allowed.includes('document.comment'), remove: allowed.includes('workItem.delete') }
}

/**
 * Whether the item's task line in `tasks.md` sets its title, requirement ids and parent (they are changed in the
 * document, and the page shows them read-only with a link there). A detached item (its line removed) owns them again.
 */
export function taskOwned(item: Pick<WorkItem, 'taskRef' | 'detachedAt' | 'status'>): boolean {
  return item.taskRef !== null && item.detachedAt === null && item.status !== 'canceled'
}

export interface Words {
  key: string
  values: Record<string, unknown>
}

/** JSY-2: an item that follows a ticket of Jira, or of another tracker (JSY-4), whatever the names below say (`ticket.tsx`). */
export type Ticketed = Pick<WorkItem, 'ticket'>
/** Whether the item's ticket sets this field, by the names of `WORK_ITEM_FIELDS`. */
export const setInJira = (item: Ticketed, field: string): boolean => item.ticket?.sets.includes(field as WorkItemTicketField) ?? false
/** Which ends of an item its menu offers this person. What the ticket decides is decided there; a line of tasks.md whose item is gone would get a new one: cancel it first, which takes the line out. */
export function endsOf(item: Ticketed & Pick<WorkItem, 'taskRef' | 'detachedAt' | 'status'>, allowed: readonly string[]): { restore: boolean; putBack: boolean; cancel: boolean; remove: boolean } {
  const { edit, remove } = itemRights(allowed)
  const isCanceled = item.status === 'canceled'
  const isTheirs = setInJira(item, 'status')
  return {
    restore: edit && isCanceled && !isTheirs,
    putBack: edit && !isCanceled && item.detachedAt !== null,
    cancel: edit && !isCanceled && !isTheirs,
    remove: remove && !taskOwned(item) && !isTheirs,
  }
}

/** What **Run in cloud** does with the item: it moves with the run, but not where its ticket sets the status. */
export const runWords = (item: Ticketed & Pick<WorkItem, 'key'>): Words => ({
  key: setInJira(item, 'status') ? 'specs.cloudRun.dialog.descriptionTicket' : 'specs.cloudRun.dialog.description',
  values: { key: item.key, tracker: trackerName(item.ticket?.kind ?? ''), ticket: item.ticket?.key ?? '' },
})
/** The same, sentence by sentence, for what the person chose in the dialog. */
export function runSentences({ key, values }: Words, choice: { mode: CloudRunMode; openPullRequest: boolean } | null): Words[] {
  const say = (sentence: string): Words => ({ key: sentence, values })
  if (choice?.mode === 'chat') return [say('specs.cloudRun.simple.reads')]
  const opens = choice?.openPullRequest ?? true
  const moves = key === 'specs.cloudRun.dialog.descriptionTicket' ? 'specs.cloudRun.simple.ticketStatus' : opens ? 'specs.cloudRun.simple.moves' : 'specs.cloudRun.simple.movesOnce'
  return [say('specs.cloudRun.simple.writes'), say(opens ? 'specs.cloudRun.simple.pullRequest' : 'specs.cloudRun.simple.noPullRequest'), say(moves)]
}
/** "Jira sets this field. Change it in SHOP-12.", as the server says it. */
export const setInJiraWords = (item: Ticketed): Words => ({ key: 'specs.workItems.ticket.setInJira', values: { tracker: trackerName(item.ticket?.kind ?? ''), key: item.ticket?.key ?? '' } })

const text = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return ''
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ')
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    // a dependency `{ waitsFor }`, a pull request `{ provider?, repo, number }`, a thread `{ threadId }`, an external link `{ url }` (WI-7), an item `{ key }`
    if (typeof v.repo === 'string' && typeof v.number === 'number') return pullRequestName({ provider: isPullRequestHost(v.provider) ? v.provider : undefined, repo: v.repo, number: v.number })
    return text(v.waitsFor ?? v.key ?? v.threadId ?? v.url ?? v.title ?? v.name ?? '')
  }
  return String(value)
}

/** A status value of an entry as its words' key (an unknown value shows as written). */
const statusWord = (value: unknown, t: (key: string) => string): string =>
  typeof value === 'string' && value in STATUS_KEYS ? t(STATUS_KEYS[value as WorkItemStatus]) : text(value)

/**
 * WI-4: the history as shown. A change between statuses of a project's own writes the category's row (`status`) and
 * the statuses' row (`customStatus`) at the same time: the latter says it, with the names, so the former is left out.
 */
export function shownEvents<E extends Pick<WorkItemEvent, 'field' | 'at' | 'source' | 'actorUserId' | 'old' | 'new'>>(events: readonly E[]): E[] {
  const at = (e: E) => `${e.at}|${e.source}|${e.actorUserId ?? ''}`
  const named = new Set(events.filter((e) => e.field === 'customStatus' && e.old && e.new).map(at))
  return events.filter((e) => e.field !== 'status' || !named.has(at(e)))
}

/**
 * One history entry as words: who (or what) changed which field from what to what. Description sections are recorded
 * without their text, so they say only that they changed; people are named by the page (`person`).
 */
export function historyWords(event: Pick<WorkItemEvent, 'field' | 'old' | 'new'>, t: (key: string) => string, person: (userId: string) => string | null): Words {
  const field = FIELD_KEYS[event.field] ? t(FIELD_KEYS[event.field] as string) : event.field
  switch (event.field) {
    case 'created':
      return { key: 'specs.workItems.history.created', values: {} }
    case 'copiedFrom':
      return { key: 'specs.workItems.history.copiedFrom', values: { key: text(event.old) } }
    case 'status':
      return { key: 'specs.workItems.history.changed', values: { field, from: statusWord(event.old, t), to: statusWord(event.new, t) } }
    case 'customStatus': {
      // WI-4: a status of the project's own, by its name when the change was made
      const name = (v: unknown) => (v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string' ? (v as { name: string }).name : '')
      const statusField = t(FIELD_KEYS.status as string)
      const from = name(event.old)
      const to = name(event.new)
      if (!from) return { key: 'specs.workItems.history.set', values: { field: statusField, to } }
      if (!to) return { key: 'specs.workItems.history.cleared', values: { field: statusField } }
      return { key: 'specs.workItems.history.changed', values: { field: statusField, from, to } }
    }
    case 'priority':
      return { key: 'specs.workItems.history.changed', values: { field, from: t(PRIORITY_KEYS[event.old as WorkItemPriority] ?? String(event.old)), to: t(PRIORITY_KEYS[event.new as WorkItemPriority] ?? String(event.new)) } }
    case 'model': {
      // CWK-7: nothing chosen is Recommended
      const word = (v: unknown) => t(MODEL_WORD_NAMES[(typeof v === 'string' && Object.hasOwn(MODEL_WORD_NAMES, v) ? v : 'recommended') as ModelWord])
      return { key: 'specs.workItems.history.changed', values: { field, from: word(event.old), to: word(event.new) } }
    }
    case 'putRight': {
      // JSY-2.2: `{ field, value }` as the ticket had it, and as the item has it; a description without its text
      const [was, now] = [event.old, event.new] as Array<{ field?: unknown; value?: unknown } | null>
      const of = String(now?.field ?? '')
      const name = FIELD_KEYS[of] ? t(FIELD_KEYS[of]) : of
      const said = (v: unknown) => (v === null || v === undefined || v === '' ? t('specs.trackers.sync.sending.empty') : of === 'priority' && String(v) in PRIORITY_KEYS ? t(PRIORITY_KEYS[v as WorkItemPriority]) : text(v))
      return of === 'purpose' ? { key: 'specs.workItems.history.putRightText', values: { field: name } } : { key: 'specs.workItems.history.putRight', values: { field: name, from: said(was?.value), to: said(now?.value) } }
    }
    case 'type':
      return { key: 'specs.workItems.history.changed', values: { field, from: t(ITEM_TYPE_KEYS[event.old as WorkItemType] ?? String(event.old)), to: t(ITEM_TYPE_KEYS[event.new as WorkItemType] ?? String(event.new)) } }
    case 'assignee': {
      const name = (id: unknown) => (typeof id === 'string' ? person(id) ?? t('specs.workItems.formerMember') : t('specs.workItems.unassigned'))
      return { key: 'specs.workItems.history.changed', values: { field, from: name(event.old), to: name(event.new) } }
    }
    case 'purpose':
    case 'acceptance':
    case 'outOfScope':
      return { key: 'specs.workItems.history.edited', values: { field } }
    case 'ticked': {
      // WRK-3: `#2` for the second line of the item's own, else the criterion's id
      const isTicked = text(event.new) !== ''
      const place = text(isTicked ? event.new : event.old)
      if (place.startsWith('#')) return { key: isTicked ? 'specs.workItems.history.tickedLine' : 'specs.workItems.history.untickedLine', values: { n: place.slice(1) } }
      return { key: isTicked ? 'specs.workItems.history.tickedCriterion' : 'specs.workItems.history.untickedCriterion', values: { id: place } }
    }
    case 'stillFits': {
      const ids = Array.isArray(event.new) ? event.new.map(text) : []
      return { key: 'specs.workItems.history.stillFits', values: { count: ids.length, ids: ids.join(', ') } }
    }
    case 'detached':
      return { key: event.new === true ? 'specs.workItems.history.detached' : 'specs.workItems.history.attached', values: {} }
    case 'context': {
      // WI-3: `{ kind, title, key? }` of the link added or removed ("FB-3 Checkout is slow", "Checkout: Requirements › Login")
      const added = event.new !== null && event.new !== undefined
      const v = (added ? event.new : event.old) as Record<string, unknown> | null
      // SRC-6: a file that not everyone can read is not named
      const title = typeof v?.title === 'string' ? v.title : v?.restricted === true ? t('specs.workItems.history.restrictedFile') : ''
      const value = typeof v?.key === 'string' && v.key ? `${v.key} ${title}`.trim() : title
      return { key: added ? 'specs.workItems.history.added' : 'specs.workItems.history.removed', values: { field, value } }
    }
    case 'dependencies':
    case 'links': {
      const added = event.new !== null && event.new !== undefined
      const value = added ? event.new : event.old
      // a thread has nothing but an id, which tells nobody anything
      const thread = (value as { kind?: unknown } | null | undefined)?.kind === 'thread'
      return { key: added ? 'specs.workItems.history.added' : 'specs.workItems.history.removed', values: { field, value: thread ? t('specs.workItems.history.thread') : text(value) } }
    }
    default: {
      // a phase or parent whose name is not known any more is an id alone
      const said = (value: unknown): string => text(value) || (value && (event.field === 'phase' || event.field === 'parent') ? t(event.field === 'phase' ? 'specs.workItems.history.gonePhase' : 'specs.workItems.history.goneItem') : '')
      const from = said(event.old)
      const to = said(event.new)
      if (from === '') return { key: 'specs.workItems.history.set', values: { field, to } }
      if (to === '') return { key: 'specs.workItems.history.cleared', values: { field } }
      return { key: 'specs.workItems.history.changed', values: { field, from, to } }
    }
  }
}

/** A task line as the bar counts it: its id and the key of its `_Item:` line, if any. */
export interface TaskLineKey {
  id: string
  itemKey: string | null
}

/** With what says whether it is for something that is "not now" (SCP-11). */
export interface TaskLine extends TaskLineKey {
  parentId: string | null
  requirements: readonly string[]
}

/**
 * How many task lines get a new item on **Create work items**: lines without a key, with a malformed key, with a key
 * of no item of this spec (`known`), or with a key an earlier line already used (a pasted copy). Those that are only for
 * requirements that are "not now" get none, and are counted apart (`notNow`). Mirrors the server's `planGeneration`,
 * which decides.
 */
export function newTaskLines(lines: readonly TaskLine[], known: ReadonlySet<string>, notNow: { ids: ReadonlySet<string>; slug: string } = { ids: new Set(), slug: '' }): { count: number; notNow: number } {
  const used = new Set<string>()
  const isLinked = lines.map(({ itemKey: key }) => {
    if (!key || !WORK_ITEM_KEY_PATTERN.test(key) || !known.has(key) || used.has(key)) return false
    used.add(key)
    return true
  })
  const left = tasksLeftOut(lines.map((l, i) => ({ id: l.id, parentId: l.parentId, requirements: l.requirements, hasItem: isLinked[i]! })), notNow.ids, notNow.slug).size
  return { count: isLinked.filter((linked) => !linked).length - left, notNow: left }
}

/** What a task line's chip shows of its item. */
export interface ChipParts {
  key: string
  status: WorkItemStatus
  /** The project's own name for the status (WI-4), or the built-in one. */
  statusWords: string
  assignee: { name: string; initials: string } | null
}

export function initialsOf(name: string): string {
  const words = wordsForInitials(name)
  const letters = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words
  return letters.map(w => Array.from(w)[0]?.toUpperCase() ?? '').join('') || '?'
}

/**
 * An item's assignee in words, or null for nobody. Somebody who left the organisation is a "Former member"; a member
 * whose account has no name yet is not, and is called an unnamed member as in every list of people.
 */
export function assigneeWords(item: { assigneeId?: string | null; assigneeName?: string | null; assigneeFormer?: boolean }, t: (key: string) => string): string | null {
  if (!item.assigneeId) return null
  return item.assigneeFormer ? t('specs.workItems.formerMember') : item.assigneeName ?? t('specs.members.unnamed')
}

export function chipParts(item: Pick<WorkItem, 'key' | 'status' | 'statusName' | 'assigneeId' | 'assigneeName' | 'assigneeFormer'>, t: (key: string) => string): ChipParts {
  const name = assigneeWords(item, t)
  return { key: item.key, status: item.status, statusWords: item.statusName || t(STATUS_KEYS[item.status]), assignee: name ? { name, initials: initialsOf(name) } : null }
}

export type ItemChange = Omit<UpdateWorkItemBody, 'version'>

/**
 * The change to send again on top of the item as it is now, after a `version_conflict` ("Reload and apply my change
 * again"): the person's fields over the current version. Fields the change does not name stay as the other person left
 * them.
 */
export function reapply(change: ItemChange, current: Pick<WorkItem, 'version'>): UpdateWorkItemBody {
  return { ...change, version: current.version } as UpdateWorkItemBody
}

/** A list of label names typed with commas. */
export function parseLabels(value: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of value.split(',')) {
    const name = raw.trim()
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push(name)
  }
  return out
}

/** The acceptance lines of a textarea, one a line. */
export function parseAcceptance(value: string): string[] {
  return value.split('\n').map(line => line.trim()).filter(Boolean)
}
