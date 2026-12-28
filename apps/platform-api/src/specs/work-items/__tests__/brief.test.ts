/**
 * The work item brief (SPC-10 step 6): the built-in sections, sections later issues register (`registerBriefSection`)
 * in registration order, one that answers null, throws or runs past 2 s left out (and logged), a second registration
 * of an id refused, and the 64 KB cut on a character boundary. The brief of a run that does a whole story: its criteria, its
 * tasks, and a registered section once for each task that has its own.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import type { WorkItem } from '@nexgile/platform-client'
import { BRIEF_CUT_NOTE, briefCore, briefSectionIds, buildBrief, cutToBytes, registerBriefSection, unregisterBriefSection, type BriefInput, type StoryBrief } from '../brief.ts'
import { acceptanceLines, type SpecInfo, type SubItemView } from '../records.ts'

const tx = {} as OrgTx
const VIEWER = '01a2273d-97a2-7000-9e62-0000000000f1'

function anItem(over: Partial<WorkItem> = {}): WorkItem {
  return {
    id: '01a2273d-97a2-7000-9e62-0000000000b1',
    key: 'NEX-3',
    number: 3,
    projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
    specId: '01a2273d-97a2-7000-9e62-0000000000c1',
    title: 'Sign in with email',
    status: 'ready',
    priority: 'high',
    type: 'feature',
    assigneeId: '01a2273d-97a2-7000-9e62-0000000000e1',
    assigneeName: 'Ada Example',
    assigneeFormer: false,
    parentId: null,
    parentKey: null,
    phaseId: null,
    startDate: null,
    dueDate: null,
    labels: [],
    description: { purpose: 'People sign in with a link sent by email.', acceptance: ['The link works once'], outOfScope: 'Passwords.' },
    requirementIds: ['1.1', '1.2'],
    blockedReason: null,
    blockedBy: null,
    taskRef: { specId: '01a2273d-97a2-7000-9e62-0000000000c1', documentId: '01a2273d-97a2-7000-9e62-0000000000d1', taskId: '2.1' },
    orderKey: null,
    detachedAt: null,
    pendingLink: false,
    createdBy: '01a2273d-97a2-7000-9e62-0000000000e1',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    version: 1,
    ...over,
  }
}

const SPEC: SpecInfo = {
  id: '01a2273d-97a2-7000-9e62-0000000000c1',
  slug: 'login-flow',
  title: 'Login flow',
  type: 'feature',
  specsRoot: '.nexgile/specs',
  documents: [
    { kind: 'design', markdown: '# Design' },
    { kind: 'requirements', markdown: '# Requirements' },
    { kind: 'tasks', markdown: '# Tasks' },
  ],
}

const input = (over: Partial<BriefInput> = {}): BriefInput => ({
  item: anItem(),
  spec: SPEC,
  criteria: [
    { id: '1.1', text: 'WHEN a person asks for a link THEN the system SHALL email one.' },
    { id: '1.2', text: null },
  ],
  waitsFor: [{ id: '01a2273d-97a2-7000-9e62-0000000000b2', key: 'NEX-1', title: 'Send email', status: 'in_progress', origin: 'tasks' }],
  ...over,
})

const sub = (over: Partial<SubItemView> = {}): SubItemView => ({ id: '01a2273d-97a2-7000-9e62-0000000000b4', key: 'NEX-4', specId: SPEC.id, title: 'Send the link', status: 'ready', statusName: null, purpose: '', acceptance: [], criteria: [], ...over })

const SUB_ITEMS = [
  sub({ purpose: 'Queue the email in `mail.ts`.', criteria: [{ id: '1.3', text: 'THE SYSTEM SHALL send the email\nwithin a minute.' }], acceptance: ['A test covers the queue'] }),
  sub({ key: 'NEX-5', title: 'Show the page', status: 'in_progress' }),
  sub({ key: 'NEX-6', title: 'Name the setting', status: 'done', acceptance: ['It is named'] }),
]

function captureWarn() {
  const lines: Array<{ msg: string; fields: Record<string, unknown> }> = []
  return { lines, logger: { warn: (msg: string, fields?: Record<string, unknown>) => void lines.push({ msg, fields: fields ?? {} }) } }
}

/**
 * The warnings about this file's own sections. A test that builds the app registers other modules' sections for the
 * whole process (SAG-02's `reference-files`), and those read the database, which this file's `tx` is not.
 */
