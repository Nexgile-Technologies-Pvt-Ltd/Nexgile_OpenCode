/**
 * A new colleague comes to a project that has run for a while (QAL, #1865), on the local stack.
 *
 * - They have the link of a page already and read "Page not found". The Owner gives them a role: the page opens by itself, the list of projects
 *   has the project, and the notice says who gave it, all without a reload.
 * - The home says where to begin: what the project is about, what changed last, how many work items nobody has (as many as their list then
 *   shows) and who runs it. Each line leads there. What was opened leaves the list, and after three things it is gone.
 * - Get started, the six steps to the project's first change, is not in their menu; Help opens it. Whoever was there from the start has it.
 * - A Viewer is offered no work; somebody with a part of the project and a guest read nothing of the rest.
 * - The agent gets the question into its box, and nothing is sent. From 320 to 1440 pixels, light and dark, by keyboard.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocuments } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const soon = { timeout: 15_000 }

const b = (key: string, values?: Record<string, string | number>) => en(`specs.project.begin.${key}`, values)
const box = (page: Page) => page.locator('[data-home-continue]')
const begins = (page: Page) => page.locator('[data-home-where-to-begin]')
const lines = (page: Page) => begins(page).locator('[data-home-begin]')
const names = (page: Page) => lines(page).evaluateAll((all) => all.map((li) => li.querySelector('a, span')!.textContent))
const entry = (page: Page) => page.locator('nav[data-project-menu] [data-place="getStarted"]')
const notFound = (page: Page) => page.getByRole('heading', { name: en('web.shell.notFound.title') })
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { still: boolean }).still = true))
const isSamePage = (page: Page) => page.evaluate(() => (window as unknown as { still?: boolean }).still === true)

/** A shop with a product text, three written specs, and five work items, one of them done and two that nobody has. */
async function anOldShop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP', description: 'The basket and the payment.' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const about = await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'product', title: 'What the shop is' } })
  const texts = [{ document: about.id, markdown: '# What the shop is\n\nIt sells to nine countries.\n' }]
  const specs = []
  for (const name of ['Pay by invoice', 'Clear old baskets', 'Saved basket']) {
    const spec = await createSpec(team, project.id, { name, type: 'feature' })
    texts.push({ document: spec.documents.find((d) => d.kind === 'requirements')!.id, markdown: `# Requirements Document\n\n## Introduction\n\n${name}.\n\n## Requirements\n\n### Requirement 1: It works\n\n#### Acceptance Criteria\n\n1. WHEN it is used THE SYSTEM SHALL work\n` })
    specs.push(spec)
  }
  await seedDocuments(team, texts)
  const item = async (title: string, more: object = {}) => client.call('specs.workItems.create', { params, body: { title, ...more } })
  const done = await item('Make the table')
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: done.key }, body: { version: done.version, status: 'done' } })
  await item('Show the basket', { status: 'ready' })
  await item('Send the receipt')
  await item('Print the invoice', { status: 'ready', assigneeId: userIdOf(team, EDITOR) })
  await item('Clear it at night', { status: 'in_progress' })
  return { project, params, client, about, specs, url: specsPaths.project(team.orgSlug, 'SHOP') }
}

