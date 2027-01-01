/**
 * "Are we affected?" (SCN-4, docs/cloud/are-we-affected.md) on the local stack, with repositories of the fake GitHub and of the made-up Bitbucket, and the
 * made-up open database of weaknesses:
 *
 * - The whole way: a package is asked for, the answer after a push, a weakness that becomes known, its message, and what the page says of both.
 * - What could not be read is named. A version that somebody marked. The lists as files.
 * - Agents repair one repository, and all of them: who may press it, pressed twice, an answer that is lost.
 * - A Viewer, another organisation, the switch: off, and turned off while the page is open.
 * - A project with 40 lock files and 1,000 packages, the keyboard, axe in both themes, 390 and 360 px.
 *
 * The repair with a real workspace is `cowork-packages-repair.e2e.ts`.
 */
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { strFromU8, unzipSync } from 'fflate'
import type { Page } from '@playwright/test'
import { readWeaknesses, setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories, setFindings } from './support/code-findings.ts'
import { savedAt } from './support/downloads'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { advisories, npmLock, ownNumber, weakness } from './support/packages.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let numbers: string[] = []
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  numbers = []
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setFlag('cloud.start_outside', '--allow-org', org.slug)
  await setFindings(page.request, org, true)
})
test.afterEach(async ({ page, org, signInAs }) => {
  await page.goto('about:blank').catch(() => {})
  if (numbers.length > 0) await advisories({ remove: numbers })
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  await setFlag('cloud.start_outside', '--remove-allow-org', org.slug)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.packages.${key}`, values)
const pathOf = (org: TestOrg, question = '') => `/o/${org.slug}/agents/security/packages${question && `?${new URLSearchParams({ q: question })}`}`
const ready = (page: Page) => expect(page.locator('[data-packages-page][data-ready]')).toBeVisible()
const answer = (page: Page) => page.locator('[data-answer]')
const hit = (page: Page, name: string) => page.locator('[data-hit]').filter({ hasText: name })
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const said = (page: Page) => page.locator('[data-packages-page] [data-said]')
const own = (name: string) => `${name}-${randomUUID().slice(0, 6)}`
async function open(page: Page, org: TestOrg, question = ''): Promise<void> {
  await page.goto(pathOf(org, question))
  await ready(page)
}
async function ask(page: Page, question: string): Promise<void> {
  await page.locator('[data-question]').fill(question)
  await page.locator('[data-question]').press('Enter')
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === question)
  await ready(page)
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
/** A commit in a repository of the made-up Bitbucket. */
async function commit(workspace: string, name: string, files: Record<string, string | null>, more: { branch?: string } = {}): Promise<void> {
  const done = await fetch(`${stack.fakeBitbucket}/_dev/commit`, { method: 'POST', body: JSON.stringify({ workspace, name, files, ...more }) })
  if (!done.ok) throw new Error(`the made-up Bitbucket refused the commit: ${done.status} ${await done.text()}`)
}
/** Every repository was read, with so many packages in all. */
async function allRead(page: Page, org: TestOrg, entries: number): Promise<void> {
  const client = platformClient(page.request)
  await expect.poll(async () => { const { waiting, entries: now } = await client.call('security.packages.get', { params: { orgId: org.id } }); return [waiting, now] }, { timeout: 90_000, intervals: [500] }).toEqual([0, entries])
}

test('a package is asked for, a push changes the answer, and a new weakness comes with a message', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/favicon/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const [stream, tools] = [own('left-stream'), own('csv-tools')]
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'billing-demo', 'policy-demo'] })
  const [shop, billing, policy] = repositories.map(({ fullName }) => fullName) as [string, string, string]
  await fakeGithub.pushCommit(shop, { 'package-lock.json': npmLock(`${tools}@5.1.0!>${stream}@2.4.0`, `${stream}@2.4.0`), '.github/CODEOWNERS': '* @shop-team\n' }, 'Lock file', { replace: true })
  await fakeGithub.pushCommit(billing, { 'web/package-lock.json': npmLock(`${stream}@2.4.1!`) }, 'Lock file', { replace: true })
  await fakeGithub.pushCommit(policy, { 'yarn.lock': '<<<<<<< HEAD\nlodash@^4:\n=======\n>>>>>>> theirs\n' }, 'Lock file', { replace: true })

  // the way there
  await page.goto(`/o/${org.slug}/agents/security`)
  await page.locator('[data-open-packages]').click()
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeFocused()
  await allRead(page, org, 3)
  await open(page, org)
  await expect(page.locator('[data-examples]')).toContainText('left-stream before 2.4.1')
  await expect(answer(page)).toHaveCount(0)
  await inBothThemes(page)

  // what is not clear is said at the field
  await ask(page, `${stream} before soon`)
  await expect(page.locator('[data-unclear="range"]')).toHaveText(words('question.rangeUnclear'))
  await expect(page.locator('[data-question]')).toHaveAttribute('aria-invalid', 'true')
  await expect(answer(page)).toHaveCount(0)

  await ask(page, `${stream} before 2.4.1`)
  await expect(answer(page).getByRole('heading')).toHaveText(words('answer.affected_other', { affected: 1, number: 3 }))
  await expect(answer(page).locator('[data-beside]')).toHaveText(words('answer.otherVersions_one', { number: 1 }))
  await expect(said(page)).toHaveText(words('answer.affected_other', { affected: 1, number: 3 }))
  await expect(hit(page, 'shop-demo')).toHaveAttribute('data-hit-version', '2.4.0')
  await expect(hit(page, 'shop-demo').locator('[data-through]')).toHaveText(`${tools} 5.1.0`)
  await expect(hit(page, 'shop-demo').locator('[data-owners]')).toHaveText('@shop-team')
  await expect(hit(page, 'shop-demo').locator('[data-since]')).toContainText('Today')
  await expect(answer(page).locator('[data-unread-name]')).toHaveText('policy-demo')
  await inBothThemes(page)
  await shot(page, 'answer')
  for (const [width, height] of [[390, 844], [360, 740]] as const) {
    await page.setViewportSize({ width, height })
    await expect(hit(page, 'shop-demo').locator('dl')).toBeVisible()
    await expectNoSidewaysScroll(page, `the answer at ${width} px`)
  }
  await expectNoSeriousViolations(page)
  await shot(page, 'answer-phone')
  await page.setViewportSize({ width: 1440, height: 900 })

  // the name leads to the file and the reason
  await answer(page).locator('[data-unread-name]').click()
  await expect(page.locator('[data-repositories="1"]')).toBeVisible()
  await expect(page.locator('[data-unread-file="yarn.lock"]')).toContainText(words('problem.conflict'))
  await page.locator('[data-only-unread]').click()
  await expect(page.locator('[data-repositories="3"]')).toBeVisible()

  // a push is enough
  await fakeGithub.pushCommit(billing, { 'web/package-lock.json': npmLock(`${stream}@2.3.8!`) }, 'Back to the one before')
  await fakeGithub.sendWebhook('push', undefined, { repo: billing })
  await expect(async () => {
    await page.locator('[data-look]').click()
    await expect(hit(page, 'billing-demo')).toHaveAttribute('data-hit-version', '2.3.8', { timeout: 1_000 })
  }).toPass({ timeout: 40_000 })
  await expect(hit(page, 'billing-demo').locator('[data-through]')).toHaveText(words('through.itself'))
  await expect(hit(page, 'billing-demo')).toContainText('web/package-lock.json')
  await expect(hit(page, 'billing-demo').locator('[data-owners]')).toHaveText(words('nobody'))

  // a weakness becomes known: it stands on the page, and a message says so once
  // (what the first look at the open database brings is old: nobody is told of it)
  const age = page.locator('[data-database]')
  await readWeaknesses(org.id)
  await expect(async () => {
    await open(page, org)
    await expect(age).toHaveAttribute('data-database', /^20/, { timeout: 1_000 })
  }).toPass({ timeout: 90_000 })
  const known = weakness(stream, '2.4.1', { summary: 'Sends files to a stranger', level: 'CRITICAL', aliases: [`CVE-2027-${Date.now() % 1_000_000}`] })
  const beside = weakness(tools, '5.0.0', { level: 'MODERATE', summary: 'Reads too much' })
  numbers = [known.id, beside.id]
  await advisories({ put: [known, beside] })
  await readWeaknesses(org.id)
  await open(page, org)
  await expect(page.locator(`[data-news-of="${known.id}"]`)).toContainText(words('news.hits_other', { number: 2 }), { timeout: 100_000 })
  await expect(page.locator(`[data-news-of="${known.id}"] [data-mark="told"]`)).toBeVisible({ timeout: 100_000 })
  await expect(page.locator(`[data-news-of="${beside.id}"] [data-mark="not-affected"]`)).toHaveText(words('news.notAffected'))
  await page.goto('/inbox')
  const message = page.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.security.packages.hit.title') })
  await expect(message).toHaveCount(1)
  await expect(message).toContainText(en('web.notifications.inbox.packagesHit_other', { count: 2 }))
  await expect(message).not.toContainText(stream)
  await message.getByRole('link').first().click()
  await ready(page)
  await page.locator(`[data-news-of="${known.id}"]`).getByRole('link').click()
  await expect(answer(page).getByRole('heading')).toHaveText(words('answer.affected_other', { affected: 2, number: 3 }))
  await expect(page.locator(`[data-weakness="${known.id}"]`)).toContainText('Sends files to a stranger')
  await expect(page.locator(`[data-weakness="${known.id}"]`).getByRole('link')).toHaveAttribute('href', `https://osv.dev/vulnerability/${known.id}`)
  await expect(page.locator('[data-question]')).toHaveValue(known.id)
  await inBothThemes(page)
  await shot(page, 'weakness')
  // by its other number as well, and the list of findings has the same two
  await ask(page, known.aliases![0]!)
  await expect(page.locator('[data-hit]')).toHaveCount(2)
  const findings = await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { limit: 100 } })
  expect(findings.items.map(({ severity, dependency }) => [severity, dependency?.name, dependency?.version]).sort()).toEqual([['critical', stream, '2.3.8'], ['critical', stream, '2.4.0']])

  // a broken file the day after: what is known stays, with its age. It is the file of another system, so that no other test sees it
  await fakeGithub.pushCommit(policy, { 'Gemfile.lock': `GEM\n  remote: https://rubygems.org/\n  specs:\n    ${tools} (1.0.0)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  ${tools}\n` }, 'Another system')
  await fakeGithub.sendWebhook('push', undefined, { repo: policy })
  await allRead(page, org, 4)
  await readWeaknesses(org.id, 'RubyGems')
  await expect(async () => {
    await open(page, org, known.id)
    await expect(age).toHaveAttribute('data-database', /^20/, { timeout: 1_000 })
  }).toPass({ timeout: 60_000 })
  const gem = weakness(tools, '2.0.0', { system: 'RubyGems' })
  numbers.push(gem.id)
  // what did not change is not opened again, so something new has to be in the broken file
  await advisories({ put: [gem], state: 'broken', system: 'RubyGems' })
  try {
    await readWeaknesses(org.id, 'RubyGems')
    await expect(async () => {
      await open(page, org, known.id)
      await expect(page.locator('[data-database="broken"]')).toContainText(words('database.broken'), { timeout: 1_000 })
    }).toPass({ timeout: 60_000 })
    await expect(answer(page)).toHaveAttribute('data-answer', '2')
    await ask(page, gem.id)
    await expect(answer(page).getByRole('heading')).toHaveText(words('answer.unknown'))
  } finally {
    await advisories({ state: 'ok', system: 'RubyGems' })
    await readWeaknesses(org.id, 'RubyGems')
  }
  await expect(async () => {
    await open(page, org, gem.id)
    await expect(hit(page, 'policy-demo')).toHaveAttribute('data-hit-version', '1.0.0', { timeout: 1_000 })
  }).toPass({ timeout: 60_000 })
  // a number that nobody has
  await ask(page, ownNumber())
  await expect(answer(page).getByRole('heading')).toHaveText(words('answer.unknown'))
})

