/**
 * "Papers for an IRAP assessment" (GRD-3, docs/agents/papers-for-an-assessor.md) on the local stack:
 *
 * - From the card of the ISM to an archive that goes to the assessor: files for a point, how it stands with a control, one file for many points, a deleted one.
 * - Two people at the same control and at the same file, names in every script, an empty file among others, a press twice, a server that is away.
 * - Who may do what, the keyboard, a phone, both themes, and 1,000 files.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Browser, Locator, Page } from '@playwright/test'
import { findLawSet, type LawSetId, pointsOfSet, switchedOn, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { RULE_CONTROL_STATES, STUDIO_RULE_PAPERS_LIMITS, type StudioRulePapers } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { nameGiven, savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { rulesPath, signedRules } from './support/content-rules.ts'
import { serverAway, slowAnswer } from './support/lost-answers.ts'
import { ADMIN, as as withRequest, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, pressTab, setGaps, type StudioOrg } from './support/studio.ts'

const VIEWER = 'viewer@acme.test'
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const words = (key: string, values: Record<string, string | number> = {}) => en(`studio.contentRules.papers.${key}`, values)
const on = (...ids: LawSetId[]): WrittenRules => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), {} as WrittenRules)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const papers = (page: Page) => page.locator('[data-papers]')
const open = async (page: Page, org: StudioOrg) => {
  await page.goto(rulesPath(org, '?view=papers'))
  await expect(papers(page)).toBeVisible()
}
const row = (page: Page, point: string) => page.locator(`[data-papers-line="${point}"]`)
const tab = (page: Page, which: 'points' | 'controls' | 'files') => page.locator(`[data-segments="papers-tab"] [data-segment="${which}"]`).click()
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-rules-save]').click()
const saved = async (page: Page) => { await save(page); await expect(dialog(page)).toHaveCount(0) }
const file = (name: string, content: string | Buffer) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })
const addFiles = async (page: Page, point: string, ...files: Array<ReturnType<typeof file>>) => {
  await row(page, point).locator('[data-line-files-open]').click()
  await dialog(page).locator('[data-papers-new]').setInputFiles(files)
}
const says = async (page: Page, state: string, reason: string, evidence?: string) => {
  await dialog(page).locator(`[data-state-choice="${state}"]`).check()
  if (evidence) await dialog(page).getByLabel(words('evidence')).selectOption(evidence)
  await dialog(page).locator('[data-state-reason]').fill(reason)
}
async function download(page: Page, button: Locator): Promise<{ name: string; bytes: Buffer }> {
  const [it] = await Promise.all([page.waitForEvent('download'), button.click()])
  return { name: nameGiven(it.suggestedFilename(), page.context().browser()!.browserType().name()), bytes: await readFile(await savedAt(it)) }
}
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}

test('from the ISM to an archive for the assessor: files, how it stands with a control, one file for many points, and one that goes', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('ism', 'irap'))
  await page.goto(rulesPath(org, '?view=sets'))
  await page.locator('[data-law="irap"]').getByRole('link').first().click()
  await page.locator('[data-laws-to-papers]').click()
  await expect(page).toHaveURL(/[?&]view=papers/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(words('title'))
  await expect(page.locator('[data-papers-line]')).toHaveCount(pointsOfSet(findLawSet('irap')).length)
  await expect(page.locator('[data-papers-careful]')).toContainText('PROTECTED')

  // files for the first paper, two at once
  await addFiles(page, 'Papers.1', file('Security plan.pdf', 'the plan'), file('Network.png', 'a picture'))
  await saved(page)
  await expect(page.locator('[data-papers-said]')).toHaveText(words('addedAll_other', { count: 2, point: 'Papers.1' }))
  await expect(row(page, 'Papers.1')).toHaveAttribute('data-line-files', '2')
  // one of them shows another point too
  await row(page, 'Papers.2').locator('[data-line-files-open]').click()
  await dialog(page).getByRole('checkbox', { name: /Security plan/ }).check()
  await saved(page)
  await expect(row(page, 'Papers.2').locator('[data-paper]')).toHaveCount(1)

  // how it stands with a control. Without a reason the dialog says what is missing
  await tab(page, 'controls')
  await page.getByLabel(words('find')).fill('ISM-0393')
  await expect(page.locator('[data-papers-line]')).toHaveCount(1)
  await row(page, 'ISM-0393').getByRole('button', { name: words('give') }).click()
  await save(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('stateMissing'))
  await dialog(page).locator('[data-state-choice="ineffective"]').check()
  await save(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('reasonMissing'))
  await says(page, 'ineffective', 'Two servers still take the old way.\nSeen on 3 December.', 'good')
  await shot(page, 'state')
  await saved(page)
  await expect(row(page, 'ISM-0393')).toHaveAttribute('data-line-state', 'ineffective')
  await expect(row(page, 'ISM-0393').locator('[data-line-reason]')).toHaveText('Two servers still take the old way.\nSeen on 3 December.')
  await expect(row(page, 'ISM-0393')).toContainText(words('evidenceIs', { grade: words('evidence.good') }))
  // "Not applicable" knows no proof, and what was said before goes
  await row(page, 'ISM-0393').getByRole('button', { name: words('changeOf', { point: 'ISM-0393' }) }).click()
  await dialog(page).locator('[data-state-choice="not_applicable"]').check()
  await expect(dialog(page).getByLabel(words('evidence'))).toHaveCount(0)
  await dialog(page).getByRole('button', { name: en('common.cancel') }).click()
  await expect(row(page, 'ISM-0393')).toHaveAttribute('data-line-state', 'ineffective')

  // the list of files: which points one shows, and one that goes
  await page.getByLabel(words('find')).fill('')
  await tab(page, 'files')
  const plan = page.locator('[data-papers-file]').filter({ hasText: 'Security plan.pdf' })
  await expect(plan.locator('[data-file-digest]')).toHaveAttribute('data-file-digest', createHash('sha256').update('the plan').digest('hex'))
  await plan.getByRole('button', { name: words('choosePoints') }).click()
  await dialog(page).getByLabel(words('find')).fill('ISM-0393')
  await dialog(page).getByRole('checkbox').check()
  await saved(page)
  await expect(plan.locator('[data-file-points]')).toHaveAttribute('data-file-points', '3')
  expect((await download(page, plan.getByRole('button', { name: words('downloadOf', { name: 'Security plan.pdf' }) }))).bytes.toString()).toBe('the plan')
  await page.locator('[data-papers-file]').filter({ hasText: 'Network.png' }).locator('[data-file-delete]').click()
  await expect(dialog(page)).toContainText(words('deleteTitle', { name: 'Network.png' }))
  await saved(page)
  await expect(page.locator('[data-papers-file]')).toHaveCount(1)
  await expect(page.locator('[data-papers-said]')).toHaveText(words('deleted', { name: 'Network.png' }))

  // everything for the assessor, once for two presses
  const downloads: string[] = []
  page.on('download', (one) => downloads.push(one.suggestedFilename()))
  const [archive] = await Promise.all([page.waitForEvent('download'), page.locator('[data-papers-save]').dblclick()])
  const inside = unzipSync(await readFile(await savedAt(archive)))
  await expect(page.locator('[data-papers-said]')).toHaveText(words('saved'))
  expect(archive.suggestedFilename()).toMatch(/^irap-papers-\d{4}-\d\d-\d\d\.zip$/)
  expect(Object.keys(inside).sort()).toEqual([
    'README.txt', 'SHA256SUMS', 'controls.csv', 'files.csv', 'files/0001 Security plan.pdf', 'overview.pdf', 'points.csv', 'product/irap.json', 'product/irap.pdf', 'product/ism.json', 'product/ism.pdf',
  ])
  for (const line of strFromU8(inside.SHA256SUMS!).trim().split('\n')) expect(createHash('sha256').update(inside[line.slice(66)]!).digest('hex')).toBe(line.slice(0, 64))
  expect(strFromU8(inside['controls.csv']!)).toContain('Two servers still take the old way.')
  expect(downloads).toHaveLength(1)
  await shot(page, 'files')
})

test('two people at one control and at one file: the second one reads what the first one said, and what they typed stays', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (409|404)/) // the two answers this test is about
  await addMember(org, ADMIN, 'admin')
  await open(page, org)
  await tab(page, 'controls')
  // a line goes out of this list as soon as somebody has said something, and the dialog about it stays
  await page.getByLabel(words('filter'), { exact: true }).selectOption('open')
  await row(page, 'ISM-0393').locator('[data-line-give]').click()
  await says(page, 'effective', 'I have looked at it.')
  const params = { orgId: org.id, set: 'irap' as const }
  await withRequest(ADMIN, (admin) => platformClient(admin).call('studio.rulePapers.setState', { params: { ...params, point: 'ISM-0393' }, body: { state: 'not_applicable', reason: 'Nobody uses it.', seen: null } }))
  await save(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('changed.state', { state: words('state.not_applicable') }))
  await expect(row(page, 'ISM-0393')).toHaveCount(0)
  await expect(dialog(page).locator('[data-state-reason]')).toHaveValue('I have looked at it.')
  await saved(page)
  await page.getByLabel(words('filter'), { exact: true }).selectOption('all')
  await expect(row(page, 'ISM-0393')).toHaveAttribute('data-line-state', 'effective')

  await tab(page, 'points')
  await addFiles(page, 'Papers.1', file('Plan.txt', 'plan'))
  await saved(page)
  await tab(page, 'files')
  await page.locator('[data-file-points-open]').click()
  await as(browser, ADMIN, rulesPath(org, '?view=papers'), async (adam) => {
    await tab(adam, 'files')
    await adam.locator('[data-file-delete]').click()
    await saved(adam)
    await expect(adam.locator('[data-papers-empty]')).toBeVisible()
  })
  await dialog(page).getByRole('checkbox', { name: /^Papers\.2 / }).check()
  await save(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('changed.gone'))
  await dialog(page).getByRole('button', { name: en('common.cancel') }).click()
  await expect(page.locator('[data-papers-empty]')).toBeVisible()
})

test('names in every script, an empty file among others, a press twice, and a server that is away', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 502/)
  await open(page, org)
  const names = ['Übersicht der Räume.pdf', 'خطة الأمن.pdf', '計画 🛡️.png', '<b>plan.html', `${'A long name '.repeat(14)}.docx`]
  await addFiles(page, 'Papers.3', ...names.map((name) => file(name, name)), file('empty.txt', ''))
  await save(page)
  await expect(dialog(page).getByRole('alert')).toHaveText(words('emptyFile', { name: 'empty.txt' }))
  await dialog(page).locator('[data-papers-new]').setInputFiles(names.map((name) => file(name, name)))
  await dialog(page).locator('[data-rules-save]').dblclick()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, 'Papers.3').locator('[data-paper]')).toHaveCount(names.length)
  for (const name of names) await expect(row(page, 'Papers.3').locator('[data-paper]').filter({ hasText: name })).toHaveCount(1)
  await expectNoSidewaysScroll(page, 'long names')
  const chinese = await download(page, row(page, 'Papers.3').locator('[data-paper]').filter({ hasText: '計画' }))
  expect([chinese.name, chinese.bytes.toString()]).toEqual(['計画 🛡️.png', '計画 🛡️.png'])

  // while nothing answers, what was typed stays, and the same press works when somebody answers again
  await tab(page, 'controls')
  await row(page, 'ISM-0393').locator('[data-line-give]').click()
  await says(page, 'no_visibility', 'The provider does not tell.')
  const away = await serverAway(page, /papers\/irap/)
  await save(page)
  await expect(dialog(page).getByRole('alert')).toBeVisible()
  await expect(dialog(page).locator('[data-state-reason]')).toHaveValue('The provider does not tell.')
  await away.back()
  await saved(page)
  await expect(row(page, 'ISM-0393')).toHaveAttribute('data-line-state', 'no_visibility')
  const gone = await serverAway(page, /papers\/irap\/archive/)
  await page.locator('[data-papers-save]').click()
  await expect(page.locator('[data-rules-problem], [role="alert"]').first()).toBeVisible()
  await expect(page.locator('[data-papers-save]')).toBeEnabled()
  await gone.back()
  // an archive that takes its time says so, and nobody can ask for a second one meanwhile
  const slow = await slowAnswer(page, /papers\/irap\/archive/, { method: 'GET' })
  await page.locator('[data-papers-save]').click()
  await slow.reached
  await expect(page.locator('[data-papers-save]')).toHaveText(words('saving'))
  await expect(page.locator('[data-papers-save]')).toBeDisabled()
  await Promise.all([page.waitForEvent('download'), slow.arrive()])
  await expect(page.locator('[data-papers-save]')).toBeEnabled()
})

test('an auditor reads and saves and finds no button that changes something, and an editor reads whom to ask', async ({ page, org, addMember, browser }) => {
  const viewer = await addMember(org, VIEWER, 'viewer')
  await addMember(org, EDITOR, 'editor')
  await open(page, org)
  await addFiles(page, 'Papers.1', file('Plan.txt', 'plan'))
  await saved(page)
  await platformClient(page.request).call('orgs.members.update', { params: { orgId: org.id, userId: viewer }, body: { auditor: true } })
  await as(browser, VIEWER, rulesPath(org, '?view=papers'), async (auditor) => {
    await expect(row(auditor, 'Papers.1').locator('[data-paper]')).toHaveCount(1)
    await expect(auditor.locator('[data-line-files-open], [data-line-give], [data-file-delete], [data-file-points-open]')).toHaveCount(0)
    expect(Object.keys(unzipSync((await download(auditor, auditor.locator('[data-papers-save]'))).bytes))).toContain('files/0001 Plan.txt')
  })
  await as(browser, EDITOR, rulesPath(org, '?view=papers'), async (editor) => {
    await expect(editor.locator('[data-papers-not-yours]')).toHaveText(words('notYours'))
    await expect(papers(editor)).toHaveCount(0)
  })
})

test('with the keyboard alone, on a phone and in both themes', async ({ page, org }) => {
  await open(page, org)
  await addFiles(page, 'Papers.1', file(`${'long'.repeat(40)}.pdf`, 'x'))
  await saved(page)
  await tab(page, 'controls')
  await page.getByLabel(words('find')).fill('ISM-0393')
  await expect(page.locator('[data-papers-line]')).toHaveCount(1)
  const give = row(page, 'ISM-0393').locator('[data-line-give]')
  for (let at = 0; at < 6 && !(await give.evaluate((button) => button === document.activeElement)); at++) await pressTab(page)
  await expect(give).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await dialog(page).locator(`[data-state-choice="${RULE_CONTROL_STATES[0]}"]`).focus()
  await page.keyboard.press('ArrowDown')
  await expect(dialog(page).locator(`[data-state-choice="${RULE_CONTROL_STATES[1]}"]`)).toBeChecked()
  await pressTab(page)
  await pressTab(page)
  await expect(dialog(page).locator('[data-state-reason]')).toBeFocused()
  await page.keyboard.type('Typed.')
  await pressTab(page)
  await pressTab(page)
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  // the focus is back at the button, which has another word now
  await expect(give).toBeFocused()
  await expect(give).toHaveText(words('change'))

  await page.getByLabel(words('find')).fill('')
  for (const which of ['controls', 'files', 'points'] as const) {
    await tab(page, which)
    for (const width of [320, 390, 640]) {
      await page.setViewportSize({ width, height: 844 })
      await expectNoSidewaysScroll(page, `${which}, ${width} px`)
    }
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await shot(page, `phone-${which}`)
  }
  for (const [button, what] of [['[data-line-files-open]', 'files'], ['[data-line-give]', 'state']] as const) {
    await tab(page, what === 'state' ? 'controls' : 'points')
    await page.locator(button).first().click()
    await expectNoSidewaysScroll(page, `dialog ${what}`)
    await expectNoSeriousViolations(page)
    await shot(page, `phone-dialog-${what}`)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  }
})

test('@speed 1,000 files and a state at every control stand there within a second', async ({ page, org }, testInfo) => {
  const controls = findLawSet('ism').points!.all
  const by = { id: '01934f5e-7a1b-7c3d-8e9f-000000000001', name: 'Olivia Owner' }
  const made: StudioRulePapers = {
    mayChange: true,
    files: Array.from({ length: STUDIO_RULE_PAPERS_LIMITS.files }, (_, at) => ({
      id: `01934f5e-7a1b-7c3d-8e9f-${String(at).padStart(12, '0')}`, name: `Picture ${at} of a setting.png`, type: 'image/png', bytes: 900_000 + at, digest: 'ab'.repeat(32), points: [`ism:${controls[at % controls.length]}`, 'irap:Papers.1'], revision: 1,
      addedBy: by, addedAt: '2026-12-01T10:00:00.000Z',
    })),
    states: controls.map((point) => ({ point, state: 'effective', evidence: 'good', reason: 'Seen on the machine. '.repeat(20), edition: findLawSet('ism').points!.edition, revision: 1, changedBy: by, changedAt: '2026-12-01T10:00:00.000Z' })),
  }
  await page.route(/\/content-rules\/papers\/irap$/, (route) => route.fulfill({ json: made }))
  await open(page, org)
  await expect(papers(page)).toHaveAttribute('data-files', String(STUDIO_RULE_PAPERS_LIMITS.files))
  const took = (what: 'controls' | 'files') => page.evaluate(({ to }) => new Promise<number>((done) => {
    const start = performance.now()
    const look = () => (document.querySelector(`[data-papers-tab="${to}"] [data-papers-lines]`) ? done(performance.now() - start) : requestAnimationFrame(look))
    document.querySelector<HTMLElement>(`[data-segments="papers-tab"] [data-segment="${to}"]`)!.click()
    look()
  }), { to: what })
  const all: number[] = []
  for (let time = 0; time < 10; time++) all.push(await took('controls'), await took('files'))
  const p95 = Math.round(percentile(all, 0.95))
  testInfo.annotations.push({ type: 'measured', description: `papers with 1,000 files p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(page.locator('[data-papers-file]')).toHaveCount(100)
  await page.getByLabel(words('find')).fill('Picture 777 ')
  await expect(page.locator('[data-papers-file]')).toHaveCount(1)
})
