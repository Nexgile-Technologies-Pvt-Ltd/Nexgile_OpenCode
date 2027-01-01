/**
 * Judges that are programs of one's own (EVA-5, docs/agents/judges.md#a-program-of-your-own) on the local stack. The Runtime and its box are made up and speak the real messages. That a real box
 * runs such a program, and what it does with one that never ends: infra/tests/agent-box.test.ts.
 *
 * - The whole way: begin with sums, another tolerance, try it on ten answers, a mistake in line 7 and the way to it, into the library, approved by somebody else, in another project.
 * - What stands on the page: the six beginnings, both languages, own values, an own text that is not lost, what is typed stays in the tab, two people at once.
 * - Each role; no box, no Runtime, no tests; the switch. The keyboard, axe in both themes, 390 and 320 px, long names, a slow and a broken service.
 */
import type { Page } from '@playwright/test'
import { TEST_AREA } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { BILLS, billsProject, BoxRuntime, programPage, row, tryIt, writeLine } from './support/judge-programs.ts'
import { isShown, judgesPath, line, part, said } from './support/judges.ts'
import { serverAway } from './support/lost-answers.ts'
import { filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['qua', 'sbx'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['qua', 'sbx'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const NEW = { judge: 'code' }
const save = async (page: Page, words = 'is saved in this project.') => {
  await page.locator('[data-save-judge]').click()
  await expect(said(page)).toContainText(words)
  await expect(programPage(page)).toHaveAttribute('data-program-state', 'saved')
}
const inLibrary = (page: Page) => page.locator('[data-library-state]')
const tolerance = (page: Page) => page.getByLabel('tolerance', { exact: true })
const beginning = (page: Page, name: string) => programPage(page).getByRole('radio', { name, exact: true }).or(programPage(page).getByRole('button', { name, exact: true })).first()
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('begin with sums, change the tolerance, try it on ten answers, repair a mistake in line 7, put it into the library, and use it in another project', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, 'admin@acme.test', 'admin')
  const [bills, letters] = [await billsProject(page.request, org), await billsProject(page.request, org, 'Read the letters')]
  const runtime = await BoxRuntime.withBox(page.request, org, 'Berlin')
  await runtime.testsOf(page.request, org, bills)

  await page.goto(judgesPath(org, bills))
  await isShown(page)
  await page.locator('[data-open-judge="code"]').click()
  await expect(programPage(page)).toHaveAttribute('data-program-state', 'saved')
  await expect(page.getByRole('heading', { name: 'Sums are right' })).toBeVisible()
  // the names of the fields are those of the agent
  await expect(programPage(page).locator('.cm-content')).toContainText('seen["output"]["lines"]')

  await test.step('it is tried on what the agents wrote, before anybody has saved it', async () => {
    await expect(page.getByRole('heading', { name: 'Try it on the last 10 tests' })).toBeVisible()
    await tryIt(page, runtime)
    await expect(page.locator('[data-tried]')).toHaveCount(10)
    await expect(row(page, 'Bill 1')).toContainText('2 lines make 105.50')
    await expect(row(page, 'Bill 3')).toHaveAttribute('data-mark', '0')
    await expect(row(page, 'Bill 3')).toContainText('total: 117.50 is not 107.50')
    await expect(row(page, 'Bill 7')).toHaveAttribute('data-mark', '0')
    await expect(row(page, 'Bill 9').locator('[data-no-mark]')).toHaveText('mistake')
    await expect(row(page, 'Bill 9')).toContainText('line 6: “total” is not there')
    await expect(page.locator('[data-each-ms]')).toHaveText('160 ms each, in the sealed box, without a network.')
    await row(page, 'Bill 9').locator('[data-judge-saw] summary').click()
    await expect(row(page, 'Bill 9')).toContainText('Büroklammern')
    await expect(row(page, 'Bill 9').locator('[data-judge-printed]')).toContainText('looking at the bill')
    // each stands where it stood in the list of the tests
    expect(await page.locator('[data-tried] th').allInnerTexts()).toEqual(Array.from({ length: 10 }, (_, index) => `Bill ${index + 1}`))
  })
  await test.step('with another tolerance, three cents are no mistake any more', async () => {
    await tolerance(page).fill('0.05')
    await expect(page.locator('[data-judge-changed]')).toHaveText('The program has changed since this try.')
    await tryIt(page, runtime)
    await expect(row(page, 'Bill 7')).toHaveAttribute('data-mark', '1')
    await expect(row(page, 'Bill 3')).toHaveAttribute('data-mark', '0')
  })
  await test.step('a mistake in line 7 stands at line 7, and one press leads there', async () => {
    await writeLine(page, 7, '    summed = sum(Decimal(str(line["price"])) for line in lines)')
    await tryIt(page, runtime)
    await expect(row(page, 'Bill 1').locator('[data-no-mark]')).toHaveText('mistake')
    await expect(row(page, 'Bill 1')).toContainText('line 7: “price” is not there')
    await inBothThemes(page)
    await row(page, 'Bill 1').locator('[data-to-line="7"]').click()
    await expect(programPage(page).locator('.cm-content')).toBeFocused()
    await expect(programPage(page)).toContainText('Line 7, column 1')
    await writeLine(page, 7, '    summed = sum(Decimal(str(line["amount"])) for line in lines)')
    await tryIt(page, runtime)
    await expect(row(page, 'Bill 1')).toHaveAttribute('data-mark', '1')
  })
  await test.step('saved, it judges every test of the project, and its two files stand in the package', async () => {
    await expect(inLibrary(page)).toHaveText('Nobody has saved it yet.')
    await save(page, '“Sums are right” is saved in this project.')
    const { files } = await filesOf(page.request, org, bills)
    const textOf = (path: string) => files.find((file) => file.path === path)?.content ?? ''
    for (const words of ['for: every_test', 'tolerance: "0.05"', 'script: sums-are-right']) expect(textOf('judges/sums-are-right.yaml')).toContain(words)
    expect(textOf('scripts/sums-are-right.py')).toContain('    summed = sum(Decimal(str(line["amount"])) for line in lines)\n')
    await expect(page.locator('[data-program-tests]')).toContainText('It judges every test')
  })
  await test.step('somebody proposes it and cannot approve it alone', async () => {
    await expect(inLibrary(page)).toHaveText('Only this project has it.')
    await programPage(page).getByRole('textbox', { name: 'What is new' }).fill('For the bills of our suppliers.')
    await page.locator('[data-propose-judge]').click()
    await expect(said(page)).toHaveText('“Sums are right” is proposed as version 1. Somebody else approves it.')
    await expect(inLibrary(page)).toContainText('Version 1 waits for somebody who reads its program.')
    await page.locator('[data-open-in-library]').click()
    await expect(page.locator('[data-judge-waits]')).toContainText('You wrote something in this version, so somebody else decides about it.')
    await expect(page.locator('[data-approve-judge]')).toHaveCount(0)
  })
  const { pathname, search } = new URL(page.url())
  const admin = await (await browser.newContext()).newPage()
  await test.step('somebody else sees the code and approves it', async () => {
    await signInAs(admin, 'admin@acme.test', pathname + search, { fresh: true })
    const waits = admin.locator('[data-judge-waits]')
    await expect(waits).toContainText('def judge(seen, tolerance="0.01"):')
    await expect(waits).toContainText('For the bills of our suppliers.')
    await expect(waits).toContainText('tolerance: 0.05')
    await inBothThemes(admin)
    await admin.locator('[data-refuse-judge]').click()
    await expect(waits).toContainText('Say what has to change.')
    await admin.locator('[data-approve-judge]').click()
    await expect(said(admin)).toHaveText('“Sums are right”, version 1, is approved. Every project can take it now.')
    await expect(waits).toHaveCount(0)
  })
  await test.step('another project takes it, with a tolerance of its own', async () => {
    await page.goto(judgesPath(org, letters))
    await isShown(page)
    await page.getByRole('switch', { name: /Sums are right/ }).click()
    await expect(said(page)).toHaveText('"Sums are right" judges the tests of this project now.')
    await page.goto(judgesPath(org, letters, { file: 'sums-are-right' }))
    await tolerance(page).fill('0.10')
    await save(page)
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'open')
    await expect(inLibrary(page).locator('[data-other-values]')).toBeVisible()
  })
  await test.step('the next version shows what is new in it, and the other project keeps its tolerance', async () => {
    await page.goto(judgesPath(org, bills, { file: 'sums-are-right' }))
    await writeLine(page, 7, '    summed = sum((Decimal(str(line["amount"])) for line in lines), Decimal(0))')
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'open')
    await save(page)
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'changed')
    await page.locator('[data-propose-judge]').click()
    await expect(said(page)).toContainText('is proposed as version 2.')
    await admin.reload()
    await expect(admin.locator('[data-program-news]')).toContainText('What is new since version 1')
    await expect(admin.locator('[data-program-news]')).toContainText('lines), Decimal(0))')
    await admin.locator('[data-approve-judge]').click()
    await expect(said(admin)).toContainText('version 2, is approved')
    await page.goto(judgesPath(org, letters))
    await isShown(page)
    await page.getByRole('link', { name: 'Sums are right' }).or(page.getByRole('button', { name: 'Sums are right', exact: true })).first().click()
    await part(page, 'judge').getByRole('button', { name: /Take version 2/ }).click()
    await expect(said(page)).toHaveText('This project has version 2 of "Sums are right" now.')
    const { files } = await filesOf(page.request, org, letters)
    expect(files.find(({ path }) => path === 'judges/sums-are-right.yaml')!.content).toContain('tolerance: "0.10"')
    expect(files.find(({ path }) => path === 'scripts/sums-are-right.py')!.content).toContain('Decimal(0))')
  })
  await admin.context().close()
})

