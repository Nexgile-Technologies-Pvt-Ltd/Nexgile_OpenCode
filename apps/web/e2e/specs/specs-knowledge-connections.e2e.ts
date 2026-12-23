/**
 * SRC-4.2 (#902): **Connect a place** on the local stack and its made-up Confluence (`infra/dev/fake-documents.ts`), from the
 * choice to the search, with the real worker counting and copying:
 *
 * - Nothing is offered while the feature is off for the organisation. Then an Admin finds a space among others by its name,
 *   sees what would be copied by type and what is left out and why, closes the dialog, opens it again, gives the source a
 *   name, says that everyone reads it and starts it; nothing was copied before. A Viewer of the project sees no count, and later finds the text of a
 *   page and of an attached file by searching. The source is removed again with its copies.
 * - A page by its address with everything below it, and a label; the same space a second time; a space that nobody may
 *   choose says why, and one that is closed between choosing and counting is refused under its field.
 * - By keyboard alone at 320 px: choose, count, discard; nothing is cut off.
 * axe on each step. Every test makes spaces of its own on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const VIEWER = 'viewer@acme.test'
const WIKI = 'https://fabrikam.atlassian.net/wiki'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.${key}`, values)

/** Orders something of the made-up document systems. */
async function order<T>(command: 'space' | 'page', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify({ product: 'cloud', ...body }) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A space of this test alone: a handbook of 12 made-up pages, and rules with a file that is read and one that is not. */
async function ownSpace() {
  const tag = randomUUID().slice(0, 8)
  const key = `E${tag.toUpperCase()}`
  const name = `Shop rules ${tag}`
  await order('space', { space: key, name, pages: 12, levels: 2 })
  const page = async (body: Record<string, unknown>) => (await order<{ id: string }>('page', { space: key, ...body })).id
  const rules = await page({ title: `Returns & refunds ${tag}`, body: `<p>The zanzibar${tag} fee is 74 euros.</p>`, labels: ['approved'] })
  await page({ title: `Exceptions ${tag}`, body: '<p>Opened articles are not taken back.</p>', parent: rules })
  await order('page', { id: rules, attach: { name: `limits-${tag}.csv`, content: `country,limit\nKerguelen${tag},5\n` } })
  await order('page', { id: rules, attach: { name: `setup-${tag}.exe`, content: 'MZ' } })
  return { tag, key, name, rules }
}

async function connect(team: SpecsTeam, name = 'Wiki') {
  const made = await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'confluence_cloud', name, address: WIKI, credential: { token: 'made-up-confluence-cloud-token' }, places: [] } })
  return made.connection
}

/** The feature is behind a rollout flag; the service reads it again every 10 seconds. */
async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
}

const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="choose-place"]')
const connectButton = (page: Page) => page.locator('[data-knowledge-connect]')
const picker = (page: Page, what: 'space' | 'page') => page.locator(`[data-place-picker="${what}"]`)
const find = (page: Page, what: 'space' | 'page') => picker(page, what).getByRole('searchbox')
const row = (page: Page, name: string) => page.locator('[data-knowledge-connected]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
const countFiles = (page: Page) => page.locator('[data-choose-count]').click()
const counted = (page: Page) => expect(page.locator('[data-choose-step="counted"]')).toBeVisible({ timeout: 60_000 })
const files = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId }, query: { limit: 100 } })).items.map((f) => f.name)