const ours = (lines: ReturnType<typeof captureWarn>['lines']) => lines.filter((l) => String(l.fields.section_id ?? '').startsWith('test.'))

const registered: string[] = []
const register = (id: string, build: Parameters<typeof registerBriefSection>[1]) => {
  registerBriefSection(id, build)
  registered.push(id)
}
afterEach(() => {
  for (const id of registered.splice(0)) unregisterBriefSection(id)
})

describe('an item with sub-tasks', () => {
  test('its brief holds what each open sub-task asks for, how the pull request names them, and which are done', () => {
    const md = briefCore(input({ item: anItem({ description: { purpose: '', acceptance: [], outOfScope: '' } }), criteria: [], subItems: SUB_ITEMS }))
    expect(md).toContain('## Sub-tasks\n\nNEX-3 is done when each of these is.')
    expect(md).toContain('"Closes NEX-4, NEX-5"')
    expect(md).toContain('### NEX-4: Send the link (Ready)\n\nQueue the email in `mail.ts`.\n\nAcceptance criteria:\n\n- **1.3** THE SYSTEM SHALL send the email within a minute.\n- A test covers the queue')
    expect(md).toContain('### NEX-5: Show the page (In progress)')
    expect(md).toContain('Done already: NEX-6.')
    expect(md).not.toContain('It is named')
    expect(md.indexOf('## Sub-tasks')).toBeLessThan(md.indexOf('## Spec files'))
  })

  test('one whose sub-tasks are all done says only that; one without sub-tasks has no such section', () => {
    expect(briefCore(input({ subItems: [sub({ status: 'done' })] }))).toContain('## Sub-tasks\n\nDone already: NEX-4.')
    expect(briefCore(input())).not.toContain('Sub-tasks')
  })

  test('it is done when its own criteria and lines hold and what its open sub-tasks ask for; a criterion is asked once', () => {
    const shared = { id: '1.3', text: 'THE SYSTEM SHALL send the email\nwithin a minute.' }
    expect(acceptanceLines({ criteria: [], acceptance: [] }, SUB_ITEMS)).toEqual([`1.3 ${shared.text}`, 'NEX-4: A test covers the queue', 'NEX-5 is done: Show the page'])
    expect(acceptanceLines({ criteria: [shared, { id: '1.9', text: null }], acceptance: ['The link works once'] }, SUB_ITEMS)).toEqual([`1.3 ${shared.text}`, 'The link works once', 'NEX-4: A test covers the queue', 'NEX-5 is done: Show the page'])
  })
})