test('six programs to begin with, in two languages, and what somebody wrote does not go without a question', async ({ page, org }) => {
  const project = await billsProject(page.request, org)
  await page.goto(judgesPath(org, project, NEW))
  const text = programPage(page).locator('.cm-content')
  const heading = programPage(page).locator('h2, h3').first()
  for (const [name, title, words] of [
    ['Dates in order', 'Dates are in order', 'order'], ['Words of a list', 'Only words of the list', 'words'], ['Value of a system', 'As the system says', 'tool'], ['Shape and rules', 'Shape and rules', 'pattern'],
    ['Similar texts', 'Nearly the same words', 'words'], ['Sums', 'Sums are right', 'tolerance'],
  ] as const) {
    await beginning(page, name).click()
    await expect(heading).toHaveText(title)
    await expect(text).toContainText('def judge(seen')
    await expect(text).toContainText(words)
    await expect(page.locator('[data-judge-findings], [data-unused-values]'), `${name} works as it stands`).toHaveCount(0)
  }
  await programPage(page).getByRole('radio', { name: 'JavaScript' }).or(programPage(page).getByRole('button', { name: 'JavaScript' })).first().click()
  await expect(text).toContainText('export function judge(seen, { tolerance })')
  await writeLine(page, 1, '// Ours')
  await beginning(page, 'Dates in order').click()
  const asked = page.getByRole('alertdialog').or(page.getByRole('dialog'))
  await expect(asked).toContainText('Begin again with “Dates in order”?')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(text).toContainText('// Ours')
  await beginning(page, 'Dates in order').click()
  await asked.getByRole('button', { name: 'Begin again' }).click()
  await expect(text).not.toContainText('// Ours')
  await expect(text).toContainText('export function judge(seen')
})

