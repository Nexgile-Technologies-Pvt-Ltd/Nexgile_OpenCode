/**
 * A step with code (SBX-2) on the canvas, on the local stack, with a made-up Runtime that says what the code did. That a real box runs it is in
 * apps/agent-runtime/src/__tests__/tries-of-code.integration.ts and packages/agent-runtime/src/box.
 *
 * - The normal way: write it, see what the check finds with its line, try it with the values of the last try, read what it printed, and use its
 *   result in a condition. An error leads to its line. A result that belongs to older code says so.
 * - A new step with code from the "+". The file of a script in a page of its own, with another name.
 * - What was typed is one step for undo, survives a reload, and is joined with what somebody else saved. Where both changed the same line, the
 *   person is asked.
 * - Nobody has allowed code in the area, no box is there, the Runtime knows of none, there is no Runtime. The service refuses the save.
 * - A viewer changes nothing. Without the switch no new one is offered, and what the package has stays.
 * - A script that two steps share says so. 1,000 scripts and 1,000 values. A release shows its scripts by themselves, and two versions the lines
 *   of a script that are different.
 * - The keyboard alone, 390 and 320 px, twice the size, axe in both themes.
 */
import type { Page } from '@playwright/test'
import type { TryCode } from '@nexgile/agent-spec/studio-link'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { addReport, approveAll, changed, filesOf as newestOf, numbered, releasesPath, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { tryArea, TryRuntime, value } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'sbx', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'sbx', false)
  await leaveStudio(page, org)
})