test('a version is marked and read, its list is a file, and the lists of all are one archive', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/favicon|status of 4(04|22)/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const name = own('lamp')
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const shop = repositories[0]!.fullName
  const first = await fakeGithub.pushCommit(shop, { 'package-lock.json': npmLock(`${name}@1.0.0!`) }, 'The first one')
  await fakeGithub.pointRef(shop, 'refs/tags/v1.0.0', first)
  await fakeGithub.pushCommit(shop, { 'package-lock.json': npmLock(`${name}@2.0.0!`, 'other@1.0.0!') }, 'The second one')
  await open(page, org)
  await allRead(page, org, 2)
  await open(page, org, `${name} before 2`)
  await expect(answer(page).getByRole('heading')).toHaveText(words('answer.none_one', { number: 1 }))

  const repository = page.locator('[data-repository]')
  await repository.locator('[data-mark-version]').click()
  await save(page).click()
  await expect(dialog(page)).toContainText(words('mark.nameMissing'))
  await inBothThemes(page)
  await dialog(page).locator('[data-mark-name]').fill('v9.9.9')
  await save(page).click()
  await expect(said(page)).toHaveText(words('mark.done', { name: 'Tag v9.9.9' }))
  await expect(repository.locator('[data-place-problem="not_found"]')).toContainText(words('problem.notFound'), { timeout: 60_000 })
  await repository.locator('[data-place-kind="marked"] [data-unmark]').click()
  await expect(repository.locator('[data-place]')).toHaveCount(1)

  await repository.locator('[data-mark-version]').click()
  await dialog(page).locator('[data-mark-name]').fill('v1.0.0')
  await dialog(page).locator('[data-mark-name]').press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(repository.locator('[data-place-kind="marked"]')).toContainText(words('place.packages_one', { number: 1, files: '1 file' }), { timeout: 60_000 })
  await shot(page, 'marked')
  // the version that is out there is affected, the branch is not; nobody can give a tag to an agent
  await page.locator('[data-look]').click()
  await expect(hit(page, 'shop-demo, Tag v1.0.0')).toHaveAttribute('data-hit-version', '1.0.0')
  await expect(answer(page).locator('[data-repair-one], [data-repair-all]')).toHaveCount(0)

  const taken = async (press: () => Promise<void>) => {
    const [file] = await Promise.all([page.waitForEvent('download'), press()])
    return { name: file.suggestedFilename(), bytes: await readFile(await savedAt(file)) }
  }
  const one = await taken(() => repository.locator('[data-place-kind="marked"] [data-file-of-place]').click())
  const list = JSON.parse(one.bytes.toString('utf8')) as { bomFormat: string; specVersion: string; components: Array<{ purl: string }> }
  expect([one.name.endsWith('.cdx.json'), list.bomFormat, list.specVersion, list.components.map(({ purl }) => purl)]).toEqual([true, 'CycloneDX', '1.6', [`pkg:npm/${name}@1.0.0`]])
  await expect(said(page)).toHaveText(words('lists.saved'))
  const all = await taken(() => page.locator('[data-list-of-all]').click())
  expect(Object.keys(unzipSync(all.bytes))).toHaveLength(1)
  await page.locator('[data-with-marked]').check()
  const marked = unzipSync((await taken(() => page.locator('[data-list-of-all]').click())).bytes)
  expect(Object.values(marked).map((bytes) => (JSON.parse(strFromU8(bytes)) as typeof list).components.length).sort()).toEqual([1, 2])
})

