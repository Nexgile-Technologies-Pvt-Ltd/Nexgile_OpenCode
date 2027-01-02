/**
 * WRK-2: a work item: which fields and sections stand there for which item and person, what comes next for its
 * state, what a change shows before it is stored, and what of today's screen is where. What needs a browser (sizes, the menus, the
 * keyboard, saving): `apps/web/e2e/specs/specs-item-screen.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { LineTests, ProjectModelWords, WorkItemComment, WorkItemDependency, WorkItemDetail, WorkItemStatusList, WorkItemTicket } from '@nexgile/platform-client'
import { ALLOWED, en, project, render, textOf } from '../../__tests__/fixtures'
import { fieldsToAdd, ITEM_FIELDS, isEmptyItem, shownFields, statesByNext, withChange } from '../item-fields'
import { ITEM_FIELD_NAMES } from '../ItemFields'
import { ItemMemory, onTheirWay } from '../item-memory'
import { ItemScreen, ItemState, refusedWords, type ItemScreenProps } from '../ItemScreen'
import { statusChoices, statusLabel } from '../statuses'
import type { LineTestsState } from '../use-line-tests'
import { event, ME, NO_CONTEXT, OTHER, workItem } from './fixtures'

const noop = () => {}
const people = [{ userId: ME, displayName: 'Dana Owner' }, { userId: OTHER, displayName: 'Ola Other' }]
const phases = [{ id: 'ph-1', name: 'Saved baskets' }]
const VIEWER = { ...project(), allowed: ALLOWED.viewer }

/** What nobody filled in: no task line, no spec, nothing linked. */
const bare = (more: Partial<WorkItemDetail> = {}) => workItem({ priority: 'none', parentKey: null, specId: null, taskRef: null, requirementIds: [], criteria: [], ...more })
const waitsFor = (key: string, status: WorkItemDetail['status'] = 'done') => ({ id: key, key, title: `Title of ${key}`, status, statusName: null, origin: 'person' }) as unknown as WorkItemDependency

function screen(item: WorkItemDetail, more: Partial<ItemScreenProps> = {}): string {
  return render(
    <ItemScreen
      heading={3}
      orgSlug="acme-dev"
      project={project()}
      item={item}
      events={[]}
      comments={[]}
      people={people}
      phases={phases}
      modelWords={null}
      me={ME}
      now={Date.parse('2026-12-01T12:00:00.000Z')}
      sending={null}
      unstored={null}
      tasksHref={null}
      spec={null}
      contextLinks={NO_CONTEXT}
      run={null}
      toStart={null}
      onPropose={noop}
      lineTests={{ state: null, onDraft: null, find: async () => ({ items: [], isMore: false }) }}
      onTick={async () => {}}
      onFits={async () => {}}
      onAttach={noop}
      ticketForm={null}
      folds={null}
      onChange={noop}
      onRetry={noop}
      onReloadAndApply={noop}
      onDiscard={noop}
      onCancel={noop}
      onRestore={noop}
      onAddDependency={noop}
      findItems={async () => []}
      onRemoveDependency={noop}
      onAddLink={noop}
      onAddExternalLink={noop}
      onUnlink={noop}
      onComment={noop}
      {...more}
    />,
  )
}
const rowsOf = (html: string) => [...html.matchAll(/data-item-field-row="([^"]+)"/g)].map((m) => m[1]!)
const attributes = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1]!)