const FLOW = 'workflows/late-delivery.yaml'
const FILE = 'scripts/days-late.py'
const deliveries = example('deliveries')
const CODE = deliveries.find(({ path }) => path === FILE)!.content
const GIVEN = { due: '2027-03-01', came: '2027-03-05', value: '1200.00' }
const DONE = { state: 'done', endedAt: '2026-12-25T10:00:00.400Z' } as const
const ran = (more: Partial<TryCode> = {}): TryCode => ({
  key: 'days-late', language: 'python', state: 'done', limit: null, refusal: null, limits: { seconds: 2, memoryBytes: 128 * 1024 * 1024 }, times: { waitedMs: 0, startMs: 180, tookMs: 40 },
  output: { text: '', bytes: 0 }, errors: { text: '', bytes: 0 }, line: null, ...more,
})
const said = (text: string) => ({ text, bytes: new TextEncoder().encode(text).length })
const over = (state: 'done' | 'failed', problem: object | null = null) => ({ result: { state, output: null, problem, costUsd: '0', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:01.000Z' } })

const script = (page: Page) => page.locator('[data-script]')
const editor = (page: Page) => page.locator(`[data-code-text="${FILE}"]`)
const tryIt = (page: Page) => page.locator('[data-start-script]')
const came = (page: Page) => page.locator('[data-script-try]')
const input = (page: Page, id: string) => script(page).locator(`[data-input-field="${id}"]`)
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)

async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** Puts the cursor behind the first line with these words. */
async function behind(page: Page, words: string): Promise<void> {
  await editor(page).locator('.cm-line', { hasText: words }).first().click()
  await page.keyboard.press('End')
}
async function fill(page: Page, values: Readonly<Record<string, string>> = GIVEN): Promise<void> {
  for (const [id, text] of Object.entries(values)) await input(page, id).fill(text)
}
async function open(page: Page, org: StudioOrg, { files = deliveries, at = 'days-late', area = { code: 'on' } }: { files?: TextFile[]; at?: string; area?: object | null } = {}) {
  const project = await makeProject(page.request, org, 'Late deliveries', files)
  const runtime = area && (await TryRuntime.connect(page.request, org, 'Berlin', { areas: [tryArea(area)], link: 'code' in area ? 4 : 3 }))
  await page.goto(projectPath(org, project, { workflow: 'late-delivery', step: at }))
  await expect(editor(page)).toBeVisible()
  return { project, runtime: runtime! }
}

test('somebody writes code, sees its mistakes by line, tries it, and reads what came of it', async ({ page, org }) => {
  test.slow()
  const { project, runtime } = await open(page, org)
  await expect(step(page, 'days-late')).toContainText(en('studio.canvas.what.script'))
  await expect(script(page).locator('[data-script-language]')).toHaveText('Python')
  await expect(script(page).locator('[data-script-limits]')).toHaveText('2 s · 128 MB · no network · no files')
  await expectAccessible(page)

  // A field that the input does not have, found while the person writes
  await behind(page, 'days = max(')
  await page.keyboard.press('Enter')
  await page.keyboard.type('print("late by", input["dayz"])')
  const finding = script(page).locator('[data-script-findings] li')
  await expect(finding).toContainText('dayz')
  await behind(page, 'from decimal')
  await finding.locator('[data-to-line="9"]').click()
  await expect(script(page).locator('[data-code-place]')).toContainText('Line 9')
  await expect(editor(page)).toBeFocused()
  await page.keyboard.press('End')
  for (let n = 0; n < 'input["dayz"])'.length; n++) await page.keyboard.press('Backspace')
  await page.keyboard.type('days)')
  await expect(finding).toHaveCount(0)

  // Nobody has tried it yet, so nothing is filled in, and what is missing is said
  await tryIt(page).click()
  await expect(input(page, 'due')).toBeFocused()
  await expect(input(page, 'due')).toHaveAttribute('aria-invalid', 'true')
  await fill(page)
  await tryIt(page).click()
  const [order] = await runtime.take()
  expect(order).toMatchObject({ start: { step: { workflow: 'late-delivery', step: 'days-late' } }, input: GIVEN })
  await expect(came(page)).toBeVisible()
  // What is tried is what was typed: it was saved first. Going to the line of the mistake was the end of a change, too
  const { version, files } = await filesOf(page, org, project)
  expect([version, files.get(FILE)]).toEqual([3, CODE.replace('days, 0)\n', 'days, 0)\n    print("late by", days)\n')])
  await runtime.tell(order!.id, { steps: [{ key: 'days-late', kind: 'script', state: 'running', input: value(GIVEN), code: [ran({ state: 'asked', times: null })] }] })
  await expect(came(page)).toHaveAttribute('data-script-try', 'running')
  await expect(came(page)).toContainText(en('studio.try.code.asked'))
  await runtime.tell(order!.id, { steps: [{ key: 'days-late', kind: 'script', ...DONE, input: value(GIVEN), output: value({ days: 4, claim: '24.00' }), code: [ran({ output: said('late by 4\n') })] }] })
  await runtime.end(order!.id, over('done'))
  await expect(came(page)).toHaveAttribute('data-script-try', 'done')
  await expect(came(page).locator('[data-try-value="output"]')).toContainText('4')
  await expect(came(page).locator('[data-code-printed="output"] pre')).toHaveText('late by 4\n')
  await expect(came(page).locator('[data-code-times]')).toContainText('It may take 2 s and 128 MB.')
  await expectAccessible(page)
  await shot(page, 'tried')

  // Other code: what stands there belongs to the code before it
  await behind(page, 'print("late by"')
  await page.keyboard.type(' / 0')
  await expect(came(page).locator('[data-script-changed]')).toBeVisible()
  await tryIt(page).click()
  const [again] = await runtime.take()
  await runtime.tell(again!.id, { steps: [{
    key: 'days-late', kind: 'script', ...DONE, state: 'failed', input: value(GIVEN), problem: { code: 'script_failed', message: 'The script “scripts/days-late.py” ended with an error in line 9: TypeError.' },
    code: [ran({ state: 'failed', errors: said('Traceback …\n  File "days-late.py", line 9, in run\nTypeError: unsupported operand\n'), line: 9 })],
  }] })
  await runtime.end(again!.id, over('failed', { code: 'script_failed', message: 'The script “scripts/days-late.py” ended with an error in line 9: TypeError.', step: 'days-late' }))
  await expect(came(page)).toHaveAttribute('data-script-try', 'failed')
  await expect(came(page).locator('[data-step-problem="script_failed"]')).toHaveCount(1)
  await expect(came(page).locator('[data-script-changed]')).toHaveCount(0)
  await behind(page, 'from decimal')
  await came(page).locator('[data-to-line="9"]').click()
  await expect(script(page).locator('[data-code-place]')).toContainText('Line 9')
  await shot(page, 'failed')

  // The page of the try has the same
  await came(page).locator('[data-open-try]').click()
  await expect(page.locator('[data-try-step="days-late"] [data-code-run="failed"]')).toBeVisible()
  await expect(page.locator('[data-make-test]')).toHaveCount(0)
})

test('the values of the last try are there, also those that the step got in its workflow', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late deliveries', deliveries)
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [tryArea({ code: 'on' })], link: 4 })
  await platformClient(page.request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'late-delivery' }, models: [null], input: { deliveryId: 'D-1' } },
  })
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps: [{ key: 'days-late', kind: 'script', ...DONE, input: value(GIVEN), output: value({ days: 4, claim: '24.00' }), code: [ran()] }] })
  await runtime.end(order!.id, over('done'))
  await page.goto(projectPath(org, project, { workflow: 'late-delivery', step: 'days-late' }))
  await expect(script(page).locator(`[data-last-try="${order!.id}"]`)).toBeVisible()
  await expect(input(page, 'came')).toHaveValue(GIVEN.came)
  await expect(input(page, 'value')).toHaveValue(GIVEN.value)

  // One press, and a stop while it waits
  await tryIt(page).dblclick()
  const [mine] = await runtime.take()
  expect(mine!.input).toEqual(GIVEN)
  await came(page).locator('[data-stop-script]').click()
  await expect.poll(async () => (await runtime.news({ free: 16, busy: [mine!.id] })).stopped).toContain(mine!.id)
  await runtime.end(mine!.id, { result: { ...over('done').result, state: 'canceled' } })
  await expect(came(page)).toHaveAttribute('data-script-try', 'stopped')

  // What was typed and not tried is there after a reload
  await input(page, 'came').fill('2027-04-01')
  await page.reload()
  await expect(input(page, 'came')).toHaveValue('2027-04-01')
})

