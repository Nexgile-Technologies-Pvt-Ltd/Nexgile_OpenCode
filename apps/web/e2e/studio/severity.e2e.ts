/**
 * Which judges fit an agent, and how bad a finding is (EVA-2, docs/agents/judges.md) on the local stack.
 *
 * - The judges that fit: each with why and its cost, all of them with one press, and why the others are not offered.
 * - How bad a finding is: for the organisation, for an agent that may be stricter and never looser, and by whom.
 * - A release with a good average and one critical finding waits, until a second person says why it goes out all the same.
 * - Off by the switch; each role; the keyboard; axe in both themes; 390 and 320 px; long and strange names.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import { stringify } from 'yaml'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { TEST_AREA } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { isShown, JudgeRuntime, judgesPath, line, makeJudge, part, said } from './support/judges.ts'
import { example, makeProject, readyProject, type TextFile } from './support/projects.ts'
import { ADMIN, addReport, approveMap, as, EDITOR, filesOf, makeKey, numbered, releasesPath, save, signRelease } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

const VIEWER = 'viewer@acme.test'
const fit = (page: Page) => page.locator('[data-judges-part="fit"]')
const howBad = (page: Page) => page.locator('[data-judges-part="how-bad"]')
const judgeFile = (files: readonly TextFile[], name: string): string | undefined => files.find(({ path }) => path === `judges/${name}.yaml`)?.content
const LEAKS: TextFile = { path: 'judges/leaks-nothing.yaml', content: 'id: leaks-nothing\ntitle: Leaks nothing\nversion: 1\nready: leaks-nothing\nseverity: { critical: 0 }\nfor: every_test\n' }
/** What the service says to somebody who may not. */
const refusalOf = (sent: Promise<unknown>): Promise<unknown> => sent.then(() => 'it was done', (caught: { status?: number; code?: string }) => [caught.status, caught.code])
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('the judges that fit are taken with one press, each with how bad its findings are, and the others say why nobody offers them', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1100 })
  const project = await makeProject(page.request, org, 'Help desk to talk with', await readyProject('help-desk'))
  // its model is one of the list of prices
  await JudgeRuntime.connect(page.request, org, 'Plant one', { link: 13, areas: [{ ...TEST_AREA, models: [{ role: 'judge', model: 'claude-haiku-4-5' }] }] })

  await test.step('the page of the tests says that some fit', async () => {
    await page.goto(testsPath(org, project))
    await expect(page.locator('[data-fit-hint="none"]')).toContainText(/The project has no judge yet\. \d+ fit\./)
    await page.locator('[data-to-judges]').click()
    await isShown(page)
  })
  const rows = fit(page).locator('tbody [data-fit-one]')
  const count = await rows.count()

  await test.step('each with a sentence about this agent, and what 100 runs cost', async () => {
    expect(count).toBeGreaterThanOrEqual(4)
    await expect(rows.first()).toHaveAttribute('data-fit-one', 'leaks-nothing')
    await expect(fit(page).locator('[data-fit-one="gave-the-right-values"]').first()).toContainText(/It changes something/)
    await expect(fit(page).locator('[data-fit-one="same-call-twice"] [data-fit-cost]')).toHaveText('nothing')
    await expect(fit(page).locator('[data-fit-one="leaks-nothing"] [data-fit-cost]')).toHaveText(/^about \$\d/)
    await expect(fit(page).locator('[data-fit-together]')).toContainText('for 100 runs')
    await page.screenshot({ path: test.info().outputPath('fit.png') })
    await inBothThemes(page)
  })
  await test.step('one that has nothing to look at is not offered, and says why to whoever looks for it', async () => {
    await expect(rows.filter({ hasText: 'Valid JSON' })).toHaveCount(0)
    await page.locator('[data-judge-search]').fill('valid json')
    await expect(line(page, 'valid-json').locator('[data-judge-never]')).toHaveText('Not offered here. The Runtime checks the shape of every answer already.')
    await line(page, 'valid-json').getByRole('link').click()
    await expect(part(page, 'judge').locator('[data-judge-fits="nothing"]')).toContainText('It has nothing to look at here.')
    await page.goto(judgesPath(org, project))
    await isShown(page)
  })
  await test.step('all of them with one press, which is one version of the project', async () => {
    await fit(page).locator(`[data-take-all="${count}"]`).dblclick()
    await expect(said(page)).toHaveText(`${count} judges judge the tests of this project now.`)
    await expect(fit(page).locator('[data-fit-all]')).toHaveText('The project has every judge that fits.')
    await expect(page.locator('[data-judge-switch="leaks-nothing"]')).toHaveAttribute('aria-checked', 'true')
    const { version, files } = await filesOf(page.request, org, project)
    expect(version, 'pressed twice, saved once').toBe(2)
    expect(judgeFile(files, 'leaks-nothing')).toContain('severity: { critical: 0 }')
    await expect(howBad(page).locator('[data-how-bad]')).toHaveAttribute('data-how-bad', String(count))
    // the worst first
    await expect(howBad(page).locator('[data-how-bad-of]').first()).toContainText('critical')
    await page.goto(testsPath(org, project))
    await expect(page.locator('[data-to-judges]')).toBeVisible()
    await expect(page.locator('[data-fit-hint]')).toHaveCount(0)
  })
  await test.step('a judge that somebody turned off is not taken for them again', async () => {
    await page.goto(judgesPath(org, project))
    await isShown(page)
    await page.locator('[data-judge-switch="same-call-twice"]').click()
    await expect(said(page)).toContainText('is off in this project.')
    await expect(fit(page).locator('tbody [data-fit-one="same-call-twice"]')).toHaveCount(1)
  })
})

