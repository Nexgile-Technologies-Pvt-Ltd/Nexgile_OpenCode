/**
 * #2503: what goes for good is looked at once more before it goes. Olivia has the dialog open; Adam puts something in through the API; she
 * presses. Nothing is deleted: the dialog says what is other now, and only her next press deletes it. Every kind of thing that several
 * people fill and that nobody can bring back has its turn here, each on its own page:
 *
 * - the work of a project: a set of questions, a work item, a run of tests, a change request, a list of demands (also the organisation's),
 *   a drawing, a set of test data, a test set of an AI feature, a program without its code and one of its screens;
 * - its plans: parity, a merge of two products, a switch-over and a step of it, a place, an upgrade of a platform;
 * - a release and a week of a programme, and the organisation's rules for designs.
 *
 * What nobody touched goes with one press, and what somebody else deleted meanwhile is gone without a word. What counts as put in is
 * tested in `src/specs/__tests__/inside.test.tsx`; an uploaded code, an imported database and a comparison with old specs need a run of a
 * program first, and have the same dialog.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { TestDataPlan } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { slidesPage } from './support/drawings.ts'
import { uploadFile } from './support/meeting.ts'
import { tool } from './support/own-bar.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { ADAM, both, dialog } from './support/two-people.ts'

const key = () => ({ idempotencyKey: randomUUID() })
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

interface Thing {
  name: string
  url: string
  /** What opens the dialog, once the page is there. */
  opens(page: Page): Promise<Locator>
  /** Adam, while the dialog is open. */
  change(): Promise<unknown>
  /** The parts of which there are more or fewer now, and the lines that say it; none: only that something is other. */
  parts: string
  lines?: readonly string[]
  /** Answers while the thing is there. */
  read(): Promise<unknown>
}
const byTool = (marker: string) => (page: Page) => tool(page, marker)
const byButton = (marker: string) => async (page: Page) => page.locator(marker).filter({ visible: true }).first()
/** An entry of the menu in the page's bar. */
const byEntry = (name: string) => async (page: Page) => {
  await page.getByRole('button', { name: en('specs.pageBar.more') }).click({ timeout: 15_000 })
  return page.getByRole('menuitem', { name })
}
const gone = { status: 404 }

const notDeleted = (page: Page) => dialog(page).getByRole('alert').filter({ hasText: en('specs.meanwhile.notDeleted') })
const other = (page: Page) => dialog(page).locator('[data-other-inside]')
const line = (part: string, now: number, before: number) => en('specs.meanwhile.insideNow', { what: en(`specs.meanwhile.part.${part}`), now, before })
/** The button that deletes is the last one of the dialog. */
const sure = (page: Page) => dialog(page).getByRole('button').last()

/** A page that hears of a change reads again what may be gone by then: the browser notes the 404. */
const readsWhatIsGone = (team: SpecsTeam) => team.owner.consoleGuard.allow('the server responded with a status of 404')