test('a new step with code from the "+", and a script in a page of its own with another name', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late deliveries', deliveries)
  await page.goto(projectPath(org, project, { workflow: 'late-delivery' }))
  await page.locator('[data-insert="after:delivery"]').click()
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.script'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Say hello')
  // Nobody chooses the language for the person
  await fresh.locator('[data-add-step]').click()
  await expect(fresh).toContainText(en('studio.edit.newStep.noLanguage'))
  await fresh.getByText('Python', { exact: true }).click()
  await fresh.locator('[data-add-step]').click()
  // It has a file of its own, which can be written at once. The shape of the result is missing, and the place to try it says so
  const text = page.locator('[data-code-text="scripts/say-hello.py"]')
  await expect(text).toBeVisible()
  await expect(script(page).locator('[data-script-not-whole]')).toBeVisible()
  await text.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('def run(input):\nreturn {"hello": "you"}')
  // It is saved when the person leaves the text, and until then nobody says so
  await expect(page.locator('[data-save-state]')).toHaveText(en('studio.edit.state.waiting'))
  await script(page).locator('[data-code-place]').click()
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get('scripts/say-hello.py')).toBe('def run(input):\n    return {"hello": "you"}')

  // One step for undo: the whole text, and then the step with its file
  await page.locator('[data-undo]').click()
  await expect(text).not.toContainText('you')
  await page.locator('[data-undo]').click()
  await expect(step(page, 'say-hello')).toHaveCount(0)
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.has('scripts/say-hello.py')).toBe(false)

  // What a step gets is always a group of fields, so nobody is asked for its kind
  await step(page, 'days-late').click()
  await page.locator('[data-field="input"] [data-take]').first().click()
  await page.locator('[data-more-field="input"]').click()
  await expect(page.locator('[data-field="input.properties"]')).toBeVisible()
  await expect(page.locator('[data-field="input.type"]')).toHaveCount(0)
  await page.locator('[data-field="input.properties"]').getByPlaceholder(en('studio.form.nameOf')).fill('came')
  await page.keyboard.press('Enter')
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get(FLOW)).toMatch(/input:\s+(\{ )?type: object,?\s+properties:/)
  await page.locator('[data-undo]').click()
  await page.locator('[data-undo]').click()
  await isSaved(page)

  // The page of the file, from where another part of the package leads to it
  await page.goto(projectPath(org, project, { workflow: 'late-delivery', thing: 'python/days-late' }))
  await expect(editor(page)).toBeVisible()
  await expect(tryIt(page)).toHaveCount(0)
  await page.locator('[data-field="id"] input').fill('late-days')
  await page.locator('[data-field="id"] input').press('Enter')
  await expect(page.locator('[data-code-text="scripts/late-days.py"]')).toBeVisible()
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  expect([files.has(FILE), files.get('scripts/late-days.py'), files.get(FLOW)!.includes('script: late-days\n')]).toEqual([false, CODE, true])
})