describe('briefCore', () => {
  test('the key and title, facts, purpose, criteria with their text, out of scope, spec files and what it waits for', () => {
    const md = briefCore(input())
    expect(md.startsWith('# NEX-3: Sign in with email\n')).toBe(true)
    expect(md).toContain('Status: Ready · Priority: High · Type: Feature · Assignee: Ada Example')
    expect(md).toContain('Spec: Login flow (`.nexgile/specs/login-flow/`), task 2.1')
    expect(md).toContain('## Purpose\n\nPeople sign in with a link sent by email.')
    expect(md).toContain('- **1.1** WHEN a person asks for a link THEN the system SHALL email one.')
    expect(md).toContain('- **1.2** (not in the requirements document any more)')
    expect(md).toContain('- The link works once')
    expect(md).toContain('## Out of scope\n\nPasswords.')
    expect(md).toContain('- `.nexgile/specs/login-flow/requirements.md`')
    expect(md).toContain('- `.nexgile/specs/login-flow/design.md`')
    expect(md).toContain('- `.nexgile/specs/login-flow/tasks.md` (task 2.1)')
    expect(md).toContain('## Waits for\n\n- NEX-1 Send email (In progress)')
    // the documents in the order an agent reads them
    expect(md.indexOf('requirements.md')).toBeLessThan(md.indexOf('design.md'))
    expect(md.indexOf('design.md')).toBeLessThan(md.indexOf('tasks.md'))
  })

  test('a criterion that other items have a part in says that this item does its part only, until it is the last one', () => {
    const shared = (alsoOn: Array<{ key: string; done: boolean }>) => briefCore(input({ criteria: [{ id: '6.1', text: 'THE system SHALL keep it for 10 years.', alsoOn }] }))
    expect(shared([{ key: 'NEX-7', done: false }, { key: 'NEX-8', done: true }])).toContain("- **6.1 (only this item's part: NEX-7 does the rest)** THE system")
    expect(shared([{ key: 'NEX-7', done: false }, { key: 'NEX-8', done: false }])).toContain("**6.1 (only this item's part: NEX-7 and NEX-8 do the rest)**")
    expect(shared(['7', '8', '9', '10', '11', '12'].map((n) => ({ key: `NEX-${n}`, done: false })))).toContain('NEX-7, NEX-8, NEX-9 and 3 more do the rest')
    // with the others done, this item is the one with which it has to hold
    expect(shared([{ key: 'NEX-7', done: true }])).toContain('- **6.1** THE system')
  })

  test('#1118: the start and the due date stand with the facts when they are set, each one alone too, and not when they are not', () => {
    const facts = (over: Partial<WorkItem>) => briefCore(input({ item: anItem(over) })).split('\n')[2]
    expect(facts({ startDate: '2027-01-20', dueDate: '2027-02-10' })).toBe('Status: Ready · Priority: High · Type: Feature · Assignee: Ada Example · Start: 2027-01-20 · Due: 2027-02-10')
    expect(facts({ dueDate: '2027-02-10' })).toBe('Status: Ready · Priority: High · Type: Feature · Assignee: Ada Example · Due: 2027-02-10')
    expect(facts({ startDate: '2027-01-20', assigneeId: null })).toBe('Status: Ready · Priority: High · Type: Feature · Start: 2027-01-20')
    expect(facts({})).toBe('Status: Ready · Priority: High · Type: Feature · Assignee: Ada Example')
  })

  test('a backlog item without a spec: no spec lines, empty sections say so', () => {
    const md = briefCore(input({ item: anItem({ specId: null, taskRef: null, description: { purpose: '', acceptance: [], outOfScope: '' }, assigneeId: null, assigneeName: null }), spec: null, criteria: [], waitsFor: [] }))
    expect(md).not.toContain('Spec')
    expect(md).not.toContain('Assignee')
    expect(md).toContain('## Purpose\n\n_Not written._')
    expect(md).toContain('## Acceptance criteria\n\n_None listed._')
    expect(md).not.toContain('Out of scope')
    expect(md).not.toContain('Waits for')
  })

  test('a blocked item says why; a former member is shown as such; a title cannot add lines', () => {
    const md = briefCore(input({ item: anItem({ status: 'blocked', blockedReason: 'The SMTP secret\nis missing', assigneeFormer: true, title: 'Two\n# lines' }) }))
    expect(md).toContain('Blocked: The SMTP secret is missing')
    expect(md).toContain('Assignee: Former member')
    // a member whose account has no name yet has not left
    expect(briefCore(input({ item: anItem({ assigneeId: 'u1', assigneeName: null }) }))).toContain('Assignee: Unnamed member')
    expect(md).not.toContain('Ada Example')
    expect(md.split('\n')[0]).toBe('# NEX-3: Two # lines')
  })
})