test('the page of a link opens by itself once they have a role, the list has the project, and the notice leads there', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'editor' }])
  await setNewScreens(team, true)
  const { specs, url } = await anOldShop(team)
  const link = specsPaths.spec(team.orgSlug, 'SHOP', specs[0]!.slug, 'requirements')
  const [mia, vic] = [team.people[MIA]!, team.people[VIEWER]!]
  for (const person of [mia, vic]) person.consoleGuard.allow(/by-key\/SHOP/)
  await openShown(mia.page, team, link, notFound(mia.page))
  await openShown(vic.page, team, specsPaths.home(team.orgSlug), vic.page.locator('[data-specs-empty="projects"]'))
  for (const person of [mia, vic]) await mark(person.page)

  await openShown(page, team, specsPaths.settings(team.orgSlug, 'SHOP', 'members'), page.locator('[data-add-member]'))
  const add = page.locator('[data-add-member]')
  const give = async (email: string) => {
    await add.getByRole('combobox', { name: en('specs.members.person') }).fill(email.split('@')[0]!)
    await add.locator(`[data-person-option="${userIdOf(team, email)}"]`).click()
    await add.getByRole('button', { name: en('specs.members.add'), exact: true }).click()
  }
  await give(MIA)
  await expect(mia.page.getByRole('heading', { name: 'Pay by invoice' }).first()).toBeVisible(soon)
  await expect(notFound(mia.page)).toHaveCount(0)
  expect(new URL(mia.page.url()).pathname).toBe(link)
  await expect(mia.page.locator('main')).toContainText('WHEN it is used')
  // nobody else gets anything from it
  await holds(() => vic.page.locator('[data-specs-empty="projects"]').count(), 1, 1_000, 'the list of somebody without a role')
  await give(VIEWER)
  await expect(vic.page.locator('[data-projects-list]')).toContainText('Web shop', soon)
  for (const person of [mia, vic]) expect(await isSamePage(person.page), 'no reload').toBe(true)

  await vic.page.locator('[data-notification-bell]').click()
  await vic.page.getByRole('menu').getByText('gave you a role in Web shop').first().click()
  await expect(vic.page).toHaveURL(new RegExp(`${url}$`))
  await expect(begins(vic.page)).toBeVisible(soon)
})

test('where to begin: each line leads to what it says, what was opened leaves the list, and after three things it is gone', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await setNewScreens(team, true)
  const { project, params, client, url } = await anOldShop(team)
  await addProjectMember(team, project.id, MIA, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const mia = team.people[MIA]!.page
  await openShown(mia, team, url, lines(mia).first())
  const owner = (await client.call('specs.members.list', { params, query: {} })).items.find((m) => m.role === 'owner')!.displayName!
  const [free, runs] = [b('free_other', { count: 2, n: 2 }), b('people_one', { count: 1, names: owner })]
  await expect.poll(() => names(mia)).toEqual(['What the shop is', 'Saved basket', 'Clear old baskets', free, runs])
  await expect(box(mia).getByRole('heading')).toHaveText([b('title')])
  await expect(mia.locator('[data-home-continue-empty]')).toHaveCount(0)

  // the work that nobody has: as many as the line says
  await lines(mia).getByRole('link', { name: free }).click()
  await expect(mia.locator('[data-work-item-row]')).toHaveCount(2)
  await expect(mia.locator('main')).toContainText('Show the basket')
  await expect(mia.locator('main')).toContainText('Send the receipt')
  await mia.goBack()
  await lines(mia).getByRole('link', { name: runs }).click()
  await expect(mia).toHaveURL(new RegExp(`${url}/settings/members$`))
  await expect(mia.locator('main')).toContainText(owner)

  const open = async (name: string, text: string) => {
    await openShown(mia, team, url, lines(mia).first())
    await lines(mia).getByRole('link', { name, exact: true }).click()
    await expect(mia.locator('main')).toContainText(text)
    await expect.poll(() => mia.evaluate((words) => Object.keys(localStorage).some((k) => k.startsWith('nexgile.specs.recent.') && localStorage.getItem(k)!.includes(words)), name)).toBe(true)
  }
  await open('What the shop is', 'nine countries')
  await openShown(mia, team, url, lines(mia).first())
  await expect(box(mia).getByRole('heading')).toHaveText([en('specs.project.goOn.title'), b('title')])
  await expect(box(mia).locator('[data-home-recent]')).toHaveCount(1)
  await expect.poll(() => names(mia)).toEqual(['Saved basket', 'Clear old baskets', free, runs])
  await open('Saved basket', 'WHEN it is used')
  await openShown(mia, team, url, lines(mia).first())
  // the next one in line does not move up: two that changed last are two to begin with
  await expect.poll(() => names(mia)).toEqual(['Clear old baskets', free, runs])
  await open('Clear old baskets', 'WHEN it is used')
  await openShown(mia, team, url, box(mia).locator('[data-home-recent]').nth(2))
  await holds(() => begins(mia).count(), 0, 1_500, 'where to begin')

  // a Viewer: nothing to take
  const vic = team.people[VIEWER]!.page
  await openShown(vic, team, url, lines(vic).first())
  await expect.poll(() => names(vic)).toEqual(['What the shop is', 'Saved basket', 'Clear old baskets', runs])
})

