/**
 * SPC-10 step 7: the work item page and list, rendered with `react-dom/server` and the real English strings. Every
 * field has a label (keyboard and screen readers reach each), task-owned fields are read-only, Markdown is drawn as
 * text (no `img`, no `javascript:` link), refusals and conflicts offer the right way on, history entries read as words,
 * and the list filters by status and assignee.
 */
import { describe, expect, test } from 'bun:test'
import { ALLOWED, en, project, render, textOf } from '../../__tests__/fixtures'
import { PlatformApiError, WORK_ITEM_TICKET_PROBLEMS, type WorkItem, type WorkItemComment, type WorkItemDetail, type WorkItemTicket } from '@nexgile/platform-client'
import { ITEM_FIELD_NAMES, SetThere } from '../ItemFields'
import { ItemScreen, ItemState, type ItemScreenProps } from '../ItemScreen'
import { endsOf, historyWords, newTaskLines, parseAcceptance, parseLabels, reapply, runWords, sourceWords, taskOwned } from '../model'
import { workItemProblem } from '../errors'
import { ticketMakeProblem, ticketProblemWords } from '../ticket'
import { event, ME, NO_CONTEXT, OTHER, workItem } from './fixtures'

const now = Date.parse('2026-12-01T12:00:00.000Z')
const noop = () => {}