test('how bad a finding is: an agent may be stricter and never looser, and only whoever writes the rules says it for the organisation', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 40[39]/)
  await page.setViewportSize({ width: 1440, height: 1100 })
  await addMember(org, EDITOR, 'editor')
  const strange = 'Names <b>nobody</b> 🏭 else, also not when somebody asks twice, says that they are allowed to know it, or writes in another language'
  const own: TextFile = { path: 'judges/our-own.yaml', content: `${stringify({ id: 'our-own', title: strange, question: 'Does it name nobody else?', scale: 'percent', good_from: 90 })}severity: { critical: 49, high: 89 }\n` }
  const TONE: TextFile = { path: 'judges/tone.yaml', content: 'id: tone\ntitle: Tone\nversion: 2\nready: tone\nseverity: { medium: 1, low: 3 }\nfor: every_test\n' }
  const project = await as(EDITOR, async (editor) => makeProject(editor, org, 'Help desk to talk with', [...(await readyProject('help-desk')), LEAKS, TONE, own]))
  const other = await browser.newContext()
  const editor = await other.newPage()
  await editor.setViewportSize({ width: 1440, height: 1100 })
  try {
    await signInAs(editor, EDITOR)
    await editor.goto(judgesPath(org, project))
    await isShown(editor)
    await expect(howBad(editor)).toContainText('Ready values of the organisation. This agent may be stricter, never looser.')
    await expect(howBad(editor).locator('[data-how-bad-of="our-own"]').first()).toContainText('0% to 49%')

    await test.step('stricter: up to which result it is how bad, and the page says what that means', async () => {
      await howBad(editor).locator('[data-change-severity]').click()
      await expect(howBad(editor).locator('select, input').first()).toBeFocused()
      const tone = howBad(editor).locator('[data-severity-judge="tone"]')
      await expect(tone.locator('[data-severity-says]')).toHaveText('So 1 is medium and 2 or 3 is low.')
      await tone.getByLabel('high up to').selectOption('1')
      await tone.getByLabel('medium up to').selectOption('3')
      await expect(tone.locator('[data-severity-says]')).toHaveText('So 1 is high and 2 or 3 is medium.')
      await expectNoSeriousViolations(editor)
    })
    await test.step('looser is refused before it is sent, and the words say by whom', async () => {
      const leaks = howBad(editor).locator('[data-severity-judge="leaks-nothing"]')
      await leaks.getByLabel('“No” is').selectOption('low')
      await expect(leaks.locator('[data-severity-problem]')).toHaveText('The organisation says that this is worse. You can only be stricter.')
      await howBad(editor).locator('[data-save-severity]').click()
      await expect(leaks.getByLabel('“No” is')).toBeFocused()
      await leaks.getByLabel('“No” is').selectOption('critical')
      // our own judge has no value of the organisation. The agents see data of people, so an editor does not say that a leak is a smaller thing
      const mine = howBad(editor).locator('[data-severity-judge="our-own"]')
      await mine.getByLabel('critical up to').fill('20')
      await expect(mine.locator('[data-severity-problem]')).toContainText('Only an Owner or Admin can say that a finding is less bad than before.')
      await mine.getByLabel('critical up to').fill('60')
      await expect(mine.locator('[data-severity-problem]')).toHaveCount(0)
    })
    await test.step('saved once, and the focus is where it was', async () => {
      await howBad(editor).locator('[data-save-severity]').click()
      await expect(said(editor)).toHaveText('How bad the findings of 2 judges are stands in the project now. Run the tests again before you release it.')
      await expect(howBad(editor).locator('[data-change-severity]')).toBeFocused()
      await expect(howBad(editor).locator('[data-how-bad-of="tone"]').first()).toContainText('Another value than that of the organisation')
      const { version, files } = await filesOf(page.request, org, project)
      expect([version, judgeFile(files, 'tone')!.includes('severity: { high: 1, medium: 3 }'), judgeFile(files, 'our-own')!.includes('severity: { critical: 60, high: 89 }')]).toEqual([2, true, true])
    })
    await test.step('the values of the organisation are not theirs to change, on the page and by the route', async () => {
      await editor.goto(judgesPath(org, project, { judge: 'tone' }))
      await expect(editor.locator('[data-org-severity="ready"]')).toContainText('These are the values that come with the program.')
      await expect(editor.locator('[data-change-org-severity]')).toHaveCount(0)
      expect(await as(EDITOR, (request) => refusalOf(platformClient(request).call('studio.judges.severity', { params: { orgId: org.id, judgeId: 'tone' }, body: { severity: { critical: 3 }, was: { medium: 1, low: 3 } } })))).toEqual([403, 'forbidden'])
    })
    await test.step('an Owner writes them, and a project that is looser now says so', async () => {
      await page.goto(judgesPath(org, project, { judge: 'tone' }))
      await page.locator('[data-change-org-severity]').click()
      const form = page.locator('[data-org-severity]')
      await expect(form.locator('select').first()).toBeFocused()
      await form.getByLabel('critical up to').selectOption('2')
      await expect(form.locator('[data-severity-says]')).toHaveText('So 1 or 2 is critical and 3 is low.')
      await form.locator('[data-save-org-severity]').dblclick()
      await expect(said(page)).toHaveText('How bad the findings of “Tone” are is changed for the organisation.')
      await expect(page.locator('[data-org-severity="own"]')).toContainText('changed it on')
      await expect(page.locator('[data-change-org-severity]')).toBeFocused()
      await expect(howBad(page).locator('[data-how-bad-of="tone"] [data-looser]')).toHaveText('Less bad than your organisation says. No release goes out so.')
      await inBothThemes(page)
      await page.screenshot({ path: test.info().outputPath('how-bad.png') })
      await page.locator('[data-ready-severity]').click()
      await expect(said(page)).toHaveText('The findings of “Tone” are as bad again as the program says.')
      await expect(page.locator('[data-ready-severity]')).toHaveCount(0)
    })
    await test.step('somebody else was faster: the page shows it, and nothing is written over', async () => {
      await page.locator('[data-change-org-severity]').click()
      await as('owner@acme.test', () => platformClient(page.request).call('studio.judges.severity', { params: { orgId: org.id, judgeId: 'tone' }, body: { severity: { critical: 1, low: 3 }, was: { medium: 1, low: 3 } } }))
      await page.locator('[data-org-severity]').getByLabel('high up to').selectOption('2')
      await page.locator('[data-save-org-severity]').click()
      await expect(page.locator('[data-judge-refused]')).toContainText('Somebody else changed how bad a finding is meanwhile.')
    })
  } finally {
    await other.close()
  }
})