test('what was typed survives a reload and is joined with what somebody else saved; the same line is asked about', async ({ page, org, consoleGuard }) => {
  // Somebody else was faster
  consoleGuard.allow('409 (Conflict)')
  const { project } = await open(page, org, { area: null })
  await expect(page.locator('[data-no-place="none"]')).toBeVisible()
  await behind(page, 'days = max(')
  // At once and not key by key: on a slow machine the first letters are saved before the last one is there, and nothing is left to go on with
  await page.keyboard.insertText('  # never early')
  // Its save does not arrive: Firefox leaves the text before it loads the page again, and that saves it in time
  const saves = '**/versions'
  await page.route(saves, (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()))
  await page.reload()
  await page.unroute(saves)
  await page.getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(editor(page)).toContainText('# never early')
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get(FILE)).toBe(CODE.replace('days, 0)\n', 'days, 0)  # never early\n'))

  // Another line of the same file
  const { version, files } = await filesOf(page, org, project)
  await behind(page, 'came = date')
  await page.keyboard.type('  # the day it came')
  await colleagueSaves(page, org, project, version, [{ path: FILE, content: files.get(FILE)!.replace('from datetime import date', 'from datetime import date  # days') }])
  await script(page).locator('[data-code-place]').click()
  await isSaved(page)
  await expect(editor(page)).toContainText('# days')
  const joined = await filesOf(page, org, project)
  expect(joined.files.get(FILE)).toBe(files.get(FILE)!.replace('from datetime import date', 'from datetime import date  # days').replace('input["came"])\n', 'input["came"])  # the day it came\n'))

  // The same line: both are shown, and nothing is lost in silence
  await behind(page, 'came = date')
  await page.keyboard.type(', mine')
  await colleagueSaves(page, org, project, joined.version, [{ path: FILE, content: joined.files.get(FILE)!.replace('# the day it came', '# theirs') }])
  await script(page).locator('[data-code-place]').click()
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'decide')
  await expect(editor(page)).toHaveAttribute('aria-readonly', 'true')
  expect((await filesOf(page, org, project)).files.get(FILE)).toContain('# theirs')
})

test('why nothing can be tried: nobody allowed it, there is no box, or the Runtime does not know of any', async ({ page, org }) => {
  for (const [area, why] of [[{ code: 'off' }, 'off'], [{ code: 'not_here' }, 'not_here'], [{}, 'not_here']] as const) {
    const { runtime } = await open(page, org, { area })
    await expect(page.locator(`[data-no-place="${why}"]`)).toBeVisible()
    await expect(tryIt(page)).toHaveCount(0)
    if (why === 'off') {
      // An administrator allows it in the Console, in another window, and the person comes back
      Object.assign(runtime, { areas: [tryArea({ code: 'on' })] })
      expect((await runtime.ask()).status).toBe(200)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(tryIt(page)).toBeVisible()
    }
    await platformClient(page.request).call('studio.runtimes.delete', { params: { orgId: org.id, runtimeId: runtime.id } })
  }
})

