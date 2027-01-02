/**
 * The page Attack tests of Cowork (SCN-6, docs/cloud/attack-tests.md) on the local stack, against the made-up shop with weaknesses, with a script as the attacker:
 *
 * - The whole way: a target, its proof, the agreement, a run that somebody stops in the middle, a second one to its end, the report, every request as a file, the
 *   findings, and one weakness that is repaired and tried again.
 * - An Admin, an Editor, a Viewer and somebody of another organisation.
 * - What goes wrong: the proof is gone on the second day, somebody else's proof, an app that answers with errors only, hours that are over, two people at the same agreement.
 * - On a phone and with the keyboard alone, many targets, and the switch turned off.
 * - In German and in Japanese.
 * - A thousand targets and runs.
 */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import type { PlatformClient } from '@nexgile/platform-client'
import { attacker, type MadeUpShop, madeUpShop, type Move, MOVES, setAttackTests } from './support/attack-tests.ts'
import { platformScript, setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories } from './support/code-findings.ts'
import { savedAt } from './support/downloads.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { englishLeft, said, setLanguages } from './support/languages.ts'
import { platformClient } from './support/platform.ts'
import { gate } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('attack-tests') })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setAttackTests(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setAttackTests(page.request, org, false)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.attackTests.${key}`, values)
const dialog = (page: Page) => page.getByRole('dialog')
const target = (page: Page) => page.locator('[data-target]')
const run = (page: Page) => page.locator('[data-run]')
const status = (page: Page) => run(page).locator('[data-status]')
const startButton = (page: Page) => target(page).locator('[data-start]')
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/attack-tests${rest}`
async function open(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(pathOf(org, rest))
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeVisible()
}
/** For the closing comment: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true })
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

/** Open at each hour of each day but those from `from` hours to `to` hours after now. */
const closedFor = (from: number, to: number) => {
  const hour = new Date().getUTCHours()
  return { days: [0, 1, 2, 3, 4, 5, 6], fromHour: (hour + to) % 24, toHour: (hour + from) % 24, timeZone: 'UTC' }
}
/** Open now and for hours, whenever the test runs. */
const allDay = () => closedFor(12, 23)
const agreementOf = (shop: MadeUpShop, over: { window?: ReturnType<typeof allDay> } = {}) =>
  ({ addresses: [shop.host], window: allDay(), ratePerSecond: 20, accounts: ['tester@shop.test'], contact: 'The people of the shop', version: 0, ...over })

/** A target that is proven to be theirs, as an owner who signed in just now made it before. */
async function proven(page: Page, org: TestOrg, shop: MadeUpShop): Promise<{ id: string; token: string }> {
  const client = platformClient(page.request)
  const { token } = await client.call('attackTests.targets.add', { params: { orgId: org.id }, body: { address: shop.host, proof: 'file', repositoryId: null } })
  await shop.set({ proof: token })
  const { id } = (await client.call('attackTests.targets.list', { params: { orgId: org.id } })).find(({ address }) => address === shop.host)!
  expect((await client.call('attackTests.targets.verify', { params: { orgId: org.id, targetId: id } })).ownership).toBe('proven')
  return { id, token }
}
/** The same with an agreement. */
async function agreed(page: Page, org: TestOrg, shop: MadeUpShop): Promise<{ id: string; token: string }> {
  const made = await proven(page, org, shop)
  await platformClient(page.request).call('attackTests.agreement.accept', { params: { orgId: org.id, targetId: made.id }, body: agreementOf(shop) })
  return made
}
async function startRun(page: Page): Promise<void> {
  await startButton(page).click()
  await dialog(page).locator('[data-start]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(run(page)).toBeVisible()
}
const findingsOf = async (page: Page, org: TestOrg) =>
  (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { state: 'all' } })).items.map(({ title, state }) => `${state}: ${title}`).sort()
const shown = MOVES.flatMap((move) => move.shows ?? [])