test('agents get one repository, and then all that are left; once, however often it is pressed', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const name = own('left-stream')
  const { workspace } = await connectRepositories(page.request, org, ['shop', 'billing', 'web', 'quiet'])
  for (const one of ['shop', 'billing', 'web']) await commit(workspace, one, { 'package-lock.json': npmLock(`${name}@2.4.0!`) })
  await commit(workspace, 'quiet', { 'package-lock.json': npmLock(`${name}@2.5.0!`) })
  await open(page, org)
  await allRead(page, org, 4)
  await ask(page, `${name} before 2.4.1`)
  await expect(answer(page).locator('[data-repair-all="3"]')).toHaveText(words('repair.all_other', { number: 3 }))

  await hit(page, 'billing').locator('[data-repair-one]').click()
  await expect(dialog(page).getByRole('heading')).toHaveText(en('web.security.repair.ofRow', { title: 'billing' }))
  await expect(dialog(page).locator('[data-raised-to]')).toContainText(`${name} 2.4.1`)
  await inBothThemes(page)
  await dialog(page).locator('[data-repair-note]').fill('The tests need Node 22.')
  // the answer to the first try is lost on its way: it is sent again by itself, and nothing starts twice
  let tries = 0
  await page.route('**/security/packages/repair', async (route) => {
    if (++tries > 1) return route.fallback()
    await route.fetch()
    await route.abort()
  })
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-started="1"]')).toContainText(words('repair.started_one', { number: 1 }))
  const client = platformClient(page.request)
  const batches = async () => (await client.call('security.batches.list', { params: { orgId: org.id }, query: {} })).items
  expect((await batches()).map(({ pieces }) => pieces.map(({ repository }) => repository.fullName))).toEqual([[`${workspace}/billing`]])
  expect(tries).toBe(2)
  await expect(hit(page, 'billing').locator('[data-given]')).toHaveText(words('given'))

  await expect(answer(page).locator('[data-repair-all="2"]')).toBeVisible()
  await answer(page).locator('[data-repair-all]').click()
  await expect(dialog(page).getByRole('heading')).toHaveText(words('repair.title_other', { number: 2 }))
  await save(page).dblclick()
  await expect(page.locator('[data-started="2"]')).toBeVisible()
  await expect(page.locator('[data-given]')).toHaveCount(3)
  await expect(answer(page).locator('[data-repair-all], [data-repair-one]')).toHaveCount(0)
  expect((await batches()).map(({ pieces }) => pieces.length).sort()).toEqual([1, 2])
  await shot(page, 'given')
  // the finding says who asked and what an agent does with it
  await hit(page, 'shop').locator('[data-given]').click()
  await expect(page.locator('[data-finding-detail]')).toContainText(name)
  for (const { id, mayStop } of await batches()) if (mayStop) await client.call('security.batches.stop', { params: { orgId: org.id, batchId: id } }).catch(() => {})
})

