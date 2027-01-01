/**
 * DPH-2: the template of a feature's page, with `specs.full_depth` on for the team's organisation (without it,
 * `specs-templates.e2e.ts` walks the page as it was).
 *
 * - Change, try, make, take back: the tabs stand in the order of the work and in the address; the template is written
 *   as a page, what a page will lack is said, the made-up feature shows what the text makes before it is saved; a
 *   feature made afterwards starts with it, one made before keeps its text; Take back our text asks first. axe with the
 *   editor, with the preview and in the dark.
 * - The organisation's text reaches a project that exists and has none of its own, and comes back when the project's is
 *   taken back.
 * - Rights: an Editor and a Viewer read it and are told who can change it; the server refuses theirs and another
 *   organisation's.
 * - Corner cases: Requirements taken out, an empty text, one that is too long, Page and Markdown side by side, the line
 *   that a sentence names, a save that fails, two tabs at once, a double press, a reload with unsaved text.
 * - Keyboard alone: tabs, the editor, the preview, Save. 1280, 390 and 320 px, and 200 % zoom.
 */
import type { Page } from '@playwright/test'
import { builtInFeatureTemplate, FEATURE_TEMPLATE_MAX_BYTES } from '@nexgile/spec-model/feature-template'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInEnds, signInPath } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { storedMarkdown } from './support/spec-editor.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OURS = builtInFeatureTemplate('en')

const words = (key: string, values?: Record<string, string>) => en(`specs.project.templates.${key}`, values)
const tab = (page: Page, name: string) => page.locator(`[data-template-tab="${name}"]`)
const editor = (page: Page) => page.locator('[data-template-text-area] [data-template-page]')
const markdown = (page: Page) => page.locator('[data-template-text]')
const preview = (page: Page) => page.locator('[data-template-preview]')
const state = (page: Page) => page.locator('[data-template-state]')
const save = (page: Page) => page.locator('[data-template-save]')
const problems = (page: Page) => page.locator('[data-template-problem]')
const showMarkdown = (page: Page) => page.locator('[data-template-view-option="markdown"]').check()
const showPage = (page: Page) => page.locator('[data-template-view-option="page"]').check()

/** The team with the switch on for its organisation. */
async function withFullDepth(team: SpecsTeam): Promise<SpecsTeam> {
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  return team
}