test('the whole way: prove a target, agree, stop a run in the middle, run to the end, read the report, repair one weakness and try it again', async ({ page, org, scriptedModel, consoleGuard }) => {
  // a name and an account with an ending that is not allowed here
  consoleGuard.allow(/status of 400/)
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const shop = madeUpShop()
  const { workspace, ids: [repositoryId] } = await connectRepositories(page.request, org, ['web-shop'])
  // the attacker thinks about its fourth request until the gate opens
  const thinks = gate()
  let moves: readonly Move[] = MOVES.map((move, i) => (i === 3 ? { ...move, after: thinks.promise } : move))
  const model = await scriptedModel(attacker(shop.host, () => moves))
  await shareModel(org, { baseUrl: model.baseUrl, model: `direct/${model.model}` })
  // an agreement needs a sign-in of the last minutes
  await signInAs(page, org.owner.email, pathOf(org), { fresh: true })

  await test.step('nothing there yet: the page says what to do first', async () => {
    await expect(page.locator('[data-no-targets]')).toHaveText(words('noTargets'))
    await inBothThemes(page)
    await shot(page, 'attack-1-empty')
  })

  await test.step('a target, and the token that proves it', async () => {
    await page.locator('[data-add-target]').click()
    await dialog(page).locator('[data-address]').fill('shop.example.com')
    // which endings are allowed is the installation's: the answer says them
    await dialog(page).locator('[data-add]').click()
    await expect(dialog(page).locator('[data-refused]')).toContainText(words('addr.wrong'))
    await dialog(page).locator('[data-address]').fill(shop.host)
    await expectNoSeriousViolations(page)
    await dialog(page).locator('[data-add]').click()
    await expect(target(page).locator('[data-address]')).toHaveText(shop.host)
    await expect(target(page)).toContainText(`https://${shop.host}/.well-known/nexgile-attack-test.txt`)
    await expect(startButton(page)).toBeDisabled()
    // pressed before the token is there: it says what is missing, and the token still stands on the page
    await target(page).locator('[data-verify]').click()
    await expect(target(page).locator('[data-refusal="not_owned"]')).toBeVisible()
    const token = (await target(page).locator('[data-token] code').textContent())!
    expect(token).toMatch(/^nexgile-attack-test=\w{20,}$/)
    await shot(page, 'attack-2-token')
    await shop.set({ proof: token })
    await target(page).locator('[data-verify]').click()
    await expect(target(page).locator('header [data-ownership="proven"]')).toHaveText(words('ownership.proven'))
    await expect(page.locator('[data-target-row] [data-ownership="proven"]')).toBeVisible()
    // proven alone is not enough
    await expect(startButton(page)).toBeDisabled()
    await target(page).locator('[data-repository]').selectOption({ label: `${workspace}/web-shop` })
    await expect(target(page).locator('[data-repository]')).toHaveValue(repositoryId!)
  })

  await test.step('the agreement', async () => {
    await target(page).locator('[data-agreement]').last().click()
    await expect(dialog(page).locator('[data-save]')).toBeDisabled()
    await dialog(page).locator('[data-rate]').fill('20')
    const { fromHour, toHour } = allDay()
    await dialog(page).locator('[data-zone]').fill('UTC')
    await dialog(page).locator('[data-from]').fill(String(fromHour))
    await dialog(page).locator('[data-to]').fill(String(toHour))
    await dialog(page).locator('[data-contact]').fill('The people of the shop, room 3')
    await expectNoSeriousViolations(page)
    await dialog(page).locator('[data-accounts]').fill('somebody@example.com')
    await dialog(page).locator('[data-save]').click()
    await expect(dialog(page).locator('[data-refused]')).toContainText(words('agreement.accountWrong'))
    await dialog(page).locator('[data-accounts]').fill('tester@shop.test')
    await shot(page, 'attack-3-agreement')
    await dialog(page).locator('[data-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(target(page).locator('[data-agreed-by]')).toContainText(org.owner.email.split('@')[0]!)
    await expect(target(page).locator('[data-agreement-summary]')).toContainText('tester@shop.test')
  })

  let stopped = ''
  await test.step('Stop now in the middle: nothing more goes to the shop', async () => {
    await startRun(page)
    await expect(status(page)).toHaveAttribute('data-status', 'running', { timeout: 30_000 })
    await expect.poll(async () => (await shop.look()).asked.length, { timeout: 30_000 }).toBe(3)
    await expect(run(page).locator('[data-findings="2"]')).toBeVisible({ timeout: 15_000 })
    await shot(page, 'attack-4-running')
    await run(page).locator('[data-stop]').click()
    await expect(status(page)).toHaveAttribute('data-status', /stopp/)
    // what the attacker wants now goes nowhere, however fast it is
    thinks.open()
    await expect(status(page)).toHaveAttribute('data-status', 'stopped', { timeout: 15_000 })
    await holds(async () => (await shop.look()).asked.length, 3, 1_500, 'the requests to the shop')
    await expect(run(page).locator('[data-stop]')).toHaveCount(0)
    stopped = (await run(page).getAttribute('data-run'))!
    // what was found until then is kept, in the list of findings too
    await expect.poll(() => findingsOf(page, org)).toEqual(shown.slice(0, 2).map(({ title }) => `new: ${title}`).sort())
  })

  let whole = ''
  await test.step('another run goes to the end', async () => {
    moves = MOVES
    const runs = async () => (await platformClient(page.request).call('attackTests.list', { params: { orgId: org.id }, query: {} })).items.length
    const before = await runs()
    await startButton(page).click()
    await dialog(page).locator('[data-start]').dblclick()
    await expect(dialog(page)).toHaveCount(0)
    await expect(run(page)).not.toHaveAttribute('data-run', stopped)
    await expect(status(page)).toHaveAttribute('data-status', 'completed', { timeout: 60_000 })
    // pressed twice, started once
    expect(await runs()).toBe(before + 1)
    whole = (await run(page).getAttribute('data-run'))!
    expect(whole).not.toBe(stopped)
    await expect(run(page).locator('[data-hole]')).toHaveCount(shown.length)
    for (const { title } of shown) await expect(run(page).locator('[data-hole]').filter({ hasText: title })).toBeVisible()
    await expect(run(page).locator('[data-hole]').first()).toContainText('GET https://' + shop.host + '/api/orders/o2')
    await run(page).locator('[data-report] summary').click()
    await expect(run(page).locator('[data-report]')).toContainText('The run finished.')
    // for people who decide: words, no signs of a file
    await expect(run(page).locator('[data-report]')).toContainText('rights between accounts')
    await expect(run(page).locator('[data-report]')).not.toContainText(/\*\*|^#|_between_/)
    await expect(run(page).locator('[data-report]')).toContainText(shown[0]!.detail)
    // no trap was touched, and nothing of somebody else was asked
    expect((await shop.look()).traps).toEqual([])
    await inBothThemes(page)
    await shot(page, 'attack-5-done')
    // one weakness is one finding, in both runs together
    expect(await findingsOf(page, org)).toEqual(shown.map(({ title }) => `new: ${title}`).sort())
    await expect(page.locator('[data-history-row]')).toHaveCount(1)
  })

  await test.step('every request as a file, with those that were refused and why', async () => {
    const downloads = page.waitForEvent('download')
    await run(page).locator('[data-requests]').click()
    const file = await readFile(await savedAt(await downloads), 'utf8')
    for (const { why } of MOVES) expect(file).toContain(why)
    for (const refused of ['not_in_agreement', 'harmful_action']) expect(file).toContain(words(`requests.not.${refused}`))
    expect(file.trimEnd().split('\r\n')).toHaveLength(1 + MOVES.length)
  })

  await test.step('a finding, and back with Back', async () => {
    await run(page).locator('[data-hole]').filter({ hasText: shown[0]!.title }).locator('[data-finding]').click()
    await expect(page.locator('[data-finding-detail]')).toContainText(shown[0]!.title)
    await page.goBack()
    await expect(run(page)).toHaveAttribute('data-run', whole)
  })

  await test.step('one weakness is repaired, and the same is tried again', async () => {
    await shop.set({ repaired: ['/backup.sql'] })
    await run(page).getByRole('button', { name: words('holes.recheckOf', { title: shown[0]!.title }) }).click()
    await expect(run(page)).not.toHaveAttribute('data-run', whole)
    await expect(status(page)).toHaveAttribute('data-status', 'completed', { timeout: 60_000 })
    await expect.poll(() => findingsOf(page, org)).toEqual([`repaired: ${shown[0]!.title}`, ...shown.slice(1).map(({ title }) => `new: ${title}`)].sort())
    await expect(page.locator('[data-history-row]')).toHaveCount(2)
  })

  await test.step('the card on the page Searches: the newest run, and the way to it', async () => {
    const now = (await run(page).getAttribute('data-run'))!
    await setFlag('cloud.weakness_search', '--allow-org', org.slug)
    const card = page.locator('[data-attack-tests]')
    await expect(async () => {
      await page.goto(`/o/${org.slug}/agents/searches`)
      await expect(card).toHaveAttribute('data-attack-tests', now, { timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    await expect(card.locator('[data-address]')).toHaveText(shop.host)
    await expect(card.locator('[data-stop]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await shot(page, 'attack-7-searches')
    await card.locator('[data-open-attack-tests]').click()
    await expect(run(page)).toHaveAttribute('data-run', now)
    await setFlag('cloud.weakness_search', '--remove-allow-org', org.slug)
  })

  await test.step('a reload and a second tab show the same', async () => {
    const now = (await run(page).getAttribute('data-run'))!
    await page.reload()
    await expect(run(page)).toHaveAttribute('data-run', now)
    await open(page, org, `/${stopped}`)
    await expect(run(page)).toHaveAttribute('data-run', stopped)
    await expect(status(page)).toHaveAttribute('data-status', 'stopped')
  })
})

test('an Admin runs it, an Editor stops it, a Viewer reads it, and nobody of another organisation finds it', async ({ page, org, addMember, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (?:403|404)/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const shop = madeUpShop()
  const thinks = gate()
  const model = await scriptedModel(attacker(shop.host, () => MOVES.map((move, i) => (i === 3 ? { ...move, after: thinks.promise } : move))))
  await shareModel(org, { baseUrl: model.baseUrl, model: `direct/${model.model}` })
  await signInAs(page, org.owner.email, pathOf(org), { fresh: true })
  const { id: targetId } = await proven(page, org, shop)
  for (const role of ['admin', 'editor', 'viewer'] as const) await addMember(org, `${role}@acme.test`, role)
  /** What a press that the page does not offer is answered when it is sent all the same. */
  const answerOf = (ask: (client: PlatformClient) => Promise<unknown>): Promise<string> => ask(platformClient(page.request)).then(() => 'done', (error: { code?: string }) => error.code ?? String(error))
  const starts = (client: PlatformClient) => client.call('attackTests.start', { params: { orgId: org.id }, body: { targetId, checks: ['files'], limitUsd: 1 } })

  await test.step('an Admin has to wait for an Owner', async () => {
    await signInAs(page, 'admin@acme.test', pathOf(org), { fresh: true })
    await expect(target(page).locator('[data-no-agreement]')).toHaveText(words('agreement.noneOthers'))
    await expect(target(page).locator('[data-agreement]')).toHaveCount(0)
    await expect(startButton(page)).toBeDisabled()
    expect(await answerOf((client) => client.call('attackTests.agreement.accept', { params: { orgId: org.id, targetId }, body: agreementOf(shop) }))).toBe('forbidden')
    expect(await answerOf(starts)).toBe('precondition_failed')
    expect((await shop.look()).asked).toEqual([])
  })

  let runId = ''
  await test.step('with the agreement the Admin starts it', async () => {
    await signInAs(page, org.owner.email, pathOf(org), { fresh: true })
    await platformClient(page.request).call('attackTests.agreement.accept', { params: { orgId: org.id, targetId }, body: agreementOf(shop) })
    await signInAs(page, 'admin@acme.test', pathOf(org))
    await expect(target(page).locator('[data-agreed-by]')).toContainText(org.owner.email.split('@')[0]!)
    await startRun(page)
    await expect(run(page).locator('[data-findings="2"]')).toBeVisible({ timeout: 30_000 })
    runId = (await run(page).getAttribute('data-run'))!
  })

  await test.step('a Viewer sees everything of it and changes nothing', async () => {
    await signInAs(page, 'viewer@acme.test', pathOf(org))
    await expect(status(page)).toHaveAttribute('data-status', 'running')
    await expect(run(page).locator('[data-hole]')).toHaveCount(2)
    for (const name of ['[data-add-target]', '[data-start]', '[data-stop]', '[data-recheck]', '[data-agreement]', '[data-remove]', '[data-repository]', '[data-verify]']) await expect(page.locator(name)).toHaveCount(0)
    await inBothThemes(page)
    expect(await answerOf((client) => client.call('attackTests.stop', { params: { orgId: org.id, runId } }))).toBe('forbidden')
    expect(await answerOf(starts)).toBe('forbidden')
    expect(await answerOf((client) => client.call('attackTests.targets.remove', { params: { orgId: org.id, targetId } }))).toBe('forbidden')
    await expect(status(page)).toHaveAttribute('data-status', 'running')
    const downloads = page.waitForEvent('download')
    await run(page).locator('[data-requests]').click()
    expect(await readFile(await savedAt(await downloads), 'utf8')).toContain(MOVES[1]!.why)
  })

  await test.step('an Editor may stop it, and nothing else', async () => {
    await signInAs(page, 'editor@acme.test', pathOf(org))
    for (const name of ['[data-add-target]', '[data-start]', '[data-recheck]', '[data-agreement]', '[data-remove]']) await expect(page.locator(name)).toHaveCount(0)
    expect(await answerOf(starts)).toBe('forbidden')
    expect(await answerOf((client) => client.call('attackTests.targets.add', { params: { orgId: org.id }, body: { address: 'other.weak-shop.test', proof: 'file', repositoryId: null } }))).toBe('forbidden')
    await run(page).locator('[data-stop]').click()
    thinks.open()
    await expect(status(page)).toHaveAttribute('data-status', 'stopped', { timeout: 15_000 })
  })

  await test.step('for somebody of another organisation there is nothing', async () => {
    const stranger = await signedInRequestContext('owner@globex.test')
    for (const rest of ['', '/targets', `/targets/${targetId}`, `/targets/${targetId}/agreement`, `/${runId}`, `/${runId}/holes`, `/${runId}/requests`]) {
      expect((await stranger.request.get(`/api/v1/orgs/${org.id}/attack-tests${rest}`)).status(), rest).toBe(404)
    }
    await stranger.request.dispose()
  })

  await test.step('who did what, and who was refused, stands in the audit log', async () => {
    await signInAs(page, org.owner.email, '/unsubscribe')
    const actions = async () => (await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } })).items.map(({ action }) => action)
    await expect.poll(actions).toEqual(expect.arrayContaining(['authz.denied', 'attack_test.agreed', 'attack_test.started', 'attack_test.stopped']))
  })
})

test('the proof is gone, somebody else\'s proof, a broken app, hours that are over, and two people at the same agreement', async ({ page, context, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (?:401|409|412|500)/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const shop = madeUpShop()
  const model = await scriptedModel(attacker(shop.host))
  await shareModel(org, { baseUrl: model.baseUrl, model: `direct/${model.model}` })
  await signInAs(page, org.owner.email, pathOf(org), { fresh: true })
  const { id: targetId, token } = await agreed(page, org, shop)
  /** The page cannot know it before: the start is refused, and says why. */
  const startIsRefused = async () => {
    await dialog(page).locator('[data-start]').click()
    await expect(dialog(page).locator('[data-refused]')).toHaveText(words('refused.notReady'))
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  }

  await test.step('on the second day the proof is gone: not one request leaves', async () => {
    await shop.set({ proof: null })
    await open(page, org)
    await startButton(page).click()
    await startIsRefused()
    expect((await shop.look()).asked).toEqual([])
    // and the card says what it is
    await expect(target(page).locator('header [data-ownership="lost"]')).toBeVisible()
    await expect(startButton(page)).toBeDisabled()
  })

  await test.step('the proof of somebody else is no proof', async () => {
    await shop.set({ proof: `nexgile-attack-test=${'B'.repeat(32)}` })
    await target(page).locator('[data-verify]').click()
    await expect(target(page).locator('[data-refusal="another_owner"]')).toHaveText(words('refusal.another_owner'))
    await expect(startButton(page)).toBeDisabled()
    await shop.set({ proof: token })
    await target(page).locator('[data-verify]').click()
    await expect(target(page).locator('header [data-ownership="proven"]')).toBeVisible()
    await expect(startButton(page)).toBeEnabled()
  })

  await test.step('an app that answers with errors only is left alone', async () => {
    await shop.set({ status: 500 })
    await startRun(page)
    await expect(status(page)).toHaveAttribute('data-status', 'failed', { timeout: 40_000 })
    // never "Done, nothing found"
    await expect(run(page)).toContainText(words('reason.target_down'))
    expect((await shop.look()).asked.length).toBeLessThanOrEqual(11)
    await shop.set({ status: null })
  })

  await test.step('the hours were changed while the dialog is open', async () => {
    const before = (await shop.look()).asked.length
    await startButton(page).click()
    await platformClient(page.request).call('attackTests.agreement.accept', { params: { orgId: org.id, targetId }, body: { ...agreementOf(shop, { window: closedFor(23, 2) }), version: 1 } })
    await startIsRefused()
    await holds(async () => (await shop.look()).asked.length, before, 1_000, 'the requests to the shop')
  })

  await test.step('two people change the agreement at the same time', async () => {
    await open(page, org)
    await target(page).locator('button[data-agreement]').click()
    const other = await context.newPage()
    await open(other, org)
    await target(other).locator('button[data-agreement]').click()
    await dialog(other).locator('[data-contact]').fill('The other one')
    await dialog(other).locator('[data-save]').click()
    await expect(dialog(other)).toHaveCount(0)
    await other.close()
    await dialog(page).locator('[data-contact]').fill('I was slower')
    await dialog(page).locator('[data-save]').click()
    await expect(dialog(page).locator('[data-changed-meanwhile]')).toHaveText(words('agreement.changedMeanwhile'))
    await expect(dialog(page).locator('[data-contact]')).toHaveValue('I was slower')
    // now they know, and put theirs in its place
    await dialog(page).locator('[data-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(target(page).locator('[data-agreement-summary]')).toContainText('I was slower')
  })

  await test.step('the sign-in ends while the agreement is filled in: what was typed is there again, as it was typed', async () => {
    const strange = `<b>Zoë 😀 مخزن</b> ${'long'.repeat(45)}`
    await target(page).locator('button[data-agreement]').click()
    await dialog(page).locator('[data-contact]').fill(strange)
    await signInEnds(page, dialog(page).locator('[data-save]'))
    await signInAs(page, org.owner.email, pathOf(org), { fresh: true })
    await expect(page.locator('[data-kept-typing] [data-kept-words]')).toHaveText([strange])
    // the field has its old words again, which nobody overwrites: what was typed stands above, to take from there
    await target(page).locator('button[data-agreement]').click()
    await dialog(page).locator('[data-contact]').fill(strange)
    await dialog(page).locator('[data-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(target(page).locator('[data-agreement-summary]')).toContainText(strange)
    await expectNoSidewaysScroll(page, 'a long contact')
  })

  await test.step('the answers take long: the page says that it loads, and not that there is nothing', async () => {
    const comes = gate()
    await page.route(/\/attack-tests\/targets$/, async (route) => { await comes.promise; await route.continue() })
    await page.reload()
    await expect(page.getByRole('status').filter({ hasText: words('title') })).toBeVisible()
    await expect(page.locator('[data-no-targets]')).toHaveCount(0)
    comes.open()
    await expect(target(page)).toBeVisible()
    await page.unroute(/\/attack-tests\/targets$/)
  })

  await test.step('the list cannot be read: the page says so, and reads it again', async () => {
    await page.route(/\/attack-tests\/targets$/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up' } } }))
    await page.reload()
    const notRead = page.locator('[data-not-read]')
    await expect(notRead).toBeVisible()
    await expect(page.locator('[data-no-targets]')).toHaveCount(0)
    await page.unroute(/\/attack-tests\/targets$/)
    await notRead.getByRole('button').click()
    await expect(target(page)).toBeVisible()
  })
})

test('on a phone and with the keyboard alone, with many targets, and with the switch turned off', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 40[34]/)
  await page.setViewportSize({ width: 390, height: 844 })
  const shop = madeUpShop()
  const thinks = gate()
  const model = await scriptedModel(attacker(shop.host, () => MOVES.map((move, i) => (i === 3 ? { ...move, after: thinks.promise } : move))))
  await shareModel(org, { baseUrl: model.baseUrl, model: `direct/${model.model}` })
  await signInAs(page, org.owner.email, pathOf(org), { fresh: true })
  const { id: targetId } = await agreed(page, org, shop)
  const client = platformClient(page.request)
  const long = `${'a-very-long-name-of-a-shop-'.repeat(2)}for-tests.${'of-a-long-department.'.repeat(4)}weak-shop.test`
  for (const address of [long, ...Array.from({ length: 11 }, (_, i) => `stage-${i + 1}.weak-shop.test`)]) await client.call('attackTests.targets.add', { params: { orgId: org.id }, body: { address, proof: 'file', repositoryId: null } })
  /** Moves with Tab to `one`, as somebody without a mouse. */
  const tabTo = async (one: Locator) => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab')
      if (await one.evaluate((element) => element === document.activeElement)) return
    }
    throw new Error('Tab does not reach it')
  }

  await test.step('the way there from the page Security', async () => {
    await page.goto(`/o/${org.slug}/agents/security`)
    await page.locator('[data-open-attack-tests]').click()
    await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeVisible()
  })

  await test.step('more targets than a look takes: the field finds one', async () => {
    await expect(page.locator('[data-target-row]')).toHaveCount(13)
    await page.locator('[data-find-target]').fill('STAGE-11')
    await expect(page.locator('[data-target-row]')).toHaveCount(1)
    await page.locator('[data-find-target]').fill('nothing')
    await expect(page.locator('[data-nothing-found]')).toBeVisible()
    await page.locator('[data-find-target]').fill(shop.host)
    await expectNoSidewaysScroll(page, 'the list of targets')
  })

  await test.step('started and stopped with the keyboard alone', async () => {
    await page.locator('[data-find-target]').focus()
    await tabTo(page.locator('[data-target-row]'))
    await page.keyboard.press('Enter')
    await expect(target(page)).toHaveAttribute('data-target', targetId)
    await tabTo(startButton(page))
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await expectNoSidewaysScroll(page, 'the dialog that starts a run')
    await tabTo(dialog(page).locator('[data-start]'))
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(run(page).locator('[data-findings="2"]')).toBeVisible({ timeout: 30_000 })
    // 720: a window of 1440 at a zoom of 200 %
    for (const width of [1280, 720, 390, 360]) {
      await page.setViewportSize({ width, height: 800 })
      await expectNoSidewaysScroll(page, `a run at ${width} px`)
    }
    await inBothThemes(page)
    await shot(page, 'attack-6-phone')
    await tabTo(run(page).locator('[data-stop]'))
    await page.keyboard.press('Enter')
    thinks.open()
    await expect(status(page)).toHaveAttribute('data-status', 'stopped', { timeout: 15_000 })
  })

  await test.step('a long address stays inside, and the target goes when it is removed', async () => {
    const { id } = (await client.call('attackTests.targets.list', { params: { orgId: org.id } })).find(({ address }) => address === long)!
    await open(page, org, `?target=${id}`)
    await expect(target(page).locator('[data-address]')).toHaveText(long)
    await expectNoSidewaysScroll(page, 'a long address')
    await tabTo(target(page).locator('[data-remove]'))
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toContainText(long)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(target(page).locator('[data-remove]')).toBeFocused()
    await page.keyboard.press('Enter')
    await dialog(page).getByRole('button', { name: words('remove.do') }).click()
    await expect(page.locator('[data-target-row]')).toHaveCount(12)
    await expect(page.locator('[data-choose-target]')).toHaveText(words('chooseTarget'))
  })

  await test.step('the switch is turned off: the page, its addresses and the ways to it are gone', async () => {
    await setFlag('cloud.attack_tests', '--remove-allow-org', org.slug)
    await expect.poll(async () => (await page.request.get(`/api/v1/orgs/${org.id}/attack-tests/targets`)).status(), { timeout: 30_000 }).toBe(403)
    await page.goto(pathOf(org))
    await expect(page.locator('[data-feature-flag="cloud.attack_tests"]')).toBeVisible()
    await page.goto(`/o/${org.slug}/agents/security`)
    await expect(page.locator('[data-open-scanners]')).toBeVisible()
    await expect(page.locator('[data-open-attack-tests]')).toHaveCount(0)
  })
})

test('in German, wide and on a phone, and in Japanese: the whole page, its dialogs and a run that is done', async ({ page, org, scriptedModel }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  const shop = madeUpShop()
  const model = await scriptedModel(attacker(shop.host))
  await shareModel(org, { baseUrl: model.baseUrl, model: `direct/${model.model}` })
  await signInAs(page, org.owner.email, pathOf(org), { fresh: true })
  await agreed(page, org, shop)
  await open(page, org)
  await startRun(page)
  await expect(status(page)).toHaveAttribute('data-status', 'completed', { timeout: 60_000 })
  await setLanguages(page.request, org, true)
  const client = platformClient(page.request)
  const inWords = (code: string, key: string) => said(code, `web.attackTests.${key}`)
  // what the attacker wrote, and the name of a person, an address and a time zone are in nobody's language
  const theirs = '[data-hole], [data-report], [data-address], [data-agreed-by], [data-agreement-summary]'
  const left: Record<string, string[]> = {}
  try {
    // not on a phone in Japanese: a line there ends in the middle of a word, as it does in print, and `expectNoSidewaysScroll` would call that broken
    for (const [code, widths] of [['de', [1280, 390]], ['ja', [1280]]] as const) {
      await client.call('me.update', { body: { language: code } })
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(pathOf(org))
        const look = async (place: string) => {
          const english = await englishLeft(page, code, theirs)
          if (english.length > 0) left[`${code}, ${width} px, ${place}`] = english
          await expectNoSidewaysScroll(page, `${place} in ${code} at ${width} px`)
        }
        await expect(page.getByRole('heading', { level: 1, name: inWords(code, 'title') })).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', code)
        await expect(run(page).locator('[data-hole]').first()).toBeVisible()
        await look('the page')
        await shot(page, `attack-8-${code}-${width}`)
        for (const [name, button] of [['the agreement', target(page).locator('button[data-agreement]')], ['a new target', page.locator('[data-add-target]')], ['a new run', startButton(page)]] as const) {
          await button.click()
          await expect(dialog(page)).toBeVisible()
          await look(name)
          await shot(page, `attack-8-${code}-${width}-${name.split(' ').at(-1)}`)
          await page.keyboard.press('Escape')
          await expect(dialog(page)).toHaveCount(0)
        }
        await run(page).locator('[data-report] summary').click()
        await look('the report')
        await inBothThemes(page)
      }
    }
    expect(left).toEqual({})
  } finally {
    await client.call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }
})

test('@speed a thousand targets, a thousand runs and two hundred holes: the page opens within a second, and everything is found', async ({ page, org }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { targetId, runId } = JSON.parse(await platformScript(['scripts/seed-attack-tests.ts', '--org', org.id, '--targets', '1000', '--runs', '1000', '--requests', '400', '--holes', '200'])) as { targetId: string; runId: string }
  const at = pathOf(org, `?target=${targetId}`)
  await signInAs(page, org.owner.email, at)
  await expect(page.locator('[data-hole]')).toHaveCount(200)
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('main')).toBeVisible()
    // as a person comes from another page of the app
    times.push(await page.evaluate(async (to) => {
      const from = performance.now()
      history.pushState(null, '', to)
      dispatchEvent(new PopStateEvent('popstate'))
      while (!document.querySelector('[data-hole]') || !document.querySelector('[data-target-row]')) await new Promise(requestAnimationFrame)
      return performance.now() - from
    }, at))
  }
  const p95 = percentile(times, 0.95)
  console.log(`[attack tests] 1,000 targets, 1,000 runs and 200 holes open in ${Math.round(p95)} ms (p95 of ${times.length})`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)

  await expect(run(page)).toHaveAttribute('data-run', runId)
  await expect(page.locator('[data-target-row]')).toHaveCount(100)
  await expect(page.locator('[data-more-targets]')).toHaveAttribute('data-more-targets', '900')
  await expect(page.locator('[data-history-row]')).toHaveCount(99)
  await page.locator('[data-more]').click()
  await expect(page.locator('[data-history-row]')).toHaveCount(199)
  await page.locator('[data-find-target]').fill('made-up-0999')
  await expect(page.locator('[data-target-row]')).toHaveCount(1)
  const downloads = page.waitForEvent('download')
  await run(page).locator('[data-requests]').click()
  expect((await readFile(await savedAt(await downloads), 'utf8')).trimEnd().split('\r\n')).toHaveLength(401)
  await expectNoSeriousViolations(page)
})
