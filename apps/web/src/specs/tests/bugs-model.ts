/**
 * The Tests tab's bugs (TST-5.2), the web app's side without React: what the bug list (Tests → Bugs), the run's Bugs
 * view, the bug page and the bug dialogs share.
 *
 * - The list's filters live in the address (`?q=&status=&assignee=&reporter=`); on a run's page they come after
 *   `view=bugs`, so a copied link, a reload and Back show the same list.
 * - `bugFaults` is the API's own check (`checkTestBugFields`) with each problem as a sentence, so a form refuses what
 *   the API would refuse before sending.
 * - `bugHistoryLine` says a history row in words: the title and description by name only (the API keeps their
 *   length, never their text), a status, a person, and a work item by its key when the bug still links it.
 */
import { checkTestBugFields, TEST_BUG_LIMITS, TEST_BUG_STATUSES, type TestBugEvent, type TestBugListQuery, type TestBugStatus, type TestBugWorkItem } from '@nexgile/platform-client'
import { faultsOfProblems, type CaseFault } from './model'

/** The bug lists read this many a page (the API's largest). */
export const BUGS_PAGE = 100

export const BUG_STATUS_KEYS: Readonly<Record<TestBugStatus, string>> = {
  unresolved: 'specs.tests.bugs.status.unresolved',
  planned: 'specs.tests.bugs.status.planned',
  declined: 'specs.tests.bugs.status.declined',
  resolved: 'specs.tests.bugs.status.resolved',
}

/** How the page's bar says it, on the new screens. */
export const BUG_STATUS_TONES = { unresolved: 'bad', planned: 'accent', declined: 'neutral', resolved: 'good' } as const satisfies Readonly<Record<TestBugStatus, string>>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A search of at most 200 UTF-16 units, as the list route takes it (`q` is checked by its length), without cutting an
 * emoji in half.
 */
function clip(value: string | null): string {
  let out = ''
  for (const c of value ?? '') {
    if (out.length + c.length > TEST_BUG_LIMITS.queryChars) break
    out += c
  }
  return out
}

/**
 * The most UTF-16 units a text field takes as typed or pasted (`maxLength`): more than twice the limit in characters
 * (a character is at most two units), so any text within the limit fits, and a longer one, even cut by the browser,
 * is still longer than the limit: the check refuses it instead of the browser cutting it to a text that passes.
 */
export const fieldMax = (chars: number): number => chars * 2 + 2

export interface BugFilters {
  /** Words of the title or description, or a key (`BUG-3`). */
  q: string
  status: TestBugStatus | null
  /** `me`, `none` or a person's id. */
  assignee: string | null
  /** `me` or a person's id. */
  reporter: string | null
}

export const NO_BUG_FILTERS: BugFilters = { q: '', status: null, assignee: null, reporter: null }

/** The filters of an address's query; anything the API would refuse is left out. */
export function bugFiltersOf(search: string): BugFilters {
  const p = new URLSearchParams(search)
  const status = p.get('status')
  const assignee = p.get('assignee')
  const reporter = p.get('reporter')
  return {
    q: clip(p.get('q')),
    status: status && (TEST_BUG_STATUSES as readonly string[]).includes(status) ? (status as TestBugStatus) : null,
    assignee: assignee && (assignee === 'me' || assignee === 'none' || UUID.test(assignee)) ? assignee : null,
    reporter: reporter && (reporter === 'me' || UUID.test(reporter)) ? reporter : null,
  }
}

/** The address's query of the filters, after `lead` (a run page's `view=bugs`). */
export function bugFiltersSearch(f: BugFilters, lead: Record<string, string> = {}): string {
  const p = new URLSearchParams(lead)
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.status) p.set('status', f.status)
  if (f.assignee) p.set('assignee', f.assignee)
  if (f.reporter) p.set('reporter', f.reporter)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function hasBugFilters(f: BugFilters): boolean {
  return f.q.trim() !== '' || f.status !== null || f.assignee !== null || f.reporter !== null
}

