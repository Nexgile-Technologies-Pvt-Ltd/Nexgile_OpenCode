/**
 * The addresses of Studio (#1635) on the local stack. People send them to each other, keep them in tabs, and go back through them.
 *
 * - The title of the tab names what is open, then the view and the project: each view, an entry, a file, a table, a set, a version, a release,
 *   the key, a try, a chat and the Runtimes. It follows when the person goes on, and when the project gets another name.
 * - A link to a workflow or a step that this version does not have says so, and opens no step of another workflow.
 * - A link that was cut off says that it leads nowhere, beside what the view shows.
 * - A link to a project, or to an agent of it, that only some people see: the page says whom to ask and as whom somebody is signed in, and nothing of the project. Once
 *   they are on its list, Retry opens it.
 */
import type { Page } from '@playwright/test'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { codePath } from './support/code.ts'
import { mapPath } from './support/map.ts'
import { shareModel } from './support/model.ts'
import { example, makeProject, projectPath, workflow } from './support/projects.ts'
import { filesOf, releasesPath } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'
import { tablesPath } from './support/tables.ts'
import { openCases, testsPath } from './support/tests.ts'
import { triesPath, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const NAME = 'Refund a customer', RULE = 'When a refund is allowed'
const VIEWER = 'viewer@acme.test'
const view = (name: string) => en(`studio.project.views.${name}`)
/** The title as a tab shows it: `parts`, and what the shell adds to each page. */
const titled = (page: Page, org: TestOrg, ...parts: string[]) => expect(page).toHaveTitle([...parts, org.name, en('web.shell.productName')].join(' · '))
async function goTo(page: Page, name: string): Promise<void> {
  await page.locator(`[data-project-view="${name}"]`).click()
}
/** A second workflow, so that a link can name one of them. */
const SECOND = workflow('second-look', 'A second look', {
  time_zone: 'Europe/Berlin', case: { key: '${input.invoiceId}', keep: '30d' }, deadline: '60d', triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] },
  steps: [{ id: 'rest', title: 'Wait a day', kind: 'wait', for: '24h' }, { id: 'done', title: 'All done', kind: 'end', result: 'done' }],
})

test('the title of the tab names what is open, the view and the project', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.slow()
  // The project that is deleted at the end
  consoleGuard.allow(/status of 404/)
  const project = await makeProject(page.request, org, NAME, [...example('refund'), SECOND])
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  await titled(page, org, en('web.titles.studio'))
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  await titled(page, org, en('studio.runtimes.title'))

  await test.step('the picture: the workflow, also after another one is chosen', async () => {
    await page.goto(projectPath(org, project))
    await titled(page, org, NAME, view('picture'), NAME)
    await page.getByLabel(en('studio.canvas.workflow'), { exact: true }).selectOption({ label: 'A second look' })
    await titled(page, org, 'A second look', view('picture'), NAME)
  })
  await test.step('each other view with nothing open', async () => {
    for (const name of ['map', 'documents', 'tables', 'try', 'tests', 'releases', 'git', 'versions']) {
      await goTo(page, name)
      await titled(page, org, view(name), NAME)
    }
  })
  await test.step('the code: the file', async () => {
    await page.goto(codePath(org, project, 'models.yaml'))
    await titled(page, org, 'models.yaml', view('code'), NAME)
    await page.goto(codePath(org, project, 'workflows/refund.yaml'))
    await titled(page, org, 'workflows/refund.yaml', view('code'), NAME)
  })
  await test.step('the map: from one entry to the next, without the name of the view in between, and its other pages', async () => {
    await page.goto(mapPath(org, project, { entry: { kind: 'object', id: 'invoice' } }))
    await titled(page, org, 'Invoice', view('map'), NAME)
    await page.evaluate(() => {
      const told: string[] = []
      Object.assign(window, { told })
      new MutationObserver(() => told.push(document.title)).observe(document.querySelector('title')!, { childList: true, characterData: true, subtree: true })
    })
    await page.locator('[data-map-row="rule/refund-allowed"] a').click()
    await titled(page, org, RULE, view('map'), NAME)
    expect(await page.evaluate(() => (window as unknown as { told: string[] }).told)).toEqual([await page.title()])
    await page.locator('[data-open-page="people"]').click()
    await titled(page, org, en('studio.map.people.title'), view('map'), NAME)
    await page.goBack()
    await titled(page, org, RULE, view('map'), NAME)
    await page.locator('[data-open-page="drafts"]').click()
    await titled(page, org, en('studio.map.file.title'), view('map'), NAME)
  })
  await test.step('a table, a set and its pages', async () => {
    await page.goto(tablesPath(org, project, { rule: 'refund-allowed' }))
    await titled(page, org, RULE, view('tables'), NAME)
    const set = await openCases(page.request, org, project)
    await page.goto(testsPath(org, project, { set }))
    await titled(page, org, 'Refunds of 2027', view('tests'), NAME)
    await page.goto(testsPath(org, project, { set, page: 'edit' }))
    await titled(page, org, en('studio.tests.form.changeOf', { title: 'Refunds of 2027' }), view('tests'), NAME)
    await page.goto(testsPath(org, project, { set, page: 'file' }))
    await titled(page, org, en('studio.tests.file.title', { title: 'Refunds of 2027' }), view('tests'), NAME)
  })
  await test.step('two versions, a release and the key', async () => {
    await page.goto(`${projectPath(org, project)}/versions?to=1`)
    await titled(page, org, en('studio.changes.title.whole', { version: 1 }), view('versions'), NAME)
    const { version } = await filesOf(page.request, org, project)
    const { id } = await client.call('studio.releases.ask', { params, body: { version, words: 'For tests.', forTests: true } })
    await page.goto(releasesPath(org, project, { release: id }))
    await titled(page, org, 'refund 1.0.0', view('releases'), NAME)
    await page.goto(releasesPath(org, project, { page: 'key' }))
    await titled(page, org, en('studio.releases.key.title'), view('releases'), NAME)
  })
  await test.step('a chat with the assistant', async () => {
    await shareModel(page.request, org, await scriptedModel(() => ({ text: 'Hello.' })))
    await page.goto(`${projectPath(org, project)}/assistant`)
    await titled(page, org, view('assistant'), NAME)
    await page.locator('[data-assistant-text]').fill('What does this do?')
    await page.locator('[data-assistant-send]').click()
    await titled(page, org, 'What does this do?', view('assistant'), NAME)
  })
  await test.step('a try, with the time that tells two of them apart', async () => {
    await TryRuntime.connect(page.request, org, 'Berlin')
    await page.goto(triesPath(org, project))
    await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
    await page.locator('[data-input-field="letter"]').fill('Broken.')
    await page.locator('[data-try-start] button[type="submit"]').click()
    await expect(page).toHaveURL(/open=/)
    await expect(page).toHaveTitle(new RegExp(`^${en('studio.try.page.title', { title: NAME })}, .*\\d.* · ${view('try')} · ${NAME} · `))
  })
  await test.step('another name of the project, and the project deleted', async () => {
    await page.goto(mapPath(org, project))
    await titled(page, org, view('map'), NAME)
    await client.call('studio.projects.update', { params, body: { title: '退款 🧾 <b>refunds</b>' } })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await titled(page, org, view('map'), '退款 🧾 <b>refunds</b>')
    await client.call('studio.projects.delete', { params })
    await page.reload()
    await titled(page, org, en('studio.project.deleted.title'))
  })
})