test('Get started is not in the menu of whoever came when work was finished already, and Help opens it; whoever was there before has it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  await setNewScreens(team, true)
  const { project, url } = await anOldShop(team)
  await addProjectMember(team, project.id, MIA, 'editor')
  const [mia, eddie] = [team.people[MIA]!.page, team.people[EDITOR]!.page]
  await openShown(eddie, team, url, entry(eddie))
  await expect(entry(eddie)).toContainText(en('specs.firstSteps.count', { done: 2, total: 6 }))
  const answered = mia.waitForResponse((answer) => /\/first-steps$/.test(answer.url()))
  await openShown(mia, team, url, lines(mia).first())
  await answered
  await expect(entry(mia)).toHaveCount(0)
  await mia.reload()
  await expect(lines(mia).first()).toBeVisible()
  await holds(() => entry(mia).count(), 0, 1_000, 'Get started in the menu')
  await mia.locator('[data-help-menu]').click()
  await mia.locator('[data-help-entry="getStarted"]').click()
  await expect(mia.locator('[data-help-entry]')).toHaveCount(0)
  const drawer = mia.getByRole('complementary', { name: en('specs.menu.place.getStarted') })
  await expect(drawer.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(drawer).toContainText(en('specs.firstSteps.title'))
  await mia.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(entry(mia)).toHaveCount(0)
})

/** What lies outside the box, or is too small for a thumb. */
const wrongIn = (root: Locator, isPhone: boolean) =>
  root.evaluate((element, thumb) => {
    const wrong: string[] = []
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the page scrolls sideways')
    const outer = element.getBoundingClientRect()
    for (const part of element.querySelectorAll<HTMLElement>('a, button, span, h2, h3, p')) {
      const p = part.getBoundingClientRect()
      if (p.width === 0) continue
      const words = (part.textContent ?? '').slice(0, 40)
      if (p.left < outer.left - 1 || p.right > outer.right + 1) wrong.push(`"${words}" stands outside`)
      const target = part.matches('a') ? part.closest('li')! : part
      if (thumb && part.matches('a, button') && target.getBoundingClientRect().height < 44) wrong.push(`"${words}" is too low for a thumb`)
    }
    return wrong
  }, isPhone)

test('the agent gets the question and sends nothing; from 320 to 1440 pixels, light and dark, long names, by keyboard', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  await setNewScreens(team, true)
  const { project, params, client, url } = await anOldShop(team)
  const long = 'Rechnungszustellungsbestätigungsschreiben'
  const problem = await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'problem', title: `${long}${long} أهلا بالعالم` } })
  await seedDocuments(team, [{ document: problem.id, markdown: '# Problem\n\nLetters are long.\n' }])
  await addProjectMember(team, project.id, MIA, 'editor')
  const mia = team.people[MIA]!.page
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 700]] as const) {
    await mia.setViewportSize({ width, height })
    await openShown(mia, team, url, lines(mia).first())
    expect(await wrongIn(box(mia), width < 640), `at ${width} pixels`).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await mia.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(mia, { include: '[data-home-continue]' })
    }
    await mia.emulateMedia({ colorScheme: 'light' })
  }
  await mia.setViewportSize({ width: 1280, height: 800 })
  await openShown(mia, team, url, lines(mia).first())
  const links = begins(mia).getByRole('link')
  await links.first().focus()
  for (let i = 1; i < (await links.count()); i++) {
    await mia.keyboard.press('Tab')
    await expect(links.nth(i)).toBeFocused()
  }
  await mia.keyboard.press('Tab')
  await expect(begins(mia).getByRole('button', { name: b('showAround') })).toBeFocused()
  const chats = async () => (await clientOf(team, mia).call('specs.agentChats.list', { params, query: {} })).items.length
  const before = await chats()
  await mia.keyboard.press('Enter')
  const question = mia.locator('[data-agent-drawer] [data-chat-question]')
  await expect(question).toHaveValue(b('prompt'))
  await expect(question).toBeFocused()
  await holds(async () => (await clientOf(team, mia).call('specs.agentChats.list', { params, query: {} })).items.some((chat) => (chat as { title?: string | null }).title === b('prompt')), false, 1_000, 'the question is not sent')
  expect(await chats()).toBeLessThanOrEqual(before + 1)
})