describe('registered sections', () => {
  test('appear after the built-in sections in registration order; null is left out', async () => {
    register('test.second', async () => '## Second\n\nfrom the second')
    register('test.nothing', async () => null)
    register('test.third', async (_tx, item, viewerId) => `## Third\n\n${item.key} for ${viewerId}`)
    const { logger, lines } = captureWarn()
    const md = await buildBrief(tx, input(), VIEWER, { logger })
    expect(md.indexOf('## Waits for')).toBeLessThan(md.indexOf('## Second'))
    expect(md.indexOf('## Second')).toBeLessThan(md.indexOf('## Third'))
    expect(md).toContain(`NEX-3 for ${VIEWER}`)
    expect(ours(lines)).toEqual([])
    expect(briefSectionIds()).toEqual(expect.arrayContaining(['test.second', 'test.nothing', 'test.third']))
  })

  test('one that throws is left out and logged with its id and the item id; the rest still answer', async () => {
    register('test.broken', async () => {
      throw new TypeError('the index is gone')
    })
    register('test.after', async () => '## After\n\nstill here')
    const { logger, lines } = captureWarn()
    const md = await buildBrief(tx, input(), VIEWER, { logger })
    expect(md).toContain('## After')
    expect(md).not.toContain('the index is gone')
    expect(ours(lines)).toEqual([{ msg: 'A work item brief section failed', fields: { event: 'specs.work_items.brief_section_failed', section_id: 'test.broken', item_id: anItem().id, reason: 'error', error_name: 'TypeError' } }])
  })

  test('one that runs past its time is left out and logged', async () => {
    register('test.slow', () => new Promise((resolve) => setTimeout(() => resolve('## Slow'), 500)))
    const { logger, lines } = captureWarn()
    const started = Date.now()
    const md = await buildBrief(tx, input(), VIEWER, { logger, timeoutMs: 50 })
    expect(Date.now() - started).toBeLessThan(400)
    expect(md).not.toContain('## Slow')
    expect(ours(lines)[0]?.fields).toMatchObject({ event: 'specs.work_items.brief_section_failed', section_id: 'test.slow', reason: 'timeout' })
  })

  test('a second registration of an id throws, and so does a malformed id', () => {
    register('test.once', async () => null)
    expect(() => registerBriefSection('test.once', async () => null)).toThrow('registered already')
    expect(() => registerBriefSection('Not An Id', async () => null)).toThrow('not a section id')
    expect(() => registerBriefSection('', async () => null)).toThrow('not a section id')
  })
})

describe('the tests of each line (WRK-3)', () => {
  type Case = NonNullable<ReturnType<NonNullable<BriefInput['tests']>['get']>>[number]
  const aTest = (n: number, over: Partial<Case['tests'][number]> = {}): Case['tests'][number] => ({ id: `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`, key: `TC-${n}`, title: `Case ${n}`, status: 'active', changed: false, last: null, ...over })
  const went = (result: 'pass' | 'fail' | 'skipped') => ({ result, finishedAt: null, executionId: '01a2273d-97a2-7000-9e62-0000000000c1', runId: '01a2273d-97a2-7000-9e62-0000000000c2', runName: 'Release', environment: '', evidence: 0 })
  const line = (criterion: string | null, text: string | null, tests: Case['tests'], state: Case['state'] = 'not_run'): Case => ({ criterion, text, state, ticked: false, tests, counts: { active: tests.length, drafts: 0, failed: 0, blocked: 0, toCheck: 0, notRun: 0, passed: 0 } })

  test('stand under the line with their last result; the lines of sub-tasks have theirs; a line without tests says so', () => {
    const tests = new Map([
      ['NEX-3', [line(null, 'The link works once', [aTest(1, { last: went('pass') }), aTest(2, { last: went('fail'), changed: true }), aTest(3, { status: 'draft' })]), line('1.1', 'WHEN …', [aTest(4, { title: 'Two\nlines' }), aTest(5, { last: went('skipped') })]), line('1.2', null, [])]],
      ['NEX-4', [line(null, 'A test covers the queue', [aTest(6)], 'hidden')]],
    ])
    const md = briefCore(input({ item: anItem({ description: { purpose: '', acceptance: ['The link works once'], outOfScope: '' } }), subItems: SUB_ITEMS, tests }))
    expect(md).toContain('SHALL email one.\n  - Tests: TC-4 Two lines (not run yet); TC-5 Case 5 (skipped)\n- **1.2** (not in the requirements document any more)\n  - Tests: none yet\n')
    expect(md).toContain('- The link works once\n  - Tests: TC-1 Case 1 (passed); TC-2 Case 2 (failed, written for other words of this line); TC-3 Case 3 (a draft)\n')
    // somebody who does not see the runs, and a line that nobody asked about
    expect(md).toContain('- A test covers the queue\n  - Tests: TC-6 Case 6\n')
    expect(md).toContain('within a minute.\n- A test covers the queue')
  })

  test('a line names eight at most, and says how many more there are; without tests the brief is as it was', () => {
    const many = line(null, 'The link works once', Array.from({ length: 11 }, (_, i) => aTest(i + 1)))
    const item = anItem({ description: { purpose: '', acceptance: ['The link works once'], outOfScope: '' } })
    const md = briefCore(input({ item, tests: new Map([['NEX-3', [many]]]) }))
    expect(md).toContain('TC-8 Case 8 (not run yet); and 3 more')
    expect(md).not.toContain('TC-9')
    expect(briefCore(input({ item }))).not.toContain('Tests:')
  })
})