test('a viewer reads the step and changes nothing; without the switch no new one is offered, and what is there stays', async ({ page, org, addMember, browser, signInAs }) => {
  const { project } = await open(page, org)
  await setGaps(page.request, org, 'sbx', false)
  await page.reload()
  await expect(editor(page)).toBeVisible()
  await expect(page.locator('[data-try-script]')).toHaveCount(0)
  await page.locator('[data-insert="after:delivery"]').click()
  await expect(page.locator('[data-new-step]')).toBeVisible()
  await expect(page.locator('[data-new-step]').getByText(en('studio.canvas.kind.script'), { exact: true })).toHaveCount(0)

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'late-delivery', step: 'days-late' }))
    await expect(theirs.locator('[data-step-details="days-late"]')).toContainText(FILE)
    await expect(script(theirs)).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('with the keyboard alone, on a phone, at twice the size and in both themes', async ({ page, org }) => {
  test.slow()
  // A name with everything that a name can have, shown as it was typed
  const named = `Tage zählen 🚚 <b>fett</b> احسب الأيام ${'sehr '.repeat(40)}`.slice(0, 198).trim()
  const files = deliveries.map((file) => (file.path === FLOW ? { ...file, content: file.content.replace('title: Work out the days late', `title: ${JSON.stringify(named)}`) } : file))
  const { runtime } = await open(page, org, { files })
  await expect(step(page, 'days-late')).toContainText('<b>fett</b> احسب الأيام')
  await expect(page.getByRole('heading', { name: named })).toBeVisible()
  await editor(page).focus()
  // Escape leaves the text, because Tab writes in it
  await page.keyboard.press('Escape')
  await expect(script(page).locator('[data-tab-moves]')).toBeFocused()
  for (let n = 0; n < 12 && !(await input(page, 'due').evaluate((field) => field === document.activeElement)); n++) await page.keyboard.press('Tab')
  await expect(input(page, 'due')).toBeFocused()
  for (const id of ['due', 'came', 'value'] as const) {
    await input(page, id).focus()
    await input(page, id).fill(GIVEN[id])
  }
  await page.keyboard.press('Enter')
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps: [{ key: 'days-late', kind: 'script', ...DONE, output: value({ days: 4, claim: '24.00' }), code: [ran({ output: said(`${'long '.repeat(60)}\n`) })] }] })
  await runtime.end(order!.id, over('done'))
  await expect(came(page)).toHaveAttribute('data-script-try', 'done')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await script(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `a script at ${width}`)
    await expectAccessible(page)
    await shot(page, `phone-${width}`)
  }
  await page.setViewportSize({ width: 720, height: 450 })
  await expectNoSidewaysScroll(page, 'a script at twice the size')
  await expectAccessible(page)
})

test('somebody who types fast on a slow machine loses no letter', async ({ page, org, browserName }) => {
  test.skip(browserName !== 'chromium', 'only its processor can be made slower')
  await open(page, org, { area: null })
  await behind(page, 'days = max(')
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  const typed = 'note = "abcdefghijklmnopqrstuvwxyz 0123456789 the quick brown fox jumps over the lazy dog"'
  await page.keyboard.press('Enter')
  await page.keyboard.type(typed, { delay: 15 })
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await expect(editor(page).locator('.cm-line').nth(8)).toHaveText(`    ${typed}`)
})

