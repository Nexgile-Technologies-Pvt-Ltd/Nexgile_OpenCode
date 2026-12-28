/**
 * SCP-8, the business case of a feedback theme, in the web app on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`):
 *
 * - A project without cases: one empty section on a theme's page, and no word of cases in the list of themes.
 * - An Editor writes a case from the keyboard: a number needs its unit, a number nobody marked is a guess, one from an
 *   item links to it, "Value not measurable yet" stays until there is an amount and a way to measure it, and markup is
 *   text. Compare puts two cases side by side, sorts them by cost and by value, and keeps the choice in the address.
 *   A no needs a reason and offers a drafted answer; changing it needs a new reason, and both stay in the history. A yes
 *   makes a spec that starts with the case.
 * - Two people on one case: the second one's words stay in the form, and they choose.
 * - A Viewer reads all of it without a button; no serious or critical axe issue on both pages; at 320 px no sideways
 *   scroll.
 * - All of it on the screens of before and on the new ones, where the case is under **More** of the theme (FDB-2): folded away while
 *   nothing stands in it, open from the start as soon as something does.
 * The dates (Later comes back, the question after the release), the rights and the limits in full are in
 * `apps/platform-api/src/feedback/__tests__/theme-cases.integration.ts`.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { hasTool, pressTool, toolOrMenu } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const SECOND = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

/** Markup that would run if it were ever made into elements. */
const MARKUP = '<img src=x onerror="window.__caseHit=1">'