test('own values: added, wrong names, each kind, and the check of the other fields leads to them', async ({ page, org }) => {
  const project = await billsProject(page.request, org)
  await page.goto(judgesPath(org, project, NEW))
  const adding = page.locator('[data-new-value]')
  const add = async (name: string, kind: string) => {
    await page.locator('[data-add-value="1"], [data-add-value=""]').first().click()
    await adding.getByLabel('Name').fill(name)
    await adding.getByLabel('Kind').selectOption(kind)
    await adding.locator('[data-value-add]').click()
  }
  for (const [name, words] of [['', 'Give the value a name.'], ['2nd', 'Use letters from a to z'], ['tolerance', 'There is a value with this name already.']] as const) {
    await add(name, 'text')
    await expect(adding).toContainText(words)
    await expect(adding.getByLabel('Name')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(adding).toHaveCount(0)
  }
  await add('customers', 'list')
  await expect(page.getByRole('textbox', { name: 'customers, line 1' })).toBeFocused()
  await page.keyboard.type('Müller & Söhne')
  await add('strict', 'yes_no')
  await page.getByLabel('strict', { exact: true }).selectOption({ label: 'yes' })
  await add('most', 'number')
  await page.getByLabel('most', { exact: true }).fill('12')
  await expect(page.locator('[data-unused-values]')).toContainText('customers, strict, most')
  await expect(page.locator('[data-unused-values] code')).toHaveText('def judge(seen, tolerance, customers, strict, most):')
  await page.getByRole('button', { name: /most/ }).filter({ has: page.locator('svg') }).click()
  await expect(page.locator('[data-value]')).toHaveCount(3)
  await inBothThemes(page)
  // a scale in percent needs its border: the closed fields open, and say it
  await page.locator('[data-program-more] summary').click()
  await programPage(page).getByLabel('Title', { exact: true }).fill('')
  await page.locator('[data-program-more] summary').click()
  await page.locator('[data-save-judge]').click()
  await expect(page.locator('[data-program-more]')).toHaveAttribute('open', '')
  await programPage(page).getByLabel('Title', { exact: true }).fill('Sums for Müller')
  await save(page, '“Sums for Müller” is saved in this project.')
  const { files } = await filesOf(page.request, org, project)
  const file = files.find(({ path }) => path === 'judges/sums-for-muller.yaml')?.content ?? files.map(({ path }) => path).join(' ')
  for (const words of ['tolerance: "0.01"', 'Müller & Söhne', 'strict: true']) expect(file).toContain(words)
  expect(file).not.toContain('most')
})

test('what is typed stays in the tab, and when somebody else saves the same judge, nobody writes over the other', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'editor@acme.test', 'editor')
  const project = await billsProject(page.request, org)
  await page.goto(judgesPath(org, project, NEW))
  await writeLine(page, 1, '# mine')
  await page.reload()
  await expect(programPage(page).locator('.cm-content')).toContainText('# mine')
  await page.locator('[data-all-judges]').click()
  await isShown(page)
  await page.goBack()
  await expect(programPage(page).locator('.cm-content')).toContainText('# mine')
  await page.locator('[data-take-back]').click()
  await expect(programPage(page).locator('.cm-content')).toContainText('from decimal import Decimal')
  await expect(page.locator('[data-take-back]')).toHaveCount(0)
  await save(page)

  const { request } = await signedInRequestContext('editor@acme.test')
  const [judge, script] = ['judges/sums-are-right.yaml', 'scripts/sums-are-right.py']
  const theirs = async (path: string, change: ((text: string) => string) | null) => {
    const { version, files } = await filesOf(request, org, project)
    const body = change === null ? { deleted: [judge, script] } : { files: [{ path, content: change(files.find((file) => file.path === path)!.content) }] }
    await platformClient(request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base: version, message: 'By a colleague', ...body } })
  }
  await test.step('two places of the same judge: both changes stay', async () => {
    await tolerance(page).fill('0.02')
    await theirs(script, (text) => `${text}\n# of a colleague\n`)
    await save(page)
    await expect(programPage(page).locator('.cm-content')).toContainText('# of a colleague')
    await expect(tolerance(page)).toHaveValue('0.02')
  })
  await test.step('the same place: the page says it, keeps the words, and asks which ones stay', async () => {
    await tolerance(page).fill('0.03')
    await theirs(judge, (text) => text.replace('"0.02"', '"0.50"'))
    await page.locator('[data-save-judge]').click()
    await expect(page.locator('[data-program-moved="changed"]')).toBeVisible()
    await expect(tolerance(page)).toHaveValue('0.03')
    await expectNoSeriousViolations(page)
    await page.locator('[data-stale="theirs"]').click()
    await expect(tolerance(page)).toHaveValue('0.50')

    await tolerance(page).fill('0.03')
    await theirs(judge, (text) => text.replace('"0.50"', '"0.60"'))
    await page.locator('[data-save-judge]').click()
    await page.locator('[data-stale="mine"]').click()
    await save(page)
    await expect(tolerance(page)).toHaveValue('0.03')
  })

  await tolerance(page).fill('0.04')
  await theirs(judge, null)
  await page.locator('[data-save-judge]').click()
  await expect(page.locator('[data-program-moved="gone"]')).toBeVisible()
  await page.locator('[data-stale="mine"]').click()
  await save(page)
  expect((await filesOf(request, org, project)).files.find(({ path }) => path === 'judges/sums-are-right.yaml')!.content).toContain('tolerance: "0.04"')
  await request.dispose()
})

