/**
 * What the things that a page of the inbox is about are called now (QAL-1). A notice holds keys and never a title ("SHOP-19",
 * "BUG-3"), so that nobody reads in an old one what they may not open any more. "A work item was assigned to you: SHOP-19", fourteen
 * times, says to nobody what to do, though. So the titles are read when the inbox is, each time: of a renamed thing the name it has
 * today, of a deleted one none.
 *
 * Only for a person who sees the whole project: they read the same titles in its lists and in its search (`specs/search/named.ts`).
 * Somebody with a part of it, and a guest, get none. Of a security finding, and of a request to another project, nobody does: their
 * notices say on purpose that they do not say it.
 *
 * And the comment that began the thread, by its first line: five answers to five questions in one document were the same line five
 * times. For the same people, who read it beside the document; of a deleted one nothing.
 */
import type { Db, OrgTx, SqlFragment } from '@nexgile/db'
import { NOTIFICATION_COMMENT_CHARS, NOTIFICATION_NAME_CHARS } from '@nexgile/platform-client'
import { allowedSpecsActions, findLiveProject } from '../specs/authz.ts'
import { projectIdOfKey } from '../specs/former-names.ts'
import { firstLine } from '../specs/home-waits/words.ts'
import type { NotificationItem } from './inbox.ts'
import { uuidArray } from './preferences.ts'

const KINDS = ['work_item', 'open_point', 'test_bug', 'test_case', 'change_request', 'theme', 'spec', 'thread'] as const
type Kind = (typeof KINDS)[number]

/** The payload's field that says which one, in the order in which the inbox looks for them, and what stands in it. */
const FIELDS: ReadonlyArray<[field: string, kind: Kind, form: RegExp]> = [
  ['itemKey', 'work_item', /^[A-Z][A-Z0-9]{1,5}-([1-9][0-9]{0,8})$/],
  ['pointKey', 'open_point', /^OP-([1-9][0-9]{0,8})$/],
  ['caseKey', 'test_case', /^TC-([1-9][0-9]{0,8})$/],
  ['bugKey', 'test_bug', /^BUG-([1-9][0-9]{0,8})$/],
  ['requestKey', 'change_request', /^CR-([1-9][0-9]{0,8})$/],
  ['themeKey', 'theme', /^THM-([1-9][0-9]{0,8})$/],
  ['specSlug', 'spec', /^([a-z0-9][a-z0-9-]{0,63})$/],
]

interface Thing {
  kind: Kind
  /** The number of its key, the short name of a spec, or the id of a comment thread. */
  which: string
}

