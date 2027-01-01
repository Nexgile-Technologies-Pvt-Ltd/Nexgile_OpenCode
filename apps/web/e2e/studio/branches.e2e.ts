/**
 * The branches of a project (BLD-8, docs/agents/branches.md) on the local stack, without Git:
 *
 * - Two people change the same agent on two branches at the same time: neither sees the change of the other, the list says who did what, and the
 *   branch in the bar of the project leads from one to the other in the same view. With axe in both themes, at 390 and 320 px.
 * - The dialogs: names that Git does not take, a branch from an older version, another name, the rules, deleting and bringing back.
 * - A protected branch, and which branch may be released.
 * - Text that is not saved while somebody goes to another branch, two tabs on two branches, Back and Forward.
 * - The keyboard alone, words of any kind, slow answers, errors, a lost line, a sign-in that ends, pressing twice.
 * - 200 branches, and switching in a project of 200 files.
 * - A project with one branch looks as before, and so does Studio with the switch off.
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import type { StudioBranch, StudioBranches, StudioBranchMake, StudioProject } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { bar, codePath, colleagueSaves, cursorBehind, filesOf, saved, text } from './support/code.ts'
import { Hands } from './support/hands.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [EDITOR, VIEWER] = ['editor@acme.test', 'viewer@acme.test']
const AGENT = 'agents/letter-reader.yaml'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

type Of = { id: string }
const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((words, [name, value]) => words.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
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
const gitPath = (org: StudioOrg, project: Of) => `${projectPath(org, project)}/git`
const openBranches = async (page: Page, org: StudioOrg, project: Of) => {
  await page.goto(gitPath(org, project))
  await expect(page.locator('[data-branches-part][data-ready]')).toBeVisible()
}
const make = (request: APIRequestContext, org: StudioOrg, project: Of, body: StudioBranchMake): Promise<StudioBranch> =>
  platformClient(request).call('studio.branches.make', { params: { orgId: org.id, projectId: project.id }, body })
const listOf = (request: APIRequestContext, org: StudioOrg, project: Of): Promise<StudioBranches> =>
  platformClient(request).call('studio.branches.list', { params: { orgId: org.id, projectId: project.id } })
/** With which status and code the server refuses it. */
const refusal = (asked: Promise<unknown>): Promise<[number, string]> => asked.then(() => [200, ''], (error: { status: number; code: string }) => [error.status, error.code])
const row = (page: Page, name: string): Locator => page.locator(`tr[data-branch="${name}"]`)
const dialog = (page: Page, name: 'make-branch' | 'rename-branch' | 'branch-rules' | 'delete-branch'): Locator => page.locator(`[data-settings-dialog="studio-${name}"]`)
const send = (form: Locator): Locator => form.locator('button[type="submit"]')
const nameField = (form: Locator): Locator => form.getByRole('textbox', { name: en('studio.branches.name.label'), exact: true })
const doWith = async (page: Page, name: string, action: 'rename' | 'rules' | 'delete') => {
  await row(page, name).getByRole('button', { name: say('studio.branches.more', { name }) }).click()
  await page.locator(`[data-branch-action="${action}"]`).click()
}
const switchTo = (page: Page): Locator => page.locator('[data-branch-switch]')
const makeInDialog = async (page: Page, name: string) => {
  await page.locator('[data-new-branch]').click()
  await nameField(dialog(page, 'make-branch')).fill(name)
  await send(dialog(page, 'make-branch')).click()
  await expect(row(page, name)).toHaveAttribute('data-here', 'true')
}
/** The id of the project in the address: the one of its branch. */
const here = (page: Page): Of => ({ id: /\/projects\/([^/?#]+)/.exec(page.url())![1]! })
const changeAgent = (files: ReturnType<typeof example>, words: string) => {
  const { content } = files.find(({ path }) => path === AGENT)!
  return [{ path: AGENT, content: content.replace('title: Reads the letter of the customer', `title: ${words}`) }]
}
const titleIn = async (page: Page, org: StudioOrg, project: Of) => /^title: (.*)$/m.exec((await filesOf(page, org, project)).files.get(AGENT)!)![1]

test('two people change the same agent on two branches at the same time, and neither sees the change of the other', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await openBranches(page, org, project)
  // one branch: nothing in the bar, and the page says what a second one is for
  await expect(page.locator('[data-branches="1"]')).toBeVisible()
  await expect(switchTo(page)).toHaveCount(0)
  await expect(page.locator('[data-branches-about]')).toContainText(en('studio.branches.onlyOne'))
  await expect(row(page, 'main').locator('[data-protected]')).toHaveCount(0)
  await expect(row(page, 'main').locator('[data-may-release]')).toBeVisible()
  await makeInDialog(page, 'next')
  await expect(page.locator('[data-branches="2"]')).toBeVisible()
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'next')
  const next = here(page)
  expect(next.id).not.toBe(project.id)
  await expect(row(page, 'next').locator('[data-ahead]')).toHaveText(new RegExp(`${en('studio.branches.same')}$`))

  await as(browser, EDITOR, async (theirs) => {
    // both open the same file, each on a branch, and write into the same line
    await page.goto(codePath(org, next, AGENT))
    await theirs.goto(codePath(org, project, AGENT))
    for (const [one, words] of [[page, ' in any language'], [theirs, ' and says sorry']] as const) {
      await cursorBehind(one, AGENT, 'title: Reads the letter')
      await one.keyboard.type(words)
      await expect(bar(one)).toBeVisible()
    }
    await Promise.all([page.locator('[data-save-code]').click(), theirs.locator('[data-save-code]').click()])
    await Promise.all([saved(page, 2), saved(theirs, 2)])
    await expect(text(page, AGENT)).toContainText('customer in any language')
    await expect(text(theirs, AGENT)).toContainText('customer and says sorry')
    expect(await titleIn(page, org, next)).toBe('Reads the letter of the customer in any language')
    expect(await titleIn(page, org, project)).toBe('Reads the letter of the customer and says sorry')
    // after some looks of the page for news, still nothing of the other one
    await page.reload()
    await expect(text(page, AGENT)).toContainText('customer in any language')
    await expect(text(page, AGENT)).not.toContainText('says sorry')

    // the bar leads to the other branch in the same view
    await switchTo(page).click()
    await expect(page.locator('[data-switch-branches="2"]')).toBeVisible()
    await expect(page.locator('[data-switch-to="main"]')).toContainText('Eddie Editor')
    await page.locator('[data-switch-to="main"]').click()
    await expect(page).toHaveURL(new RegExp(`${project.id}/code`))
    await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'main')
    await page.goto(codePath(org, project, AGENT))
    await expect(text(page, AGENT)).toContainText('customer and says sorry')
  })

  await openBranches(page, org, next)
  await expect(row(page, 'next').locator('[data-ahead="1"][data-behind="1"]')).toBeVisible()
  await expect(row(page, 'next').locator('[data-last-change]')).toContainText('Olivia Owner')
  await expect(row(page, 'main').locator('[data-last-change]')).toContainText('Eddie Editor')
  await expect(page.locator('[data-branches-about]')).toContainText(say('studio.branches.notSeen', { name: 'Eddie Editor', branch: 'main' }))
  await expectAccessible(page)
  await expectNoSidewaysScroll(page, 'the branches')
  await shot(page, 'branches')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the branches in ${width} px`)
    await expect(row(page, 'main').getByRole('link', { name: say('studio.branches.goThereTo', { name: 'main' }) })).toBeVisible()
    await shot(page, `branches-${width}`)
  }
  await expectAccessible(page)
  await page.setViewportSize({ width: 1440, height: 900 })

  // what is different, from the words of the list
  await row(page, 'next').locator('[data-compare-branch]').click()
  await expect(page.locator('[data-comparison]')).toBeVisible()
  await expect(page.locator(`[data-comparison-of="${project.id}"]`)).toBeVisible()
  await expect(page.getByRole('heading', { name: say('studio.branches.compare.title', { to: '2', from: '2', branch: 'main' }) })).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'comparison')
})

test('the dialogs: names that Git does not take, an older version, another name, deleting and bringing back', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/409 \(Conflict\)|404 \(Not Found\)/)
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refunds', files)
  await colleagueSaves(page, org, project, 1, changeAgent(files, 'The second one'))
  await openBranches(page, org, project)
  await page.locator('[data-new-branch]').click()
  const form = dialog(page, 'make-branch')
  await expect(nameField(form)).toBeFocused()
  await send(form).click()
  await expect(form).toContainText(en('studio.branches.name.empty'))
  await expect(nameField(form)).toBeFocused()
  for (const [name, key] of [
    ['with space', 'space'], ['/begins', 'slash'], ['a..b', 'dot'], ['-dash', 'dash'], ['fix.lock', 'lock'], ['what?', 'sign'], ['HEAD', 'reserved'], ['a'.repeat(40), 'commit'], ['x'.repeat(201), 'tooLong'], ['Main', 'taken'], ['main/new', 'meets'],
  ] as const) {
    await nameField(form).fill(name)
    await expect(form, name).toContainText(say(`studio.branches.name.${key}`, { name: 'main', max: '200' }))
  }
  await expectAccessible(page)
  await shot(page, 'new-branch')
  await nameField(form).fill('fix/größen')
  await form.locator('[data-branch-version]').fill('3')
  await send(form).click()
  await expect(form).toContainText(say('studio.branches.make.versionWrong', { version: '2' }))
  await expect(form.locator('[data-branch-version]')).toBeFocused()
  await form.locator('[data-branch-version]').fill('1')
  await send(form).click()
  await expect(row(page, 'fix/größen')).toHaveAttribute('data-here', 'true')
  await expect(page.locator('[data-branches-said]')).toHaveText(say('studio.branches.done.made', { name: 'fix/größen' }))
  await expect(row(page, 'fix/größen').locator('[data-ahead="0"][data-behind="1"]')).toBeVisible()
  expect(await titleIn(page, org, here(page))).toBe('Reads the letter of the customer')

  // another name: the page stays where it is
  const { id } = here(page)
  await doWith(page, 'fix/größen', 'rename')
  await expect(nameField(dialog(page, 'rename-branch'))).toHaveValue('fix/größen')
  await nameField(dialog(page, 'rename-branch')).fill('sizes')
  await send(dialog(page, 'rename-branch')).click()
  await expect(row(page, 'sizes')).toHaveAttribute('data-here', 'true')
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'sizes')
  expect(here(page).id).toBe(id)
  // somebody gave it another name meanwhile
  await doWith(page, 'sizes', 'rename')
  await platformClient(page.request).call('studio.branches.rename', { params: { orgId: org.id, projectId: project.id, branchId: id }, body: { name: 'formats', was: 'sizes' } })
  await nameField(dialog(page, 'rename-branch')).fill('shapes')
  await send(dialog(page, 'rename-branch')).click()
  await expect(dialog(page, 'rename-branch').locator('[data-branch-refused="studio.branches.errors.changed"]')).toBeVisible()
  await expect(nameField(dialog(page, 'rename-branch'))).toHaveValue('shapes')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(row(page, 'formats')).toBeVisible()

  // deleting says what is on no other branch, and a version that comes meanwhile is not deleted unseen
  await colleagueSaves(page, org, { id }, 1, changeAgent(files, 'Only here'))
  await page.reload()
  await doWith(page, 'formats', 'delete')
  await expect(dialog(page, 'delete-branch').locator('[data-not-merged="1"]')).toHaveText(en('studio.branches.delete.notMerged_one'))
  await expectAccessible(page)
  await colleagueSaves(page, org, { id }, 2, changeAgent(files, 'Only here, and newer'))
  await dialog(page, 'delete-branch').getByRole('button', { name: en('studio.branches.delete.button') }).click()
  await expect(dialog(page, 'delete-branch')).toContainText(en('studio.branches.errors.newer'))
  await page.keyboard.press('Escape')
  await page.reload()
  await doWith(page, 'formats', 'delete')
  await expect(dialog(page, 'delete-branch').locator('[data-not-merged="2"]')).toBeVisible()
  await dialog(page, 'delete-branch').getByRole('button', { name: en('studio.branches.delete.button') }).click()
  // it was the branch of this page: the main one is there now
  await expect(page).toHaveURL(new RegExp(`${project.id}/git`))
  await expect(page.locator('[data-branches="1"]')).toBeVisible()
  await expect(switchTo(page)).toHaveCount(0)
  // the main one cannot be deleted here
  await row(page, 'main').getByRole('button', { name: say('studio.branches.more', { name: 'main' }) }).click()
  await expect(page.locator('[data-branch-action="rename"]')).toBeVisible()
  await expect(page.locator('[data-branch-action="delete"]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // an old link says what happened, and leads on
  await page.goto(codePath(org, { id }))
  await expect(page.locator('[data-project-deleted]')).toContainText(say('studio.branches.gone.titleOf', { name: 'formats' }))
  await expectAccessible(page)
  await page.locator('[data-to-main]').click()
  await expect(page).toHaveURL(new RegExp(`${project.id}/git`))
  await page.locator('[data-deleted-branches="1"] summary').click()
  await page.locator('[data-deleted-branch="formats"] [data-bring-back]').click()
  await expect(row(page, 'formats').locator('[data-ahead="2"][data-behind="1"]')).toBeVisible()
  await expect(page.locator('[data-branches-said]')).toHaveText(say('studio.branches.done.back', { name: 'formats' }))
  await expect(page.locator('[data-deleted-branches]')).toHaveCount(0)
  expect(await titleIn(page, org, { id })).toBe('Only here, and newer')
})

test('a protected branch is changed by those who may release it, and only a branch that may be released is', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refunds', files)
  await openBranches(page, org, project)
  await doWith(page, 'main', 'rules')
  const rules = dialog(page, 'branch-rules')
  await expect(rules.locator('[data-branch-rule="protected"]')).not.toBeChecked()
  await expect(rules.locator('[data-branch-rule="mayRelease"]')).toBeChecked()
  await expectAccessible(page)
  await rules.locator('[data-branch-rule="protected"]').check()
  await send(rules).click()
  await expect(row(page, 'main').locator('[data-protected]')).toBeVisible()

  await as(browser, EDITOR, async (theirs) => {
    await theirs.goto(projectPath(org, project))
    const note = theirs.locator('[data-protected-branch="main"]')
    await expect(note).toBeVisible()
    await expectAccessible(theirs)
    // whoever looks at the text cannot write into it
    await theirs.goto(codePath(org, project, AGENT))
    await expect(text(theirs, AGENT)).toHaveAttribute('aria-readonly', 'true')
    expect(await refusal(colleagueSaves(theirs, org, project, 1, changeAgent(files, 'Around the rule')))).toEqual([409, 'conflict'])
    // from there to the page about the branches, and a branch of their own
    await note.locator('[data-to-branches]').click()
    await expect(theirs.locator('[data-branches-part][data-ready]')).toBeVisible()
    await expect(row(theirs, 'main').getByRole('button')).toHaveCount(0)
    await makeInDialog(theirs, 'fix/amount')
    const fix = here(theirs)
    await expect(theirs.locator('[data-protected-branch]')).toHaveCount(0)
    await theirs.goto(codePath(org, fix, AGENT))
    await cursorBehind(theirs, AGENT, 'title: Reads the letter')
    await theirs.keyboard.type(', and repairs it')
    await theirs.locator('[data-save-code]').click()
    await saved(theirs, 2)
    // an editor says nothing about rules
    await openBranches(theirs, org, fix)
    await row(theirs, 'fix/amount').getByRole('button', { name: say('studio.branches.more', { name: 'fix/amount' }) }).click()
    await expect(theirs.locator('[data-branch-action="delete"]')).toBeVisible()
    await expect(theirs.locator('[data-branch-action="rules"]')).toHaveCount(0)
    await theirs.keyboard.press('Escape')

    // a release for the real work does not come from it, and the page says so and where that is decided
    await theirs.goto(`${projectPath(org, fix)}/releases`)
    const need = theirs.locator('[data-need="branch"]')
    await expect(need).toHaveAttribute('data-ok', 'false')
    await expect(need).toContainText('fix/amount')
    await shot(theirs, 'release-from-a-branch')
    await openBranches(page, org, project)
    await doWith(page, 'fix/amount', 'rules')
    await rules.locator('[data-branch-rule="mayRelease"]').check()
    await send(rules).click()
    await expect(row(page, 'fix/amount').locator('[data-may-release]')).toBeVisible()
    await theirs.reload()
    await expect(need).toHaveAttribute('data-ok', 'true')
  })

  await as(browser, VIEWER, async (theirs) => {
    await openBranches(theirs, org, project)
    await expect(theirs.locator('[data-branches="2"]')).toBeVisible()
    await expect(theirs.locator('[data-new-branch]')).toHaveCount(0)
    await expect(theirs.locator('tr[data-branch]').getByRole('button')).toHaveCount(0)
    // they may look at every branch
    await row(theirs, 'fix/amount').getByRole('link', { name: say('studio.branches.goThereTo', { name: 'fix/amount' }) }).click()
    await expect(switchTo(theirs)).toHaveAttribute('data-branch-switch', 'fix/amount')
    await expect(theirs.locator('[data-protected-branch]')).toHaveCount(0)
    expect((await refusal(make(theirs.request, org, project, { name: 'mine' })))[0]).toBe(403)
  })
})

test('text that is not saved while somebody goes to another branch, two tabs, Back and Forward', async ({ page, org }) => {
  test.slow()
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refunds', files)
  const next = await make(page.request, org, project, { name: 'next' })
  await page.goto(codePath(org, next, AGENT))
  await cursorBehind(page, AGENT, 'title: Reads the letter')
  await page.keyboard.type(' slowly')
  await expect(bar(page)).toBeVisible()
  const leave = page.locator('[data-settings-dialog="leave-code"]')
  await switchTo(page).click()
  await page.locator('[data-switch-to="main"]').click()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: en('studio.code.leave.stay') }).click()
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'next')
  await expect(text(page, AGENT)).toContainText('customer slowly')
  // saved while leaving: on the branch where it was written
  await switchTo(page).click()
  await page.locator('[data-switch-to="main"]').click()
  await leave.getByRole('button', { name: en('studio.code.leave.save') }).click()
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'main')
  await expect(page).toHaveURL(new RegExp(`${project.id}/code`))
  await expect.poll(() => titleIn(page, org, next)).toBe('Reads the letter of the customer slowly')
  expect(await titleIn(page, org, project)).toBe('Reads the letter of the customer')

  // Back and Forward go from branch to branch
  await page.goBack()
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'next')
  await expect(text(page, AGENT)).toContainText('customer slowly')
  await page.goForward()
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'main')

  // two tabs of one person: what is written in one and not saved is not offered on the other branch
  const other = await page.context().newPage()
  await other.goto(codePath(org, next, AGENT))
  await cursorBehind(other, AGENT, 'title: Reads the letter')
  await other.keyboard.type(' again')
  await expect(bar(other)).toBeVisible()
  await page.goto(codePath(org, project, AGENT))
  await expect(text(page, AGENT)).toContainText('title: Reads the letter of the customer')
  await expect(text(page, AGENT)).not.toContainText('slowly')
  await expect(bar(page)).toHaveCount(0)
  await other.locator('[data-save-code]').click()
  await saved(other, 3)
  expect((await listOf(page.request, org, project)).branches.map(({ name, version, ahead, behind }) => [name, version, ahead, behind])).toEqual([['main', 1, 0, 0], ['next', 3, 2, 0]])
  await other.close()
})

test('the whole way with the keyboard, and pressing twice makes one branch', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await openBranches(page, org, project)
  const hands = new Hands(page, false)
  await hands.press(page.locator('[data-new-branch]'))
  await expect(nameField(dialog(page, 'make-branch'))).toBeFocused()
  // Escape closes, and the button has the focus again
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'make-branch')).toHaveCount(0)
  await expect(page.locator('[data-new-branch]')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('next')
  const asked: string[] = []
  page.on('request', (request) => void (request.method() === 'POST' && request.url().endsWith('/branches') && asked.push(request.url())))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(row(page, 'next')).toHaveAttribute('data-here', 'true')
  expect(asked).toHaveLength(1)
  expect((await listOf(page.request, org, project)).branches).toHaveLength(2)

  // the branch in the bar
  await hands.press(switchTo(page))
  await expect(page.locator('[data-switch-branches="2"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(switchTo(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-switch-branches="2"]')).toBeVisible()
  // the menu takes a key only a moment after its branches are drawn: a hand that is this quick presses again
  await expect(async () => { await page.keyboard.press('Home'); await expect(page.locator('[data-switch-to="main"]')).toBeFocused({ timeout: 500 }) }).toPass({ timeout: 15_000 })
  await page.keyboard.press('Enter')
  await expect(switchTo(page)).toHaveAttribute('data-branch-switch', 'main')

  // the menu of a branch, its rules, and the focus afterwards
  const more = row(page, 'next').getByRole('button', { name: say('studio.branches.more', { name: 'next' }) })
  await hands.press(more)
  await expect(page.locator('[data-branch-action="rename"]')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-branch-action="rules"]')).toBeFocused()
  await page.keyboard.press('Enter')
  const rules = dialog(page, 'branch-rules')
  await hands.mark(rules.locator('[data-branch-rule="mayRelease"]'))
  await hands.press(send(rules))
  await expect(row(page, 'next').locator('[data-may-release]')).toBeVisible()
  await expect(more).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('End')
  await expect(page.locator('[data-branch-action="delete"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await hands.press(dialog(page, 'delete-branch').getByRole('button', { name: en('studio.branches.delete.button') }))
  await expect(page.locator('[data-branches="1"]')).toBeVisible()
  // the focus is on something of the page, not lost
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
})

test('words of any kind fit at every width, and what somebody typed is shown as text', async ({ page, org }) => {
  test.slow()
  const title = `<b>Über</b> 退款 🧾 \u05e9\u05dc\u05d5\u05dd ${'sehrlangerName'.repeat(11)}`.slice(0, 200)
  const project = await makeProject(page.request, org, title, example('refund'))
  const names = ['Über-Größe/退款-🧾', '\u05e9\u05dc\u05d5\u05dd/\u05e2\u05d5\u05dc\u05dd', 'w'.repeat(200), "it's&amp;{{name}}-$t(common.cancel)"]
  let last = project as Of
  for (const name of names) last = await make(page.request, org, project, { name })
  await openBranches(page, org, last)
  await expect(page.locator(`[data-branches="${names.length + 1}"]`)).toBeVisible()
  for (const name of names) await expect(page.locator('tr[data-branch] th').getByText(name, { exact: true })).toBeVisible()
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `words of any kind in ${width} px`)
    await switchTo(page).click()
    await expect(page.locator('[data-switch-branches]')).toBeVisible()
    await expectNoSidewaysScroll(page, `the menu of the branches in ${width} px`)
    await shot(page, `words-${width}`)
    await page.keyboard.press('Escape')
  }
  await expectAccessible(page)
  await doWith(page, names[2]!, 'delete')
  await expect(dialog(page, 'delete-branch')).toContainText(names[2]!)
  await expectNoSidewaysScroll(page, 'the dialog in 320 px')
  await shot(page, 'delete-320')
})

test('slow answers, errors, a lost line, and a sign-in that ends: what was typed is still there', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/500 \(Internal Server Error\)|net::ERR_FAILED|401 \(Unauthorized\)/)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.route('**/branches', async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(gitPath(org, project))
  await expect(page.getByText(en('studio.branches.reading')).first()).toBeAttached()
  await expect(page.locator('[data-branches-part][data-ready]')).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/branches')
  await page.route('**/branches', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await page.reload()
  const again = page.locator('[data-branches-part]').getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expect(page.locator('main')).not.toContainText('a word of the service')
  await page.unroute('**/branches')
  await again.click()
  await expect(page.locator('[data-branches="1"]')).toBeVisible()

  // the line is lost while a branch is made: the same press again makes one
  await page.locator('[data-new-branch]').click()
  const form = dialog(page, 'make-branch')
  await nameField(form).fill('next')
  let reached = 0
  await page.route('**/branches', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    reached++
    await route.fetch()
    await route.abort()
  })
  await send(form).click()
  await expect(form.getByRole('alert')).toBeVisible()
  await expect(nameField(form)).toHaveValue('next')
  await page.unroute('**/branches')
  expect(reached).toBeGreaterThan(0)
  // the list behind the form knows the branch by then, and the form does not say that somebody has taken its name
  await expect(page.locator('[data-branches="2"]')).toBeAttached({ timeout: 25_000 })
  await send(form).click()
  await expect(row(page, 'next')).toHaveAttribute('data-here', 'true')
  expect((await listOf(page.request, org, project)).branches).toHaveLength(2)

  // the sign-in ends while the form is open
  await page.locator('[data-new-branch]').click()
  await nameField(form).fill('later')
  await signInEnds(page, send(form))
  await signInAs(page, org.owner.email, gitPath(org, project), { fresh: true })
  await openBranches(page, org, project)
  await page.locator('[data-new-branch]').click()
  await expect(nameField(form)).toHaveValue('later')
  await send(form).click()
  await expect(row(page, 'later')).toHaveAttribute('data-here', 'true')
})

test('200 branches: the first ones are drawn, the search finds each, the page is there in a second, and no more can be made', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Many', example('refund'))
  // one at a time: each takes the next place among the branches of the project
  for (let n = 1; n < 200; n++) await make(page.request, org, project, { name: `work/${String(n).padStart(3, '0')}` })
  const took: number[] = []
  for (let look = 0; look < 6; look++) {
    const from = performance.now()
    await page.goto(gitPath(org, project))
    await expect(page.locator('[data-branches="200"]')).toBeVisible()
    took.push(performance.now() - from)
  }
  test.info().annotations.push({ type: 'opening the page with 200 branches', description: `${took.map(Math.round).join(', ')} ms` })
  const rows = page.locator('tr[data-branch]')
  await expect(rows).toHaveCount(50)
  await page.locator('[data-more-branches]').press('Enter')
  await expect(rows).toHaveCount(100)
  await expect(page.locator('[data-new-branch]')).toBeDisabled()
  await page.locator('[data-find-branch]').fill('work/017')
  await expect(rows).toHaveCount(1)
  await expect(page.locator('[data-found-branches="1"]')).toBeAttached()
  await page.locator('[data-find-branch]').fill('nothing like it')
  await expect(page.locator('[data-found-branches="0"]')).toContainText('0')
  await page.locator('[data-find-branch]').fill('')
  await expectAccessible(page)
  expect((await refusal(make(page.request, org, project, { name: 'one-more' })))[0]).toBe(422)
  // the menu in the bar has some of them, and leads to all
  await switchTo(page).click()
  await expect(page.locator('[data-switch-to]')).toHaveCount(12)
  await expect(page.locator('[data-all-branches]')).toHaveText(say('studio.branches.switch.all', { number: '200' }))
})

test('@speed in a project of 200 files another branch is there in less than a second', async ({ page, org }) => {
  test.slow()
  const many = Array.from({ length: 200 }, (_, n) => ({ path: `skills/skill-${String(n).padStart(4, '0')}/SKILL.md`, content: `---\nname: skill-${n}\ndescription: Number ${n}\n---\nDo ${n}.\n` }))
  const files = [...example('refund'), ...many]
  const project = await makeProject(page.request, org, 'Many', files)
  const next = await make(page.request, org, project, { name: 'next' })
  await colleagueSaves(page, org, next, 1, changeAgent(files, 'Another one'))
  const took: number[] = []
  await page.goto(projectPath(org, project))
  await expect(page.locator('[data-step]').first()).toBeVisible()
  for (let look = 0; look < 10; look++) {
    const [name, id] = look % 2 === 0 ? ['next', next.id] : ['main', project.id]
    await switchTo(page).click()
    await expect(page.locator(`[data-switch-to="${name}"]`)).toBeVisible()
    const from = performance.now()
    await page.locator(`[data-switch-to="${name}"]`).click()
    await expect(page.locator(`[data-studio-project="${id}"][data-ready]`)).toBeVisible()
    await expect(page.locator('[data-step]').first()).toBeVisible()
    took.push(performance.now() - from)
  }
  test.info().annotations.push({ type: 'switching the branch in a project of 200 files', description: `${took.map(Math.round).join(', ')} ms` })
  if (await budgetCounts(page)) expect(took.toSorted((a, b) => a - b)[Math.floor(took.length / 2)]!).toBeLessThan(1_000)
})

test('one branch looks as before, and with the switch off nothing of it shows', async ({ page, org }) => {
  test.slow()
  const project: StudioProject = await makeProject(page.request, org, 'Refunds', example('refund'))
  for (const view of ['', '/code', '/versions', '/releases', '/tests'] as const) {
    await page.goto(`${projectPath(org, project)}${view}`)
    await expect(page.locator(`[data-studio-project="${project.id}"][data-ready]`)).toBeVisible()
    await expect(switchTo(page)).toHaveCount(0)
    await expect(page.locator('[data-protected-branch], [data-release-branch]')).toHaveCount(0)
  }
  const next = await make(page.request, org, project, { name: 'next' })
  // the lists of projects have it once
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.getByRole('link', { name: 'Refunds' }).first()).toBeVisible()
  const { projects } = await platformClient(page.request).call('studio.projects.list', { params: { orgId: org.id } })
  expect(projects.map(({ id }) => id)).toEqual([project.id])

  await page.goto('about:blank')
  await setGaps(page.request, org, 'lib', false)
  await page.goto(gitPath(org, project))
  await expect(page.locator(`[data-studio-project="${project.id}"][data-ready]`)).toBeVisible()
  await expect(page.locator('[data-branches-part]')).toHaveCount(0)
  await expect(switchTo(page)).toHaveCount(0)
  const params = { orgId: org.id, projectId: project.id }
  const { call } = platformClient(page.request)
  for (const ask of [() => listOf(page.request, org, project), () => make(page.request, org, project, { name: 'x' }), () => call('studio.branches.delete', { params: { ...params, branchId: next.id }, query: { version: 1 } })]) {
    expect(await refusal(ask())).toEqual([403, 'feature_disabled'])
  }
})