describe('a whole story', () => {
  const other = anItem({ id: '01a2273d-97a2-7000-9e62-0000000000b4', key: 'NEX-4', title: 'Send the link', description: { purpose: '', acceptance: [], outOfScope: 'Text messages.' } })
  const story: StoryBrief = {
    id: '1',
    title: 'A person signs in',
    criteria: [{ id: '1.1', text: 'WHEN a person asks for a link THEN the system SHALL email one.' }],
    tasks: [
      sub({ key: 'NEX-3', title: 'Ask for the link', purpose: 'A field and a button.', criteria: [{ id: '1.1', text: 'WHEN …' }], acceptance: ['The link works once'] }),
      sub(),
      sub({ key: 'NEX-5', title: 'Keep the session', status: 'done' }),
    ],
    others: [other],
  }

  test('says what the story asks for, then each task that is left', () => {
    const md = briefCore(input({ story, waitsFor: [] }))
    expect(md).toBe(`# NEX-3: A person signs in

Story 1 of the spec Login flow (\`.nexgile/specs/login-flow/\`)

This run does the whole story with one pull request. NEX-3 is the first of its 2 tasks and stands for all of them: what is asked of NEX-3 is asked of each.

## Acceptance criteria

- **1.1** WHEN a person asks for a link THEN the system SHALL email one.

## Tasks

Do them in this order. Name each one that you finished in the pull request's description, as in "Closes NEX-3, NEX-4": its status follows the pull request then.

### NEX-3: Ask for the link (Ready)

A field and a button.

Criteria: 1.1

- The link works once

### NEX-4: Send the link (Ready)

Done already: NEX-5.

## Out of scope

- NEX-3: Passwords.
- NEX-4: Text messages.

## Spec files

- \`.nexgile/specs/login-flow/requirements.md\`
- \`.nexgile/specs/login-flow/design.md\`
- \`.nexgile/specs/login-flow/tasks.md\``)
  })

  test('a story with one task left says so', () => {
    expect(briefCore(input({ story: { ...story, tasks: [story.tasks[0]!], others: [] } }))).toContain('This run does what is left of the story with one pull request: NEX-3.')
  })

  test('a registered section stands once for each task that has its own of it', async () => {
    register('test.files', async (_tx, item) => `## Files\n\n- ${item.key}.pdf`)
    register('test.same', async () => '## Rules\n\nThe same for all.')
    const { logger } = captureWarn()
    const md = await buildBrief(tx, input({ story }), VIEWER, { logger })
    expect(md).toContain('## Files\n\n- NEX-3.pdf\n\n## Files (NEX-4)\n\n- NEX-4.pdf')
    expect(md.match(/The same for all/g)).toHaveLength(1)
  })
})

describe('the 64 KB limit', () => {
  test('a brief over the limit is cut and says so, within the limit', async () => {
    register('test.huge', async () => `## Huge\n\n${'é'.repeat(40_000)}`)
    const { logger } = captureWarn()
    const md = await buildBrief(tx, input(), VIEWER, { logger })
    expect(Buffer.byteLength(md, 'utf8')).toBeLessThanOrEqual(65_536)
    expect(md.endsWith(BRIEF_CUT_NOTE)).toBe(true)
    expect(md).not.toContain('�')
    expect(md.startsWith('# NEX-3')).toBe(true)
  })

  test('a brief within the limit is not cut', async () => {
    const { logger } = captureWarn()
    const md = await buildBrief(tx, input(), VIEWER, { logger, maxBytes: 65_536 })
    expect(md).not.toContain(BRIEF_CUT_NOTE)
    expect(md.endsWith('\n')).toBe(true)
  })

  test('cutToBytes never splits a character', () => {
    expect(cutToBytes('abc', 10)).toBe('abc')
    expect(cutToBytes('abcdef', 3)).toBe('abc')
    // é is 2 bytes, 😀 is 4
    expect(cutToBytes('aé', 2)).toBe('a')
    expect(cutToBytes('aé', 3)).toBe('aé')
    expect(cutToBytes('a😀b', 4)).toBe('a')
    expect(cutToBytes('a😀b', 5)).toBe('a😀')
    expect(cutToBytes('€€', 4)).toBe('€')
    expect(cutToBytes('x', 0)).toBe('')
  })
})