test('what each role may: a viewer reads the code and changes nothing, an editor does not approve, and another organisation finds nothing', async ({ page, org, addMember, browser }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await billsProject(page.request, org)
  const runtime = await BoxRuntime.withBox(page.request, org, 'Berlin')
  await runtime.testsOf(page.request, org, project, [1, 3])
  await page.goto(judgesPath(org, project, NEW))
  await tryIt(page, runtime)
  await save(page)
  await page.locator('[data-propose-judge]').click()
  await expect(said(page)).toContainText('is proposed as version 1')
  const own = judgesPath(org, project, { file: 'sums-are-right' })
  await page.locator('[data-open-in-library]').click()
  await expect(page.locator('[data-judge-waits]')).toBeVisible()
  const { pathname, search, searchParams } = new URL(page.url())
  const judgeId = searchParams.get('judge')!

  const other = await (await browser.newContext()).newPage()
  await signInAs(other, 'viewer@acme.test', own, { fresh: true })
  await expect(programPage(other).locator('.cm-content')).toContainText('def judge(seen')
  await expect(programPage(other).locator('.cm-content')).toHaveAttribute('aria-readonly', 'true')
  await expect(tolerance(other)).toBeDisabled()
  for (const nothing of ['[data-save-judge]', '[data-try-judge]', '[data-propose-judge]', '[data-add-value]', '[data-value-away]']) await expect(other.locator(nothing), nothing).toHaveCount(0)
  await expectNoSeriousViolations(other)
  await other.goto(judgesPath(org, project))
  await isShown(other)
  await expect(other.locator('[data-open-judge="code"]')).toHaveCount(0)
  await signInAs(other, 'editor@acme.test', pathname + search, { fresh: true })
  await expect(other.locator('[data-judge-waits]')).toContainText('Whoever may approve rules in the organisation decides about it.')
  await expect(other.locator('[data-approve-judge], [data-refuse-judge]')).toHaveCount(0)

  const file = { title: 'x', code: { language: 'python', script: 'x' } }
  for (const [email, may] of [['viewer@acme.test', 403], ['editor@acme.test', null], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    const params = { orgId: org.id, projectId: project.id }
    for (const [what, call, status] of [
      ['decide', () => client.call('studio.judges.decide', { params: { orgId: org.id, judgeId, version: 1 }, body: { decision: 'approve' } }), may ?? 403],
      ['propose', () => client.call('studio.judges.propose', { params, body: { name: 'sums-are-right', base: 2, was: 1 } }), may],
      ['try', () => client.call('studio.judges.try', { params, body: { name: 'x', file, code: { language: 'python', text: 'def judge(seen):\n    return 1\n' }, from: 'tests', runtimeId: runtime.id, area: TEST_AREA.id } }), may],
    ] as const) {
      if (status === null) continue
      const refused = await call().then(() => null, (error: { status: number; message: string }) => error)
      expect([email, what, refused?.status]).toEqual([email, what, status])
      expect(refused!.message).not.toContain('Sums')
    }
    await request.dispose()
  }

  await test.step('a refusal says why, and the next proposal is another version', async () => {
    await signInAs(other, 'admin@acme.test', pathname + search, { fresh: true })
    await other.locator('[data-judge-waits]').getByLabel('Reason').fill('Two cents are too much for us.')
    await other.locator('[data-refuse-judge]').click()
    await expect(said(other)).toHaveText('“Sums are right”, version 1, is refused.')
    await page.goto(own)
    await expect(inLibrary(page)).toHaveAttribute('data-library-state', 'refused')
    await expect(inLibrary(page).locator('[data-library-reason]')).toHaveText('Two cents are too much for us.')
    await writeLine(page, 1, 'from decimal import Decimal  # better')
    await save(page)
    await page.locator('[data-propose-judge]').click()
    await expect(said(page)).toContainText('is proposed as version 2')
  })
  await other.context().close()
})

test('no tests, no Runtime, no code in the area, an old Runtime, a box that is away, and Stop', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const project = await billsProject(page.request, org)
  await page.goto(judgesPath(org, project, NEW))
  await expect(page.locator('[data-no-runs]')).toHaveText('There is nothing to try it on yet. Run the tests of this project once, or try a draft.')
  await expect(page.locator('[data-no-place="none"]')).toHaveText('Nothing can be tried now, because no Runtime is ready for it.')
  await expect(page.locator('[data-try-judge]')).toHaveCount(0)
  const runtime = await BoxRuntime.withBox(page.request, org, 'Berlin', { areas: [{ ...TEST_AREA, code: 'off' }] })
  await runtime.testsOf(page.request, org, project, [1, 2])
  await page.reload()
  await expect(page.locator('[data-no-place="off"]')).toBeVisible()
  await expect(page.locator('[data-try-judge]')).toHaveCount(0)
  // somebody allows it in the Console and comes back to this window
  runtime.areas = [{ ...TEST_AREA, code: 'on' }]
  await runtime.news()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-try-judge]')).toBeEnabled()

  await page.locator('[data-try-judge]').click()
  await expect(page.locator('[data-trying-judge="waiting"]')).toHaveText('Waiting for Berlin, area try-out.')
  await page.locator('[data-stop-judge-try]').click()
  await expect(page.locator('[data-judge-tried="stopped"]')).toContainText('Stopped.')
  await page.locator('[data-try-judge]').click()
  await expect(async () => {
    const order = (await runtime.news()).orders.find((one) => one.do === 'judge')
    expect((await runtime.answer(order!.id, { failed: 'could_not_run', message: 'Not judged: no box is here.' })).status).toBe(200)
  }).toPass({ timeout: 10_000 })
  await expect(page.locator('[data-judge-tried="failed"]')).toHaveText('Nothing came of it. Not judged: no box is here.')
  await expectNoSeriousViolations(page)

  runtime.link = 14
  await runtime.news()
  await page.locator('[data-try-judge]').click()
  await expect(page.locator('[data-judge-refused]')).toHaveText('This Runtime is too old to ask a judge. Install a newer version of it.')
})