describe('the fields of an item', () => {
  test('CWK-7: the model stands between the phase and what it waits for, as a word; where all words mean one model it does not', () => {
    const modelWords: ProjectModelWords = { canChoose: true, isSet: false, words: { recommended: { model: 'gpt-5.5', insteadOf: null }, strong: { model: 'gpt-5.5-pro', insteadOf: null }, quick: { model: 'gpt-5.5-mini', insteadOf: null } } }
    const item = bare({ phaseId: 'ph-1', waitsFor: [waitsFor('NEX-1')] })
    expect(rowsOf(screen(item, { modelWords }))).toEqual(['phase', 'model', 'waitsFor'])
    const selected = (html: string) => /data-item-field="model"[^]*?<option value="([^"]+)" selected=""/.exec(html)?.[1]
    expect([undefined, 'recommended', 'strong', 'quick'].map((model) => selected(screen({ ...item, ...(model ? { model: model as 'strong' } : {}) }, { modelWords })))).toEqual(['recommended', 'recommended', 'strong', 'quick'])
    // The model's name is in the tooltip and nowhere else
    const strong = screen({ ...item, model: 'strong' }, { modelWords })
    expect(strong).toContain('title="gpt-5.5-pro"')
    expect(textOf(strong)).not.toContain('gpt')
    // A Viewer reads it
    const read = screen({ ...item, model: 'quick' }, { modelWords, project: VIEWER })
    expect(read).toContain('data-item-field-text="model"')
    expect(read).not.toContain('data-item-field="model"')
    for (const none of [null, { ...modelWords, canChoose: false }]) expect(rowsOf(screen({ ...item, model: 'strong' }, { modelWords: none }))).toEqual(['phase', 'waitsFor'])
    // A change shows before it is stored, and one that was refused says what was chosen
    expect(withChange(item, { model: 'quick' }, { people: [], statuses: null }).model).toBe('quick')
    expect(refusedWords({ model: 'quick' }, item, { people: [], statuses: null, phases: [] }, en)).toEqual([{ name: 'Model', value: 'Quick' }])
  })

  test('only those with a value are shown, in one order; the others can be added', () => {
    const four = bare({ assigneeId: OTHER, assigneeName: 'Ola Other', priority: 'high', phaseId: 'ph-1', waitsFor: [waitsFor('NEX-1')] })
    expect(shownFields(four)).toEqual(['assignee', 'priority', 'phase', 'waitsFor'])
    expect(fieldsToAdd(four)).toEqual(['waitsFor', 'startDate', 'dueDate', 'labels', 'type', 'parent', 'requirementIds'])
    expect(rowsOf(screen(four))).toEqual(['assignee', 'priority', 'phase', 'waitsFor'])
    expect(screen(four)).toContain('data-item-fields="4"')

    expect(shownFields(bare())).toEqual([])
    expect(rowsOf(screen(bare()))).toEqual([])
    // Each of the fields of before is either shown or offered
    for (const item of [four, bare(), bare({ type: 'bug', startDate: '2027-01-01', dueDate: '2027-01-02', labels: [{ id: 'l', name: 'x', colour: '#111111' }], parentKey: 'NEX-9' })]) {
      const offered = new Set([...shownFields(item), ...fieldsToAdd(item)])
      // CWK-7: the model is there with its usual value, or not at all
      expect(ITEM_FIELDS.filter((field) => !offered.has(field))).toEqual(item.blocks.length > 0 ? ['model'] : ['model', 'blocks'])
    }
    expect(Object.keys(ITEM_FIELD_NAMES).sort()).toEqual([...ITEM_FIELDS].sort())
  })

  test('they are text that can be pressed, each with its name, and all are shown when all have a value', () => {
    const all = bare({
      assigneeId: OTHER, assigneeName: 'Ola Other', priority: 'urgent', phaseId: 'ph-1', type: 'bug', startDate: '2027-01-05', dueDate: '2027-01-09',
      labels: [{ id: 'l1', name: 'mobile', colour: '#111111' }, { id: 'l2', name: '<b>x</b>', colour: '#111111' }], parentKey: 'NEX-9', waitsFor: [waitsFor('NEX-1')], blocks: [waitsFor('NEX-8', 'ready')],
    })
    const html = screen(all)
    expect(rowsOf(html)).toEqual(['assignee', 'priority', 'phase', 'waitsFor', 'blocks', 'startDate', 'dueDate', 'labels', 'type', 'parent'])
    // One that the plan sets has no cross and says so, also to a screen reader; one that a person set has the cross
    const both = screen(bare({ waitsFor: [waitsFor('NEX-1'), { ...waitsFor('NEX-2'), origin: 'tasks' } as WorkItemDependency] }))
    expect(both.match(new RegExp(en('specs.workItems.page.fromTasks'), 'g'))).toHaveLength(2)
    expect(both).toContain(`title="Title of NEX-2, ${en('specs.workItems.page.fromTasks')}"`)
    expect(both).toContain(en('specs.workItems.page.removeDependency').replace('{{key}}', 'NEX-1'))
    expect(both).not.toContain(en('specs.workItems.page.removeDependency').replace('{{key}}', 'NEX-2'))
    for (const field of ['assignee', 'priority', 'phase', 'type']) {
      const [, id] = new RegExp(`<select id="([^"]+)"[^>]*data-item-field="${field}"`).exec(html)!
      expect(html).toContain(`<label for="${id}"`)
    }
    expect(attributes(html, 'data-item-field-open').filter((field) => field !== 'title')).toEqual(['startDate', 'dueDate', 'labels', 'parent'])
    expect(html).toContain(`aria-label="${en('specs.workItems.fields.start')}: Jan 5, 2027"`)
    expect(html).toContain('mobile, &lt;b&gt;x&lt;/b&gt;')
    expect(html).not.toContain('<b>x</b>')
    // The way there stands in the field, and its state in words
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-1"')
    expect(textOf(html)).toContain('NEX-1 Title of NEX-1 , Done')
    expect(html).toContain('data-item-parent="NEX-9"')
  })

  test('a Viewer has text: nothing to press but links', () => {
    const item = bare({
      assigneeId: OTHER, assigneeName: 'Ola Other', priority: 'high', phaseId: 'ph-1', type: 'bug', dueDate: '2027-01-09', labels: [{ id: 'l', name: 'mobile', colour: '#111111' }],
      description: { purpose: 'Why it is done.', acceptance: ['It works'], outOfScope: 'Wish lists' }, waitsFor: [waitsFor('NEX-1')],
    })
    const html = screen(item, { project: VIEWER, contextLinks: { ...NO_CONTEXT, canWrite: false } })
    expect(html).not.toMatch(/<(select|input|textarea|button)/)
    for (const words of ['Ola Other', 'High', 'Saved baskets', 'Bug', 'Jan 9, 2027', 'mobile', 'Why it is done.', 'It works', 'Not part of this: Wish lists']) expect(textOf(html)).toContain(words)
    // The same for an item that is canceled, whoever looks
    const canceled = screen({ ...item, status: 'canceled' })
    expect(canceled).toContain('data-item-restore')
    expect(canceled).not.toMatch(/<select|data-item-edit|data-item-field-open|data-item-add-field/)
  })

  test('somebody who left, a phase that is not read yet, and a long list keep what is set', () => {
    const html = screen(bare({ assigneeId: 'gone', assigneeName: 'Lea Left', assigneeFormer: true, phaseId: 'ph-9', waitsFor: Array.from({ length: 12 }, (_, i) => waitsFor(`NEX-${i + 20}`)) }))
    expect(html).toMatch(/<option value="gone" selected="">Former member/)
    expect(html).toContain(`<option value="ph-9" selected="">${en('specs.workItems.page.phaseSet')}</option>`)
    expect(attributes(html, 'data-item-ref')).toHaveLength(5)
    expect(textOf(html)).toContain('7 more')
  })

  test('what a task line sets is changed there', () => {
    const owned = workItem({ priority: 'none' })
    expect(shownFields(owned)).toEqual(['parent', 'requirementIds'])
    expect(fieldsToAdd(owned)).not.toContain('parent')
    expect(fieldsToAdd({ ...owned, requirementIds: [] })).not.toContain('requirementIds')
    const html = screen(owned, { tasksHref: '/tasks', spec: { title: 'Saved basket', href: '/spec' } })
    expect(attributes(html, 'data-item-field-open')).toEqual([])
    expect(textOf(html)).toContain(en('specs.workItems.page.setByTask', { task: '2.1' }))
    expect(html).toMatch(/<a [^>]*href="\/spec"[^>]*>Saved basket 1\.2<\/a>/)
    // The address of the task list comes later: the words have their line from the start, and push nothing down then
    expect(textOf(screen(owned))).toContain(en('specs.workItems.page.setByTask', { task: '2.1' }))
    expect(screen(owned)).not.toContain('data-item-task-link')
  })

  test('what the ticket sets is text, with the way to the ticket', () => {
    const ticket: WorkItemTicket = { kind: 'jira', key: 'SHOP-9', url: 'https://jira.example.test/browse/SHOP-9', there: true, sets: ['title', 'status', 'priority', 'assignee'], sends: [], sending: false, problems: [] }
    const item = bare({ priority: 'high', assigneeId: OTHER, assigneeName: 'Ola Other', ticket })
    const html = screen(item)
    expect(attributes(html, 'data-item-field-text')).toEqual(['assignee', 'priority'])
    expect(attributes(html, 'data-set-in-jira')).toEqual(expect.arrayContaining(['title', 'assignee', 'priority']))
    expect(html).not.toContain('data-item-field-open="title"')
    expect(fieldsToAdd(bare({ ticket }))).not.toContain('priority')
  })
})