/** What the inbox adds to a notice. */
export interface Named {
  name?: string
  comment?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** What is read of a comment for its first line: Markdown is longer than what it says. */
const COMMENT_READ_CHARS = 1_000

function thingOf(payload: Record<string, unknown>): Thing | null {
  for (const [field, kind, form] of FIELDS) {
    const value = payload[field]
    if (typeof value !== 'string' || !value) continue
    // the first one it has is the one that the line names; a key of another form has no name
    const which = form.exec(value)?.[1]
    return which ? { kind, which } : null
  }
  return null
}

const inThe = (tx: OrgTx, of: { projectId: string; which: readonly string[] }) => tx.fragment`t.org_id = ${tx.orgId} and t.project_id = ${of.projectId} and t.number = any(${`{${of.which.join(',')}}`}::int[])`

const READS: Readonly<Record<Kind, (tx: OrgTx, of: { projectId: string; which: readonly string[] }) => SqlFragment>> = {
  work_item: (tx, of) => tx.fragment`select 'work_item' as kind, t.number::text as which, t.title from work_items t left join specs s on s.org_id = t.org_id and s.id = t.spec_id where ${inThe(tx, of)} and s.deleted_at is null`,
  open_point: (tx, of) => tx.fragment`select 'open_point' as kind, t.number::text as which, t.title from open_points t where ${inThe(tx, of)}`,
  test_bug: (tx, of) => tx.fragment`select 'test_bug' as kind, t.number::text as which, t.title from test_bugs t where ${inThe(tx, of)} and t.deleted_at is null`,
  test_case: (tx, of) => tx.fragment`select 'test_case' as kind, t.number::text as which, t.title from test_cases t where ${inThe(tx, of)} and t.deleted_at is null`,
  change_request: (tx, of) => tx.fragment`select 'change_request' as kind, t.number::text as which, t.title from change_requests t where ${inThe(tx, of)}`,
  theme: (tx, of) => tx.fragment`select 'theme' as kind, t.number::text as which, t.title from feedback_themes t where ${inThe(tx, of)}`,
  spec: (tx, { projectId, which }) => tx.fragment`select 'spec' as kind, t.slug as which, t.title from specs t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.slug = any(${`{${which.join(',')}}`}::text[]) and t.deleted_at is null`,
  thread: (tx, { projectId, which }) => tx.fragment`
    select 'thread' as kind, t.id::text as which, c.body as title from spec_comment_threads t
    cross join lateral (select body from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id order by c.seq limit 1) c
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = any(${uuidArray(which)}::uuid[])`,
}

/** What `items` are about, by the id of the notice; without those of which this person reads nothing. */
export async function namesOf(db: Db, userId: string, items: readonly NotificationItem[]): Promise<Map<string, Named>> {
  const names = new Map<string, Named>()
  const byOrg = new Map<string, About[]>()
  for (const i of items) {
    if (!i.type.startsWith('specs.')) continue
    const { projectId, projectKey, threadId } = i.payload
    const thread = i.type.startsWith('specs.comment.') && typeof threadId === 'string' && UUID.test(threadId) ? { kind: 'thread' as const, which: threadId } : null
    const things = [thingOf(i.payload), thread].filter((thing) => thing !== null)
    if (things.length === 0) continue
    const of = { id: i.id, projectId: typeof projectId === 'string' ? projectId : null, projectKey: typeof projectKey === 'string' ? projectKey : null, things }
    byOrg.set(i.orgId, [...(byOrg.get(i.orgId) ?? []), of])
  }
  for (const [orgId, theirs] of byOrg) {
    await db.withOrg(orgId, (tx) => read(tx, theirs), { userId, name: 'notifications.names' })
  }
  return names

  async function read(tx: OrgTx, theirs: readonly About[]): Promise<void> {
    for (const of of Map.groupBy(theirs, (t) => t.projectId ?? t.projectKey ?? '').values()) {
      const projectId = of[0]!.projectId ?? (of[0]!.projectKey ? await projectIdOfKey(tx, of[0]!.projectKey) : null)
      const project = projectId ? await findLiveProject(tx, projectId) : null
      if (!project) continue
      const { role, areas, guest } = await allowedSpecsActions(tx, { userId }, project)
      if (!role || areas || guest) continue
      const wanted = KINDS.flatMap((kind) => {
        const which = [...new Set(of.flatMap((t) => t.things.filter((thing) => thing.kind === kind).map((thing) => thing.which)))]
        return which.length > 0 ? [READS[kind](tx, { projectId: project.id, which })] : []
      })
      const all = wanted.reduce((before, one) => tx.fragment`${before} union all ${one}`)
      const rows = await tx.named('notifications.names')<{ kind: Kind; which: string; title: string }>`
        select kind, which, left(title, case kind when 'thread' then ${COMMENT_READ_CHARS} else ${NOTIFICATION_NAME_CHARS} end) as title from (${all}) n where coalesce(title, '') <> ''`
      const found = new Map(rows.map((r) => [`${r.kind}:${r.which}`, r.title]))
      for (const t of of) {
        const named: Named = {}
        for (const { kind, which } of t.things) {
          const title = found.get(`${kind}:${which}`)
          if (!title) continue
          if (kind !== 'thread') named.name = title
          else if (firstLine(title, NOTIFICATION_COMMENT_CHARS)) named.comment = firstLine(title, NOTIFICATION_COMMENT_CHARS)
        }
        if (named.name !== undefined || named.comment !== undefined) names.set(t.id, named)
      }
    }
  }
}

interface About {
  /** Of the notice. */
  id: string
  projectId: string | null
  projectKey: string | null
  things: Thing[]
}