test('with the switch of the sealed box off, nothing of it is there, and a judge that is a program is a judge like the others', async ({ page, org }) => {
  const project = await billsProject(page.request, org)
  await page.goto(judgesPath(org, project, NEW))
  await save(page)
  await setGaps(page.request, org, 'sbx', false)
  await page.goto(judgesPath(org, project))
  await isShown(page)
  await expect(page.locator('[data-open-judge="code"]')).toHaveCount(0)
  for (const query of [NEW, { file: 'sums-are-right' }]) {
    await page.goto(judgesPath(org, project, query))
    await isShown(page)
    await expect(programPage(page)).toHaveCount(0)
  }
})

test('with the keyboard alone, on phones of 390 and 320 px, with long and strange names, and while the service is away', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 502|Failed to load/)
  const LONG = `<b>Größe</b> 👋 مرحبا ${'Rückerstattungsbestätigungsschreiben'.repeat(5)}`.slice(0, 200)
  const files = BILLS.map((file) => (file.path === 'agents/bill-reader.yaml' ? { ...file, content: file.content.replace('title: Reads bills', `title: ${JSON.stringify(LONG)}`) } : file))
  const project = await billsProject(page.request, org, 'Read the bills', files)
  const runtime = await BoxRuntime.withBox(page.request, org, 'Berlin')
  await runtime.testsOf(page.request, org, project)
  await page.goto(judgesPath(org, project))
  await isShown(page)
  const until = async (selector: string) => {
    for (let press = 0; press < 90; press++) {
      if (await page.evaluate((one) => document.activeElement?.matches(one), selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`the keyboard does not reach ${selector}`)
  }
  await until('[data-new-judge]')
  await page.keyboard.press('Enter')
  await page.getByRole('radio', { name: 'A program of your own' }).or(page.getByRole('button', { name: 'A program of your own' })).first().press('Enter')
  await expect(programPage(page)).toBeVisible()
  // Tab writes into the program, and Escape leads out of it
  await until('.cm-content')
  await page.keyboard.press('Escape')
  await until('[data-value="tolerance"] input')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('0.05')
  await until('[data-try-judge]')
  await page.keyboard.press('Enter')
  await runtime.runsProgram()
  await expect(page.locator('[data-judge-tried="done"]')).toBeVisible()
  await until('[data-to-line]')
  await page.keyboard.press('Enter')
  await expect(programPage(page).locator('.cm-content')).toBeFocused()

  await page.locator('[data-program-more] summary').click()
  await programPage(page).getByLabel('Title', { exact: true }).fill(LONG)
  for (const width of [1280, 1024, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
    await expectNoSidewaysScroll(page, `the page of the program at ${width} px`)
  }
  await inBothThemes(page)
  const away = await serverAway(page, /\/versions$/)
  await page.locator('[data-save-judge]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await expect(programPage(page)).toHaveAttribute('data-program-state', 'unsaved')
  await away.back()
  await save(page)
  await expectNoSidewaysScroll(page, 'the saved one at 320 px')
  expect((await filesOf(page.request, org, project)).files.filter(({ path }) => path.startsWith('judges/'))).toHaveLength(1)
})
