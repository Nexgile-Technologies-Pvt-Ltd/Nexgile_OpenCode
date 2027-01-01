/**
 * AUT-4 (#2351): **Only when …**: what comes in for a task is looked at before it starts a run, in a real workspace with the scripted model. The made-up checker of
 * the local stack answers a sentence (`infra/dev/made-up-checker.ts`): yes when the event holds all its longer words, no when it holds none, not sure for some.
 *
 * - the normal way with a sentence: try it with what came in, change it, save it; one runs, the others are skipped with the reason, and one runs anyway;
 * - a script in the sandbox of the workspace: it skips what is below 3, gives the severity to the run, and what goes wrong with it is said and starts nothing;
 * - a question that a person answers; an answer that fails; two who change it at once; a sign-in that ends; who may not; a thousand messages; the keyboard; the switch off.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { TaskCheckSettings, TaskMessage, TaskOverview } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs } from './support/fixtures.ts'
import { signInEnds } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { putFiles } from './support/put-files.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { addressByApi, addressPart, askedWith, dialogOf, doneAtOnce, hex, makeTask, openTask, overviewOf, pageOf, placeOf, row, send, TASK_STARTS_FLAG, test, type StartsWorkspace } from './support/task-starts.ts'
import { asOwner, shareModel } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(150_000)

const C = 'cloud.taskStarts.check.'
/** A sentence is asked with a model of the organisation; the platform of the local stack sends it to the made-up checker. */
const shared = new Set<string>()
test.beforeEach(async ({ startsWorkspace: ws }) => {
  if (shared.has(ws.org.id)) return
  await shareModel(ws.org, ws.model)
  shared.add(ws.org.id)
})

const part = (page: Page) => page.locator('[data-task-check]')
const kind = (page: Page, name: 'always' | 'sentence' | 'script') => part(page).getByRole('radio', { name: en(`${C}kind.${name}`) })
const sentence = (page: Page) => part(page).getByLabel(en(`${C}sentence.label`))
const script = (page: Page) => part(page).getByLabel(en(`${C}script.label`))
const save = (page: Page) => part(page).locator('[data-task-check-save]')
const attempt = (page: Page) => part(page).locator('[data-task-check-try]')
const SENTENCE: TaskCheckSettings = { kind: 'sentence', sentence: 'Only when customers cannot buy.', model: null, monthUsd: null, notSure: 'ask', failed: 'ask' }
const saveByApi = (ws: StartsWorkspace, id: string, check: TaskCheckSettings) =>
  asOwner(ws.org, async (client) => {
    const before = (await client.call('tasks.check.read', { params: placeOf(ws, id) })).check
    return (await client.call('tasks.check.save', { params: placeOf(ws, id), body: { version: before?.version ?? null, check } })).check
  })
const states = async (ws: StartsWorkspace, id: string) => Object.fromEntries((await overviewOf(ws, id)).messages.map((m) => [m.number, m.state]))