async function toldFirst(page: Page, team: SpecsTeam, thing: Thing): Promise<void> {
  await test.step(thing.name, async () => {
    let opens!: Locator
    await openShown(page, team, thing.url, page.locator('main h1, [data-names-page]').first())
    opens = await thing.opens(page)
    await opens.click({ timeout: 15_000 })
    await expect(sure(page)).toBeVisible()
    await thing.change()
    await sure(page).click()
    await expect(notDeleted(page)).toBeVisible()
    await expect(other(page)).toHaveAttribute('data-other-inside', thing.parts)
    for (const words of thing.lines ?? [en('specs.meanwhile.inside')]) await expect(other(page)).toContainText(words)
    await thing.read()
    await expectNoSeriousViolations(page, { include: 'dialog[open]' })
    await sure(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(thing.read()).rejects.toMatchObject(gone)
  })
}

test('the work of a project: what Adam puts in while Olivia is asked is told before it goes', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const { orgId } = at
  readsWhatIsGone(team)
  const question = (text: string) => ({ kind: 'text' as const, text })

  const set = await adam.call('specs.questionSets.create', { params: at, body: { title: 'Orders', questions: [question('How long is an order kept?')], people: [] } })
  const theSet = { ...at, setId: set.id }
  await toldFirst(page, team, {
    name: 'a set of questions that is not sent',
    url: `${base}/question-sets/${set.id}`,
    opens: byButton('[data-set-delete]'),
    change: () => adam.call('specs.questionSets.save', { params: theSet, body: { title: 'Orders', questions: [question('How long is an order kept?'), question('Who may delete one?')], people: [], updatedAt: set.updatedAt } }),
    parts: 'questions',
    lines: [line('questions', 2, 1)],
    read: () => adam.call('specs.questionSets.get', { params: theSet }),
  })

  const item = await adam.call('specs.workItems.create', { params: at, body: { title: 'Show the address' } })
  const theItem = { orgId, key: item.key }
  await toldFirst(page, team, {
    name: 'a work item that somebody comments',
    url: `${base}/items/${item.key}`,
    opens: byTool('[data-item-delete]'),
    change: () => adam.call('specs.workItems.comment', { params: theItem, body: { body: 'The customer waits for this one.' } }),
    parts: 'comments',
    lines: [line('comments', 1, 0)],
    read: () => adam.call('specs.workItems.get', { params: theItem }),
  })

  const { testCase } = await adam.call('specs.testCases.create', { params: at, body: { title: 'A basket is kept', status: 'active', steps: [{ action: 'Close the page', expected: 'The basket is there again' }] } })
  const made = await adam.call('specs.testRuns.create', { params: at, body: { name: 'Before the release', caseIds: [testCase.id] } })
  const theRun = { orgId, runId: made.run.id }
  await adam.call('specs.testRuns.start', { params: theRun })
  const [execution] = (await adam.call('specs.testRuns.executions', { params: theRun, query: { limit: 10, groupBy: 'none' } })).items
  await toldFirst(page, team, {
    name: 'a run of tests that gets a result',
    url: `${base}/tests/runs/${made.run.id}`,
    opens: byTool('[data-run-action="delete"]'),
    change: () => adam.call('specs.testExecutions.update', { params: { orgId, executionId: execution!.id }, body: { version: execution!.version, result: 'pass' } }),
    parts: 'results',
    lines: [line('results', 1, 0)],
    read: () => adam.call('specs.testRuns.get', { params: theRun }),
  })

  const { request } = await adam.call('specs.changeRequests.create', { params: at, body: { title: 'Search in one second' } }, key())
  const theRequest = { ...at, number: request.number }
  await toldFirst(page, team, {
    name: 'a change request whose reason somebody writes',
    url: `${base}/changes/${request.number}`,
    opens: byTool('[data-change-action="delete"]'),
    change: () => adam.call('specs.changeRequests.update', { params: theRequest, body: { version: request.version, why: 'Customers leave after three.' } }),
    parts: '',
    read: () => adam.call('specs.changeRequests.get', { params: theRequest }),
  })

  const contract = await uploadFile({ team, params: at }, 'contract.md', Buffer.from('# Contract\n\n4.2 The basket keeps the goods for 30 days.\n'), 'text/markdown')
  const list = await adam.call('specs.demandLists.create', { params: at, body: { name: 'Contract', kind: 'contract', fileIds: [contract] } }, key())
  const theList = { ...at, listId: list.id }
  const demand = await adam.call('specs.demands.create', { params: theList, body: { text: 'The basket keeps the goods for 30 days.', number: '4.2', title: null, kind: 'must', sectionId: null } }, key())
  await toldFirst(page, team, {
    name: 'a list of demands that somebody answers',
    url: `${base}/demands?list=${list.id}`,
    opens: byTool('[data-demand-list-delete]'),
    change: () => adam.call('specs.demands.update', { params: { ...theList, demandId: demand.id }, body: { revision: demand.revision, state: 'refused', reason: 'Nobody pays for it.' } }),
    parts: 'answers',
    lines: [line('answers', 1, 0)],
    read: () => adam.call('specs.demandLists.get', { params: theList }),
  })

  const drawing = await adam.call('specs.drawings.create', { params: at, body: { kind: 'slides', title: 'The basket', html: slidesPage(1) } }, key())
  const theDrawing = { orgId, drawingId: drawing.id }
  await toldFirst(page, team, {
    name: 'a drawing that somebody says something about',
    url: `${base}/knowledge/drawings/${drawing.id}`,
    opens: byEntry(en('specs.drawings.delete.open')),
    change: () => adam.call('specs.drawings.comment', { params: theDrawing, body: { version: 1, body: 'The price is too small.' } }, key()),
    parts: 'comments',
    lines: [line('comments', 1, 0)],
    read: () => adam.call('specs.drawings.get', { params: theDrawing }),
  })

  const cases = (n: number) => ({ rawBody: { contentType: 'text/csv', bytes: Buffer.from(['group,input,expected,rules', ...Array.from({ length: n }, (_, i) => `Delivery,Question ${i + 1}?,Answer ${i + 1},`)].join('\n')) } })
  const { setId } = await adam.call('specs.aiTestSets.import', { params: at, query: { name: 'Questions of customers' } }, cases(3))
  const theCases = { ...at, setId: setId! }
  await toldFirst(page, team, {
    name: 'a test set of an AI feature that gets cases',
    url: `${base}/tests/ai/${setId}`,
    opens: byButton('[data-ai-delete]'),
    change: () => adam.call('specs.aiTestSets.import', { params: at, query: { set: setId! } }, cases(5)),
    parts: 'cases',
    lines: [line('cases', 5, 3)],
    read: () => adam.call('specs.aiTestSets.get', { params: theCases }),
  })

  const plan: TestDataPlan = { day: '2026-12-28', tables: [{ name: 'Policies', columns: [{ name: 'policy', type: 'id', shape: 'P-000' }] }], rules: [] }
  const data = (await adam.call('specs.testData.create', { params: at, body: { way: 'made_up', name: 'Old policies', plan, seed: '20261227' } })).set
  const theData = { orgId, setId: data.id }
  const dataNow = async () => (await adam.call('specs.testData.get', { params: theData }))
  await expect.poll(async () => (await dataNow()).rows, { timeout: 60_000 }).toBeGreaterThan(0)
  await toldFirst(page, team, {
    name: 'a set of test data that somebody names anew',
    url: `${base}/tests/data/${data.id}`,
    opens: byEntry(en('specs.tests.data.delete.button')),
    change: async () => adam.call('specs.testData.update', { params: theData, body: { version: (await dataNow()).version, name: 'Policies for the demo' } }),
    parts: '',
    read: dataNow,
  })

  const program = await adam.call('specs.lostPrograms.create', { params: at, body: { name: 'Invoices', testAddress: null, isTest: false } })
  const theProgram = { ...at, programId: program.id }
  const screen = { name: 'New invoice', place: null, fields: [], buttons: [], messages: [] }
  const { screenId } = await adam.call('specs.lostPrograms.addScreen', { params: theProgram, body: screen })
  const screens = async () => (await adam.call('specs.lostPrograms.get', { params: theProgram })).screens
  await toldFirst(page, team, {
    name: 'a screen of a program without its code',
    url: `${base}/lost-programs/${program.id}`,
    opens: byButton('[data-lost-delete-screen]'),
    change: async () => adam.call('specs.lostPrograms.updateScreen', { params: { ...theProgram, screenId: screenId! }, body: { ...screen, version: (await screens())[0]!.version, place: 'Menu > Invoices' } }),
    parts: '',
    read: async () => (await screens()).length > 0 || Promise.reject(Object.assign(new Error('no screen'), gone)),
  })
  await toldFirst(page, team, {
    name: 'a program without its code that gets a screen and a question',
    url: `${base}/lost-programs/${program.id}`,
    opens: byButton('[data-lost-delete-program]'),
    change: async () => {
      await adam.call('specs.lostPrograms.addScreen', { params: theProgram, body: screen })
      await adam.call('specs.lostPrograms.addNote', { params: theProgram, body: { kind: 'question', text: 'Who still uses it?' } })
    },
    parts: 'screens notes',
    lines: [line('screens', 1, 0), line('notes', 1, 0)],
    read: () => adam.call('specs.lostPrograms.get', { params: theProgram }),
  })
})