test('an Admin connects a space: the numbers first, then the copies, which the project searches', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const space = await ownSpace()
  await connect(team)
  const knowledge = `${specsPaths.project(team.orgSlug, 'SHP')}/knowledge`
  const admin = team.people[ADMIN]!.page
  const viewer = team.people[VIEWER]!.page

  // Off until the organisation has it
  await openShown(admin, team, knowledge, admin.locator('[data-project-knowledge]'))
  await expect(admin.locator('[data-knowledge-search]')).toBeVisible()
  await expect(connectButton(admin)).toHaveCount(0)
  await switchOn(team)
  await reloadShown(admin, team, connectButton(admin))
  await expectNoSeriousViolations(admin)

  // The only connection is chosen already; the space is found by a word of its name
  await connectButton(admin).click()
  await expect(admin.locator('[data-choose-connection]')).toBeFocused()
  await expect(admin.locator('[data-choose-connection] option:checked')).toHaveText('Wiki')
  await find(admin, 'space').fill(space.tag.toUpperCase())
  await expect(picker(admin, 'space').locator('[data-place]')).toHaveCount(1)
  await picker(admin, 'space').getByLabel(space.name).check()
  await expect(admin.locator('[data-choice="part:all"]')).toBeChecked()
  await expectNoSeriousViolations(admin)
  await countFiles(admin)

  // What would be copied, what is left out and why, and who will read it
  await counted(admin)
  const numbers = admin.locator('[data-counted-files="15"]')
  await expect(numbers.locator('[data-counted="pages"]')).toContainText('14')
  await expect(numbers.locator('[data-counted="CSV"]')).toContainText('1')
  await expect(numbers.locator('[data-left-out="unsupported_type"]')).toContainText("1 file of a type that can't be read")
  await expect(admin.locator('[data-choice="readers:source"]')).toBeChecked()
  await admin.locator('[data-choice="readers:everyone"]').check()
  await expectNoSeriousViolations(admin)
  expect(await files(team, project.id)).toEqual([])

  // Closed, it waits in the list for a person; the Viewer does not see it
  await admin.locator('[data-choose-close]').click()
  await expect(row(admin, space.name)).toHaveAttribute('data-knowledge-connected-phase', 'counted')
  await expect(connectButton(admin)).toBeFocused()
  await openShown(viewer, team, knowledge, viewer.locator('[data-knowledge-search]'))
  await expect(viewer.locator('[data-knowledge-sources]')).toHaveCount(0)
  await expectNoSeriousViolations(admin)

  await row(admin, space.name).locator('[data-knowledge-review]').click()
  await counted(admin)
  await admin.locator('[data-choose-name]').fill(' ')
  await admin.locator('[data-choose-start]').click()
  await expect(admin.locator('[data-choose-name]')).toBeFocused()
  await expect(dialog(admin).locator('[data-error-summary]')).toContainText(words('choose.nameRequired'))
  await admin.locator('[data-choose-name]').fill('Rules of the shop')
  // who reads the copies (./specs-knowledge-readers.e2e.ts has the other answers)
  await admin.locator('[data-choice="readers:everyone"]').check()
  await admin.locator('[data-readers-sure]').check()
  await admin.locator('[data-choose-start]').click()
  await expect(dialog(admin)).toHaveCount(0)
  const mine = row(admin, 'Rules of the shop')
  await expect(mine.locator('[data-knowledge-connected-name]')).toBeFocused()
  await expect(admin.locator('[data-knowledge-sources-announcement]')).toHaveText(words('choose.started', { source: 'Rules of the shop' }))
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: 90_000 })
  await expect(mine).toContainText('15 files')

  // The text of the page and of the file attached to it is found, with the way to the original
  await expect(async () => {
    await viewer.locator('[data-knowledge-search]').fill(`zanzibar${space.tag}`)
    await viewer.locator('[data-knowledge-search-submit]').click()
    await expect(viewer.getByText('fee is 74 euros').first()).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 60_000 })
  await viewer.locator('[data-knowledge-search]').fill(`Kerguelen${space.tag}`)
  await viewer.locator('[data-knowledge-search-submit]').click()
  await expect(viewer.getByText(`limits-${space.tag}.csv`).first()).toBeVisible()
  await reloadShown(viewer, team, row(viewer, 'Rules of the shop'))
  await expect(row(viewer, 'Rules of the shop').getByRole('button')).toHaveCount(0)

  // Removed with its copies: the question has no answer beforehand
  await mine.locator('[data-knowledge-remove-source]').click()
  await expect(admin.locator('[data-remove-source]')).toBeDisabled()
  await expectNoSeriousViolations(admin)
  await admin.locator('[data-choice="copies:delete"]').check()
  await admin.locator('[data-remove-source]').click()
  await expect(admin.locator('dialog[data-settings-dialog="remove-source"]')).toHaveCount(0)
  await expect(admin.locator('[data-knowledge-sources-announcement]')).toHaveText(words('remove.deleted', { source: 'Rules of the shop' }))
  await expect.poll(() => files(team, project.id), { timeout: 60_000 }).toEqual([])
})