test('who sees what, and nothing of it while the switch is off', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  await page.setViewportSize({ width: 1280, height: 800 })
  const name = own('lamp')
  // nothing connected yet
  await open(page, org)
  await expect(page.locator('[data-no-repository]')).toContainText(words('empty.title'))
  await expect(page.locator('[data-connect]')).toHaveAttribute('href', `/o/${org.slug}/settings/git`)
  await inBothThemes(page)
  const { workspace } = await connectRepositories(page.request, org, ['web', 'api'])
  await commit(workspace, 'web', { 'package-lock.json': npmLock(`${name}@1.0.0!`) })
  await open(page, org)
  await allRead(page, org, 1)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, pathOf(org, `${name} before 2`))
    await ready(page)
    await expect(hit(page, 'web')).toHaveAttribute('data-hit-version', '1.0.0')
    await expect(page.locator('[data-repair-one], [data-repair-all]')).toHaveCount(role === 'editor' ? 2 : 0)
    await expect(page.locator('[data-mark-version]')).toHaveCount(role === 'editor' ? 2 : 0)
    await expect(page.locator('[data-read-place]')).toHaveCount(role === 'editor' ? 2 : 0)
    // how many others there are is for those who look after the security of the organisation
    await expect(page.locator('[data-others]')).toHaveCount(0)
    await expect(page.locator('[data-list-of-all]')).toBeVisible()
  }
  // somebody of another organisation finds no organisation, and so no package
  await signInAs(page, 'owner@globex.test', pathOf(org, name))
  await expect(page.locator('[data-packages-page]')).toHaveCount(0)
  await expect(page.getByText(name)).toHaveCount(0)

  // turned off while the page is open, and then for whoever comes
  await signInAs(page, org.owner.email, pathOf(org, `${name} before 2`))
  await ready(page)
  await setFindings(page.request, org, false)
  await page.locator('[data-look]').click()
  await expect(page.getByText(en('web.flags.disabled')).first()).toBeVisible()
  await page.goto(pathOf(org))
  await expect(page.locator('[data-packages-page]')).toHaveCount(0)
  await expect(page.getByText(en('web.flags.disabled')).first()).toBeVisible()
  await setFindings(page.request, org, true)
})