test('what nobody touched goes with one press, and what somebody else deleted meanwhile is gone', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  readsWhatIsGone(team)
  // her page hears nothing of what Adam does: it would go by itself
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 0
      close() {}
    } as unknown as typeof EventSource
  })
  for (const byAdam of [false, true]) {
    const item = await adam.call('specs.workItems.create', { params: at, body: { title: 'Show the address' } })
    const params = { orgId: at.orgId, key: item.key }
    await openShown(page, team, `${base}/items/${item.key}`, page.locator('main h1, [data-names-page]').first())
    await (await tool(page, '[data-item-delete]')).click()
    if (byAdam) await adam.call('specs.workItems.delete', { params })
    await sure(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page).not.toHaveURL(new RegExp(`${item.key}$`))
    await expect(adam.call('specs.workItems.get', { params })).rejects.toMatchObject(gone)
  }
})

test('the plans of a project', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const { orgId } = at
  readsWhatIsGone(team)
  const old = await createProject(team, { name: 'Old shop', key: 'OLD' })
  const feature = async (projectId: string, title: string) => (await adam.call('specs.projectDocs.create', { params: { orgId, projectId }, body: { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title } })).id
  const basket = await feature(at.projectId, 'Basket')
  await feature(old.id, 'Orders')
  await feature(old.id, 'Vouchers')

  const parity = { ...at, planId: (await adam.call('specs.parity.create', { params: at, body: { name: 'Old to new', old: { projectId: old.id } } })).id }
  await toldFirst(page, team, {
    name: 'a parity plan in which somebody decides',
    url: `${base}/parity?plan=${parity.planId}`,
    opens: byTool('[data-parity-delete]'),
    change: async () => {
      const [first] = (await adam.call('specs.parity.items', { params: parity, query: { level: 'feature' } })).items
      await adam.call('specs.parity.decide', { params: parity, body: { items: [{ id: first!.id, version: first!.version }], decision: 'dropped', reason: 'Nobody uses it.' } })
    },
    parts: 'decisions',
    lines: [line('decisions', 1, 0)],
    read: () => adam.call('specs.parity.get', { params: parity }),
  })

  const second = await createProject(team, { name: 'Till', key: 'TILL' })
  await feature(second.id, 'Orders')
  const merge = { ...at, mergeId: (await adam.call('specs.productMerges.create', { params: at, body: { name: 'One shop', sides: [{ projectId: old.id }, { projectId: second.id }] } })).id }
  await toldFirst(page, team, {
    name: 'a merge of two products in which somebody chooses',
    url: `${base}/merge?merge=${merge.mergeId}`,
    opens: byButton('[data-merge-delete]'),
    change: async () => {
      const [first] = (await adam.call('specs.productMerges.rows', { params: merge, query: { limit: 10 } })).items
      await adam.call('specs.productMerges.choose', { params: merge, body: { rows: [{ id: first!.id, version: first!.version }], choice: 'drop', reason: 'Nobody uses it.' } })
    },
    parts: 'decisions',
    read: () => adam.call('specs.productMerges.get', { params: merge }),
    lines: [line('decisions', 1, 0)],
  })

  const night = { ...at, planId: (await adam.call('specs.cutover.create', { params: at, body: { name: 'The night', timeZone: 'Europe/Berlin', startsAt: `${day(120)}T22:00`, endsAt: `${day(121)}T06:00` } })).id }
  const step = (name: string, kind: 'work' = 'work') => adam.call('specs.cutover.addStep', { params: night, body: { kind, name, minutes: 10, waitsFor: [] } })
  const [first] = (await step('Close the shop')).steps
  const plan = () => adam.call('specs.cutover.get', { params: night })
  await toldFirst(page, team, {
    name: 'a step of a switch-over that somebody changes',
    url: `${base}/switch-over?plan=${night.planId}`,
    opens: byButton('[data-cutover-delete-step]'),
    change: () => adam.call('specs.cutover.updateStep', { params: { ...night, stepId: first!.id }, body: { version: first!.version, kind: 'work', name: 'Close the shop and the till', minutes: 20, waitsFor: [] } }),
    parts: '',
    read: async () => (await plan()).steps.length > 0 || Promise.reject(Object.assign(new Error('no step'), gone)),
  })
  await toldFirst(page, team, {
    name: 'a switch-over that gets two steps',
    url: `${base}/switch-over?plan=${night.planId}`,
    opens: byTool('[data-cutover-delete]'),
    change: async () => {
      await step('Copy the baskets')
      await step('Open the shop')
    },
    parts: 'steps',
    lines: [line('steps', 2, 0)],
    read: plan,
  })

  const { places } = await adam.call('specs.places.add', { params: at, body: { names: ['France', 'Spain'], word: 'countries' } })
  await toldFirst(page, team, {
    name: 'a place where a feature goes live',
    url: `${base}/places?view=places`,
    opens: byButton('[data-places-delete]'),
    change: () => adam.call('specs.places.set', { params: at, body: { features: [basket], places: [places[0]!.id], state: 'live', since: day(-3) } }),
    parts: 'states',
    lines: [line('states', 1, 0)],
    read: async () => (await adam.call('specs.places.get', { params: at })).places.some((p) => p.id === places[0]!.id) || Promise.reject(Object.assign(new Error('no place'), gone)),
  })

  const notes = async (name: string) => uploadFile({ team, params: at }, `${name} notes.md`, Buffer.from(`# ${name}\n\nThe old pages go.\n`), 'text/markdown')
  const [winter, later] = [await notes('Winter'), await notes('Later')]
  const upgrade = { ...at, upgradeId: (await adam.call('specs.platform.upgrades.create', { params: at, body: { platform: 'salesforce', name: "Winter '27", plannedOn: null, fileIds: [winter] } })).id }
  await toldFirst(page, team, {
    name: 'an upgrade of a platform that gets more notes',
    url: `${base}/upgrades/${upgrade.upgradeId}`,
    opens: byTool('[data-upgrade-delete]'),
    change: () => adam.call('specs.platform.upgrades.update', { params: upgrade, body: { fileIds: [winter, later] } }),
    parts: 'files',
    lines: [line('files', 2, 1)],
    read: () => adam.call('specs.platform.upgrades.get', { params: upgrade }),
  })
})