describe('the parts of an item', () => {
  const full = bare({
    description: { purpose: 'A customer finds both baskets in one.', acceptance: ['Every item is there', 'The higher number wins'], outOfScope: 'merging wish lists' },
    criteria: [{ id: '1.2', text: 'WHEN a user signs in THE system SHALL merge.', alsoOn: [{ id: 'x', key: 'NEX-7' }] } as never, { id: '1.9', text: null } as never],
    children: [{ id: 'c', key: 'NEX-5', title: 'A part of it', status: 'done', statusName: null } as never],
    oddities: [{ number: 4, key: 'O-4', title: 'A strange column order', verdict: 'keep' } as never],
    assumptions: [{ number: 2, key: 'A-2', title: 'Baskets live 90 days', state: 'open' } as never, { number: 3, key: 'A-3', title: 'One basket each', state: 'wrong' } as never],
  })
  const comments = [{ id: 'c1', authorUserId: OTHER, authorName: 'Ola Other', source: 'person', body: 'Keep it, **greyed** out.', createdAt: '2026-12-01T11:00:00.000Z' }] as unknown as WorkItemComment[]

  test('come in the order in which somebody needs them: what to do, the run, the fields, the talk, and then the rest', () => {
    const html = screen(full, { run: <div data-the-run="" />, comments, events: [event()], folds: <i data-the-folds="" /> })
    const order = ['data-item-title', 'A customer finds both', 'Every item is there', 'WHEN a user signs in', 'merging wish lists', 'data-the-run', 'data-item-children', 'data-item-fields', 'data-item-discussion', 'greyed', 'data-item-comment-input', 'data-item-oddities', 'data-item-assumptions', 'data-the-folds', 'data-item-history']
    const at = order.map((words) => html.indexOf(words))
    expect(at.filter((index) => index < 0)).toEqual([])
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(textOf(html)).toContain('Not part of this: merging wish lists')
    expect(textOf(html)).toContain(en('specs.workItems.page.criterionAlsoOn', { items: 'NEX-7' }))
    expect(textOf(html)).toContain(en('specs.workItems.page.criterionGone'))
    expect(html).toContain('data-item-criteria="4"')
  })

  test('what is kept on purpose stands open, and an assumption that was wrong; the others are folded, with their number', () => {
    const html = screen({ ...full, assumptions: full.assumptions!.map((one) => ({ ...one, state: 'open' as const })) }, { events: [event(), event()] })
    const fold = (name: string) => new RegExp(`data-item-fold="${name}"[^>]*>.*?</button>`, 's').exec(html)?.[0] ?? ''
    expect(fold('oddities')).toContain('aria-expanded="true"')
    expect(textOf(fold('oddities'))).toContain(en('specs.workItems.fold.kept'))
    expect(fold('assumptions')).toContain('aria-expanded="false"')
    expect(fold('assumptions')).toContain('data-item-fold-count="2"')
    expect(fold('history')).toContain('data-item-fold-count="2"')
    expect(screen(full)).toMatch(/data-item-fold="assumptions" data-open=""/)
    // Not decided yet, or to be fixed: it is not said to be kept
    const fix = screen({ ...full, oddities: [{ ...full.oddities![0]!, verdict: 'fix' } as never] })
    expect(textOf(fix)).toContain(en('specs.oddities.item.heading'))
    expect(textOf(fix)).not.toContain(en('specs.workItems.fold.kept'))
  })

  test('what an agent or an automation said is not under the name and the letters of the person for whom it worked', () => {
    const said = (one: Partial<WorkItemComment>) => /<li[^>]*data-item-comment="c1".*?<\/li>/s.exec(screen(full, { comments: [{ ...comments[0]!, ...one }] }))![0]
    const byPerson = said({})
    expect(byPerson).toContain('>OO<')
    expect(textOf(byPerson)).toContain('Ola Other')
    for (const [one, name] of [
      [{ source: 'agent' }, "Ola Other's agent"],
      [{ source: 'agent', authorUserId: null, authorName: null }, `${en('specs.workItems.formerMember')}'s agent`],
      [{ source: 'automation', sourceRef: 'Every evening' }, en('specs.comments.source.automationNamed', { name: 'Every evening', person: 'Ola Other' })],
      [{ source: 'automation', sourceRef: null }, en('specs.comments.source.automation', { person: 'Ola Other' })],
    ] as [Partial<WorkItemComment>, string][]) {
      const html = said(one)
      expect(textOf(html)).toContain(name)
      expect(html).toContain('is-program')
      expect(html).not.toContain('>OO<')
    }
    // A person who writes with another program is still the one who says it
    const mcp = said({ source: 'mcp', sourceRef: 'Editor X' })
    expect(mcp).toContain('>OO<')
    expect(textOf(mcp)).toContain(en('specs.workItems.source.mcpClient', { client: 'Editor X' }))
  })

  test('nothing says that there is nothing', () => {
    const html = screen(bare({ description: { purpose: 'Only this.', acceptance: ['Works'], outOfScope: '' } }))
    for (const none of ['data-item-children', 'data-item-rests-on', 'data-item-code', 'data-item-fold=', 'data-item-section="outOfScope"', 'data-item-propose']) expect(html).not.toContain(none)
    expect(html).toContain('data-item-comment-input')
    // Without a right to write and without a word there is no talk either
    expect(screen(bare(), { project: VIEWER })).not.toContain('data-item-discussion')
  })

  test('an empty item says what is missing and lets the agent propose; one button, and nothing else about criteria', () => {
    const empty = bare()
    expect(isEmptyItem(empty)).toBe(true)
    const html = screen(empty, { run: <div data-the-run="" />, toStart: <button data-to-start="">Run in cloud</button> })
    expect(html).toContain('data-item-say="purpose"')
    expect(textOf(html)).toContain(en('specs.workItems.fields.sayWhat'))
    expect(attributes(html, 'data-item-propose')).toHaveLength(1)
    expect(html).not.toContain('data-item-section="acceptance"')
    // Nothing to start yet; but a run that was started before its words went is still its run
    expect(html).not.toContain('data-to-start')
    expect(html).toContain('data-the-run')
    // Without an agent there is no button; a Viewer reads that nobody has said it yet
    expect(screen(empty, { onPropose: null })).not.toContain('data-item-propose')
    const read = screen(empty, { project: VIEWER })
    expect(textOf(read)).toContain(en('specs.workItems.fields.nothingSaid'))
    expect(read).not.toContain('data-item-propose')
    // A purpose without criteria: the heading is there to add them
    const half = screen(bare({ description: { purpose: 'Why.', acceptance: [], outOfScope: '' } }))
    expect(half).toContain('data-item-edit="acceptance"')
    expect(half).toContain('data-item-propose')
  })

  test('what is built already is not asked when it would be done; what was said about it stays (QAL-1)', () => {
    const says = (status: WorkItemDetail['status'], acceptance: string[] = []) => screen(bare({ status, description: { purpose: 'Why.', acceptance, outOfScope: '' } }))
    for (const status of ['backlog', 'ready', 'in_progress', 'blocked'] as const) {
      expect(says(status)).toContain('data-item-section="acceptance"')
      expect(says(status)).toContain('data-item-propose')
    }
    for (const status of ['in_review', 'done'] as const) {
      expect(says(status)).not.toContain('data-item-section="acceptance"')
      expect(says(status)).not.toContain('data-item-propose')
      expect(says(status, ['It works'])).toContain('data-item-section="acceptance"')
      // whoever wants to say it still finds it
      expect(says(status)).toContain('data-item-add-field')
    }
  })

  test('the headings go one level at a time: under the title of the page, and under the one of a sheet', () => {
    const levels = (html: string) => [...html.matchAll(/<h([1-6])/g)].map((m) => Number(m[1]))
    const page = levels(screen(full, { heading: 1, events: [event()] }))
    expect(page[0]).toBe(1)
    expect(new Set(page.slice(1))).toEqual(new Set([2]))
    const sheet = levels(screen(full, { events: [event()] }))
    expect(sheet[0]).toBe(3)
    expect(new Set(sheet.slice(1))).toEqual(new Set([4]))
  })

  test('texts of others are drawn as text, also the short grey one', () => {
    const evil = '<img src=x onerror=alert(1)> [x](javascript:alert(1))'
    const html = screen(bare({ title: evil, description: { purpose: evil, acceptance: [evil], outOfScope: evil } }), { comments: [{ ...comments[0]!, body: evil, authorName: '<i>x</i>' }] })
    expect(html).not.toMatch(/<img|href="javascript|<i>x/)
  })

  test('why it is blocked stands under the title, and what a ticket got wrong at the top', () => {
    const html = screen(bare({ status: 'blocked', blockedReason: 'Waits for the bank', blockedBy: { userId: OTHER, displayName: 'Ola Other' } as never }))
    expect(html.indexOf('data-item-blocked-reason')).toBeGreaterThan(html.indexOf('data-item-title'))
    expect(html.indexOf('data-item-blocked-reason')).toBeLessThan(html.indexOf('data-item-section="purpose"'))
  })
})

describe('tests for the lines', () => {
  const item = bare({ description: { purpose: 'One basket', acceptance: ['Every item is there', 'The higher number wins'], outOfScope: 'Wish lists' } })
  const none = { active: 0, drafts: 0, failed: 0, blocked: 0, toCheck: 0, notRun: 0, passed: 0 }
  const lines = item.description.acceptance.map((text): LineTests => ({ criterion: null, text, state: 'none', ticked: false, counts: none, tests: [] }))
  const state = { status: 'ready', of: (line: { text: string }) => lines.find((l) => l.text === line.text) ?? null, all: lines, runs: true, mayWrite: true } as unknown as LineTestsState

  test('the one button for all that have none stands under the lines, so nothing more is between the title and the first line', () => {
    const html = screen(item, { lineTests: { state, onDraft: noop, find: async () => ({ items: [], isMore: false }) } })
    const button = html.indexOf('data-item-draft-tests="2"')
    expect(button).toBeGreaterThan(html.indexOf('The higher number wins'))
    expect(button).toBeLessThan(html.indexOf('Wish lists'))
  })

  test('while the tests are read its place is kept, so what stands below does not move away from under a press; without an agent there is none', () => {
    const reading = { ...state, status: 'loading', of: () => null, all: [], mayWrite: false } as LineTestsState
    const html = screen(item, { lineTests: { state: reading, onDraft: noop, find: async () => ({ items: [], isMore: false }) } })
    expect(html).toMatch(/<span aria-hidden="true" class="[^"]*invisible"[^>]* data-item-draft-place="">/)
    expect(html).not.toContain('data-item-draft-tests')
    expect(screen(item, { lineTests: { state: reading, onDraft: null, find: async () => ({ items: [], isMore: false }) } })).not.toContain('data-item-draft-place')
    expect(screen(item, { lineTests: { state: null, onDraft: noop, find: async () => ({ items: [], isMore: false }) } })).not.toContain('data-item-draft-place')
  })

  test('nobody is offered it who may not write tests, or has no agent', () => {
    expect(screen(item, { lineTests: { state: { ...state, mayWrite: false }, onDraft: noop, find: async () => ({ items: [], isMore: false }) } })).not.toContain('data-item-draft-tests')
    expect(screen(item, { lineTests: { state, onDraft: null, find: async () => ({ items: [], isMore: false }) } })).not.toContain('data-item-draft-tests')
    expect(screen(item, { project: VIEWER, lineTests: { state, onDraft: noop, find: async () => ({ items: [], isMore: false }) } })).not.toContain('data-item-draft-tests')
    // its own work is to write tests: a test that there is a test helps nobody
    expect(screen({ ...item, type: 'test' }, { lineTests: { state, onDraft: noop, find: async () => ({ items: [], isMore: false }) } })).not.toContain('data-item-draft-tests')
  })
})

describe('the state of an item', () => {
  const t = (key: string) => en(key as never)
  const builtIn = statusChoices(null, t, { canceled: false })

  test('the states that come next stand first, the most usual one at the top', () => {
    const next = (value: string) => statesByNext(builtIn, value).next.map((choice) => choice.value)
    expect(next('backlog')).toEqual(['ready', 'in_progress'])
    expect(next('ready')).toEqual(['in_progress', 'blocked'])
    expect(next('in_progress')).toEqual(['in_review', 'done', 'blocked'])
    expect(next('in_review')).toEqual(['done', 'in_progress'])
    expect(next('done')).toEqual(['in_progress'])
    for (const { value } of builtIn) {
      const { now, next: first, others } = statesByNext(builtIn, value)
      expect(now?.value).toBe(value)
      expect([now!, ...first, ...others].map((choice) => choice.value).sort()).toEqual(builtIn.map((choice) => choice.value).sort())
    }
  })

  test("a project's own states come with their names; one that does not exist any more changes nothing", () => {
    const own = { custom: true, items: [
      { id: 's1', name: 'To do', category: 'ready', position: 0 }, { id: 's2', name: 'Doing', category: 'in_progress', position: 1 }, { id: 's3', name: 'Testing', category: 'in_progress', position: 2 }, { id: 's4', name: 'Shipped', category: 'done', position: 3 },
    ] } as unknown as WorkItemStatusList
    const choices = statusChoices(own, t, { canceled: false })
    const doing = choices.find((choice) => choice.label === 'Doing')!
    expect(statesByNext(choices, doing.value).next.map((choice) => choice.label)).toEqual(['Testing', 'Shipped'])
    expect(statesByNext(choices, 'gone')).toEqual({ now: null, next: [], others: choices })
  })

  test('is a list for who may change it and a word for who may not; a canceled one is a word', () => {
    const list = render(<ItemState item={bare({ status: 'in_progress' })} statuses={null} canChange onChange={noop} />)
    expect(list).toMatch(/^<select[^>]*data-tone="accent"/)
    expect(list).toContain(`<optgroup label="${en('specs.workItems.state.next')}"><option value="in_review">`)
    expect(list).toContain(`aria-label="${en('specs.workItems.field.status')}"`)
    for (const [status, canChange] of [['in_progress', false], ['canceled', true]] as const) {
      const word = render(<ItemState item={bare({ status })} statuses={null} canChange={canChange} onChange={noop} />)
      expect(word).toMatch(/^<span/)
      expect(textOf(word)).toBe(statusLabel(t, { status }))
    }
  })
})

describe('a change that is on its way', () => {
  const known = { people, statuses: null }

  test('shows at once, in every field', () => {
    const item = bare({ version: 7 })
    const change = { title: 'New', assigneeId: OTHER, priority: 'high', status: 'done', labels: ['mobile'], parent: 'NEX-9', phaseId: 'ph-1', dueDate: '2027-01-09', requirementIds: ['2.1'], description: { purpose: 'Why' } } as const
    const next = withChange(item, change as never, known)
    expect(next).toMatchObject({ title: 'New', assigneeId: OTHER, assigneeName: 'Ola Other', priority: 'high', status: 'done', parentKey: 'NEX-9', phaseId: 'ph-1', dueDate: '2027-01-09', requirementIds: ['2.1'], version: 7 })
    expect(next.labels.map((label) => label.name)).toEqual(['mobile'])
    expect(next.description).toEqual({ purpose: 'Why', acceptance: [], outOfScope: '' })
    expect(withChange(item, null, known)).toBe(item)
    // Emptied is not "not named"
    expect(withChange(bare({ assigneeId: OTHER, dueDate: '2027-01-09' }), { assigneeId: null, dueDate: null }, known)).toMatchObject({ assigneeId: null, assigneeName: null, dueDate: null })
    expect(rowsOf(screen(item, { sending: { priority: 'high' } }))).toEqual(['priority'])
  })

  test('is shown until the item that has it is there, so nothing jumps back; one that was refused goes', () => {
    const memory = new ItemMemory()
    const first = memory.send({ priority: 'high' })
    const second = memory.send({ description: { purpose: 'Why' } })
    const third = memory.send({ priority: 'low', description: { outOfScope: 'No' } } as never)
    expect(onTheirWay(memory.now().sending, 4)).toEqual({ priority: 'low', description: { purpose: 'Why', outOfScope: 'No' } } as never)
    first(5)
    expect(onTheirWay(memory.now().sending, 4)).toMatchObject({ priority: 'low' })
    third(null)
    expect(onTheirWay(memory.now().sending, 4)).toEqual({ priority: 'high', description: { purpose: 'Why' } } as never)
    expect(onTheirWay(memory.now().sending, 5)).toEqual({ description: { purpose: 'Why' } } as never)
    second(6)
    expect(onTheirWay(memory.now().sending, 6)).toBeNull()
  })

  test('was refused: it is named with the value that the person chose, and the field shows what is stored', () => {
    const item = bare({ priority: 'low', dueDate: '2027-01-09' })
    const t = (key: string) => en(key as never)
    expect(refusedWords({ priority: 'high', dueDate: null, statusId: undefined, description: { purpose: 'Long' } } as never, item, { ...known, phases }, t)).toEqual([
      { name: 'Priority', value: 'High' }, { name: 'Due', value: 'None' }, { name: 'Purpose', value: null },
    ])
    const html = screen(item, { unstored: { phaseId: 'ph-1' }, problem: { key: 'specs.workItems.errors.failed', conflict: false } as never })
    expect(textOf(/data-item-unstored="">.*?<\/ul>/s.exec(html)![0])).toContain('Phase: Saved baskets')
    expect(rowsOf(html)).toEqual(['priority', 'dueDate'])
  })
})