test('the normal way: a sentence is tried with what came in, changed and saved; then one message runs, the others are skipped with a reason, and one runs anyway', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Checked ${tag}`, `Look into {{event.title}}: {{check.reason}}. ${tag}`)
  const url = await addressByApi(ws, id)
  await openTask(page, ws, id)
  await expect(part(page)).toHaveAttribute('data-task-check', 'always')
  await expect(part(page)).toContainText(en(`${C}always`))
  await expect(save(page)).toHaveCount(0)

  // nothing came in yet: there is nothing to try it with, and that is said
  await kind(page, 'sentence').click()
  await sentence(page).fill('Only when the kitchen is on fire.')
  await expect(part(page).locator('[data-task-check-follows]')).toContainText(en(`${C}notSure.asks`))
  await attempt(page).click()
  await expect(part(page)).toContainText(en(`${C}tried.nothing`))
  // four that came in before there was a check start a run each, as before
  for (const title of [`Customers cannot pay ${tag}`, `Disk at 81 % ${tag}`, `Customers ask for a refund ${tag}`, `Certificate ends soon ${tag}`]) expect((await send(url, { title })).status).toBe(202)
  await expect.poll(async () => Object.values(await states(ws, id)), { timeout: 90_000 }).toEqual(['finished', 'finished', 'finished', 'finished'])

  await sentence(page).fill('Only when customers cannot buy.')
  await expect(page.locator('[data-task-check-unsaved]')).toBeVisible()
  await attempt(page).click()
  const tried = part(page).locator('[data-task-check-tried="messages"]')
  await expect(tried).toContainText(en(`${C}tried.messages_other`, { count: 4, answers: '1 yes, 2 no, and 1 not sure' }), { timeout: 20_000 })
  await expect(tried.locator('[data-task-check-answer="yes"]')).toContainText(`Customers cannot pay ${tag}`)
  await expect(tried.locator('[data-task-check-answer="unsure"]')).toContainText(`Customers ask for a refund ${tag}`)
  await expectNoSeriousViolations(page)
  // another sentence is another question: what was said of the first one goes
  await sentence(page).fill('Only when customers cannot pay.')
  await expect(tried).toHaveCount(0)
  // what becomes of an answer asks nothing new
  await attempt(page).click()
  await expect(tried).toBeVisible({ timeout: 20_000 })
  await part(page).locator('[data-task-check-more]').click()
  await part(page).locator('[data-check-field="notSure"]').getByRole('combobox').click()
  await page.getByRole('option', { name: en(`${C}notSure.skip`) }).click()
  await expect(part(page).locator('[data-task-check-follows]')).toContainText(en(`${C}notSure.skips`))
  await expect(tried).toBeVisible()
  await expectNoSeriousViolations(page)
  await save(page).click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
  await expect(save(page)).toHaveCount(0)
  await expect(kind(page, 'sentence')).toBeFocused()

  // the same with other words: one of three starts a run
  for (const title of [`Backup is late ${tag}`, `Customers cannot sign up ${tag}`, `Customers like the shop ${tag}`]) await send(url, { title })
  await expect(row(page, 6)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  await expect(row(page, 5)).toHaveAttribute('data-task-message-state', 'skipped')
  await expect(row(page, 5)).toContainText('no: nothing about customers')
  await expect(row(page, 7)).toHaveAttribute('data-task-message-state', 'skipped')
  await expect(row(page, 7)).toContainText('not sure: it says customers, not cannot')
  const [asked] = askedWith(ws, `Customers cannot sign up ${tag}`)
  expect(asked).toContain('it says customers')
  expect(askedWith(ws, `Backup is late ${tag}`)).toEqual([])

  await row(page, 5).locator('[data-task-anyway]').click()
  await expect(row(page, 5)).toContainText(en(`${C}decided.anyway`, { name: 'Olivia Owner' }), { timeout: 20_000 })
  await expect(row(page, 5).locator('[data-task-anyway]')).toHaveCount(0)
  await expect(row(page, 5).getByRole('button').first()).toBeFocused()
  await expect(row(page, 8)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  expect(askedWith(ws, `Backup is late ${tag}`).length).toBeGreaterThan(0)

  // loaded anew it is there, and Always takes it away
  await page.reload()
  await expect(sentence(page)).toHaveValue('Only when customers cannot pay.', { timeout: 60_000 })
  await kind(page, 'always').click()
  await save(page).click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
  expect((await overviewOf(ws, id)).check).toBeNull()
  // the words are still there for who thinks again
  await kind(page, 'sentence').click()
  await expect(sentence(page)).toHaveValue('Only when customers cannot pay.')
  await part(page).locator('[data-task-check-cancel]').click()
  await expect(kind(page, 'always')).toHaveAttribute('aria-checked', 'true')
})

test('a script of the workspace skips what is below 3 and gives the run its severity; one that never ends, prints 5 MB, breaks or is gone starts nothing', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const text = (code: string) => new TextEncoder().encode(code)
  putFiles(ws.workspace.id, 'checks', {
    'severity.ts': text(`const event = await Bun.stdin.json()
const severity = Number(event.severity ?? 0)
console.log(JSON.stringify({ reason: \`severity \${severity}\`, severity }))
process.exit(severity >= 3 ? 0 : 10)`),
    'endless.sh': text('sleep 600 & while true; do :; done'),
    'loud.py': text(`import sys\nfor i in range(80): print("x" * 65536)\nprint("too loud to run")\nsys.exit(10)`),
    'writes.sh': text('echo changed > ../README.md; echo made > made-by-check.txt; exit 0'),
    'broken.ts': text('throw new Error("cannot read it")'),
    'network.py': text('import socket\ntry:\n  socket.create_connection(("1.1.1.1", 443), 3)\n  print("reached it")\nexcept OSError:\n  print("reached nothing")\nraise SystemExit(10)'),
  })
  const id = await makeTask(page, ws, `Scripted ${tag}`, `Severity {{check.severity}} of {{event.title}} ${tag}.`)
  const url = await addressByApi(ws, id)
  await openTask(page, ws, id)
  await kind(page, 'script').click()
  await expect(part(page)).toContainText(en(`${C}script.hint`))
  // a name that cannot be one is refused at its field, before anything is sent
  await script(page).fill('../severity.ts')
  await page.keyboard.press('Enter')
  await expect(part(page).locator('[data-check-problem="script"]')).toBeVisible()
  await expect(script(page)).toBeFocused()
  await script(page).fill('checks/severity.ts')
  await expect(part(page).locator('[data-check-problem]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)

  await send(url, { title: `Slow ${tag}`, severity: 2 })
  await send(url, { title: `Down ${tag}`, severity: '4' })
  await expect(row(page, 2)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'skipped')
  await expect(row(page, 1)).toContainText('no: severity 2')
  const [asked] = askedWith(ws, `Down ${tag}`)
  expect(asked).toMatch(/severity\W+4/)

  // each of these is tried with the two that came in: it says what happened, and starts nothing
  for (const [file, says] of [
    ['endless.sh', en(`${C}problem.tooSlow`, { seconds: 10 })],
    ['loud.py', 'too loud to run'],
    ['broken.ts', 'cannot read it'],
    ['gone.ts', en(`${C}problem.noScript`)],
    ['network.py', 'reached nothing'],
  ] as const) {
    await script(page).fill(`checks/${file}`)
    await attempt(page).click()
    await expect(part(page).locator('[data-task-check-answer]').first()).toContainText(says, { timeout: 45_000 })
    await expect(part(page).locator('[data-task-check-answer]')).toHaveCount(2)
  }
  // one that writes: into its own folder only
  await script(page).fill('checks/writes.sh')
  await attempt(page).click()
  await expect(part(page).locator('[data-task-check-answer]')).toHaveCount(2, { timeout: 30_000 })
  await script(page).fill('README.md')
  await save(page).click()
  await expect(part(page).locator('[data-check-problem="script"]')).toBeVisible()
  expect(putFiles(ws.workspace.id, 'checks', {})).toMatch(/\/checks$/)
  await script(page).fill('checks/made-by-check.txt.sh')
  await attempt(page).click()
  await expect(part(page).locator('[data-task-check-answer="failed"]')).toHaveCount(2, { timeout: 30_000 })

  // saved, a broken one asks a person: nothing is lost, and nothing starts without a yes
  await script(page).fill('checks/broken.ts')
  await save(page).click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
  await send(url, { title: `Lost? ${tag}`, severity: 5 })
  await expect(row(page, 3)).toHaveAttribute('data-task-message-state', 'asking', { timeout: 60_000 })
  await expect(row(page, 3)).toContainText('cannot read it')
  await row(page, 3).locator('[data-task-decide="run"]').click()
  await expect(row(page, 3)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  await expect(row(page, 3)).toContainText(en(`${C}decided.yes`, { name: 'Olivia Owner' }))
})

test('not sure: Run and Skip stand at the message, once for two people, and a message in the dialog has them too', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Asks ${tag}`, `Take note ${tag}.`)
  const url = await addressByApi(ws, id)
  await saveByApi(ws, id, SENTENCE)
  for (const n of [1, 2, 3]) await send(url, { title: `<b>Customers</b> say \u202Eשלום ${n} ${tag}` })
  await openTask(page, ws, id)
  await expect(row(page, 3)).toHaveAttribute('data-task-message-state', 'asking', { timeout: 30_000 })
  await expect(row(page, 3)).toContainText('<b>Customers</b>')
  await expectNoSeriousViolations(page)
  await row(page, 3).locator('[data-task-decide="skip"]').click()
  await expect(row(page, 3)).toHaveAttribute('data-task-message-state', 'skipped')
  await expect(row(page, 3)).toContainText(en(`${C}decided.no`, { name: 'Olivia Owner' }))
  await expect(row(page, 3).getByRole('button').first()).toBeFocused()

  await row(page, 2).getByRole('button').first().click()
  const message = dialogOf(page, 'message')
  await expect(message.locator('[data-task-again]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await message.locator('[data-task-decide="run"]').click()
  await expect(message).toBeHidden()
  await expect(row(page, 2)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })

  // somebody else says no while this page still asks: the second answer is refused in words, and the list shows what holds
  let isOld: TaskOverview | null = await overviewOf(ws, id)
  await page.route(`**/tasks/${id}`, async (route) => (isOld ? route.fulfill({ json: isOld }) : route.continue()))
  const first = isOld.messages.find((m) => m.number === 1)!
  await asOwner(ws.org, (client) => client.call('tasks.messages.decide', { params: { ...placeOf(ws, id), messageId: first.id }, body: { run: false } }))
  await row(page, 1).locator('[data-task-decide="run"]').click()
  await expect(row(page, 1).getByRole('alert')).toHaveText(en('cloud.taskStarts.problem.answered'))
  isOld = null
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'skipped', { timeout: 30_000 })
})

test('who may not: a viewer sees what holds, without a field or a button, and another organisation finds nothing', async ({ page, startsWorkspace: ws, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  const tag = hex()
  const id = await makeTask(page, ws, `Only read ${tag}`, `Take note ${tag}.`)
  const url = await addressByApi(ws, id)
  await saveByApi(ws, id, SENTENCE)
  await send(url, { title: `Customers ${tag}` })
  await expect.poll(() => states(ws, id), { timeout: 30_000 }).toEqual({ 1: 'asking' })
  const viewer = await addMember(ws.org, 'viewer@acme.test', 'editor')
  await asOwner(ws.org, (client) => client.call('workspaces.access.set', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, userId: viewer }, body: { role: 'viewer' } }))
  await page.context().clearCookies()
  await signInAs(page, 'viewer@acme.test')
  await openTask(page, ws, id)
  await expect(part(page).locator('[data-task-check-says]')).toHaveText('Only when customers cannot buy.')
  await expect(part(page).locator('input, textarea, button')).toHaveCount(0)
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'asking', { timeout: 30_000 })
  await expect(page.locator('[data-task-decide]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  const place = placeOf(ws, id)
  const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status)
  const [first] = (await overviewOf(ws, id)).messages
  const each = (client: ReturnType<typeof platformClient>) => Promise.all([
    statusOf(client.call('tasks.check.read', { params: place })),
    statusOf(client.call('tasks.check.save', { params: place, body: { version: 1, check: { ...SENTENCE, notSure: 'run' } } })),
    statusOf(client.call('tasks.check.try', { params: place, body: { check: SENTENCE } })),
    statusOf(client.call('tasks.check.remove', { params: place })),
    statusOf(client.call('tasks.messages.decide', { params: { ...place, messageId: first!.id }, body: { run: true } })),
  ])
  expect(await each(platformClient(page.request))).toEqual([403, 403, 403, 403, 403])
  await page.context().clearCookies()
  await signInAs(page, 'owner@globex.test')
  expect(await each(platformClient(page.request))).toEqual([404, 404, 404, 404, 404])
  expect(await states(ws, id)).toEqual({ 1: 'asking' })
})

test('what goes wrong while it is saved: the words stay, two who change it at once are told, and a sign-in that ends keeps them', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409|500)/)
  const id = await makeTask(page, ws, `Fails ${hex()}`, 'Take note.')
  let answer: 'fails' | 'slow' | 'comes' = 'fails'
  await page.route(`**/tasks/${id}/check`, async (route) => {
    if (route.request().method() === 'PUT' && answer === 'fails') return route.fulfill({ status: 500, json: { code: 'internal', message: 'x', requestId: 'r-1' } })
    if (route.request().method() === 'PUT' && answer === 'slow') await new Promise((resolve) => setTimeout(resolve, 5_000))
    return route.continue()
  })
  await openTask(page, ws, id)
  await kind(page, 'sentence').click()
  await sentence(page).fill('Only when customers cannot buy.')
  await save(page).click()
  await expect(part(page).getByRole('alert')).toBeVisible()
  await expect(sentence(page)).toHaveValue('Only when customers cannot buy.')
  answer = 'slow'
  await save(page).click()
  await expect(save(page)).toBeDisabled()
  await expect(save(page)).toHaveText(en('cloud.taskStarts.saving'))
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0, { timeout: 15_000 })
  answer = 'comes'

  // somebody else saves another one while this form is open: it says so, and the first press overwrites nothing
  await sentence(page).fill('Only when nobody can sign in.')
  await saveByApi(ws, id, { ...SENTENCE, sentence: 'Only when it is urgent.' })
  await save(page).click()
  await expect(part(page).getByRole('alert')).toHaveText(en('cloud.taskStarts.problem.stale'))
  await expect(part(page).locator('[data-task-check-changed]')).toContainText('Only when it is urgent.')
  expect((await overviewOf(ws, id)).check?.settings).toMatchObject({ sentence: 'Only when it is urgent.' })
  await expectNoSeriousViolations(page)
  await save(page).click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
  expect((await overviewOf(ws, id)).check?.settings).toMatchObject({ sentence: 'Only when nobody can sign in.' })
  // and theirs instead
  await sentence(page).fill('Only when mine holds.')
  await saveByApi(ws, id, { ...SENTENCE, sentence: 'Only when theirs holds.' })
  await part(page).locator('[data-task-check-take]').click({ timeout: 30_000 })
  await expect(sentence(page)).toHaveValue('Only when theirs holds.')

  await sentence(page).fill('Only when the sign-in ended in between.')
  await signInEnds(page, save(page))
  await signInAs(page, ws.org.owner.email, pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(sentence(page)).toHaveValue('Only when the sign-in ended in between.', { timeout: 60_000 })
  await expect(page.locator('[data-task-check-unsaved]')).toBeVisible()
  // not a second time in the card for forms that are gone
  await expect(page.locator('[data-kept-typing]')).toHaveCount(0)
  await save(page).click()
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
})

/** A made-up message as a check leaves it; the names in it are as long and as odd as people type them. */
function madeUp(n: number): TaskMessage {
  const answer = (['no', 'unsure', 'yes', 'failed', 'no'] as const)[n % 5]!
  const state = { no: 'skipped', unsure: 'asking', yes: 'working', failed: 'asking' }[answer] as TaskMessage['state']
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, number: n, receivedAt: new Date(Date.UTC(2026, 11, 30, 12) - (1_000 - n) * 600_000).toISOString(), times: 1, lastCameAt: null, trigger: null,
    title: (n % 10 === 1 ? `<b>${'Größe ändert sich 😀 '.repeat(9)}</b> \u202Eשלום` : `Checkout answers ${500 + (n % 5)}, message ${n}`).slice(0, 200), state, reason: answer === 'no' ? 'check_no' : null, detail: null,
    nothingNew: false, run: null, spentUsd: null, againOf: null, againBy: null, hasContent: true,
    check: { answer, reason: answer === 'failed' ? null : n % 10 === 5 ? `${'Kundenzufriedenheitsumfrage'.repeat(10)} שלום` : 'customers can buy', problem: answer === 'failed' ? 'other_answer' : null, decidedBy: null, decidedAt: null },
  }
}

for (const look of [{ colorScheme: 'light', width: 1280 }, { colorScheme: 'dark', width: 1440 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 360 }] as const) {
  test(`@speed a thousand messages that were checked, ${look.colorScheme}, ${look.width} pixels wide: at once there, nothing cut and nothing sideways`, async ({ page, startsWorkspace: ws }) => {
    const id = await makeTask(page, ws, `Many ${hex()}`, 'Look into {{event.title}}.')
    await addressByApi(ws, id)
    await saveByApi(ws, id, { ...SENTENCE, sentence: `Only when ${'Kundenzufriedenheitsumfrage'.repeat(8)} <b>x</b> שלום 😀`, monthUsd: 5 })
    const all = Array.from({ length: 1_000 }, (_, i) => madeUp(1_000 - i))
    await page.route(`**/tasks/${id}**`, async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/messages')) {
        const found = all.filter((m) => !url.searchParams.get('state') || m.state === url.searchParams.get('state'))
        const from = Number(url.searchParams.get('cursor') ?? 0)
        return route.fulfill({ json: { messages: found.slice(from, from + 50), nextCursor: from + 50 < found.length ? String(from + 50) : null } })
      }
      const real = await (await route.fetch()).json() as TaskOverview
      return route.fulfill({ json: { ...real, messages: all.slice(0, 10), more: true, check: { ...real.check, decided: 24, turned: 3, spentUsd: 0.12, waiting: 3, waitsFor: 'model_away', nextTryAt: null, asking: 60 } } })
    })
    await page.emulateMedia({ colorScheme: look.colorScheme })
    await page.setViewportSize({ width: look.width, height: look.width < 500 ? 844 : 900 })
    await openTask(page, ws, id)
    await expect(row(page, 1_000)).toBeVisible()
    await expect(page.locator('[data-task-check-waits="model_away"]')).toBeVisible()
    await expect(part(page).locator('[data-task-check-counts]')).toContainText('3 of its 24 decisions')
    await part(page).locator('[data-task-check-more]').click()
    // the example is code: it scrolls in its own box
    const sideways = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('[data-testid="task-starts"], [data-testid="task-starts"] *, [data-task-dialog], [data-task-dialog] *')].filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'visible' && !e.matches('.sr-only, pre')).map(e => (e as HTMLElement).outerHTML.slice(0, 200)))
    expect(await sideways()).toEqual([])
    await expectNoSeriousViolations(page)
    // from the press to the questions that stand further down
    const pressed = Date.now()
    await page.locator('[data-task-asks-show]').click()
    const list = dialogOf(page, 'messages')
    await expect(list.locator('[data-task-message-state="asking"]')).toHaveCount(50)
    if (await budgetCounts(page)) expect(Date.now() - pressed).toBeLessThan(1_000)
    expect(await sideways()).toEqual([])
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(list).toBeHidden()
    await kind(page, 'script').click()
    await part(page).locator('details summary').click()
    expect(await sideways()).toEqual([])
    await expectNoSeriousViolations(page)
    if (look.width < 500) {
      // a thumb hits each of them
      const small = await page.getByTestId('task-starts').getByRole('button').evaluateAll((buttons) => buttons.filter((b) => b.getBoundingClientRect().height < 24).map((b) => b.outerHTML.slice(0, 160)))
      expect(small).toEqual([])
    }
  })
}

test('with the keyboard only: write a sentence, choose what follows, try it, save it, and answer a question', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Keys ${tag}`, `Take note ${tag}.`)
  const url = await addressByApi(ws, id)
  await openTask(page, ws, id)
  const focused = (selector: string) => page.evaluate((s) => document.activeElement?.matches(s) === true, selector)
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 100 && !(await focused(selector)); i++) await page.keyboard.press('Tab')
    expect(await focused(selector), selector).toBe(true)
  }
  await page.getByRole('heading', { name: en('cloud.taskStarts.address.title') }).first().click()
  await tabTo('[data-task-check] [role="radio"]')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await tabTo('[data-task-check] textarea')
  await page.keyboard.type('Only when customers cannot buy.')
  await tabTo('[data-task-check-more]')
  await page.keyboard.press('Enter')
  await tabTo('[data-check-field="notSure"] [role="combobox"]')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toBeHidden()
  await expect.poll(() => focused('[data-check-field="notSure"] [role="combobox"]')).toBe(true)
  await tabTo('[data-task-check-try]')
  await page.keyboard.press('Enter')
  await expect(part(page)).toContainText(en(`${C}tried.nothing`))
  await tabTo('[data-task-check-save]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-task-check-unsaved]')).toHaveCount(0)
  await expect.poll(() => focused('[data-task-check] [role="radio"][aria-checked="true"]')).toBe(true)
  await send(url, { title: `Customers ask ${tag}` })
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'asking', { timeout: 30_000 })
  await tabTo('[data-task-decide="run"]')
  await page.keyboard.press('Enter')
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  expect(await focused('[data-task-message="1"] button')).toBe(true)
})