test('a script that another step runs too says so, and a change is there in both', async ({ page, org }) => {
  const flow = deliveries.find(({ path }) => path === FLOW)!.content
  const twice = { path: 'workflows/again.yaml', content: flow.replace('id: late-delivery', 'id: again').replace('title: Look at a late delivery', 'title: Look at it again') }
  const { project } = await open(page, org, { files: [...deliveries, twice], area: null })
  await expect(page.locator('[data-script-shared="1"]')).toHaveText(en('studio.script.shared_one', { count: 1 }))
  await behind(page, 'days = max(')
  await page.keyboard.type('  # both')
  await script(page).locator('h4').click()
  await isSaved(page)
  await page.goto(projectPath(org, project, { workflow: 'again', step: 'days-late' }))
  await expect(editor(page)).toContainText('# both')
})

test('1,000 scripts and a list of 1,000 values are there at once @speed', async ({ page, org }) => {
  test.slow()
  const many = Array.from({ length: 1_000 }, (_, index) => ({ path: `scripts/other-${index}.py`, content: `def run(input):\n    return {"number": ${index}}\n` }))
  const project = await makeProject(page.request, org, 'Late deliveries', [...deliveries, ...many])
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [tryArea({ code: 'on' })], link: 4 })
  await platformClient(page.request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'late-delivery' }, models: [null], input: { deliveryId: 'D-1' } },
  })
  const [order] = await runtime.take()
  const list = Array.from({ length: 1_000 }, (_, index) => ({ deliveryId: `D-${index}`, due: '2027-03-01', came: '2027-03-02' }))
  await runtime.tell(order!.id, { steps: [{ key: 'record', kind: 'script', ...DONE, input: value({ deliveries: list }), output: value({ deliveries: 1_000, late: 1_000, worst: 'D-0' }), code: [] }] })
  await runtime.end(order!.id, over('done'))
  const times: number[] = []
  for (let round = 0; round < 5; round++) {
    await page.goto(projectPath(org, project, { workflow: 'late-delivery' }))
    await expect(step(page, 'record')).toBeVisible()
    const before = Date.now()
    await step(page, 'record').click()
    await expect(page.locator('[data-code-text="scripts/supplier-record.js"] .cm-line').first()).toBeVisible()
    await expect(input(page, 'deliveries')).toHaveValue(/D-999/)
    times.push(Date.now() - before)
  }
  test.info().annotations.push({ type: 'ms from the press to the code and the values', description: times.join(', ') })
  console.log(`ms from the press to the code and the values: ${times.join(', ')}`)
  if (await budgetCounts(page)) expect(Math.max(...times)).toBeLessThan(1_000)
})

test('a release shows its scripts by themselves, and two versions the lines of a script that are different', async ({ page, org, addMember }) => {
  test.slow()
  // whoever wrote it cannot approve it
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Late deliveries', numbered(deliveries, '1.0.0'))
  await save(page.request, org, project, (files) => changed(files, FILE, 'Decimal("0.005")', 'Decimal("0.010")'))
  const to = `/o/${org.slug}/studio/projects/${project.id}/versions`
  await page.goto(`${to}?from=1&to=2`)
  await page.locator('[data-comparison-view="files"]').click()
  const file = page.locator(`[data-changed-file="${FILE}"]`)
  await expect(file).toBeVisible()
  await expect(page.locator('[data-changed-file]')).toHaveCount(1)
  for (const line of ['Decimal("0.005")', 'Decimal("0.010")']) await expect(page.locator('main')).toContainText(line)
  await shot(page, 'versions')

  await approveAll(org, project, [page.request])
  await addReport(page.request, org, project)
  const { version } = await newestOf(page.request, org, project)
  await platformClient(page.request).call('studio.releases.ask', { params: { orgId: org.id, projectId: project.id }, body: { version, words: 'Looks at late deliveries.' } })
  await page.goto(releasesPath(org, project))
  await page.locator('[data-open-request] [data-open-release]').click()
  await expect(page.locator('[data-scripts-to-read]')).toHaveAttribute('data-scripts-to-read', '2')
  await expectAccessible(page)
  await shot(page, 'release')
  await page.locator(`[data-script-to-read="${FILE}"]`).getByRole('link').click()
  await expect(page.locator('main')).toContainText('Decimal("0.010")')
})