const section = (page: Page) => page.locator('[data-theme-case]')
const field = (page: Page, name: string) => section(page).locator(`[data-case-field="${name}"] dd`)
const form = (page: Page) => page.locator('[data-case-form]')
const text = (page: Page, name: string) => form(page).locator(`textarea[name="${name}"]`)
const number = (page: Page, name: 'people' | 'valueAmount' | 'cost', part: 'amount' | 'unit' | 'basis' | 'from') => form(page).locator(`[data-case-number-field="${name}"] [id$="-${name}-${part}"]`)
const themesPath = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/feedback/themes`

async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

async function world(browser: Parameters<Parameters<typeof test>[2]>[0]['browser'], specsTeam: Parameters<Parameters<typeof test>[2]>[0]['specsTeam'], key: string, isNew: boolean) {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: SECOND, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Theme cases', key })
  for (const [email, role] of [[EDITOR, 'editor'], [SECOND, 'editor'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  await setNewScreens(team, isNew)
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const make = async (title: string, n: number) => (await client.call('specs.themes.create', { params: at, body: { title } }, { idempotencyKey: `e2e-case-${project.id}-${n}` })).theme
  const open = async (page: Page, themeKey: string) => {
    await openShown(page, team, `${themesPath(team, project.key)}/${themeKey}`, page.locator(`[data-theme-page="${themeKey}"]`))
    // a case that is there shows by itself; without one the person opens where it is written
    if (isNew && (await page.locator('[data-desk-more="closed"]').count()) > 0) await page.locator('[data-desk-more-toggle]').click()
  }
  return { team, project, client, at, make, open }
}

for (const isNew of [false, true]) {
  const on = isNew ? ', new screens' : ''

  test(`SCP-8${on}: an Editor writes two cases, compares them, says no with a reason and then yes with a new one; a Viewer reads; axe; 320 px`, async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, project, client, at, make, open } = await world(browser, specsTeam, 'CSE', isNew)
    const exportsTheme = await make('Slow exports', 1)
    const dark = await make('Dark mode', 2)
    const { item } = await client.call('specs.feedback.submit', { params: at, body: { title: 'Exports take 20 minutes', body: 'All 40 people of our team wait for exports.' } }, { idempotencyKey: `e2e-case-item-${project.id}` })
    const { item: sent } = await client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: item.id } })
    await client.call('specs.feedback.update', { params: { orgId: team.orgId, itemId: item.id }, body: { themeId: exportsTheme.id, updatedAt: sent.updatedAt } })

    const editor = team.people[EDITOR]!.page
    let dialogs = 0
    editor.on('dialog', (d) => void d.dismiss().then(() => dialogs++))
    // no cases yet: nothing in the list, one empty section on the theme's page
    await openShown(editor, team, themesPath(team, project.key), editor.locator(`[data-theme-row="${dark.key}"]`))
    await expect(editor.locator('[data-case-state]')).toHaveCount(0)
    expect(await hasTool(editor, '[data-themes-compare]')).toBe(false)
    await open(editor, exportsTheme.key)
    await expect(section(editor)).toHaveAttribute('data-theme-case', 'none')
    await expect(section(editor).locator('[data-case-empty]')).toHaveText(en('specs.cases.empty'))
    await expect(section(editor).locator('[data-case-field]')).toHaveCount(0)

    // the form opens on its first field; Cancel leaves nothing behind
    await section(editor).locator('[data-case-start]').click()
    await expect(form(editor).locator('[data-case-set-state]')).toBeFocused()
    await text(editor, 'problem').fill('Not this one')
    await form(editor).locator('[data-case-cancel]').click()
    await expect(section(editor).locator('[data-case-empty]')).toBeVisible()
    await section(editor).locator('[data-case-start]').click()
    await expect(text(editor, 'problem')).toHaveValue('')
    await expectNoSeriousViolations(editor)

    await text(editor, 'problem').fill(`People wait for exports 🛒.\n\n${MARKUP}`)
    await number(editor, 'people', 'amount').fill('40')
    await number(editor, 'people', 'basis').selectOption('given')
    await number(editor, 'people', 'from').fill(item.key)
    // an amount says what it counts, and the field is named and focused
    await number(editor, 'valueAmount', 'amount').fill('12.5')
    await form(editor).locator('[data-case-save]').click()
    await expect(form(editor).locator('[data-case-error="valueAmount"]')).toHaveText(en('specs.cases.errors.unitMissing'))
    await expect(number(editor, 'valueAmount', 'amount')).toBeFocused()
    await number(editor, 'valueAmount', 'unit').fill('hours a month')
    await form(editor).locator('[data-case-cost-kind]').selectOption('M')
    await form(editor).locator('[data-case-save]').press('Enter')
    await expect(section(editor)).toHaveAttribute('data-theme-case', 'idea')
    await expect(field(editor, 'problem')).toContainText(MARKUP)
    await expect(field(editor, 'people').getByRole('link', { name: en('specs.cases.basis.givenBy', { from: item.key }) })).toHaveAttribute('href', new RegExp(`/feedback/${item.key}$`))
    await expect(field(editor, 'valueAmount').locator('[data-case-basis="guess"]')).toHaveText(en('specs.cases.basis.guess'))
    await expect(field(editor, 'valueAmount').locator('[data-case-unmeasurable]')).toHaveText(en('specs.cases.unmeasurable'))
    await expect(field(editor, 'cost')).toHaveText(en('specs.cases.size.M'))
    await expect(field(editor, 'risks')).toHaveText(en('specs.cases.notWritten'))
    // said how it is measured, the value is measurable
    await section(editor).locator('[data-case-edit]').click()
    await expect(number(editor, 'people', 'from')).toHaveValue(item.key)
    await text(editor, 'measure').fill('The time of one export')
    await form(editor).locator('[data-case-set-state]').selectOption('to_decide')
    // the form is longer than the case: after Save the reader still sees the case, also in a low window
    const size = editor.viewportSize()!
    await editor.setViewportSize({ width: size.width, height: 420 })
    await form(editor).locator('[data-case-save]').click()
    await expect(section(editor)).toHaveAttribute('data-theme-case', 'to_decide')
    await expect(section(editor).locator('h3').first()).toBeInViewport()
    await editor.setViewportSize(size)
    await expect(field(editor, 'valueAmount').locator('[data-case-unmeasurable]')).toHaveCount(0)

    // a second case, a cheaper one of less value, made through the API
    const figures = { problem: 'Eyes hurt at night', audience: null, value: null, measure: 'A survey', risks: null, doNothing: null, people: null, valueAmount: { amount: 3, unit: 'hours a month', basis: 'guess', from: null }, cost: { size: 'S' } } as const
    await client.call('specs.themeCases.save', { params: { orgId: team.orgId, themeId: dark.id }, body: { ...figures, state: 'to_decide', updatedAt: null } })

    // compare: from the list; both wait for a decision, so both show, the larger value first
    await openShown(editor, team, themesPath(team, project.key), toolOrMenu(editor, '[data-themes-compare]'))
    await expect(editor.locator(`[data-theme-row="${dark.key}"] [data-case-state="to_decide"]`)).toBeVisible()
    await pressTool(editor, '[data-themes-compare]')
    const columns = async () => await editor.locator('[data-compare-column]').evaluateAll((els) => els.map((e) => e.getAttribute('data-compare-column')))
    await expect.poll(columns, { timeout: 15_000 }).toEqual([exportsTheme.key, dark.key])
    await expect(editor.locator('[data-compare-row="asked"] td').first()).toHaveText(en('specs.cases.compare.items_one', { count: 1 }))
    await expectNoSeriousViolations(editor)
    await editor.locator('[data-compare-sort]').selectOption('cost')
    await expect.poll(columns).toEqual([dark.key, exportsTheme.key])
    await editor.locator(`[data-compare-choice="${dark.key}"]`).uncheck()
    await expect.poll(columns).toEqual([exportsTheme.key])
    expect(new URL(editor.url()).search).toBe(`?themes=${exportsTheme.number}&sort=cost`)
    await reloadShown(editor, team, editor.locator('[data-compare-table]'))
    await expect.poll(columns).toEqual([exportsTheme.key])
    await expect(editor.locator('[data-compare-sort]')).toHaveValue('cost')
    await editor.locator(`[data-compare-choice="${exportsTheme.key}"]`).uncheck()
    await expect(editor.locator('[data-compare-nothing]')).toBeVisible()
    await editor.locator(`[data-compare-choice="${dark.key}"]`).check()
    // to the theme, where it is decided
    await editor.locator(`[data-compare-open="${dark.key}"]`).click()
    await expect(section(editor)).toHaveAttribute('data-theme-case', 'to_decide')
    await expect(section(editor).getByRole('heading', { name: en('specs.cases.heading') })).toBeFocused()

    // no: only with a choice and a reason
    const decide = section(editor).locator('[data-case-decide-form]')
    await section(editor).locator('[data-case-decide]').click()
    await decide.locator('[data-case-decide-save]').click()
    await expect(decide.locator('[data-case-error="decision"]')).toHaveText(en('specs.cases.errors.choose'))
    await decide.locator('[data-case-choice="later"]').check()
    await decide.locator('[data-case-decide-save]').click()
    await expect(decide.locator('[data-case-error="laterOn"]')).toHaveText(en('specs.cases.errors.laterOn'))
    await expect(decide.locator('[data-case-later-on]')).toBeFocused()
    await decide.locator('[data-case-choice="no"]').check()
    await decide.locator('[data-case-decide-save]').click()
    await expect(decide.locator('[data-case-error="reason"]')).toHaveText(en('specs.cases.errors.reasonMissing'))
    await expectNoSeriousViolations(editor)
    await decide.locator('[data-case-reason-input]').fill('Too few people ask for it.')
    await decide.locator('[data-case-decide-save]').dblclick()
    await expect(section(editor)).toHaveAttribute('data-theme-case', 'no')
    await expect(section(editor).locator('[data-case-reason]')).toHaveText('Too few people ask for it.')
    await expect(section(editor).locator('[data-case-edit], [data-case-remove]')).toHaveCount(0)
    // a drafted answer, for the person to send
    await section(editor).locator('[data-case-answer]').click()
    await expect(section(editor).locator('[data-case-answer-text]')).toHaveValue(/“Dark mode”[\s\S]*Too few people ask for it\./)
    await section(editor).locator('[data-case-answer-draft]').getByRole('button', { name: en('specs.cases.answer.close'), exact: true }).click()

    // changed: the same reason is refused, a new one is taken, and the first stays (one decision, though pressed twice)
    await section(editor).locator('[data-case-change-decision]').click()
    await decide.locator('[data-case-choice="yes"]').check()
    await decide.locator('[data-case-reason-input]').fill('too few  people ask for it.')
    team.people[EDITOR]!.consoleGuard.allow(/\/case\/decisions$/)
    await decide.locator('[data-case-decide-save]').click()
    await expect(decide.locator('[data-case-error="reason"]')).toHaveText(en('specs.cases.errors.reasonSame'))
    await decide.locator('[data-case-reason-input]').fill('A customer pays for it.')
    await decide.locator('[data-case-decide-save]').click()
    await expect(section(editor)).toHaveAttribute('data-theme-case', 'yes')
    await section(editor).locator('[data-case-history] summary').click()
    await expect(section(editor).locator('[data-case-history-entry]')).toHaveCount(2)
    await expect(section(editor).locator('[data-case-history-entry="no"]')).toContainText('Too few people ask for it.')
    await expectNoSeriousViolations(editor)

    // the Viewer reads the same and changes nothing
    const viewer = team.people[VIEWER]!.page
    await viewer.setViewportSize({ width: 320, height: 700 })
    await open(viewer, dark.key)
    await expect(section(viewer)).toHaveAttribute('data-theme-case', 'yes')
    await expect(section(viewer).locator('[data-case-reason]')).toHaveText('A customer pays for it.')
    await expect(section(viewer).getByRole('button')).toHaveCount(0)
    await noSidewaysScroll(viewer)
    await expectNoSeriousViolations(viewer)
    await openShown(viewer, team, `${themesPath(team, project.key)}/compare?themes=1,2`, viewer.locator('[data-compare-table]'))
    await noSidewaysScroll(viewer)
    await expectNoSeriousViolations(viewer)

    // at 320 px the Editor's forms fit
    await editor.setViewportSize({ width: 320, height: 700 })
    await open(editor, exportsTheme.key)
    await section(editor).locator('[data-case-edit]').click()
    await noSidewaysScroll(editor)
    await form(editor).locator('[data-case-cancel]').click()
    await section(editor).locator('[data-case-decide]').click()
    await noSidewaysScroll(editor)
    await editor.setViewportSize({ width: 1280, height: 800 })

    // a yes makes a spec that starts with its case
    await open(editor, dark.key)
    await section(editor).locator('[data-case-create-spec]').click()
    // the link to it is above the theme's details: the page shows it
    const made = editor.locator('[data-theme-outcome] a')
    await expect(made).toBeInViewport()
    await made.click()
    await expect(editor.locator('[data-spec-page]')).toBeVisible({ timeout: 30_000 })
    await expect(editor.locator('[data-editor-ready="true"]')).toContainText('Eyes hurt at night', { timeout: 30_000 })
    expect(await editor.evaluate(() => (window as unknown as { __caseHit?: number }).__caseHit ?? 0)).toBe(0)
    expect(dialogs, 'no markup opened a dialog').toBe(0)
  })

  test(`SCP-8${on}: two people on one case: the second one’s words stay, and they take the case as it is or save over it; a decision meanwhile cannot be written over`, async ({ browser, specsTeam }) => {
    test.setTimeout(120_000)
    const { team, client, make, open } = await world(browser, specsTeam, 'CSC', isNew)
    const theme = await make('Slow exports', 1)
    const editor = team.people[EDITOR]!.page
    const second = team.people[SECOND]!.page
    for (const email of [EDITOR, SECOND]) team.people[email]!.consoleGuard.allow(/\/case$/)
    await open(editor, theme.key)
    await open(second, theme.key)
    await section(editor).locator('[data-case-start]').click()
    await section(second).locator('[data-case-start]').click()
    await text(editor, 'problem').fill('From the first')
    await form(editor).locator('[data-case-save]').click()
    await expect(field(editor, 'problem')).toHaveText('From the first')
    await text(second, 'problem').fill('From the second')
    await form(second).locator('[data-case-save]').click()
    await expect(form(second).locator('[data-case-conflict]')).toContainText(en('specs.cases.errors.conflict'))
    await expect(text(second, 'problem')).toHaveValue('From the second')
    await form(second).locator('[data-case-conflict-over]').click()
    await expect(field(second, 'problem')).toHaveText('From the second')

    // the first one has the old case open: they take the case as it is now
    await section(editor).locator('[data-case-edit]').click()
    await text(editor, 'risks').fill('Mine')
    await form(editor).locator('[data-case-save]').click()
    await form(editor).locator('[data-case-conflict-reload]').click()
    await expect(field(editor, 'problem')).toHaveText('From the second')
    await expect(form(editor)).toHaveCount(0)

    // decided while the second one writes: it cannot be saved over
    await section(second).locator('[data-case-edit]').click()
    await text(second, 'risks').fill('Too late')
    const seen = (await client.call('specs.themes.get', { params: { orgId: team.orgId, themeId: theme.id } })).theme.case!
    await client.call('specs.themeCases.decide', { params: { orgId: team.orgId, themeId: theme.id }, body: { decision: 'no', reason: 'Not now', updatedAt: seen.updatedAt } }, { idempotencyKey: `e2e-case-no-${theme.id}` })
    await form(second).locator('[data-case-save]').click()
    await expect(form(second).locator('[data-case-conflict]')).toContainText(en('specs.cases.errors.decided'))
    await expect(form(second).locator('[data-case-conflict-over]')).toHaveCount(0)
    await expect(text(second, 'risks')).toHaveValue('Too late')
    await form(second).locator('[data-case-conflict-reload]').click()
    await expect(section(second)).toHaveAttribute('data-theme-case', 'no')
  })

  test(`SCP-8${on}: a draft applied from the agent’s answer shows on the open page; words typed meanwhile stay, and saving says the case changed`, async ({ browser, specsTeam }) => {
    test.setTimeout(120_000)
    const { team, client, make, open } = await world(browser, specsTeam, 'CSD', isNew)
    const theme = await make('Refund reasons', 1)
    const editor = team.people[EDITOR]!.page
    team.people[EDITOR]!.consoleGuard.allow(/\/case$/)
    await open(editor, theme.key)
    await expect(section(editor).locator('[data-case-empty]')).toBeVisible()
    const empty = { audience: null, value: null, measure: null, risks: null, doNothing: null, people: null, valueAmount: null, cost: null }
    /** What **Update theme** under an answer does: the server writes the case, and the drawer says so on the window. */
    const applied = async (problem: string) => {
      const seen = (await client.call('specs.themes.get', { params: { orgId: team.orgId, themeId: theme.id } })).theme.case
      await client.call('specs.themeCases.save', { params: { orgId: team.orgId, themeId: theme.id }, body: { ...empty, state: 'working', problem, updatedAt: seen?.updatedAt ?? null } })
      await editor.evaluate((orgId) => window.dispatchEvent(new CustomEvent('nexgile:proposal-applied', { detail: { orgId, kind: 'feedback' } })), team.orgId)
    }
    await applied('From the agent')
    await expect(field(editor, 'problem')).toHaveText('From the agent')

    await section(editor).locator('[data-case-edit]').click()
    await text(editor, 'risks').fill('Typed by hand')
    // the page reads the theme again under the open form
    await Promise.all([editor.waitForResponse((answer) => answer.request().method() === 'GET' && answer.url().endsWith(`/${theme.id}`)), applied('From the agent, again')])
    await expect(text(editor, 'risks')).toHaveValue('Typed by hand')
    await form(editor).locator('[data-case-save]').click()
    await expect(form(editor).locator('[data-case-conflict]')).toContainText(en('specs.cases.errors.conflict'))
    await expect(text(editor, 'risks')).toHaveValue('Typed by hand')
    await form(editor).locator('[data-case-conflict-over]').click()
    await expect(field(editor, 'risks')).toHaveText('Typed by hand')
  })
}
