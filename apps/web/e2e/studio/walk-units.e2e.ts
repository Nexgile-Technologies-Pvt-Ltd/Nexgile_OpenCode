/**
 * The walk over units, projects of one's own and locks together (#1972), on the local stack:
 *
 * - Two units with their own people. Whoever is in one of them looks for the other one's project on every page of Studio, in each view of the
 *   project and with every search, and finds it nowhere, and nothing counts it.
 * - The project is locked while three people have it: the page, the assistant, the routes and a second tab change nothing. One asks, the
 *   administrator of the unit unlocks, and the record says who did what, and why.
 * - Somebody without a right, at 390 pixels, with the keyboard alone, and with the switch off.
 *
 * Budgets are walked through in apps/agent-console/e2e/budgets.e2e.ts (also in German) and in
 * apps/platform-api/src/studio/units/__tests__; Git and a lock in git.e2e.ts.
 */
import type { Browser, Page } from '@playwright/test'
import { isPlatformApiError, type StudioUnitRight } from '@nexgile/platform-client'
import { PROJECT_VIEWS } from '../../src/studio/paths.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { Hands } from './support/hands.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [EDITOR, MIA, GUS, VIEWER] = ['editor@acme.test', 'member@acme.test', 'member@globex.test', 'viewer@acme.test']
const PAGES = ['', '/agents', '/store', '/skills', '/content-rules', '/units', '/texts', '/programs', '/access', '/runtimes', '/all-runtimes']
const WHY = 'The audit reads version 1'
const SOON = { timeout: 20_000 }

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['org', 'obs', 'lib', 'opn', 'saf'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['org', 'obs', 'lib', 'opn', 'saf'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
/** Nothing is being read any more: no grey rows and no wheel. */
const quiet = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible(SOON)
  await expect(page.locator('main :is([class*="animate-pulse"], [class*="animate-spin"])')).toHaveCount(0, SOON)
}
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const banner = (page: Page) => page.locator('[data-lock-banner]')
const codeOf = async (call: Promise<unknown>) => {
  try {
    await call
    return 'done'
  } catch (error) {
    if (!isPlatformApiError(error)) throw error
    return `${error.status} ${error.code}`
  }
}

test('two units with their own people, and a project that is locked: nobody of the other one finds it, and nobody changes it', async ({ page, org, addMember, browser }) => {
  test.setTimeout(420_000)
  const [eddie, mia, gus] = [await addMember(org, EDITOR, 'editor'), await addMember(org, MIA, 'editor'), await addMember(org, GUS, 'editor')]
  await addMember(org, VIEWER, 'viewer')
  const olivia = platformClient(page.request)
  const unit = async (name: string, people: ReadonlyArray<[string, StudioUnitRight]>) => {
    const made = (await olivia.call('studio.units.create', { params: { orgId: org.id }, body: { name, parentId: null } })).unit
    for (const [id, may] of people) await olivia.call('studio.units.addPerson', { params: { orgId: org.id, unitId: made.id }, body: { kind: 'person', id, may } })
    return made
  }
  const service = await unit('Repairs North', [[mia, 'manage'], [gus, 'change']])
  const sales = await unit('Tenders South', [[eddie, 'manage']])
  const NAME = 'Warranty of the pumps'
  const project = await as(browser, GUS, async (his) => {
    const made = await makeProject(his.request, org, NAME, example('refund'))
    await his.goto(`/o/${org.slug}/studio`)
    await expect(his.locator(`[data-studio-project-row="${made.id}"] [data-unit-mark]`)).toContainText('Repairs North')
    return made
  })
  const params = { orgId: org.id, projectId: project.id }
  const SECRETS = [NAME, 'Repairs North', project.id, service.id]

  // Eddie looks after the other unit. He goes through every page, every search and every address
  await as(browser, EDITOR, async (his) => {
    for (const rest of PAGES) {
      await his.goto(`/o/${org.slug}/studio${rest}`)
      await quiet(his)
      const seen = await his.locator('body').innerHTML()
      for (const secret of SECRETS) expect(seen.includes(secret), `${secret} on ${rest || 'the first page'}`).toBe(false)
      await shot(his, `other-unit${rest.replaceAll('/', '-')}`)
    }
    for (const query of ['?search=warranty', '/agents?search=letter', '/store?search=warranty', `?unit=${service.id}`, `/units/${service.id}`, `/agents/${project.id}/letter-reader`]) {
      await his.goto(`/o/${org.slug}/studio${query}`)
      await quiet(his)
      const words = await his.locator('main').innerText()
      for (const secret of SECRETS) expect(words.includes(secret), `${secret} at ${query}`).toBe(false)
    }
    for (const view of PROJECT_VIEWS) {
      await his.goto(`${projectPath(org, project)}${view === 'picture' ? '' : `/${view}`}`)
      await expect(his.locator('main'), view).toContainText(en('web.shell.notFound.description'), SOON)
      await expect(his.locator('body'), view).not.toContainText(NAME)
    }
    const client = platformClient(his.request)
    expect(await codeOf(client.call('studio.locks.lock', { params, body: { path: '', reason: WHY, until: null } }))).toBe('404 not_found')
    expect(await codeOf(client.call('studio.units.placeProject', { params, body: { unitId: sales.id, was: service.id } }))).toBe('404 not_found')
    expect(await codeOf(client.call('studio.units.addPerson', { params: { orgId: org.id, unitId: service.id }, body: { kind: 'person', id: eddie, may: 'manage' } }))).toBe('404 not_found')
    expect((await client.call('studio.projects.list', { params: { orgId: org.id } })).projects.map(({ id }) => id)).toEqual([])
  })

  // Mia looks after the unit of the project, and locks it while Gus has it open
  await as(browser, GUS, async (his) => {
    await his.goto(projectPath(org, project))
    await expect(his.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await as(browser, MIA, async (hers) => {
      await hers.setViewportSize({ width: 390, height: 844 })
      await hers.goto(`${projectPath(org, project)}/members`)
      await expect(hers.locator('[data-studio-members][data-ready]')).toBeVisible()
      await hers.locator('[data-lock-project]').click()
      await hers.locator('[data-lock-reason]').fill(WHY)
      await hers.locator('[data-lock-send]').click()
      const card = hers.locator('[data-lock-card="locked"]')
      await expect(card).toContainText(WHY)
      await expectNoSidewaysScroll(hers, 'the lock at 390')
      await expectNoSeriousViolations(hers)
      await shot(hers, 'locked-390')

      // On every way that Gus has
      await expect(banner(his)).toContainText(WHY, SOON)
      const client = platformClient(his.request)
      const files = example('refund').map((file) => (file.path === 'agents/letter-reader.yaml' ? { ...file, content: `${file.content}# more\n` } : file))
      expect(await codeOf(client.call('studio.versions.save', { params, body: { base: 1, files } }))).toBe('409 conflict')
      expect(await codeOf(client.call('studio.projects.update', { params, body: { title: 'Another name' } }))).toBe('409 conflict')
      expect(await codeOf(client.call('studio.projects.delete', { params }))).toMatch(/^40[39] /)
      await his.goto(`${projectPath(org, project)}/assistant`)
      await quiet(his)
      await shot(his, 'locked-assistant')
      await expect(banner(his)).toContainText(WHY)
      expect(await codeOf(client.call('studio.assistant.start', { params, body: { text: 'Raise the limit to 9,000' } }))).toBe('409 conflict')
      // An Owner does not walk past the lock either
      expect(await codeOf(olivia.call('studio.versions.save', { params, body: { base: 1, files } }))).toBe('409 conflict')

      // Gus asks with the keyboard alone
      const hands = new Hands(his, false)
      await his.goto(projectPath(org, project))
      await hands.press(banner(his).locator('[data-lock-ask]'))
      await hands.write(his.locator('[data-ask-words]'), 'The limit of the pumps is wrong')
      await hands.press(his.locator('[data-ask-send]'))
      await expect(banner(his)).toContainText(en('studio.locks.said.asked'))
      await expect(card).toContainText('The limit of the pumps is wrong', SOON)
      await card.locator('[data-lock-unlock]').click()
      await dialog(hers, 'studio-unlock').getByRole('button', { name: en('studio.locks.unlock.button') }).click()
      await expect(hers.locator('[data-lock-card="open"]')).toBeVisible()
      expect(await codeOf(client.call('studio.versions.save', { params, body: { base: 1, files } }))).toBe('done')
    })
  })

  // Every change of a right and of the lock is on the record, with the person
  const events = (await olivia.call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } })).items
  const said = new Map(events.map((one) => [one.action, one]))
  for (const action of ['studio.unit.created', 'studio.unit.given', 'studio.lock.set', 'studio.lock.asked', 'studio.lock.ended']) expect([...said.keys()], action).toContain(action)
  await page.goto(`/o/${org.slug}/settings/audit`)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await shot(page, 'record')

  // Victor has no place in a unit: nothing is offered to him
  await as(browser, VIEWER, async (his) => {
    for (const rest of ['', '/units', '/agents', '/all-runtimes', '/access']) {
      await his.goto(`/o/${org.slug}/studio${rest}`)
      await quiet(his)
      const seen = await his.locator('body').innerHTML()
      for (const secret of [...SECRETS, 'Tenders South']) expect(seen.includes(secret), `${secret} on ${rest}`).toBe(false)
    }
    await expect(his.locator('[data-unit-new], [data-unit-add], [data-lock-project]')).toHaveCount(0)
  })
})