test('a page with what is below it, a label, the same space again, and places that cannot be chosen', async ({ page, browser, specsTeam, consoleGuard }) => {
  // the refusals of this test
  consoleGuard.allow(/status of 4(?:00|09)/)
  const team = await specsTeam(browser, [])
  const space = await ownSpace()
  const other = await ownSpace()
  await connect(team)
  await switchOn(team)
  const knowledge = `/o/${team.orgSlug}/settings/knowledge`
  await openShown(page, team, knowledge, connectButton(page))
  await connectButton(page).click()

  // Nothing chosen: the field says so and takes the focus, and nothing is sent
  await expect(picker(page, 'space').locator('[data-place]').first()).toBeVisible()
  await countFiles(page)
  await expect(find(page, 'space')).toBeFocused()
  await expect(dialog(page).locator('[data-error-summary]')).toContainText(words('choose.space.required'))

  // Someone's own space, one that is not there, and an address of another site: each says why
  await order('space', { space: `~${space.tag}`, name: 'Somebody' })
  for (const [typed, reason] of [[`~${space.tag}`, 'personal'], ['NOSUCHSPACE', 'noAccess'], ['https://elsewhere.example.test/wiki/spaces/ENG', 'otherPlace']] as const) {
    await find(page, 'space').fill(typed)
    await expect(picker(page, 'space')).toContainText(words(`choose.space.${reason}`))
    await expect(picker(page, 'space').locator('[data-place]')).toBeDisabled()
  }
  await expectNoSeriousViolations(page)

  // A page by the address a person copied, with the page below it
  await find(page, 'space').fill(`${WIKI}/spaces/${space.key}/overview`)
  await picker(page, 'space').getByLabel(space.name).check()
  await page.locator('[data-choice="part:page"]').check()
  await expect(picker(page, 'page').locator('[data-place]').first()).toBeVisible()
  await find(page, 'page').fill('returns')
  await expect(picker(page, 'page').locator('[data-place]')).toHaveCount(1)
  await find(page, 'page').fill(`${WIKI}/spaces/${space.key}/pages/${space.rules}/Returns`)
  await picker(page, 'page').locator(`[data-place="${space.rules}"]`).check()
  await countFiles(page)
  await counted(page)
  await expect(page.locator('[data-counted="pages"]')).toContainText('2')
  await expect(page.locator('[data-choice="readers:source"]')).toBeChecked()
  // the question for whom the source is has the same answer (SRC-8)
  await expect(dialog(page).getByRole('group', { name: words('readers.legend') }).getByText(words('readers.everyoneOrg'))).toBeVisible()

  // Something else: the count goes, the fields are as they were
  await page.locator('[data-choose-back]').click()
  await expect(page.locator('[data-choose-step="choose"]')).toBeVisible()
  await expect(page.locator('[data-place-chosen]').first()).toHaveText(words('choose.chosen', { place: space.name }))
  await expect(page.locator('[data-knowledge-connected]')).toHaveCount(0)
  await page.locator('[data-choice="part:label"]').check()
  await page.locator('[data-choose-label]').fill('two words')
  await countFiles(page)
  await expect(dialog(page).getByText(words('choose.labelSpaces')).last()).toBeVisible()
  await page.locator('[data-choose-label]').fill('approved')
  await countFiles(page)
  await counted(page)
  await expect(page.locator('[data-counted="pages"]')).toContainText('1')
  await page.locator('[data-choose-start]').click()
  await expect(dialog(page)).toHaveCount(0)

  // The same pages again are refused with the name of the source that has them
  await connectButton(page).click()
  await find(page, 'space').fill(space.key)
  await picker(page, 'space').getByLabel(space.name).check()
  await page.locator('[data-choice="part:label"]').check()
  await page.locator('[data-choose-label]').fill('approved')
  await countFiles(page)
  await expect(page.locator('[data-choose-problem]')).toContainText(words('choose.errors.exists', { source: `${space.name} - approved` }))

  // A space that is closed after it was chosen
  await find(page, 'space').fill(other.key)
  await picker(page, 'space').getByLabel(other.name).check()
  await page.locator('[data-choice="part:all"]').check()
  await order('space', { space: other.key, name: other.name, readers: ['somebody.else@fabrikam.test'] })
  await countFiles(page)
  await expect(find(page, 'space')).toHaveAttribute('aria-invalid', 'true')
  await expect(find(page, 'space')).toBeFocused()
  await expect(picker(page, 'space')).toContainText(words('choose.space.noAccess'))
  await expectNoSeriousViolations(page)
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: choose, count and discard; nothing is cut off', async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, [])
    const space = await ownSpace()
    await connect(team)
    await switchOn(team)
    const press = async (key: string) => page.keyboard.press(key)
    /** Tab until this has the focus, as a person does. */
    const tabTo = async (target: Locator) => {
      for (let i = 0; i < 60; i++) {
        if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
        await press('Tab')
      }
      await expect(target).toBeFocused()
    }
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(await page.evaluate(() => [...document.querySelectorAll('[data-dialog-body]')].map((el) => el.scrollWidth - el.clientWidth).filter((n) => n > 0))).toEqual([])
    }

    await openShown(page, team, `/o/${team.orgSlug}/settings/knowledge`, connectButton(page))
    await fits()
    await tabTo(connectButton(page))
    await press('Enter')
    await expect(page.locator('[data-choose-connection]')).toBeFocused()
    await tabTo(find(page, 'space'))
    await page.keyboard.type(space.key.toLowerCase())
    await expect(picker(page, 'space').locator('[data-place]')).toHaveCount(1)
    // Enter takes the only one, and sends nothing yet
    await press('Enter')
    await expect(page.locator('[data-place-chosen]')).toHaveText(words('choose.chosen', { place: space.name }))
    await tabTo(page.locator('[data-choice="part:all"]'))
    await press('ArrowDown')
    await expect(page.locator('[data-choice="part:page"]')).toBeFocused()
    await tabTo(find(page, 'page'))
    await page.keyboard.type('refunds')
    await expect(picker(page, 'page').locator(`[data-place="${space.rules}"]`)).toBeVisible()
    await expect(picker(page, 'page').locator('[data-place]')).toHaveCount(1)
    await tabTo(picker(page, 'page').locator(`[data-place="${space.rules}"]`))
    await press('Space')
    await fits()
    await expectNoSeriousViolations(page)
    await tabTo(page.locator('[data-choose-count]'))
    await press('Enter')
    await counted(page)
    await fits()
    await expectNoSeriousViolations(page)

    // Escape closes it, and the focus is back where it was opened
    await press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(connectButton(page)).toBeFocused()
    await fits()
    await tabTo(page.locator('[data-knowledge-discard]'))
    await press('Enter')
    await expect(page.locator('[data-knowledge-connected]')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 2, name: words('sources.title') })).toBeFocused()
  })
})