const featureTab = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/settings/templates?tab=feature`

/** The Feature tab, once the platform has said that the switch is on. */
async function openFeatureTab(page: Page, team: SpecsTeam, key: string): Promise<void> {
  await openShown(page, team, featureTab(team, key), page.locator('[data-feature-template]').getByRole('textbox'))
}

const templateOf = (team: SpecsTeam, projectId: string) => clientOf(team).call('specs.templates.get', { params: { orgId: team.orgId, projectId, type: 'feature' } })
const makeFeature = (team: SpecsTeam, projectId: string, title: string, name: string) => clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', title, name } })

test('change the template as a page, try it, make a feature from it, and take our text back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await withFullDepth(await specsTeam(browser, []))
  const project = await createProject(team, { name: 'Invoice approval', key: 'IA' })
  const before = await makeFeature(team, project.id, 'Made before', 'made-before')

  // From the settings: the tabs in the order of the work; the address names the one that is open, and Back goes back
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'IA')}/settings/templates`, page.locator('[data-template-tabs]'))
  await expect(page.getByRole('tab')).toHaveText(['product', 'feature', 'change', 'design', 'workItem', 'test'].map(name => words(`tabs.${name}`)))
  await expect(tab(page, 'product')).toHaveAttribute('aria-selected', 'true')
  await tab(page, 'feature').click()
  await expect(page).toHaveURL(`${stack.web}${featureTab(team, 'IA')}`)
  await expect(page.getByRole('heading', { name: words('feature.title') })).toBeVisible()
  await expect(state(page)).toHaveText(words('feature.stateOurs'))
  await expect(editor(page).locator('h2')).toHaveText(['Overview', 'Words', 'Requirements', 'Rules', 'Not part of this'])
  await expect(save(page)).toBeDisabled()
  await expect(page.locator('[data-template-reset]')).toBeDisabled()
  await expect(problems(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)

  // Written as in a document: guidance changed, and a section of the team's own at the end
  await editor(page).getByText('Who uses it, what for, and where it starts.').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Name the screen.')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('## Owner')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Who decides about {{title}}, and {{when}}.')
  await expect(page.locator('[data-template-unsaved]')).toBeVisible()
  await expect(tab(page, 'feature')).toContainText(words('unsaved'))
  await expect(problems(page)).toHaveCount(1)
  await expect(problems(page)).toContainText('{{when}}')

  // The made-up feature shows what this text makes, and stores nothing
  await page.locator('[data-template-try]').click()
  await expect(preview(page).locator('h1')).toHaveText('Return an order')
  await expect(preview(page).locator('h2')).toHaveText(['Overview', 'Words', 'Requirements', 'Rules', 'Not part of this', 'Owner'])
  await expect(preview(page)).toContainText('Who decides about Return an order, and {{when}}.')
  expect((await templateOf(team, project.id)).customised).toBe(false)
  await expectNoSeriousViolations(page)

  // Another tab and back keeps it; saved, it is the project's
  await tab(page, 'change').click()
  await expect(page.locator('[data-template-type="spec-requirements"]')).toBeVisible()
  await tab(page, 'feature').click()
  await expect(editor(page)).toContainText('Name the screen.')
  await save(page).click()
  await expect(page.getByText(words('feature.saved'))).toBeVisible()
  await expect(state(page)).toHaveAttribute('data-template-state', 'customised')
  await expect(save(page)).toBeDisabled()
  const stored = (await templateOf(team, project.id)).markdown
  expect(stored).toBe(`${OURS.replace('where it starts._', 'where it starts. Name the screen._').trimEnd()}\n\n## Owner\n\nWho decides about {{title}}, and {{when}}.\n`)

  // A feature made in the dialog starts with it; the one made before keeps its text
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'IA')}/features`, page.locator('[data-new-feature]').first())
  await page.locator('[data-new-feature]').first().click()
  const dialog = page.locator('[data-settings-dialog="new-feature"]')
  await dialog.locator('[data-feature-title-input]').fill('Approve an "invoice" 🧾')
  await dialog.locator('[data-create-feature]').click()
  await expect(dialog).toHaveCount(0)
  const docs = await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind: 'feature' } })
  const made = docs.items.find(doc => doc.title.startsWith('Approve an'))!
  const text = await storedMarkdown(team, made.id)
  expect(text).toContain('# Approve an "invoice" 🧾\n')
  expect(text).toContain('where it starts. Name the screen._')
  expect(text).toMatch(/### REQ-[A-Z]+-001: /)
  expect(text).toContain('Who decides about Approve an "invoice" 🧾, and {{when}}.')
  expect(await storedMarkdown(team, before.id)).toContain('_Who uses it, what for, and where it starts._')

  // Take back our text asks first, and Cancel takes nothing
  await openFeatureTab(page, team, 'IA')
  await page.locator('[data-template-reset]').click()
  await expect(page.getByText(words('feature.takeBackHint'))).toBeVisible()
  await page.getByRole('button', { name: words('cancel'), exact: true }).click()
  await expect(page.locator('[data-template-reset]')).toBeFocused()
  await page.locator('[data-template-reset]').click()
  await page.locator('[data-template-reset-confirm]').click()
  await expect(page.getByText(words('feature.takenBack'))).toBeVisible()
  await expect(state(page)).toHaveText(words('feature.stateOurs'))
  await expect(editor(page)).not.toContainText('Name the screen.')
  expect((await templateOf(team, project.id)).markdown).toBe(OURS)
  expect(await storedMarkdown(team, made.id)).toBe(text)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('[data-template-try]').click()
  await expect(preview(page).locator('h1')).toBeVisible()
  await expectNoSeriousViolations(page)
})

test("an organisation's text stands in the projects that have none of their own; who may not change it reads it", async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  const team = await withFullDepth(await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }]))
  const project = await createProject(team, { name: 'Made before', key: 'OLD' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await openFeatureTab(page, team, 'OLD')

  // The organisation's own text, for the projects that it has already
  await page.locator('[data-template-scope-option="org"]').check()
  await expect(page.getByText(words('feature.scopeHint'))).toBeVisible()
  await showMarkdown(page)
  const theirs = '# {{title}}\n\n## Requirements\n\n- {{prefix}} of the organisation\n'
  await markdown(page).fill(theirs)
  await save(page).click()
  await expect(page.getByText(words('feature.savedOrg'))).toBeVisible()
  await page.locator('[data-template-scope-option="project"]').check()
  await expect(state(page)).toHaveText(words('feature.stateOrg'))
  await expect(markdown(page)).toHaveValue(theirs)

  // The project's own comes before it, and taken back, the organisation's is there again
  await markdown(page).fill('# {{title}}\n\n## Requirements\n\nOurs.\n')
  await save(page).click()
  await expect(page.getByText(words('feature.saved'))).toBeVisible()
  await expect(page.locator('[data-template-reset]')).toHaveText(words('feature.takeBackOrg'))
  await page.locator('[data-template-reset]').click()
  await page.locator('[data-template-reset-confirm]').click()
  await expect(page.getByText(words('feature.takenBackOrg'))).toBeVisible()
  await expect(markdown(page)).toHaveValue(theirs)

  // An Editor and a Viewer read it, are told who changes it, and have no control for it; the server refuses theirs too
  for (const email of [EDITOR, VIEWER]) {
    const { page: other } = team.people[email]!
    await openFeatureTab(other, team, 'OLD')
    await expect(other.getByText(words('readOnly'))).toBeVisible()
    await expect(editor(other)).toHaveAttribute('aria-readonly', 'true')
    await expect(editor(other)).toHaveAttribute('contenteditable', 'false')
    for (const control of ['[data-template-save]', '[data-template-reset]', '[data-template-scope-picker]']) await expect(other.locator(control)).toHaveCount(0)
    await other.locator('[data-template-try]').click()
    await expect(preview(other).locator('h1')).toHaveText('Return an order')
    const refused = await other.request.put(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/templates/feature`, { data: { markdown: 'x', updatedAt: null } })
    expect(refused.status()).toBe(403)
    await expectNoSeriousViolations(other)
  }
  expect((await templateOf(team, project.id)).markdown).toBe(theirs)
  consoleGuard.allow(/status of 40[39]/)

  // Somebody else saves while the question to take it back stands open: the question goes, and their text is there to read
  const put = (client: ReturnType<typeof clientOf>, markdown: string) => client.call('specs.templates.put', { params: { orgId: team.orgId, projectId: project.id, type: 'feature' }, body: { markdown } })
  await put(clientOf(team), '# {{title}}\n\n## Requirements\n\nOurs again.\n')
  await expect(markdown(page)).toHaveValue(/Ours again/)
  await page.locator('[data-template-reset]').click()
  await expect(page.locator('[data-template-reset-confirm]')).toBeVisible()
  await put(clientOf(team, team.people[ADMIN]), '# {{title}}\n\n## Requirements\n\nBy the other admin.\n')
  await expect(page.getByText(words('notTakenBack'))).toBeVisible()
  await expect(page.locator('[data-template-reset-confirm]')).toHaveCount(0)
  await expect(markdown(page)).toHaveValue(/By the other admin/)

  // The organisation's is not followed as it changes: the server keeps the text that nobody here has seen, and it is shown
  await page.locator('[data-template-scope-option="org"]').check()
  await expect(markdown(page)).toHaveValue(theirs)
  await clientOf(team).call('specs.orgTemplates.put', { params: { orgId: team.orgId, type: 'feature' }, body: { markdown: '# {{title}}\n\n## Requirements\n\nNewer.\n' } })
  await page.locator('[data-template-reset]').click()
  await page.locator('[data-template-reset-confirm]').click()
  await expect(page.getByText(words('notTakenBack'))).toBeVisible()
  await expect(markdown(page)).toHaveValue(/Newer/)
  await page.locator('[data-template-reset]').click()
  await page.locator('[data-template-reset-confirm]').click()
  await expect(page.getByText(words('feature.takenBack'))).toBeVisible()
  await expect(markdown(page)).toHaveValue(OURS)
})