function page(overrides: Partial<ItemScreenProps> = {}): string {
  return render(
    <ItemScreen
      heading={1}
      orgSlug="acme-dev"
      project={project()}
      item={workItem()}
      events={[]}
      comments={[]}
      people={[{ userId: ME, displayName: 'Dana Owner' }, { userId: OTHER, displayName: 'Ola Other' }]}
      me={ME}
      now={now}
      modelWords={null}
      sending={null}
      unstored={null}
      tasksHref={null}
      spec={null}
      contextLinks={NO_CONTEXT}
      run={null}
      toStart={null}
      onPropose={null}
      lineTests={{ state: null, onDraft: null, find: async () => ({ items: [], isMore: false }) }}
      onTick={async () => {}}
      onFits={async () => {}}
      onAttach={noop}
      ticketForm={null}
      folds={null}
      onChange={noop}
      onRetry={noop}
      onReloadAndApply={noop}
      onCancel={noop}
      onRestore={noop}
      onAddDependency={noop}
      findItems={async () => []}
      onRemoveDependency={noop}
      onAddLink={noop}
      onAddExternalLink={noop}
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

/** An item without a task line whose every field has a value. */
const full = (over: Parameters<typeof workItem>[0] = {}) => workItem({ taskRef: null, assigneeId: OTHER, assigneeName: 'Ola Other', priority: 'high', phaseId: 'ph-1', type: 'bug', startDate: '2027-01-05', dueDate: '2027-01-09', labels: [{ id: 'l', name: 'mobile', colour: '#111111' }] as never, parentKey: 'NEX-9', ...over })
const ALL_FIELDS = ['assignee', 'dueDate', 'labels', 'parent', 'phase', 'priority', 'startDate', 'title', 'type']

describe('the item page', () => {
  test("the phase is chosen among the project's phases, by name; a Viewer reads it", () => {
    const phases = [{ id: 'ph-1', name: 'Build' }, { id: 'ph-2', name: 'Launch <b>x</b>' }]
    const html = page({ item: workItem({ phaseId: 'ph-2' }), phases })
    expect(html).toMatch(/<select[^>]*data-item-field="phase"/)
    expect(html).toContain('<option value="ph-2" selected="">Launch &lt;b&gt;x&lt;/b&gt;</option>')
    expect(textOf(html)).toContain('Build')
    // not read yet, or a phase that somebody just added: it still says that there is one
    expect(textOf(page({ item: workItem({ phaseId: 'ph-9' }), phases }))).toContain(en('specs.workItems.page.phaseSet'))
  })

  test('while one field is saved the others stay usable: a field turned off loses the focus, and what is typed next goes nowhere', () => {
    const waits = { id: 'w', key: 'NEX-1', title: 'First', status: 'ready' as const, statusName: null, origin: 'person' as const }
    const html = page({ item: full({ waitsFor: [waits] as never }), phases: [{ id: 'ph-1', name: 'Build' }], saving: true })
    const fields = [...html.matchAll(/<(?:button|select)[^>]*data-item-field(?:-open)?="([^"]+)"[^>]*>/g)]
    expect(fields.map(([, name]) => name!).sort()).toEqual([...ALL_FIELDS, 'requirementIds'].sort())
    expect(fields.filter(([tag]) => tag.includes(' disabled=""')).map(([, name]) => name)).toEqual([])
    // one press is one action
    expect(html).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*aria-label="${en('specs.workItems.page.removeDependency', { key: 'NEX-1' })}"`))
  })

  test('a canceled item speaks of tasks.md only when a line there is its own', () => {
    expect(textOf(page({ item: workItem({ status: 'canceled' }) }))).toContain(en('specs.workItems.page.canceledNotice'))
    const own = textOf(page({ item: workItem({ status: 'canceled', specId: null, taskRef: null }) }))
    expect(own).toContain(en('specs.workItems.page.canceledPlainNotice'))
    expect(own).not.toContain('tasks.md')
  })

  test('an Admin or Owner may delete an item that is no line of tasks.md; an Editor may not', () => {
    const plain = workItem({ specId: null, taskRef: null })
    expect(endsOf(plain, ALLOWED.owner)).toEqual({ restore: false, putBack: false, cancel: true, remove: true })
    expect(endsOf(workItem({ status: 'canceled' }), ALLOWED.owner)).toEqual({ restore: true, putBack: false, cancel: false, remove: true })
    // its line would only get a new item
    expect(endsOf(workItem(), ALLOWED.owner).remove).toBe(false)
    expect(endsOf(plain, ALLOWED.editor)).toEqual({ restore: false, putBack: false, cancel: true, remove: false })
    for (const allowed of [ALLOWED.commenter, ALLOWED.viewer]) expect(endsOf(plain, allowed)).toEqual({ restore: false, putBack: false, cancel: false, remove: false })
  })

  test('a reached limit is named with its number', () => {
    const said = (limit: string) => workItemProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'no', details: { limit, max: 1 } } as never))
    const words = (limit: string) => { const p = said(limit); return en(p.key, p.values) }
    expect(words('dependencies_per_item')).toBe('An item can wait for at most 50 others.')
    expect(words('external_links_per_item')).toBe('An item can have at most 20 web addresses.')
    expect(words('links_per_item')).toBe('An item can have at most 50 links.')
    expect(words('labels_per_project')).toContain('500')
    expect(said('constructor').key).toBe('specs.workItems.errors.limitReached')
  })

  test('an address that is no pull request is named as that, and the notice stays in sight while the page is scrolled', () => {
    const problem = workItemProblem(new PlatformApiError({ status: 422, code: 'validation_failed', message: 'no', details: [{ path: 'body.url', message: 'is not the address of a pull request' }] } as never))
    expect(problem).toEqual({ key: 'specs.workItems.errors.linkUrl' })
    const html = page({ problem })
    expect(textOf(html)).toContain('https://github.com/owner/repo/pull/1')
    expect(/<div class="([^"]*)" data-item-problem="failed"/.exec(html)?.[1]).toContain('sticky')
  })

  test('shows every field with a label, the linked criterion text and the task line that sets the title', () => {
    const every = textOf(page({ item: full(), phases: [{ id: 'ph-1', name: 'Build' }] }))
    for (const name of ['assignee', 'priority', 'phase', 'startDate', 'dueDate', 'labels', 'type', 'parent'] as const) expect(every).toContain(en(ITEM_FIELD_NAMES[name]))
    const html = page({ tasksHref: '/o/acme-dev/specs/NEX/s/demo/tasks', item: workItem({ assigneeId: OTHER, assigneeName: 'Ola Other' }) })
    const text = textOf(html)
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    expect(text).toContain('WHEN a user signs up THE system SHALL store the user.')
    // the title, parent and requirements are set by task 2.1: read-only, with a link to tasks.md
    for (const field of ['title', 'parent', 'requirementIds']) expect([field, html.includes(`data-item-field-open="${field}"`)]).toEqual([field, false])
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/demo/tasks"')
    expect(text).toContain(en('specs.workItems.page.setByTask', { task: '2.1' }))
    // the rest can be changed, and the person themselves comes first in the list of people
    expect(html.split('data-item-field="assignee"')[1]).toStartWith(`><option value="${ME}">${en('specs.workItems.fields.me', { name: 'Dana Owner' })}</option>`)
  })

  test('a criterion is drawn as it is in its document: code as code, markup as text', () => {
    const c = { ...workItem().criteria[0]!, text: 'THEN the service SHALL answer 409 with `things:thing.retired` & <b>no</b> *other* code' }
    const html = page({ item: workItem({ criteria: [c] }) })
    expect(html).toContain('things:thing.retired</code>')
    expect(html).not.toContain('`things:thing.retired`')
    expect(html).toContain('&lt;b&gt;no&lt;/b&gt;')
  })

  test('a criterion names the other items with a part in it', () => {
    const c = { id: '1.2', text: 'THE system SHALL store the user.' }
    const also = (item: ReturnType<typeof workItem>) => textOf(page({ item }))
    expect(also(workItem({ criteria: [{ ...c, alsoOn: [{ key: 'NEX-7', done: false }, { key: 'NEX-9', done: true }] }] }))).toContain('Other items with a part in it: NEX-7, NEX-9')
    expect(also(workItem({ criteria: [c] }))).not.toContain('Other items with a part in it')
  })

  test('IMP-10: an item made from a security finding links to it only when the read names the finding', () => {
    const id = '0199aaaa-0000-7000-8000-00000000f1f1'
    const made = page({ item: { ...workItem(), securityFinding: { id } } })
    expect(made).toContain(`data-item-security-finding="${id}"`)
    expect(made).toContain(`href="/o/acme-dev/specs/NEX/security/${id}"`)
    expect(textOf(made)).toContain(en('specs.workItems.page.securityFindingHint'))
    // the API names it to the finding's people alone: for anyone else nothing on the page says so
    expect(page()).not.toContain('data-item-security-finding')
    expect(textOf(page())).not.toMatch(/security/i)
  })

  test('an item without a task line (or detached from it) lets its title and parent be changed', () => {
    expect(page({ item: workItem({ taskRef: null }) })).toContain('data-item-field-open="title"')
    const detached = page({ item: workItem({ detachedAt: '2026-12-01T11:00:00.000Z' }) })
    expect(detached).toContain('data-item-field-open="title"')
    expect(textOf(detached)).toContain(en('specs.workItems.page.detached'))
    // canceled since: one sentence says so, and none asks to cancel it
    const both = textOf(page({ item: workItem({ detachedAt: '2026-12-01T11:00:00.000Z', status: 'canceled' }) }))
    expect(both).toContain(en('specs.workItems.page.canceledNotice'))
    expect(both).not.toContain(en('specs.workItems.page.detached'))
    // its page offers Cancel or "Put back in tasks.md"
    expect(detached).toContain('data-item-put-back=""')
    expect(textOf(detached)).toContain(en('specs.workItems.page.putBack'))
    expect(endsOf(workItem({ detachedAt: '2026-12-01T11:00:00.000Z' }), ALLOWED.owner)).toMatchObject({ putBack: true, cancel: true })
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
    const commenter = page({ item: full(), project: project({ myRole: 'commenter', allowed: ALLOWED.commenter }) })
    expect([...commenter.matchAll(/data-item-field-text="([^"]+)"/g)].map(([, name]) => name!).sort()).toEqual(ALL_FIELDS.filter((name) => name !== 'title'))
    expect(commenter).not.toMatch(/<select|data-item-field-open|data-item-add-field|data-item-edit/)
    expect(commenter).toContain('data-item-comment-input=""')
    const viewer = page({ project: project({ myRole: 'viewer', allowed: ALLOWED.viewer }) })
    expect(viewer).not.toContain('data-item-comment-input')
  })

  test('a version conflict offers to reload and apply the change again; another failure keeps the edit with Retry', () => {
    // who moves an item to In progress that somebody else's cloud run works on can neither open that run nor stop it
    expect(workItemProblem({ status: 409, code: 'run_active', details: { requestedByName: 'Dana Owner' } }).key).toBe('specs.workItems.errors.runActive')
    // the same code when the item cannot be deleted, because an agent builds it
    expect(workItemProblem({ status: 409, code: 'run_active', details: { item: 'NEX-7', status: 'running' } })).toEqual({ key: 'specs.workItems.errors.agentBuilds', values: { item: 'NEX-7' } })
    const conflict = page({ problem: workItemProblem({ status: 409, code: 'version_conflict' }) })
    expect(conflict).toContain('data-item-reload-apply=""')
    expect(textOf(conflict)).toContain(en('specs.workItems.page.reloadAndApply'))
    const failed = page({ problem: workItemProblem({ status: 503, code: 'unavailable' }) })
    expect(textOf(failed)).toContain(en('specs.workItems.errors.notSaved'))
    expect(failed).toContain('data-item-retry=""')
    expect(textOf(failed)).toContain(en('specs.workItems.page.retry'))
    // words that changed meanwhile are read and decided anew: nothing would be sent again, unless a field was not stored either
    for (const [reason, words] of [['reworded', 'Somebody changed this line meanwhile'], ['changed_again', 'The requirement was changed again']] as const) {
      const problem = workItemProblem({ status: 409, code: 'conflict', details: { reason } })
      const [read, stored] = [page({ problem }), page({ problem, onDiscard: noop })].map((html) => textOf(html))
      expect([read!.includes(words), read!.includes(en('common.close')), read!.includes(en('specs.workItems.page.retry')), stored!.includes(en('specs.workItems.page.retry'))]).toEqual([true, true, false, true])
    }
    // there is something to give up only while a field was not stored
    expect(failed).not.toContain('data-item-discard')
    expect(page({ problem: { key: 'specs.project.errors.offline' }, onDiscard: noop })).toContain('data-item-discard=""')
    const children = page({ problem: workItemProblem({ status: 409, code: 'conflict', details: { reason: 'has_children', children: ['NEX-3', 'NEX-4'] } }) })
    expect(textOf(children)).toContain('NEX-3, NEX-4')
    // a question about the sub-tasks, not a failure
    expect(textOf(children)).not.toContain(en('specs.workItems.errors.notSaved'))
    expect(children).not.toContain('role="alert"')
    expect(children).toContain('data-item-cancel-children=""')
  })

  test("Blocked shows its reason with the agent's badge; a canceled item offers Restore", () => {
    const blocked = page({ item: workItem({ status: 'blocked', blockedReason: 'Waiting for the API key', blockedBy: { userId: ME, source: 'mcp' } }) })
    expect(textOf(blocked)).toContain('Waiting for the API key')
    expect(blocked).toContain('data-item-blocked-source="mcp"')
    const canceled = page({ item: workItem({ status: 'canceled' }) })
    expect(canceled).toContain('data-item-restore=""')
    expect(canceled).not.toContain('data-item-put-back')
    expect(canceled).not.toMatch(/<select/)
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

  test('SPC-12: linked pull requests show with Unlink for an editor only; a change that a pull request made names it, by its host', () => {
    const pr = { id: '01a2273d-97a2-7000-9e62-0000000000f1', kind: 'pull_request' as const, origin: 'mention' as const, createdBy: null, createdAt: '2026-12-01T11:00:00.000Z', ref: { repo: 'octo-org/alpha', number: 7, url: 'https://github.com/octo-org/alpha/pull/7', title: 'NEX-1 Store users', state: 'open' as const, checks: 'passing' as const, review: null, headRef: 'nex-1-users', author: 'octocat', updatedAt: '2026-12-01T11:30:00.000Z', mergedAt: null, staleSince: null } }
    const thread = { id: '01a2273d-97a2-7000-9e62-0000000000f2', kind: 'thread' as const, origin: 'thread' as const, createdBy: ME, createdAt: '2026-12-01T11:00:00.000Z', ref: { workspaceId: '01a2273d-97a2-7000-9e62-0000000000f3', threadId: '01a2273d-97a2-7000-9e62-0000000000f4', url: null } }
    const item = workItem({ taskRef: null, status: 'in_review', links: [pr, thread] })
    const events = [event({ field: 'status', old: 'ready', new: 'in_review', source: 'github', actorUserId: null, actorName: null, sourceRef: 'octo-org/alpha#7' })]
    const html = page({ item, events })
    expect(html).toContain('data-pr="octo-org/alpha#7"')
    const unlink = `aria-label="${en('specs.prs.unlinkLabel', { pr: 'octo-org/alpha#7' })}"`
    expect(html).toContain(unlink)
    // when it was linked, and not its id, which tells nobody anything
    expect(html).toContain('data-item-link="thread"')
    expect(textOf(html)).toMatch(/Cloud thread (an hour|1 hour|\d+ (minutes|hours|days)) ago/)
    expect(html).not.toContain(thread.ref.threadId)
    expect(textOf(html)).toContain(`${en('specs.prs.historySource', { host: 'GitHub', pr: 'octo-org/alpha#7' })} changed Status from Ready to In review`)
    const byGitLab = page({ item, events: [
      event({ field: 'status', old: 'ready', new: 'in_review', source: 'gitlab', actorUserId: null, actorName: null, sourceRef: 'acme/shop!12' }),
      event({ field: 'links', old: null, new: { kind: 'pull_request', provider: 'gitlab', repo: 'acme/shop', number: 12 }, source: 'gitlab', actorUserId: null, actorName: null, sourceRef: 'acme/shop!12' }),
    ] })
    expect(textOf(byGitLab)).toContain('GitLab · acme/shop!12 changed Status from Ready to In review')
    expect(textOf(byGitLab)).not.toContain('acme/shop#12')
    const commenter = page({ item, events, project: project({ myRole: 'commenter', allowed: ALLOWED.commenter }) })
    expect(commenter).toContain('data-pr="octo-org/alpha#7"')
    expect(commenter).not.toContain(unlink)
  })

  test('WI-7: an external link shows its title and host, opens in a new tab without a referrer, and has Unlink for an editor only', () => {
    const external = (id: string, url: string, title: string | null) => ({ id, kind: 'external' as const, origin: 'manual' as const, createdBy: ME, createdAt: '2026-12-01T11:00:00.000Z', ref: { url, title } })
    const jira = external('01a2273d-97a2-7000-9e62-0000000000e1', 'https://example.atlassian.net/browse/ABC-1', 'ABC-1 in Jira')
    const bare = external('01a2273d-97a2-7000-9e62-0000000000e2', 'https://www.figma.com/file/x?node=1#a', null)
    // an address the server would not take (an old row, a bad import) is shown as text, never as a link
    const bad = external('01a2273d-97a2-7000-9e62-0000000000e3', 'javascript:alert(1)', 'Click me')
    const item = workItem({ taskRef: null, links: [jira, bare, bad] })
    const html = page({ item })
    const text = textOf(html)
    expect(html).toContain('href="https://example.atlassian.net/browse/ABC-1"')
    expect(html).toContain('target="_blank" rel="noopener noreferrer nofollow"')
    expect(text).toContain('ABC-1 in Jira')
    expect(text).toContain('example.atlassian.net')
    // no title: the address is the link's text
    expect(text).toContain('https://www.figma.com/file/x?node=1#a')
    expect(text).toContain('www.figma.com')
    expect(html).not.toContain('href="javascript:')
    expect(text).toContain('Click me')
    expect(html.match(/data-item-link="external"/g)?.length).toBe(3)
    const unlink = (name: string) => `aria-label="${en('specs.workItems.page.unlinkExternal', { name })}"`
    for (const name of ['ABC-1 in Jira', 'https://www.figma.com/file/x?node=1#a', 'Click me']) expect([name, html.includes(unlink(name))]).toEqual([name, true])
    const viewer = page({ item, project: project({ myRole: 'viewer', allowed: ALLOWED.viewer }) })
    expect(viewer).toContain('href="https://example.atlassian.net/browse/ABC-1"')
    expect(viewer).not.toContain(unlink('ABC-1 in Jira'))
    // a canceled item keeps its links and offers no changes
    const canceled = page({ item: workItem({ taskRef: null, status: 'canceled', links: [jira] }) })
    expect(canceled).toContain('href="https://example.atlassian.net/browse/ABC-1"')
    expect(canceled).not.toContain(unlink('ABC-1 in Jira'))
  })

  test("comments are Markdown drawn as text, and the agent's say whose agent wrote them", () => {
    const comment: WorkItemComment = { id: '00000000-0000-4000-8000-00000000c0c0', authorUserId: ME, authorName: 'Dana Owner', source: 'agent', sourceRef: null, body: '**Done** <img src=x onerror=alert(1)>', createdAt: '2026-12-01T11:00:00.000Z' }
    const html = page({ comments: [comment] })
    expect(html).toContain('<strong>Done</strong>')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain("Dana Owner's agent")
  })

  test("AUTO-1: what an automation's agent wrote names the automation, and as whom it ran; what has no name says An automation", () => {
    const comment = (id: string, sourceRef: string | null): WorkItemComment => ({ id, authorUserId: ME, authorName: 'Dana Owner', source: 'automation', sourceRef, body: 'Three open points', createdAt: '2026-12-01T11:00:00.000Z' })
    const text = textOf(page({ comments: [comment('00000000-0000-4000-8000-00000000c0c1', 'Open points'), comment('00000000-0000-4000-8000-00000000c0c2', null)] }))
    expect(text).toContain('Automation "Open points" (runs as Dana Owner) ')
    expect(text).toContain('An automation (runs as Dana Owner) ')
  })

  test('HND-01: a change and a comment through an MCP client name it ("via Claude Code"); without a name they say MCP', () => {
    const comment = (id: string, sourceRef: string | null): WorkItemComment => ({ id, authorUserId: ME, authorName: 'Dana Owner', source: 'mcp', sourceRef, body: 'Started on the model', createdAt: '2026-12-01T11:00:00.000Z' })
    const html = page({
      events: [
        event({ field: 'status', old: 'ready', new: 'in_progress', source: 'mcp', sourceRef: 'Claude Code' }),
        event({ field: 'status', old: 'in_progress', new: 'in_review', source: 'mcp', sourceRef: null }),
      ],
      comments: [comment('00000000-0000-4000-8000-00000000c0c1', 'Codex CLI'), comment('00000000-0000-4000-8000-00000000c0c2', null)],
    })
    const text = textOf(html)
    expect(en('specs.workItems.source.mcpClient', { client: 'Claude Code' })).toBe('via Claude Code')
    expect(text).toContain('Dana Owner via Claude Code changed Status from Ready to In progress')
    expect(text).toContain(`Dana Owner ${en('specs.workItems.source.mcp')} changed Status from In progress to In review`)
    expect(text).toContain('Dana Owner via Codex CLI')
    expect(html.match(/data-item-comment-source="mcp"/g)).toHaveLength(2)
    expect(text).toContain(`Dana Owner ${en('specs.workItems.source.mcp')}`)
  })
})

/** A sentence about a ticket of Jira. */
const ofJira = (key: string, values?: Record<string, unknown>) => en(key, { tracker: 'Jira', ...values })

describe('JSY-2: an item that follows a ticket of Jira', () => {
  const ticket = (over: Partial<WorkItemTicket> = {}): WorkItemTicket => ({ kind: 'jira', key: 'SHOP-12', url: 'https://fabrikam.atlassian.net/browse/SHOP-12', there: true, sets: ['title', 'purpose', 'status', 'assignee', 'priority', 'dueDate', 'labels'], sends: [], sending: false, problems: [], ...over })
  const own = (over: Partial<WorkItemTicket> = {}, item: Parameters<typeof workItem>[0] = {}) => workItem({ taskRef: null, priority: 'urgent', dueDate: '2027-01-31', assigneeId: OTHER, assigneeName: 'Ola Other', labels: [{ id: 'l', name: 'mobile', colour: '#111111' }] as never, parentKey: 'NEX-9', type: 'bug', startDate: '2027-01-05', description: { purpose: 'Why it is done.', acceptance: [], outOfScope: '' }, ...item, ticket: ticket(over) })
  /** The fields that can be changed. */
  const usable = (html: string) => [...html.matchAll(/<(?:select|button)[^>]*data-item-field(?:-open)?="([^"]+)"[^>]*>/g)].filter(([control]) => !control.includes('disabled=""')).map(m => m[1]!)
  const JIRA = ['assignee', 'dueDate', 'labels', 'priority', 'title']

  test('Run in cloud says that the run does not move an item whose status Jira sets', () => {
    const said = (item: WorkItem) => en(runWords(item).key, runWords(item).values)
    expect(said(own())).toContain('Jira sets the status of this item, so the run does not move it: change it in SHOP-12.')
    expect(said(own())).not.toContain('by itself')
    for (const item of [workItem(), own({ sets: ['title'] })]) expect(said(item)).toContain('The item moves to In progress and In review by itself.')
  })

  test('what Jira sets cannot be changed and is described by the sentence, a link to the ticket; the rest can', () => {
    const html = page({ item: own() })
    const without = page({ item: { ...own(), ticket: undefined } })
    const sentence = ofJira('specs.workItems.ticket.setInJira', { key: 'SHOP-12' })
    expect(sentence).toBe('Jira sets this field. Change it in SHOP-12.')
    expect(usable(without).filter(field => !usable(html).includes(field)).sort()).toEqual(JIRA)
    expect(usable(html)).toEqual(expect.arrayContaining(['type', 'startDate', 'parent']))
    expect([...html.matchAll(/data-set-in-jira="([^"]+)"/g)].map(m => m[1]!).sort()).toEqual([...JIRA, 'purpose'].sort())
    expect(textOf(html).split(sentence)).toHaveLength(JIRA.length + 2)
    // the sentence is a link to the ticket, at each of them
    expect(html.split('href="https://fabrikam.atlassian.net/browse/SHOP-12"').length - 1).toBeGreaterThan(JIRA.length)
    expect(labelled(html)).toEqual({ unlabelled: [], dangling: [] })
    // the state stands in the line above the item: a word there too, with the same way to the ticket
    const line = (item: WorkItemDetail) => render(<ItemState item={item} statuses={null} canChange onChange={noop} />)
    expect(line(own())).not.toContain('<select')
    expect(line({ ...own(), ticket: undefined })).toContain('<select')
    expect(render(<SetThere item={own()} field="status" />)).toContain('data-set-in-jira="status"')
    // no way around it: nobody cancels or restores what Jira decides
    expect(endsOf(own(), ALLOWED.owner)).toEqual({ restore: false, putBack: false, cancel: false, remove: false })
    expect(endsOf({ ...own(), ticket: undefined }, ALLOWED.owner)).toMatchObject({ cancel: true, remove: true })
    expect(endsOf(own({}, { status: 'canceled' }), ALLOWED.owner).restore).toBe(false)
    expect(page({ item: own({}, { status: 'canceled' }) })).not.toContain('data-item-restore')
  })

  test('nothing is taken from a person when Jira sets no field', () => {
    const html = page({ item: own({ sets: [] }) })
    expect(usable(html)).toEqual(expect.arrayContaining(JIRA))
    expect(html).not.toContain('data-set-in-jira')
    expect(html).toContain('data-item-ticket="SHOP-12"')
  })

  test('an item that its ticket canceled says so, for nobody can restore it here; one that a person canceled can be restored', () => {
    const canceled = (over: Partial<WorkItemTicket> = {}) => page({ item: own(over, { status: 'canceled' }) })
    expect(textOf(canceled())).toContain(ofJira('specs.workItems.page.canceledByTicket', { key: 'SHOP-12' }))
    expect(textOf(canceled())).not.toContain(en('specs.workItems.page.canceledPlainNotice'))
    expect(canceled()).not.toContain('data-item-restore')
    const mine = canceled({ sets: ['title'] })
    expect(textOf(mine)).toContain(en('specs.workItems.page.canceledPlainNotice'))
    expect(mine).toContain('data-item-restore')
  })

  test('the notice links to the ticket, says when Jira does not show it any more, and what could not be applied', () => {
    const html = page({ item: own({ there: false, problems: [{ field: 'assignee', code: 'person_unknown', value: '<b>Ö. Yıldız</b>' }, { field: 'dueDate', code: 'due_before_start', value: '2027-01-02' }] }) })
    expect(html).toMatch(/<a [^>]*href="https:\/\/fabrikam\.atlassian\.net\/browse\/SHOP-12" target="_blank" rel="noopener noreferrer nofollow"/)
    expect(html).toContain('data-item-ticket-there="no"')
    expect(textOf(html)).toContain(ofJira('specs.workItems.ticket.gone', { key: 'SHOP-12' }))
    expect(html).not.toContain('<b>Ö')
    expect(textOf(html)).toContain('Jan 2, 2027')
    expect([...html.matchAll(/data-item-ticket-problem="([^"]+)"/g)].map(m => m[1])).toEqual(['person_unknown', 'due_before_start'])
    expect(page({ item: own({ url: 'javascript:alert(1)' }) })).not.toContain('javascript:')
    expect(page()).not.toContain('data-item-ticket')
  })

  test('every problem has a sentence of its own', () => {
    const said = WORK_ITEM_TICKET_PROBLEMS.map(code => {
      const words = ticketProblemWords({ key: 'SHOP-12' }, { field: 'status', code, value: '2027-01-02' }, 'en', k => en(k))
      return en(words.key, words.values)
    })
    expect(new Set(said).size).toBe(WORK_ITEM_TICKET_PROBLEMS.length)
    for (const sentence of said) expect(sentence).not.toMatch(/^specs\.|\{\{/)
  })

  test('JSY-2.2: which fields go to the ticket, that nothing is sent at the moment, and Try again where something was refused', () => {
    const refused = [{ field: 'status' as const, code: 'refused' as const, value: 'Only <b>the lead</b> can start work.' }]
    const html = page({ item: own({ sets: ['priority'], sends: ['status', 'title'], sending: true, problems: refused }), onRetryTicket: noop })
    expect(textOf(html)).toContain(ofJira('specs.workItems.ticket.inStep', { key: 'SHOP-12' }))
    expect(textOf(html)).toContain(ofJira('specs.workItems.ticket.sends', { fields: 'Status and Title' }))
    expect(textOf(html)).toContain('Status is not in SHOP-12. Jira says: “Only <b>the lead</b> can start work.”')
    expect(html).not.toContain('<b>the lead')
    expect(html).toContain('data-item-ticket-retry')
    // the fields that go there can be changed here
    expect(usable(html)).toContain('title')
    const without = (over: Partial<WorkItemTicket>, props: Partial<ItemScreenProps> = {}) => page({ item: own({ sets: [], sends: ['status'], sending: true, problems: refused, ...over }), onRetryTicket: noop, ...props })
    for (const [why, shown] of [
      ['stopped', without({ sending: false })],
      ['the switch', without({}, { ticketsSent: false })],
      ['gone', without({ there: false })],
      ['nothing refused', without({ problems: [] })],
      ['not about what goes there', without({ problems: [{ field: 'priority', code: 'priority_unknown', value: 'P7' }] })],
      ['who may not change it', without({}, { project: project({ allowed: ['project.view'] }) })],
    ] as const) expect([why, shown.includes('data-item-ticket-retry')]).toEqual([why, false])
    for (const html of [without({ sending: false }), without({}, { ticketsSent: false })]) expect(textOf(html)).toContain(ofJira('specs.workItems.ticket.notSending'))
    expect(textOf(without({}))).not.toContain(ofJira('specs.workItems.ticket.notSending'))
  })

  test('JSY-2.2: what a status or a text that did not get there says, and a refusal without words', () => {
    const say = (field: 'status' | 'purpose' | 'assignee', code: WorkItemTicket['problems'][number]['code'], value: string | null) => {
      const words = ticketProblemWords({ key: 'SHOP-12', sends: ['status', 'purpose', 'assignee'] }, { field, code, value }, 'en', k => en(k))
      return en(words.key, words.values)
    }
    expect(say('status', 'no_status', 'in_review')).toContain('did not get the status In review,')
    expect(say('status', 'refused', null)).toBe(ofJira('specs.workItems.ticket.problem.refusedSilently', { field: 'Status', key: 'SHOP-12' }))
    expect(say('purpose', 'text_left_out', null)).toContain('is not written over there: Purpose')
    expect(say('assignee', 'no_account', 'Mia')).toContain('is not assigned to Mia.')
    // an assignee who left the organisation has no name any more
    expect(say('assignee', 'no_account', null)).toContain('SHOP-12 has no assignee. The assignee of this work item is no longer here, or')
    expect(say('purpose', 'text_left_out', null)).not.toBe(ofJira('specs.workItems.ticket.problem.textLeftOut', { field: 'Purpose', key: 'SHOP-12' }))
  })

  test('JSY-2.2: why no ticket was made is said', () => {
    const failed = (details?: object, code = 'conflict') => {
      const { key, values } = ticketMakeProblem(new PlatformApiError({ status: 409, code, message: 'no', details } as never), 'en', 'jira')
      return en(key, values)
    }
    expect(failed({ reason: 'refused', words: 'A title starts with a verb.' })).toBe('Jira did not make the ticket. It says: “A title starts with a verb.”')
    const all = [failed({ reason: 'refused' }), ...['has_ticket', 'not_sending', 'too_many', 'not_answered', 'credential_refused', 'rights_missing'].map(reason => failed({ reason })), failed({ reason: 'being_made', until: '2026-12-01T12:10:00.000Z' }), failed(undefined, 'feature_disabled'), failed(undefined, 'forbidden')]
    expect(new Set(all).size).toBe(all.length)
    for (const sentence of all) expect(sentence).not.toMatch(/^(specs|web)\.|\{\{/)
  })

  test('JSY-4: a ticket of Azure DevOps: every sentence names it, also where only the key is known', () => {
    const ticket = { ...own().ticket!, kind: 'azure_devops' as const, key: '#1234', url: 'https://dev.azure.com/fabrikam/Shop/_workitems/edit/1234' }
    const azure = (over: Partial<typeof ticket> = {}) => page({ item: { ...own(), ticket: { ...ticket, ...over } }, events: [event({ field: 'priority', old: 'low', new: 'urgent', source: 'tracker', actorUserId: null, actorName: null, sourceRef: '#1234' })] })
    for (const html of [azure(), azure({ there: false }), azure({ sends: ['status'], sending: true, problems: [{ field: 'status', code: 'refused', value: 'TF401320: Rule Error for field Resolution.' }] })]) {
      expect(textOf(html)).not.toMatch(/Jira|\{\{/)
      expect(textOf(html)).toContain('Azure DevOps · #1234')
    }
    expect(textOf(azure())).toContain('This work item follows #1234 in Azure DevOps.')
    expect(textOf(azure())).toContain('Azure DevOps sets this field. Change it in #1234.')
    expect(workItemProblem(new PlatformApiError({ status: 409, code: 'set_in_tracker', message: 'no', details: { key: '#1234' } } as never)).values).toEqual({ tracker: 'Azure DevOps', key: '#1234' })
    const refused = ticketMakeProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'no', details: { reason: 'refused', words: 'TF401320' } } as never), 'en', 'azure_devops')
    expect(en(refused.key, refused.values)).toBe('Azure DevOps did not make the ticket. It says: “TF401320”')
  })

  test('a refused field is named with what it takes, also for many items at once, not called a text with control characters', () => {
    const problem = (path: string) => workItemProblem({ status: 400, code: 'validation_failed', details: [{ path, message: 'no' }] })
    const refused = (path: string) => problem(path).key
    expect(['body.assigneeId', 'body.set.assignee', 'body.dueDate', 'body.parent', 'body.phaseId', 'body.set.phase', 'body.labels', 'body.labels.3', 'body.set.labelsAdd', 'body.requirementIds.0', 'body.waitsFor'].map(refused)).toEqual([
      'specs.workItems.errors.assignee',
      'specs.workItems.errors.assignee',
      'specs.workItems.errors.dueBeforeStart',
      'specs.workItems.errors.parent',
      'specs.workItems.errors.phaseGone',
      'specs.workItems.errors.phaseGone',
      'specs.workItems.errors.labels',
      'specs.workItems.errors.labels',
      'specs.workItems.errors.labels',
      'specs.workItems.errors.requirements',
      'specs.workItems.errors.waitsFor',
    ])
    expect(en(refused('body.title'), problem('body.title').values)).toBe('A title is one line of 1 to 300 characters.')
    expect(en(refused('body.labels'), problem('body.labels').values)).toContain('at most 20 labels, each once and with 1 to 50 characters')
    expect(refused('body.description.purpose')).toBe('specs.project.errors.invalidText')
  })

  test('the choices of the assignee are those who can be given an item, and a former choice stays readable', () => {
    const people = [{ userId: OTHER, displayName: 'Carl Commenter' }, { userId: ME, displayName: 'Eddie' }]
    const options = (html: string) => [...html.slice(html.indexOf('data-item-field="assignee"')).split('</select>')[0]!.matchAll(/<option[^>]*>([^<]*)</g)].map((m) => m[1])
    const eddie = en('specs.workItems.fields.me', { name: 'Eddie' })
    expect(options(page({ people, assignees: [people[1]!], item: workItem({ assigneeId: ME, assigneeName: 'Eddie' }) }))).toEqual([eddie, en('specs.workItems.unassigned')])
    expect(options(page({ people, assignees: [people[1]!], item: workItem({ assigneeId: OTHER, assigneeName: 'Carl Commenter' }) }))).toEqual(['Carl Commenter', eddie, en('specs.workItems.unassigned')])
  })

  test('a member whose account has no name yet is no former member: in the choices, as the assignee and in the history', () => {
    const people = [{ userId: ME, displayName: 'Eddie' }, { userId: OTHER, displayName: null }]
    const html = page({ people, item: workItem({ assigneeId: OTHER, assigneeName: null }), events: [event({ field: 'assignee', old: null, new: OTHER })] })
    expect(textOf(html)).toContain(en('specs.members.unnamed'))
    expect(textOf(html)).not.toContain(en('specs.workItems.formerMember'))
  })

  test('a change of the ticket is in the history with its key; a refusal of the server is the same sentence', () => {
    const html = page({ item: own(), events: [event({ field: 'priority', old: 'low', new: 'urgent', source: 'tracker', actorUserId: null, actorName: null, sourceRef: 'SHOP-12' })] })
    expect(textOf(html)).toContain(ofJira('specs.workItems.source.ticket', { key: 'SHOP-12' }))
    expect(sourceWords({ source: 'tracker', sourceRef: null })).toEqual({ key: 'specs.workItems.source.tracker', values: {} })
    const refused = (details?: object) => workItemProblem(new PlatformApiError({ status: 409, code: 'set_in_tracker', message: 'no', details } as never))
    expect(refused({ key: 'SHOP-12' })).toEqual({ key: 'specs.workItems.ticket.setInJira', values: { tracker: 'Jira', key: 'SHOP-12' } })
    expect(en(refused().key)).not.toStartWith('specs.')
  })

  test('the key of a ticket of Linear looks like one of Jira: its history, a refusal and a value that could not be applied say whose it is', () => {
    const html = page({ item: own(), events: [event({ field: 'priority', old: 'low', new: 'urgent', source: 'tracker', actorUserId: null, actorName: null, sourceRef: 'linear:ENG-12' })] })
    expect(textOf(html)).toContain(en('specs.workItems.source.ticket', { tracker: 'Linear', key: 'ENG-12' }))
    const refused = (details: object) => workItemProblem(new PlatformApiError({ status: 409, code: 'set_in_tracker', message: 'no', details } as never)).values
    expect(refused({ key: 'ENG-12', tracker: 'linear' })).toEqual({ tracker: 'Linear', key: 'ENG-12' })
    expect(refused({ key: 'ENG-12', tracker: 'nobody' })).toEqual({ tracker: 'Jira', key: 'ENG-12' })
    expect(ticketProblemWords({ key: 'ENG-12', kind: 'linear' }, { field: 'status', code: 'person_unknown', value: 'Mia' }, 'en', k => en(k)).values?.tracker).toBe('Linear')
  })
})

describe('the model', () => {
  test("HND-01: a source's words name the MCP client when it is known, and only for source mcp", () => {
    expect(sourceWords({ source: 'mcp', sourceRef: 'Claude Code' })).toEqual({ key: 'specs.workItems.source.mcpClient', values: { client: 'Claude Code' } })
    expect(sourceWords({ source: 'mcp', sourceRef: null })).toEqual({ key: 'specs.workItems.source.mcp', values: {} })
    expect(sourceWords({ source: 'mcp', sourceRef: '  ' })).toEqual({ key: 'specs.workItems.source.mcp', values: {} })
    expect(sourceWords({ source: 'github', sourceRef: 'octo-org/alpha#7' })).toEqual({ key: 'web.gitHost.github', values: {} })
    expect(sourceWords({ source: 'agent' })).toEqual({ key: 'specs.workItems.source.agent', values: {} })
  })

  test('new task lines: no key, a malformed key, an unknown key and a second use of a key count', () => {
    const known = new Set(['NEX-1', 'NEX-2'])
    const lines = (...keys: Array<string | null>) => keys.map((itemKey, i) => ({ id: String(i + 1), itemKey, parentId: null, requirements: [] as string[] }))
    expect(newTaskLines(lines('NEX-1', 'NEX-2'), known)).toEqual({ count: 0, notNow: 0 })
    expect(newTaskLines(lines('NEX-1', 'NEX-1', null, 'nope', 'NEX-9'), known)).toEqual({ count: 4, notNow: 0 })
  })

  test('new task lines: those only for requirements that are "not now" are counted apart (SCP-11)', () => {
    const line = (id: string, requirements: string[], itemKey: string | null = null, parentId: string | null = null) => ({ id, itemKey, parentId, requirements })
    const notNow = { ids: new Set(['2']), slug: 'cart' }
    expect(newTaskLines([line('1', ['1.1']), line('2', ['2.1', 'cart:2.2']), line('3', ['1.1', '2.1']), line('4', ['other:2.1'])], new Set(), notNow)).toEqual({ count: 3, notNow: 1 })
    // one that has an item keeps it, and one without a requirement is for everything
    expect(newTaskLines([line('1', ['2.1'], 'NEX-1'), line('2', [])], new Set(['NEX-1']), notNow)).toEqual({ count: 1, notNow: 0 })
    // a task that has only such tasks under it goes with them
    expect(newTaskLines([line('1', []), line('1.1', ['2.1'], null, '1')], new Set(), notNow)).toEqual({ count: 0, notNow: 2 })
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
    // a phase and a parent by their names, never by an id
    // CWK-7: nothing chosen is Recommended
    expect(historyWords({ field: 'model', old: null, new: 'strong' }, t, () => null)).toEqual({ key: 'specs.workItems.history.changed', values: { field: 'Model', from: 'Recommended', to: 'Strong' } })
    expect(historyWords({ field: 'model', old: 'quick', new: null }, t, () => null).values).toEqual({ field: 'Model', from: 'Quick', to: 'Recommended' })
    expect(historyWords({ field: 'phase', old: null, new: { id: '01a2', name: 'Build' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.set', values: { field: 'Phase', to: 'Build' } })
    expect(historyWords({ field: 'phase', old: { id: '01a2' }, new: { id: '01a3', name: 'Launch' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.changed', values: { field: 'Phase', from: 'a phase that was deleted', to: 'Launch' } })
    expect(historyWords({ field: 'parent', old: { id: '01a2', key: 'NEX-4' }, new: { id: '01a3' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.changed', values: { field: 'Parent', from: 'NEX-4', to: 'an item that was deleted' } })
    expect(historyWords({ field: 'dependencies', old: null, new: { waitsFor: 'NEX-1', origin: 'tasks' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.added', values: { field: 'Dependencies', value: 'NEX-1' } })
    // JSY-2.2: what was changed in Jira and put right
    expect(historyWords({ field: 'putRight', old: { field: 'status', value: 'Done' }, new: { field: 'status', value: 'In Progress' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.putRight', values: { field: 'Status', from: 'Done', to: 'In Progress' } })
    expect(historyWords({ field: 'putRight', old: { field: 'priority', value: null }, new: { field: 'priority', value: 'high' } }, t, () => null).values).toEqual({ field: 'Priority', from: 'empty', to: 'High' })
    expect(historyWords({ field: 'putRight', old: { field: 'purpose', value: null }, new: { field: 'purpose', value: null } }, t, () => null)).toEqual({ key: 'specs.workItems.history.putRightText', values: { field: 'Purpose' } })
    expect(historyWords({ field: 'links', old: { kind: 'pull_request', repo: 'acme/app', number: 7 }, new: null }, t, () => null).values.value).toBe('acme/app#7')
    expect(historyWords({ field: 'links', old: null, new: { kind: 'thread', threadId: 'thr_c0e556b41645' } }, t, () => null).values.value).toBe('a cloud thread')
    expect(historyWords({ field: 'links', old: null, new: { kind: 'external', url: 'https://example.atlassian.net/browse/ABC-1' } }, t, () => null)).toEqual({ key: 'specs.workItems.history.added', values: { field: 'Links', value: 'https://example.atlassian.net/browse/ABC-1' } })
  })
})