test('with the switch off there is no such part, nothing is asked, and what the check held back starts nothing by itself', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  const id = await makeTask(page, ws, `Switched ${tag}`, `Take note ${tag}.`)
  const url = await addressByApi(ws, id)
  await saveByApi(ws, id, SENTENCE)
  await send(url, { title: `Customers ${tag}` })
  await expect.poll(() => states(ws, id), { timeout: 30_000 }).toEqual({ 1: 'asking' })
  await setFlag(TASK_STARTS_FLAG, '--deny-org', ws.org.slug)
  try {
    await expect.poll(async () => (await send(url, {})).status, { timeout: 30_000 }).toBe(403)
    const asked: string[] = []
    page.on('request', (request) => { if (/\/workspaces\/[^/]+\/tasks/.test(request.url())) asked.push(request.url()) })
    await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
    await expect(page.getByText(en('automations.sectionWhen'), { exact: true }).first()).toBeVisible({ timeout: 60_000 })
    await expect(part(page)).toHaveCount(0)
    await expect(addressPart(page)).toHaveCount(0)
    expect(asked).toEqual([])
  } finally {
    await setFlag(TASK_STARTS_FLAG, '--remove-deny-org', ws.org.slug, '--allow-org', ws.org.slug)
  }
  await expect.poll(() => states(ws, id).catch(() => null), { timeout: 30_000 }).toEqual({ 1: 'asking' })
  expect(askedWith(ws, `Customers ${tag}`)).toEqual([])
})