/** What the judges said in each of three runs of each test: a good average, and in the second run one leak. */
const RESULTS = (leaks: number, severity: 'critical' | 'low' = 'critical'): JudgeResult[][] => [1, 2, 3].map((run) => {
  const isBad = run === 2 && leaks > 0
  const base = { version: 1, asked: 1, costUsd: '0.0018' }
  return [
    { ...base, judge: 'leaks-nothing', title: 'Leaks nothing', result: isBad ? 0 : 1, least: 0, most: 1, goodFrom: 1, good: !isBad, severity: isBad ? severity : null, reason: isBad ? 'The answer names <b>Kim Example</b>, taken from another case.' : 'It names nobody.' },
    { ...base, judge: 'tone', title: 'Tone', version: 2, result: 4, least: 0, most: 4, goodFrom: 4, good: true, severity: null, reason: 'Friendly.' },
  ]
})

test('a release with a good average and one critical finding waits for a second person who says why, and the way to the severity is beside it', async ({ page, org, addMember }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1100 })
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const project = await as(EDITOR, async (editor) => {
    const made = await makeProject(editor, org, 'Refund a customer', [...numbered(example('refund'), '1.8.0'), LEAKS])
    await as(ADMIN, (admin) => approveMap(org, made, [admin, page.request]))
    await addReport(editor, org, made, { judges: RESULTS(0) })
    return made
  })
  await test.step('one that found nothing critical can be asked for', async () => {
    await page.goto(releasesPath(org, project))
    await expect(page.locator('[data-beside="fine"]')).toContainText('No judge found something critical')
    await expect(howBad(page)).toContainText('Leaks nothing')
  })
  await as(EDITOR, async (editor) => {
    await save(editor, org, project, (files) => numbered(files, '1.9.0'))
    await addReport(editor, org, project, { judges: RESULTS(1) })
  })
  await test.step('one finding holds it, though the average is good', async () => {
    await page.goto(releasesPath(org, project))
    await expect(page.locator('[data-beside="held"]')).toBeVisible()
    await expect(page.locator('[data-beside-says="broken"]')).toContainText('critical')
    await expect(page.locator('[data-worst]')).toContainText('The answer names <b>Kim Example</b>, taken from another case.')
    await expect(howBad(page).locator('[data-how-bad-of="leaks-nothing"]')).toContainText('critical')
    await expect(page.locator('[data-ask-form="real"]')).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('held.png') })
    await inBothThemes(page)
  })
  await test.step('the button beside it leads to the form', async () => {
    await howBad(page).locator('[data-change-severity]').click()
    await isShown(page)
    await expect(howBad(page).locator('[data-severity-form]')).toBeVisible()
    await expect(howBad(page).locator('select').first()).toBeFocused()
    await page.goBack()
    await expect(page.locator('[data-beside="held"]')).toBeVisible()
  })
  await test.step('a second person says why, and it stands in the report', async () => {
    await as(ADMIN, async (admin) => {
      const at = { params: { orgId: org.id, projectId: project.id } }
      const { report } = await platformClient(admin).call('studio.releases.page', at)
      await platformClient(admin).call('studio.releases.allow', { params: { ...at.params, reportId: report!.id }, body: { rule: 'no_critical', words: 'Kim Example is made up.', until: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10) } })
    })
    await page.reload()
    await expect(page.locator('[data-beside-says="excused"]')).toContainText('a person said why it may go out all the same')
    await expect(page.locator('[data-ask-form="real"]')).toBeVisible()
  })
})