test('what belongs to a programme and to the organisation', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at } = await both(team)
  const { orgId } = at
  readsWhatIsGone(team)
  const programme = await adam.call('specs.programmes.create', { params: { orgId }, body: { name: 'Tax 2027', key: 'TAX', visibility: 'organisation' } }, key())
  const inProgramme = { orgId, programmeId: programme.id }
  const home = specsPaths.project(team.orgSlug, 'TAX')
  await adam.call('specs.programmes.addProject', { params: inProgramme, body: { projectId: at.projectId } })
  const release = await adam.call('specs.programmeReleases.create', { params: inProgramme, body: { name: 'June' } })
  const theRelease = { ...inProgramme, releaseId: release.id }
  const ours = (await adam.call('specs.releases.create', { params: at, body: { name: 'Shop 4', kind: 'release' } }, key())).release
  await toldFirst(page, team, {
    name: 'a release of a programme for which a project names its own',
    url: `${home}/programme/releases/${release.id}`,
    opens: byButton('[data-programme-release-delete]'),
    change: () => adam.call('specs.programmeReleases.name', { params: { orgId, projectId: at.projectId, releaseId: release.id }, body: { projectReleaseId: ours.id, readyVersion: null } }),
    parts: 'projects',
    lines: [line('projects', 1, 0)],
    read: () => adam.call('specs.programmeReleases.get', { params: theRelease }),
  })
  const week = await adam.call('specs.programmeWeeks.write', { params: inProgramme })
  const theWeek = { ...inProgramme, weekId: week.id }
  await toldFirst(page, team, {
    name: 'a week of a programme that somebody writes anew',
    url: `${home}/programme/weeks/${week.id}`,
    opens: byButton('[data-week-delete]'),
    change: () => adam.call('specs.programmeWeeks.edit', { params: theWeek, body: { version: week.version, markdown: 'The shop moves on day 3.' } }),
    parts: '',
    read: () => adam.call('specs.programmeWeeks.get', { params: theWeek }),
  })

  const shared = await adam.call('specs.controlLists.create', { params: { orgId }, body: { name: 'Privacy law', kind: 'regulation', fileIds: [] } }, key())
  await toldFirst(page, team, {
    name: "a list of the organisation's controls that gets one",
    url: `/o/${team.orgSlug}/specs/regulations?list=${shared.id}`,
    opens: byButton('[data-demand-list-delete]'),
    change: () => adam.call('specs.demands.create', { params: { orgId, projectId: shared.projectId, listId: shared.id }, body: { text: 'Personal data is deleted after use.', number: '5', title: null, kind: 'must', sectionId: null } }, key()),
    parts: 'demands',
    lines: [line('demands', 1, 0)],
    read: async () => (await adam.call('specs.controlLists.list', { params: { orgId } })).items.some((l) => l.list.id === shared.id) || Promise.reject(Object.assign(new Error('no list'), gone)),
  })

  const note = (await adam.call('specs.knowledge.org.createNote', { params: { orgId }, body: { name: 'Design rules.md', markdown: '# Design rules\n\n1. Every service MUST say who owns it.\n2. Data SHOULD stay in one region.\n' } })).file.id
  await expect.poll(async () => (await adam.call('specs.knowledge.get', { params: { orgId, fileId: note } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
  await adam.call('specs.standards.add', { params: { orgId }, body: { fileId: note } })
  const rules = async () => (await adam.call('specs.standards.get', { params: { orgId } })).files.find((f) => f.fileId === note) ?? Promise.reject(Object.assign(new Error('no rules'), gone))
  await expect.poll(async () => (await rules()).rules.length, { timeout: 90_000 }).toBe(2)
  await toldFirst(page, team, {
    name: "the organisation's rules for designs, one of which somebody makes stricter",
    url: `/o/${team.orgSlug}/specs/standards`,
    opens: byButton('[data-standards-remove]'),
    change: async () => adam.call('specs.standards.updateRule', { params: { orgId, ruleId: (await rules()).rules[1]!.id }, body: { level: 'must' } }),
    parts: '',
    read: rules,
  })
})
