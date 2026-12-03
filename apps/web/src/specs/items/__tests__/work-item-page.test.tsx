/**
 * SPC-10 step 7: the work item page and list, rendered with `react-dom/server` and the real English strings. Every
 * field has a label (keyboard and screen readers reach each), task-owned fields are read-only, Markdown is drawn as
 * text (no `img`, no `javascript:` link), refusals and conflicts offer the right way on, history entries read as words,
 * and the list filters by status and assignee.
 */
import { describe, expect, test } from 'bun:test'
import { ALLOWED, en, project, render, textOf } from '../../__tests__/fixtures'
import type { WorkItem, WorkItemComment } from '@nexgile/platform-client'
import { WorkItemListView } from '../WorkItemList'
import { WorkItemView, type WorkItemViewProps } from '../WorkItemPage'
import { historyWords, newTaskLineCount, parseAcceptance, parseLabels, reapply, taskOwned } from '../model'
import { workItemProblem } from '../errors'
import { event, ME, OTHER, workItem } from './fixtures'

const now = Date.parse('2026-12-01T12:00:00.000Z')
const noop = () => {}

function page(overrides: Partial<WorkItemViewProps> = {}): string {
  return render(
    <WorkItemView
      orgSlug="acme-dev"
      project={project()}
      item={workItem()}
      events={[]}
      comments={[]}
      people={[{ userId: ME, displayName: 'Dana Owner' }, { userId: OTHER, displayName: 'Ola Other' }]}
      me={ME}
      now={now}
      onChange={noop}
      onRetry={noop}
      onReloadAndApply={noop}
      onCancel={noop}
      onRestore={noop}
      onAddDependency={noop}
      onRemoveDependency={noop}
      onAddLink={noop}
      onUnlink={noop}
      onComment={noop}
      {...overrides}
    />,
  )
}