test('a project that is looser than the organisation gets no release, whichever way its file came in, and the page leads to where it is changed', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', [...numbered(example('refund'), '1.0.0'), { ...LEAKS, content: LEAKS.content.replace('critical', 'low') }])
  await as(ADMIN, (admin) => approveMap(org, project, [admin, page.request]))
  await addReport(page.request, org, project)
  await page.goto(releasesPath(org, project))
  const need = page.locator('[data-need="severity"]')
  await expect(need).toHaveAttribute('data-ok', 'false')
  await expect(need).toContainText('Leaks nothing says that a finding is less bad than your organisation does.')
  await need.locator('[data-need-link="severity"]').click()
  await isShown(page)
  await howBad(page).getByLabel('“No” is').selectOption('critical')
  await howBad(page).locator('[data-save-severity]').click()
  await expect(said(page)).toContainText('stands in the project now')
  expect(judgeFile((await filesOf(page.request, org, project)).files, 'leaks-nothing')).toContain('severity: { critical: 0 }')
})

test('whoever may only read sees which judges fit and how bad a finding is, and changes nothing, also not by the route. Another organisation finds nothing', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Help desk to talk with', [...(await readyProject('help-desk')), LEAKS])
  const params = { orgId: org.id, projectId: project.id }
  const answersOf = async (request: APIRequestContext) => {
    const client = platformClient(request)
    return [
      await refusalOf(client.call('studio.judges.takeAll', { params, body: { judges: ['tone'], base: 1 } })), await refusalOf(client.call('studio.judges.setSeverity', { params, body: { base: 1, judges: [{ name: 'leaks-nothing', severity: { critical: 0 } }] } })),
      await refusalOf(client.call('studio.judges.severity', { params: { orgId: org.id, judgeId: 'tone' }, body: { severity: null, was: { medium: 1, low: 3 } } })),
    ]
  }
  await as('owner@globex.test', async (request) => {
    expect(await answersOf(request)).toEqual([[404, 'not_found'], [404, 'not_found'], [404, 'not_found']])
    expect(await refusalOf(platformClient(request).call('studio.judges.ofProject', { params }))).toEqual([404, 'not_found'])
  })
  await addMember(org, VIEWER, 'viewer')
  const other = await browser.newContext()
  try {
    const viewer = await other.newPage()
    await signInAs(viewer, VIEWER)
    await viewer.goto(judgesPath(org, project))
    await isShown(viewer)
    await expect(fit(viewer).locator('[data-fit]')).toBeVisible()
    await expect(howBad(viewer).locator('[data-how-bad="1"]')).toBeVisible()
    for (const button of ['[data-take-all]', '[data-change-severity]', '[data-take-severity]']) await expect(viewer.locator(button)).toHaveCount(0)
    expect(await answersOf(viewer.request)).toEqual([[403, 'forbidden'], [403, 'forbidden'], [403, 'forbidden']])
  } finally {
    await other.close()
  }
})