test('on the pages outside of a project the title names the entry first: an agent, its code, a ready skill, a group, a unit, a text and a person', async ({ page, org }) => {
  await openStudio(page.request, org, { every: true })
  const project = await makeProject(page.request, org, NAME, example('helpdesk'))
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const { skills } = await client.call('studio.readySkills.list', { params })
  const { group } = await client.call('studio.groups.create', { params, body: { name: 'Payables' } })
  const { unit } = await client.call('studio.units.create', { params, body: { name: 'Nordic', parentId: null } })
  const { text } = await client.call('studio.texts.create', { params, body: { title: 'How we write', description: 'For letters.', body: 'Write politely.' } })
  const { person } = await client.call('studio.access.person', { params: { ...params, userId: org.owner.userId } })
  const studio = studioPaths.home(org.slug)
  for (const [path, name, what] of [
    [`agents/${project.id}/refunds`, 'Refunds', 'studio.registry.page.title'],
    [`projects/${project.id}/program/agent/refunds`, 'Refunds', 'studio.useIt.title'],
    [`skills/ready/${skills[0]!.id}`, skills[0]!.words.en.title, 'studio.skills.ready.title'],
    [`access/groups/${group.id}`, 'Payables', 'studio.access.groups.title'],
    [`units/${unit.id}`, 'Nordic', 'studio.unit.title'],
    [`texts/${text.id}`, 'How we write', 'studio.skills.title'],
    [`access/people/${person.id}`, person.name, 'studio.access.org.title'],
  ] as const) {
    await page.goto(`${studio}/${path}`)
    await titled(page, org, name, en(what))
  }
  // the list itself is no entry
  await page.goto(`${studio}/skills/ready`)
  await titled(page, org, en('studio.skills.ready.title'))
})