/** Every `<label for>` names an element with that id, and every select and input has one. */
function labelled(html: string): { unlabelled: string[]; dangling: string[] } {
  const fors = new Set([...html.matchAll(/<label[^>]*for="([^"]+)"/g)].map(m => m[1]!))
  const ids = new Set([...html.matchAll(/<(?:select|input|textarea|p|span)[^>]*id="([^"]+)"/g)].map(m => m[1]!))
  const controls = [...html.matchAll(/<(select|input|textarea)[^>]*id="([^"]+)"/g)].map(m => m[2]!)
  return { unlabelled: controls.filter(id => !fors.has(id)), dangling: [...fors].filter(id => !ids.has(id)) }
}

describe('the item page', () => {
  test('shows every field with a label, the linked criterion text and the task line that sets the title', () => {
    const html = page({ tasksHref: '/o/acme-dev/specs/NEX/s/demo/tasks' })
    const text = textOf(html)
    for (const key of ['title', 'status', 'assignee', 'priority', 'type', 'labels', 'phase', 'startDate', 'dueDate', 'parent', 'requirementIds']) {
      expect(text).toContain(en(`specs.workItems.field.${key}`))
    }
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    expect(text).toContain('WHEN a user signs up THE system SHALL store the user.')
    // the title, parent and requirements are set by task 2.1: read-only, with a link to tasks.md
    expect(html).not.toContain('data-item-field="title"')
    expect(html).not.toContain('data-item-field="parent"')
    expect(html).not.toContain('data-item-field="requirementIds"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/demo/tasks"')
    expect(text).toContain(en('specs.workItems.page.setByTask', { task: '2.1' }))
    // the rest can be changed
    expect(html).toContain('data-item-field="status"')
    expect(html).toContain('data-item-field="assignee"')
    expect(html).toContain('data-item-assign-me=""')
  })

  test('an item without a task line (or detached from it) lets its title and parent be changed', () => {
    expect(page({ item: workItem({ taskRef: null }) })).toContain('data-item-field="title"')
    const detached = page({ item: workItem({ detachedAt: '2026-12-01T11:00:00.000Z' }) })
    expect(detached).toContain('data-item-field="title"')
    expect(textOf(detached)).toContain(en('specs.workItems.page.detached'))
    // its page offers Cancel or "Put back in tasks.md"
    expect(detached).toContain('data-item-put-back=""')
    expect(textOf(detached)).toContain(en('specs.workItems.page.putBack'))
    expect(detached).toContain('data-item-cancel=""')
    expect(page({ item: workItem() })).not.toContain('data-item-put-back')
    expect(taskOwned(workItem({ status: 'canceled' }))).toBe(false)
  })

  test('a purpose with an img tag and a javascript: link shows as text and a non-clickable x', () => {
    const purpose = '<img src=x onerror=alert(1)> and [x](javascript:alert(1))'
    const html = page({ item: workItem({ description: { purpose, acceptance: ['<script>alert(1)</script>'], outOfScope: '' } }) })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toMatch(/<span data-comment-unsafe-link="">x<\/span>/)
  })

  test('a Commenter sees the fields but cannot change them, and may comment; a Viewer may not comment', () => {
    const commenter = page({ project: project({ myRole: 'commenter', allowed: ALLOWED.commenter }) })
    expect(commenter).toMatch(/<select[^>]*disabled=""[^>]*data-item-field="status"/)
    expect(commenter).not.toContain('data-item-assign-me')
    expect(commenter).not.toContain('data-item-cancel=')
    expect(commenter).toContain('data-item-comment-input=""')
    const viewer = page({ project: project({ myRole: 'viewer', allowed: ALLOWED.viewer }) })
    expect(viewer).not.toContain('data-item-comment-input')
  })

  test('a version conflict offers to reload and apply the change again; another failure keeps the edit with Retry', () => {
    const conflict = page({ problem: workItemProblem({ status: 409, code: 'version_conflict' }) })
    expect(conflict).toContain('data-item-reload-apply=""')
    expect(textOf(conflict)).toContain(en('specs.workItems.page.reloadAndApply'))
    const failed = page({ problem: workItemProblem({ status: 503, code: 'unavailable' }) })
    expect(textOf(failed)).toContain(en('specs.workItems.errors.notSaved'))
    expect(failed).toContain('data-item-retry=""')
    const children = page({ problem: workItemProblem({ status: 409, code: 'conflict', details: { reason: 'has_children', children: ['NEX-3', 'NEX-4'] } }) })
    expect(textOf(children)).toContain('NEX-3, NEX-4')
    expect(children).toContain('data-item-cancel-children=""')
  })

  test("Blocked shows its reason with the agent's badge; a canceled item offers Restore", () => {
    const blocked = page({ item: workItem({ status: 'blocked', blockedReason: 'Waiting for the API key', blockedBy: { userId: ME, source: 'mcp' } }) })
    expect(textOf(blocked)).toContain('Waiting for the API key')
    expect(blocked).toContain('data-item-blocked-source="mcp"')
    const canceled = page({ item: workItem({ status: 'canceled' }) })
    expect(canceled).toContain('data-item-restore=""')
    expect(canceled).not.toContain('data-item-put-back')
    expect(canceled).not.toContain('data-item-cancel=""')
    expect(canceled).not.toContain('data-item-field="status"')
  })

  test('history entries read as words with who did them and through what', () => {
    const html = page({
      events: [
        event({ field: 'status', old: 'ready', new: 'done', source: 'tasks_md', actorUserId: null, actorName: null }),
        event({ field: 'copiedFrom', old: 'NEX-2', new: 'NEX-6', source: 'person' }),
        event({ field: 'assignee', old: null, new: OTHER, source: 'mcp' }),
        event({ field: 'purpose', old: null, new: null }),
      ],
    })
    const text = textOf(html)
    expect(text).toContain(`${en('specs.workItems.source.tasksMd')} changed Status from Ready to Done`)
    expect(text).toContain('copied from NEX-2')
    expect(text).toContain('changed Assignee from Unassigned to Ola Other')
    expect(html).toContain('data-item-event-source="mcp"')
    expect(text).toContain('edited Purpose')
  })

  test('SPC-12: linked pull requests show with Unlink for an editor only; a change GitHub made names its pull request', () => {
    const pr = { id: '01a2273d-97a2-7000-9e62-0000000000f1', kind: 'pull_request' as const, origin: 'mention' as const, createdBy: null, createdAt: '2026-12-01T11:00:00.000Z', ref: { repo: 'octo-org/alpha', number: 7, url: 'https://github.com/octo-org/alpha/pull/7', title: 'NEX-1 Store users', state: 'open' as const, checks: 'passing' as const, review: null, headRef: 'nex-1-users', author: 'octocat', updatedAt: '2026-12-01T11:30:00.000Z', mergedAt: null, staleSince: null } }
    const thread = { id: '01a2273d-97a2-7000-9e62-0000000000f2', kind: 'thread' as const, origin: 'thread' as const, createdBy: ME, createdAt: '2026-12-01T11:00:00.000Z', ref: { workspaceId: '01a2273d-97a2-7000-9e62-0000000000f3', threadId: '01a2273d-97a2-7000-9e62-0000000000f4', url: null } }
    const item = workItem({ taskRef: null, status: 'in_review', links: [pr, thread] })
    const events = [event({ field: 'status', old: 'ready', new: 'in_review', source: 'github', actorUserId: null, actorName: null, sourceRef: 'octo-org/alpha#7' })]
    const html = page({ item, events })
    expect(html).toContain('data-pr="octo-org/alpha#7"')
    expect(html).toContain('data-pr-unlink')
    expect(html).toContain('data-item-link="thread"')
    expect(textOf(html)).toContain(`${en('specs.prs.historySource', { pr: 'octo-org/alpha#7' })} changed Status from Ready to In review`)
    const commenter = page({ item, events, project: project({ myRole: 'commenter', allowed: ALLOWED.commenter }) })
    expect(commenter).toContain('data-pr="octo-org/alpha#7"')
    expect(commenter).not.toContain('data-pr-unlink')
  })

  test('comments are Markdown drawn as text, with an agent badge', () => {
    const comment: WorkItemComment = { id: '00000000-0000-4000-8000-00000000c0c0', authorUserId: ME, authorName: 'Dana Owner', source: 'agent', body: '**Done** <img src=x onerror=alert(1)>', createdAt: '2026-12-01T11:00:00.000Z' }
    const html = page({ comments: [comment] })
    expect(html).toContain('<strong>Done</strong>')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(en('specs.workItems.source.agent'))
  })
})

describe('the model', () => {
  test('new task lines: no key, a malformed key, an unknown key and a second use of a key count', () => {
    const known = new Set(['NEX-1', 'NEX-2'])
    expect(newTaskLineCount([{ id: '1', itemKey: 'NEX-1' }, { id: '2', itemKey: 'NEX-2' }], known)).toBe(0)
    expect(newTaskLineCount([{ id: '1', itemKey: 'NEX-1' }, { id: '2', itemKey: 'NEX-1' }, { id: '3', itemKey: null }, { id: '4', itemKey: 'nope' }, { id: '5', itemKey: 'NEX-9' }], known)).toBe(4)
  })

  test('the change sent again after a conflict carries the current version and only the fields the person changed', () => {
    expect(reapply({ status: 'in_review' }, { version: 9 })).toEqual({ status: 'in_review', version: 9 })
  })

  test('labels and acceptance lines typed as text', () => {
    expect(parseLabels(' ui, API ,ui,, docs ')).toEqual(['ui', 'API', 'docs'])
    expect(parseAcceptance('one\n\n two \n')).toEqual(['one', 'two'])
  })

  test('a dependency and a pull request in history are named', () => {
    const t = (k: string) => en(k)
    expect(historyWords({ field: 'dependencies', old: null, new: { waitsFor: 'NEX-1', origin: 'tasks' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.added', values: { field: 'Dependencies', value: 'NEX-1' } })
    expect(historyWords({ field: 'links', old: { kind: 'pull_request', repo: 'acme/app', number: 7 }, new: null }, t, () => null).values.value).toBe('acme/app#7')
  })
})

describe('the list', () => {
  const items: WorkItem[] = [workItem({ key: 'NEX-1', title: '<img src=x onerror=alert(1)>', status: 'in_progress', assigneeId: ME, assigneeName: 'Dana Owner' }), workItem({ key: 'NEX-2', status: 'done', assigneeId: OTHER, assigneeFormer: true })]
  const snapshot = { items, status: 'ready' as const, error: null, hasMore: true, loadingMore: false }

  test('rows link to their items, titles are text, a former member is named so, and the filters are labelled', () => {
    const html = render(<WorkItemListView orgSlug="acme-dev" projectKey="NEX" snapshot={snapshot} status="any" assignee="any" onStatus={noop} onAssignee={noop} onLoadMore={noop} onRetry={noop} />)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(en('specs.workItems.formerMember'))
    expect(html).toContain('data-filter="status"')
    expect(html).toContain('data-filter="assignee"')
    expect(html).toContain('data-work-items-more=""')
  })

  test('an empty filtered list says nothing matches', () => {
    const html = render(<WorkItemListView orgSlug="acme-dev" projectKey="NEX" snapshot={{ ...snapshot, items: [], hasMore: false }} status="blocked" assignee="me" onStatus={noop} onAssignee={noop} onLoadMore={noop} onRetry={noop} />)
    expect(textOf(html)).toContain(en('specs.workItems.list.noMatch'))
  })
})