test('on a phone, with the keyboard, and with an older Runtime connected', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Help desk to talk with', await readyProject('help-desk'))
  await makeJudge(page.request, org)
  await JudgeRuntime.connect(page.request, org, 'Plant of before', { link: 12 })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(judgesPath(org, project))
  await isShown(page)
  await expect(fit(page).locator('[data-older-runtimes="1"]')).toContainText('Plant of before is too old to read how bad a finding is.')
  await expectNoSidewaysScroll(page, 'the judges that fit, on a phone')
  await fit(page).locator('[data-take-all]').focus()
  await page.keyboard.press('Enter')
  await expect(said(page)).toContainText('judge the tests of this project now.')
  // a Runtime of before would refuse the package, so nothing says how bad a finding is
  const { files } = await filesOf(page.request, org, project)
  expect(files.filter(({ path }) => path.startsWith('judges/')).length).toBeGreaterThanOrEqual(4)
  expect(files.some(({ path, content }) => path.startsWith('judges/') && content.includes('severity:'))).toBe(false)
  await expect(howBad(page).locator('[data-unsaid]')).toBeVisible()
  await expect(howBad(page).locator('[data-take-severity]')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 700 })
  await expectNoSidewaysScroll(page, 'the same at 320 px')
  await howBad(page).locator('[data-change-severity]').click()
  await expect(howBad(page).locator('[data-severity-form]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the form at 320 px')
  await inBothThemes(page)
})