/** The list route's query: the filters, and a run's or an execution's bugs only when given. */
export function bugListQuery(f: BugFilters, scope: { run?: string; execution?: string } = {}, cursor?: string | null): TestBugListQuery {
  return {
    limit: BUGS_PAGE,
    ...(f.q.trim() ? { q: f.q.trim() } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.assignee ? { assignee: f.assignee } : {}),
    ...(f.reporter ? { reporter: f.reporter } : {}),
    ...(scope.run ? { run: scope.run } : {}),
    ...(scope.execution ? { execution: scope.execution } : {}),
    ...(cursor ? { cursor } : {}),
  } as TestBugListQuery
}

/** A bug's number of its key (`BUG-12` is 12), or null. */
export function bugNumberOf(key: string): number | null {
  const m = /^BUG-([1-9][0-9]{0,8})$/.exec(key)
  return m ? Number(m[1]) : null
}

/** A bug's fields as the API checks them (`body.` left out of each field). */
export function bugFaults(fields: { title?: string; description?: string; declinedReason?: string }): CaseFault[] {
  return faultsOfProblems(
    checkTestBugFields({
      ...(fields.title !== undefined ? { title: fields.title.trim() } : {}),
      ...(fields.description !== undefined ? { description: fields.description.trim() } : {}),
      ...(fields.declinedReason !== undefined ? { declinedReason: fields.declinedReason.trim() } : {}),
    }),
  )
}

/** The faults of a bug filed with a result (`fileBug.title`, `fileBug.description`). */
export function fileBugFaults(fields: { title: string; description: string }): CaseFault[] {
  return bugFaults(fields).map((f) => ({ ...f, field: `fileBug.${f.field}` }))
}

/**
 * The description a bug filed from a result starts with: the result's comment (what the tester saw), which the person
 * edits before saving. Empty when there is none.
 */
export function bugDraftOf(comment: string): string {
  return comment.trim()
}

/** How the bug's history names a status and a person (the page passes its translations and the project's members). */
export interface BugHistoryWords {
  status(status: string): string
  person(userId: string): string
}

const PLAIN: BugHistoryWords = { status: (s) => s, person: (id) => id }

/**
 * A history row as a sentence: its i18n key and values. The title and the description are named, never quoted (the API
 * keeps their length only); a work item by its key when the bug still links it.
 */
export function bugHistoryLine(e: Pick<TestBugEvent, 'field' | 'old' | 'new'>, links: readonly Pick<TestBugWorkItem, 'id' | 'key'>[] = [], words: BugHistoryWords = PLAIN): { key: string; values: Record<string, string> } {
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const keyOf = (id: unknown) => (typeof id === 'string' ? (links.find((l) => l.id === id)?.key ?? '') : '')
  switch (e.field) {
    case 'created': {
      const status = (e.new as { status?: unknown } | null)?.status
      return { key: 'specs.tests.bugs.history.created', values: { status: typeof status === 'string' ? words.status(status) : '' } }
    }
    case 'title':
      return { key: 'specs.tests.bugs.history.title', values: {} }
    case 'description':
      return { key: 'specs.tests.bugs.history.description', values: {} }
    case 'status':
      return { key: 'specs.tests.bugs.history.status', values: { from: words.status(text(e.old)), to: words.status(text(e.new)) } }
    case 'assignee': {
      const to = text(e.new)
      return to ? { key: 'specs.tests.bugs.history.assignee', values: { to: words.person(to) } } : { key: 'specs.tests.bugs.history.assigneeNone', values: {} }
    }
    case 'workItems': {
      const added = (e.new as { added?: unknown; origin?: unknown } | null) ?? null
      if (added && added.added !== undefined) {
        const key = keyOf(added.added)
        const made = added.origin === 'created'
        return { key: made ? (key ? 'specs.tests.bugs.history.workItemCreated' : 'specs.tests.bugs.history.workItemCreatedSome') : key ? 'specs.tests.bugs.history.workItemLinked' : 'specs.tests.bugs.history.workItemLinkedSome', values: key ? { key } : {} }
      }
      return { key: 'specs.tests.bugs.history.workItemUnlinked', values: {} }
    }
    case 'deleted':
      return { key: 'specs.tests.bugs.history.deleted', values: {} }
    default:
      return { key: 'specs.tests.bugs.history.other', values: { field: e.field } }
  }
}