test('@speed 40 lock files with 1,000 packages: the page is there in less than a second, and the keyboard is enough', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const name = own('lamp')
  const { workspace } = await connectRepositories(page.request, org, ['all-in-one'])
  await commit(workspace, 'all-in-one', Object.fromEntries(Array.from({ length: 40 }, (_, n) => [`packages/part-${n}/package-lock.json`, npmLock(`${name}@1.${n}.0!`, ...Array.from({ length: 24 }, (_, i) => `made-up-${n}-${i}@1.0.0!`))])))
  await open(page, org)
  await allRead(page, org, 1_000)
  await page.goto(`/o/${org.slug}/agents/security`)
  const times: number[] = []
  for (let n = 0; n <= 20; n++) {
    await expect(page.locator('[data-open-packages]')).toBeVisible()
    const began = Date.now()
    await page.locator('[data-open-packages]').click()
    await ready(page)
    await expect(page.locator('[data-repository]')).toContainText(words('place.packages_other', { number: '1,000', files: '40 files' }))
    // the first one loads the program of the page, which the development server puts together at that moment
    if (n > 0) times.push(Date.now() - began)
    await page.goBack()
  }
  times.sort((a, b) => a - b)
  console.log(`the page with 1,000 packages: ${times.join(', ')} ms`)
  if (await budgetCounts(page)) expect(times[Math.ceil(times.length * 0.95) - 1]!).toBeLessThan(1_000)

  // one row for the repository, with every version that is affected
  await open(page, org)
  await page.locator('[data-question]').focus()
  await page.keyboard.type(`${name} from 1.10 before 1.13`)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-hit]')).toHaveAttribute('data-hit-version', '1.10.0 1.11.0 1.12.0')
  await expect(page.locator('[data-hit]')).toContainText('packages/part-10/package-lock.json')
  await expect(page.locator('[data-question]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-look]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-repair-all]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-repair-all]')).toBeFocused()
})