test('a link to a workflow or a step that is gone says so, and opens no step of another workflow', async ({ page, org, addMember }) => {
  test.slow()
  const project = await makeProject(page.request, org, NAME, [...example('refund'), SECOND])
  const note = page.locator('[data-link-not-there]')
  const details = page.locator('[data-step-details]')
  const choice = page.getByLabel(en('studio.canvas.workflow'), { exact: true })
  await addMember(org, VIEWER, 'viewer')
  for (const who of [org.owner.email, VIEWER]) {
    await test.step(who === VIEWER ? 'somebody who only reads' : 'somebody who may change it', async () => {
      await signInAs(page, who, projectPath(org, project, { workflow: 'refund', step: 'decide' }), { fresh: true })
      await expect(page.locator('[data-step-details="decide"]')).toBeVisible()
      await expect(note).toHaveCount(0)

      // The workflow that is shown instead has a step of this name too
      await page.goto(projectPath(org, project, { workflow: 'old-refund', step: 'decide' }))
      await expect(note).toHaveText(en('studio.canvas.link.noWorkflow', { workflow: 'old-refund', title: NAME }))
      await expect(choice).toHaveValue('refund')
      await expect(details).toHaveCount(0)

      await page.goto(projectPath(org, project, { workflow: 'second-look', step: 'decide' }))
      await expect(note).toHaveText(en('studio.canvas.link.noStep', { step: 'decide', title: 'A second look' }))
      await expect(details).toHaveCount(0)
      // It is said of the link, and gone when the person goes on
      await choice.selectOption({ label: NAME })
      await expect(page).toHaveURL(/workflow=refund/)
      await expect(note).toHaveCount(0)
    })
  }

  await test.step('names of somebody else are text, on a phone too', async () => {
    await page.setViewportSize({ width: 320, height: 720 })
    const name = '<img src=x onerror=alert(1)>-مرحبا-👋-a-very-long-name-that-does-not-fit-into-one-line'
    await page.goto(projectPath(org, project, { workflow: name }))
    await expect(note).toHaveText(en('studio.canvas.link.noWorkflow', { workflow: name, title: NAME }))
    await expectNoSidewaysScroll(page, 'a link with a long name')
  })
})

test('a link that was cut off says that it leads nowhere, beside what the view shows', async ({ page, org, addMember }) => {
  test.slow()
  const project = await makeProject(page.request, org, NAME, example('refund'))
  const set = await openCases(page.request, org, project)
  const note = page.locator('[data-link-broken]')
  const cut = set.slice(0, -3)
  const of = (place: string) => `${projectPath(org, project)}/${place}`
  for (const [place, shown] of [
    ['map?entry=rule', '[data-map-row="object/invoice"]'],
    [`releases?release=${cut}`, '[data-open-key]'],
    [`tests?set=${cut}`, `main a[href*="set=${set}"]`],
    [`try?open=${cut}`, '[data-studio-project]'],
    [`assistant?chat=${cut}`, '[data-studio-assistant]'],
    ['versions?from=x&to=1', '[data-version-list]'],
  ] as const) {
    await test.step(place.split('=')[0]!, async () => {
      await page.goto(of(place))
      await expect(note).toHaveText(en('studio.project.brokenLink'))
      await expect(page.locator(shown).first()).toBeVisible()
      // The view itself is what is open
      await titled(page, org, view(place.split('?')[0]!), NAME)
    })
  }
  await page.goto(testsPath(org, project, { set: cut }))
  await expect(note).toBeVisible()
  await page.locator(`main a[href*="set=${set}"]`).click()
  await expect(page.locator('[data-tests-view="set"]')).toBeVisible()
  await expect(note).toHaveCount(0)

  // A page for others says so, and is not empty
  await addMember(org, VIEWER, 'viewer')
  for (const other of ['edit', 'file']) {
    await signInAs(page, VIEWER, testsPath(org, project, { set, page: other }))
    await expect(page.getByText(en('studio.errors.notAllowed'))).toBeVisible()
  }
})

test('a link to a project that only some people see says whom to ask and as whom somebody is signed in, and Retry opens it once they are on its list', async ({ page, org, addMember, consoleGuard }) => {
  // what is not theirs is not there
  consoleGuard.allow(/status of 404/)
  for (const group of ['org', 'lib'] as const) await setGaps(page.request, org, group, true)
  const client = platformClient(page.request)
  const project = await makeProject(page.request, org, NAME, example('refund'))
  const params = { orgId: org.id, projectId: project.id }
  await client.call('studio.access.open', { params, body: { access: 'people', was: 'everyone' } })
  const viewer = await addMember(org, VIEWER, 'viewer')
  const main = page.locator('main')
  for (const [address, heading] of [[`/o/${org.slug}/studio/agents/${project.id}/letter-reader`, en('studio.registry.page.title')], [testsPath(org, project), en('studio.project.notOpen')]] as const) {
    await signInAs(page, VIEWER, address, { fresh: true })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading)
    await expect(main).toContainText(en('web.shell.notFound.description'))
    await expect(page.locator('[data-other-account]')).toContainText(en('web.invite.signedInAs', { email: VIEWER }))
    await expect(page.getByRole('button', { name: en('web.invite.useAnotherAccount') })).toBeVisible()
    await expect(page.locator('body')).not.toContainText(NAME)
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await expectNoSidewaysScroll(page, 'a project that is not theirs')

  // the colleague puts them on the list
  const colleague = await signedInRequestContext(org.owner.email)
  await platformClient(colleague.request).call('studio.access.add', { params, body: { kind: 'person', id: viewer, may: 'look' } })
  await page.getByRole('button', { name: en('common.retry') }).click()
  await expect(page.locator('[data-tests-view]')).toBeVisible()
  await expect(page.locator('[data-other-account]')).toHaveCount(0)
  for (const group of ['org', 'lib'] as const) await setGaps(colleague.request, org, group, false)
  await colleague.request.dispose()
})