test('odd texts are said and never lost: no Requirements, nothing at all, too long, a save that fails, two tabs, a reload', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // the dropped save, the one that the server fails, and the one that came second
  consoleGuard.allow(/ERR_FAILED|Failed to fetch|status of (?:409|500)/)
  const team = await withFullDepth(await specsTeam(browser, []))
  const project = await createProject(team, { name: 'Odd', key: 'ODD' })
  const url = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/templates/feature`
  await openFeatureTab(page, team, 'ODD')
  await showMarkdown(page)
  await expect(markdown(page)).toHaveValue(OURS)

  // Requirements taken out is allowed, and says what will not work
  await markdown(page).fill('# {{title}}\n\n## Overview\n\n| a | b |\n| 1 | 2 |\n')
  await expect(problems(page)).toHaveCount(2)
  await expect(problems(page).first()).toHaveText(words('feature.problem.noRequirements'))
  await problems(page).getByRole('button', { name: words('feature.problem.show') }).click()
  await expect(markdown(page)).toBeFocused()
  expect(await markdown(page).evaluate((box: HTMLTextAreaElement) => box.value.slice(box.selectionStart, box.selectionEnd))).toBe('| a | b |')
  await expect(save(page)).toBeEnabled()

  // Nothing at all: a page is its name
  await markdown(page).fill('')
  await expect(problems(page)).toHaveText([words('feature.problem.blank')])
  await showPage(page)
  await expect(editor(page)).toBeVisible()
  await save(page).click()
  await expect(page.getByText(words('feature.saved'))).toBeVisible()
  const bare = await makeFeature(team, project.id, 'Only a name', 'only-a-name')
  expect(await storedMarkdown(team, bare.id)).toBe('# Only a name\n')

  // What is written in the page stands in the Markdown and the other way round; Undo takes back the page's own steps
  await editor(page).click()
  await page.keyboard.type('## Requirements')
  await showMarkdown(page)
  await expect(markdown(page)).toHaveValue(/^## Requirements\n?$/)
  await markdown(page).fill('# {{title}}\n\n## Requirements\n\n* kept as it is\n')
  await showPage(page)
  await expect(editor(page).locator('li')).toHaveText('kept as it is')
  await editor(page).getByText('kept as it is').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' here')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(editor(page).locator('li')).toHaveText('kept as it is')

  // Too long: said, and Save is off; one sign less is saved
  await showMarkdown(page)
  const long = `# {{title}}\n\n## Requirements\n\n${'é'.repeat((FEATURE_TEMPLATE_MAX_BYTES - 32) / 2)}`
  await markdown(page).fill(`${long}${'a'.repeat(FEATURE_TEMPLATE_MAX_BYTES - new TextEncoder().encode(long).length + 1)}`)
  await expect(page.getByText(words('tooLong', { kb: '32' }))).toBeVisible()
  await expect(save(page)).toBeDisabled()
  await expect(page.locator('[data-template-try]')).toBeDisabled()

  // The connection is lost, then the server fails: the text stays, is not sent again by itself, and Try again saves it
  const mine = '# {{title}}\n\n## Requirements\n\nMine.\n'
  await markdown(page).fill(mine)
  let puts = 0
  let answer: 'drop' | 'fail' | 'pass' = 'drop'
  await page.route(url, async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    puts++
    if (answer === 'drop') return route.abort()
    if (answer === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.', requestId: '00000000-0000-7000-8000-000000000000' } }) })
    await new Promise(resolve => setTimeout(resolve, 1_000))
    return route.continue()
  })
  await save(page).click()
  await expect(page.locator('[data-specs-problem]')).toBeVisible()
  await expect(markdown(page)).toHaveValue(mine)
  answer = 'fail'
  await page.getByRole('button', { name: en('specs.project.retry') }).click()
  await expect.poll(() => puts).toBe(2)
  await expect(page.locator('[data-specs-problem]')).toBeVisible()
  await expect(markdown(page)).toHaveValue(mine)
  answer = 'pass'
  puts = 0
  // a double press saves once, also while the answer takes its time
  await save(page).dblclick()
  await expect(page.getByText(words('feature.saved'))).toBeVisible({ timeout: 10_000 })
  expect(puts).toBe(1)
  await page.unroute(url)

  // Saved, but the answer got lost: Try again finds the very text stored and says so, not that somebody else was here
  await markdown(page).fill(mine.replace('Mine.', 'Mine, stored once.'))
  // The project says at once that the template changed, and what the page reads then ends the problem by itself: that waits here
  const pressed = Promise.withResolvers<void>()
  let isLost = false
  await page.route(url, async route => {
    if (route.request().method() === 'PUT' && !isLost) {
      isLost = true
      await route.fetch()
      return route.abort()
    }
    await pressed.promise
    return route.continue()
  })
  await save(page).click()
  await expect(page.locator('[data-specs-problem]')).toBeVisible()
  await page.getByRole('button', { name: en('specs.project.retry') }).click()
  pressed.resolve()
  await expect(page.getByText(words('feature.saved'))).toBeVisible()
  await expect(page.getByText(words('changedMeanwhile'))).toHaveCount(0)
  await expect(markdown(page)).toHaveValue(mine.replace('Mine.', 'Mine, stored once.'))
  await page.unroute(url)
  await markdown(page).fill(mine)
  await save(page).click()
  await expect(state(page)).toBeVisible()
  await expect(page.locator('[data-template-unsaved]')).toHaveCount(0)

  // Two tabs: the second one is told, sees what is stored now, and keeps its own text until it decides
  const second = await page.context().newPage()
  await openFeatureTab(second, team, 'ODD')
  await editor(second).getByText('Mine.').click()
  await second.keyboard.press('End')
  await second.keyboard.type(' From the second tab.')
  await markdown(page).fill(mine.replace('Mine.', 'From the first tab.'))
  await save(page).click()
  await expect(page.getByText(words('feature.saved'))).toBeVisible()
  await save(second).click()
  await expect(second.getByText(words('changedMeanwhile'))).toBeVisible()
  await expect(second.locator('[data-saved-meanwhile]')).toContainText('From the first tab.')
  await expect(editor(second)).toContainText('Mine. From the second tab.')
  await save(second).click()
  await expect(second.getByText(words('feature.saved'))).toBeVisible()
  expect((await templateOf(team, project.id)).markdown).toContain('Mine. From the second tab.')
  await second.close()

  // Escape takes nothing back, and the focus is where it was
  await page.locator('[data-template-reset]').click()
  await expect(page.locator('[data-template-reset-confirm]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-template-reset-confirm]')).toHaveCount(0)
  await expect(page.locator('[data-template-reset]')).toBeFocused()
  expect((await templateOf(team, project.id)).markdown).toContain('Mine. From the second tab.')

  // A reload with a text that nobody saved asks first, and gives it back, still unsaved
  await reloadShown(page, team, editor(page))
  await showMarkdown(page)
  await markdown(page).fill('# {{title}}\n\nNot saved yet.\n')
  const asked = page.waitForEvent('dialog')
  const reload = page.reload({ waitUntil: 'commit' }).catch(() => undefined)
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.accept()
  await reload
  await expect(editor(page)).toContainText('Not saved yet.')
  await expect(page.locator('[data-template-unsaved]')).toBeVisible()

  // So does a sign-in that ends by itself while somebody writes
  await editor(page).getByText('Not saved yet.').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Nor this.')
  consoleGuard.allow(/status of 401/)
  page.on('dialog', one => void one.accept())
  await signInEnds(page, save(page))
  await expect(page.getByText(en('web.signIn.endedKept'))).toBeVisible()
  await page.goto(signInPath(team.owner.email, featureTab(team, 'ODD')))
  await expect(editor(page)).toContainText('Not saved yet. Nor this.')
  await page.locator('[data-template-discard]').click()
  await expect(editor(page)).toContainText('From the second tab.')
  await expect(page.locator('[data-template-unsaved]')).toHaveCount(0)
})

test('with the keyboard alone, on small screens and at 200 %', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await withFullDepth(await specsTeam(browser, []))
  const project = await createProject(team, { name: 'Keys', key: 'KEY' })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'KEY')}/settings/templates`, page.locator('[data-template-tabs]'))

  // Arrow keys, Home and End move between the tabs, round the ends; only the open tab is a stop
  await tab(page, 'product').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(tab(page, 'test')).toBeFocused()
  await expect(page.locator('[data-template-tests-skill]')).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, 'KEY')}/skills/draft-test-cases`)
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'feature')).toBeFocused()
  await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1)
  await expect(editor(page)).toBeVisible()

  // Tab leads into the text and out of it; the preview opens below and the focus stays on its button
  const reach = async (selector: string) => {
    for (let i = 0; i < 12; i++) {
      if (await page.locator(selector).evaluate(element => element === document.activeElement)) return
      await page.keyboard.press('Tab')
    }
    await expect(page.locator(selector)).toBeFocused()
  }
  await reach('[data-template-text-area] [data-template-page]')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' Written with the keyboard.')
  await reach('[data-template-save]')
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-template-try]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(preview(page)).toBeInViewport()
  await expect(page.locator('[data-template-try]')).toBeFocused()
  await expect(page.locator('[data-template-try]')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByText(words('feature.saved'))).toBeVisible()
  expect((await templateOf(team, project.id)).markdown).toContain('Written with the keyboard.')

  // 1280 and 1440, both small phones, and 200 % (half the width and height): nothing runs out of the page
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [640, 400], [390, 844], [320, 720]] as const) {
    await page.setViewportSize({ width, height })
    await expect(editor(page)).toBeVisible()
    expect([width, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)]).toEqual([width, true])
    await save(page).scrollIntoViewIfNeeded()
    await expect(save(page)).toBeInViewport()
  }
  await expectNoSeriousViolations(page)
})
