/**
 * WIS-1 (#2363): the card "Index of your code" on `/o/<slug>/settings/git` (docs/cloud/code-index-on-the-platform.md), on the local stack.
 *
 * - The whole way with a real machine: two repositories are connected, each gets an index by itself with its commit, age and size, and a question finds the code though no
 *   workspace exists. A push to the default branch moves the line to the new commit. **Remove** asks first, takes the index away, and **Build now** brings it back. The Git
 *   host refuses: the line says why and the index of before stays. Only those that somebody adds: the others go, with a word before it.
 * - A Viewer reads and has nothing to press. Every state and refusal in words, on a phone, in light and dark, with axe. With the switch off the page is as before.
 *
 * The first needs runner containers (`NEXGILE_DEV_RUNNERS=provider`); the others make up the answer of the platform.
 */
import type { Page, Route } from '@playwright/test'
import type { HostedCodeAnswer, HostedCodeIndex, HostedCodeSettings } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAG = 'cloud.platform_code_index'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.codeIndex.${key}`, values)
const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const card = (page: Page) => page.locator('[data-code-index]')
const row = (page: Page, name: string) => card(page).locator('tbody tr').filter({ has: page.locator(`[data-code-index-row="${name}"]`) })
const box = (page: Page, name: string) => card(page).locator(`[data-code-index-choose="${name}"]`)
const mark = (page: Page, name: string) => row(page, name).locator('[data-code-index-state]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
/** The first machine of an organisation has to be made and started, and the code to be read. */
const BUILT = 240_000

/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS) await card(page).screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag(FLAG, '--allow-org', org.slug)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setFlag(FLAG, '--remove-allow-org', org.slug)
})

test('each repository gets an index by itself, a push renews it, and an Owner removes one and brings it back', async ({ page, org, fakeGithub }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(900_000)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
  const [hello, demo] = ['hello-world', 'specs-demo'].map((name) => repositories.find((one) => one.fullName.endsWith(`/${name}`))!.fullName) as [string, string]
  const api = platformClient(page.request)
  const newest = async (repo: string) => (await fakeGithub.commits(repo, 'main'))[0]!.sha.slice(0, 7)

  await page.goto(gitPage(org))
  await expect(card(page).getByRole('heading', { name: words('title') })).toBeVisible()
  for (const name of [hello, demo]) {
    await expect(row(page, name)).toContainText(await newest(name), { timeout: BUILT })
    await expect(mark(page, name)).toHaveCount(0, { timeout: BUILT })
    await expect(row(page, name).getByRole('cell').last()).toHaveText(/^[\d.,]+ (kB|MB|bytes)$/)
  }
  await shot(page, 'ready')

  // a question, though there is no workspace
  const ask = (query: string) => api.call('codeIndex.search', { params: { orgId: org.id }, body: { of: 'words', query } }) as Promise<Extract<HostedCodeAnswer, { of: 'words' }>>
  expect((await api.call('workspaces.list', { params: { orgId: org.id } })).items).toEqual([])
  const pushed = await fakeGithub.pushCommit(hello, { 'src/quokka.ts': 'export function feedTheQuokka(name: string) {\n  return `${name} eats`\n}\n' }, 'Feed the quokka')
  expect((await ask('feed the quokka')).passages.filter((one) => one.path === 'src/quokka.ts')).toEqual([])
  await fakeGithub.sendWebhook('push', undefined, { repo: hello })
  await expect(row(page, hello)).toContainText(pushed.slice(0, 7), { timeout: BUILT })
  await expect.poll(async () => (await ask('feed the quokka')).passages.map((one) => one.path), { timeout: 30_000 }).toContain('src/quokka.ts')

  // Remove asks first; Escape changes nothing
  await box(page, demo).press('Space')
  await expect(card(page).getByRole('status').filter({ hasText: words('chosen_one', { number: 1 }) })).toBeVisible()
  await card(page).locator('[data-code-index-remove]').click()
  await expect(dialog(page, 'code-index-remove')).toContainText(words('removing.title', { name: demo }))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'code-index-remove')).toHaveCount(0)
  await expect(row(page, demo)).toBeVisible()
  await card(page).locator('[data-code-index-remove]').click()
  await dialog(page, 'code-index-remove').getByRole('button', { name: words('remove') }).click()
  await expect(card(page).locator('[data-code-index-notice]')).toHaveText(words('removed_one', { name: demo }))
  await expect(row(page, demo)).toHaveCount(0)
  expect((await api.call('codeIndex.search', { params: { orgId: org.id }, body: { of: 'words', query: 'specs' } })).notSearched).toEqual([expect.objectContaining({ fullName: demo, why: 'off' })])

  // it stands with those that have none, and Build now brings it back
  await card(page).locator('[data-code-index-show]').selectOption('off')
  await expect(mark(page, demo)).toHaveText(words('state.off'))
  await box(page, demo).check()
  await card(page).locator('[data-code-index-build]').click()
  await expect(card(page).locator('[data-code-index-notice]')).toHaveText(words('builds_one', { name: demo }))
  await card(page).locator('[data-code-index-show]').selectOption('wanted')
  await expect(row(page, demo)).toContainText(await newest(demo), { timeout: BUILT })
  await expect(mark(page, demo)).toHaveCount(0, { timeout: BUILT })

  // the Git host refuses: why, and what is searched meanwhile
  await fakeGithub.setFault(hello, 403)
  try {
    await box(page, hello).check()
    await card(page).locator('[data-code-index-build]').click()
    await expect(row(page, hello).locator('[data-code-index-state="failed"]')).toHaveText(words('error.authFailed'), { timeout: BUILT })
    await expect(row(page, hello)).toContainText(pushed.slice(0, 7))
    await expect(row(page, hello)).toContainText(words('note.stillSearched'))
    await shot(page, 'failed')
    expect((await ask('feed the quokka')).passages.map((one) => one.path)).toContain('src/quokka.ts')
  } finally {
    await fakeGithub.clearFaults()
  }
  await box(page, hello).check()
  await card(page).locator('[data-code-index-build]').click()
  await expect(mark(page, hello)).toHaveCount(0, { timeout: BUILT })

  // only those that somebody adds: the one that was brought back by hand stays, the other goes
  await card(page).locator('[data-code-index-change]').click()
  const scope = dialog(page, 'code-index-scope')
  await expect(scope.locator('[data-choice="code-index-scope:all"]')).toBeChecked()
  await expect(scope.locator('[data-code-index-scope-warning]')).toHaveCount(0)
  await scope.locator('[data-choice="code-index-scope:picked"]').check()
  await expect(scope.locator('[data-code-index-scope-warning]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await scope.getByRole('button', { name: words('scope.save') }).click()
  await expect(scope).toHaveCount(0)
  await expect(card(page).locator('[data-code-index-scope]')).toHaveAttribute('data-code-index-scope', 'picked')
  await expect(row(page, hello)).toHaveCount(0)
  await expect(row(page, demo)).toBeVisible()
  expect((await api.call('audit.list', { params: { orgId: org.id }, query: { limit: 50 } })).items.map((one) => one.action).filter((action) => action.startsWith('code_index.')).sort())
    .toEqual(['code_index.build_requested', 'code_index.build_requested', 'code_index.build_requested', 'code_index.removed', 'code_index.scope_updated'])
})

const SHA = '9f3ab21c5d6e7f8091a2b3c4d5e6f708192a3b4c'
const madeUp = (n: number, name: string, over: Partial<HostedCodeIndex>, ago = 2): HostedCodeIndex => ({
  repositoryId: `0199c0de-0000-7000-8000-${String(n).padStart(12, '0')}`, fullName: `acme/${name}`, htmlUrl: `https://github.com/acme/${name}`, state: 'ready', choice: null, step: null,
  index: { commit: SHA, commitUrl: `https://github.com/acme/${name}/commit/${SHA}`, pushedAt: null, builtAt: new Date(Date.now() - ago * 60_000).toISOString(), files: 900, filesTotal: 900, bytes: 36 * 1024 * 1024, hasGraph: true },
  isBehind: false, error: null, graphError: null, againAt: null, ...over,
})

/** Answers the list with these rows and settings. What the page asks to be changed is written down, and answered with `refuses`. */
async function answers(page: Page, items: HostedCodeIndex[], over: Partial<HostedCodeSettings> = {}, more: { problem?: 'not_linked' | 'host_unavailable'; refuses?: (n: number) => { status: number; error: object } | null } = {}): Promise<string[]> {
  const asked: string[] = []
  const counts = { waiting: 0, working: 0, ready: 0, failed: 0, off: 0, over_limit: 0 }
  for (const one of items) counts[one.state] += 1
  const settings: HostedCodeSettings = { scope: 'all', limit: null, counts, supported: true, mayManage: true, ...over }
  await page.route(/\/api\/v1\/orgs\/[^/]+\/code-index(\/|\?|$)/, async (route: Route) => {
    const [request, url] = [route.request(), new URL(route.request().url())]
    if (request.method() === 'GET') {
      const state = url.searchParams.get('state')
      const query = url.searchParams.get('query')?.toLowerCase()
      const found = items.filter((one) => (state === null || (state === 'wanted' ? one.state !== 'off' : one.state === state)) && (!query || one.fullName.includes(query)))
      return route.fulfill({ json: { settings, items: found, nextCursor: null, problem: more.problem ?? null } })
    }
    const id = /repositories\/([^/]+)/.exec(url.pathname)?.[1]
    const one = items.find((other) => other.repositoryId === id)!
    asked.push(`${request.method()} ${one.fullName}`)
    const refusal = more.refuses?.(asked.length) ?? null
    if (refusal) return route.fulfill({ status: refusal.status, json: { error: { requestId: 'req_made_up', message: 'no', ...refusal.error } } })
    return route.fulfill({ status: request.method() === 'POST' ? 202 : 200, json: { index: request.method() === 'POST' ? { ...one, state: 'waiting' } : { ...one, state: 'off', choice: 'out', index: null } } })
  })
  return asked
}

test('every state and refusal in words, on a phone too, in light and dark', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/\/code-index/)
  await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const rows = [
    madeUp(1, 'shop-demo', {}),
    madeUp(2, 'warehouse', { state: 'working', step: 'cloning', isBehind: true }, 24 * 60 + 5),
    madeUp(3, 'mail-worker', { index: { ...madeUp(3, 'mail-worker', {}).index!, files: 20_000, filesTotal: 45_000, bytes: 3 * 1024 * 1024 } }, 9),
    madeUp(4, 'old-tool', { state: 'failed', error: 'too_large', index: null }),
    madeUp(5, 'a-name-that-is-so-long-that-no-phone-has-room-for-it-in-one-line-of-the-table', { state: 'failed', error: 'machine_lost', againAt: new Date(Date.now() + 600_000).toISOString() }),
    madeUp(6, 'later', { state: 'waiting', step: 'place', index: null }),
    madeUp(7, 'too-many', { state: 'over_limit', index: null }),
    madeUp(8, 'removed', { state: 'off', choice: 'out', index: null }),
  ]
  const full = { status: 402, error: { code: 'quota_exceeded', details: { limitKey: 'code_index.repositories.max', limit: 6 } } }
  const asked = await answers(page, rows, { limit: 6 }, { problem: 'not_linked', refuses: (n) => (n === 2 ? full : null) })
  await page.goto(gitPage(org))
  await expect(card(page).locator('tbody tr')).toHaveCount(7)
  await expect(mark(page, 'acme/old-tool')).toHaveText(words('error.tooLarge'))
  await expect(row(page, 'acme/old-tool')).toContainText(words('error.tooLargeHint'))
  await expect(mark(page, 'acme/warehouse')).toHaveText(words('step.cloning'))
  await expect(row(page, 'acme/warehouse')).toContainText(words('note.behind'))
  await expect(row(page, 'acme/mail-worker')).toContainText(words('note.partly', { number: '20,000', total: '45,000' }))
  await expect(mark(page, 'acme/later')).toHaveText(words('step.place'))
  await expect(card(page).locator('[data-code-index-over-limit]')).toHaveText(words('overLimit_one', { limit: 6, number: 1 }))
  await expect(card(page).locator('[data-code-index-link-account]')).toHaveAttribute('href', '/account/git-accounts')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `states-${colorScheme}`)
  }

  // a full plan stops after the first: that one is done and not ticked any more, the others stay ticked
  await expect(card(page).locator('[data-code-index-build]')).toBeDisabled()
  for (const name of ['acme/old-tool', 'acme/too-many', 'acme/later']) await box(page, name).check()
  await card(page).locator('[data-code-index-build]').click()
  await expect(card(page).getByRole('alert')).toContainText(words('limitReached_other', { number: 6 }))
  await expect(card(page).locator('[data-code-index-notice]')).toHaveText(words('builds_one', { name: 'acme/old-tool' }))
  await expect(card(page).locator('[data-code-index-chosen]')).toHaveAttribute('data-code-index-chosen', '2')
  expect(asked).toHaveLength(2)

  // the search and the states narrow the table
  await card(page).getByRole('searchbox', { name: words('search') }).fill('mail')
  await expect(card(page).locator('tbody tr')).toHaveCount(1)
  await card(page).getByRole('searchbox', { name: words('search') }).fill('')
  await card(page).locator('[data-code-index-show]').selectOption('failed')
  await expect(card(page).locator('tbody tr')).toHaveCount(2)
  await card(page).locator('[data-code-index-choose-all]').check()
  await expect(card(page).locator('[data-code-index-chosen]')).toHaveText(words('chosen_other', { number: 2 }))

  await page.setViewportSize({ width: 360, height: 780 })
  await card(page).locator('[data-code-index-show]').selectOption('wanted')
  await expect(card(page).locator('tbody tr')).toHaveCount(7)
  await expectNoSidewaysScroll(page, 'the list of repositories on a phone')
  await expectNoSeriousViolations(page)
  await shot(page, 'phone')
})

test('a Viewer reads it without a control; no machines, and nothing in it yet, are said', async ({ page, org, addMember, fakeGithub, browser }) => {
  await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await addMember(org, 'viewer@acme.test', 'viewer')
  await answers(page, [madeUp(1, 'removed', { state: 'off', choice: 'out', index: null })], { scope: 'picked', supported: false })
  await page.goto(gitPage(org))
  await expect(card(page)).toContainText(words('notSupported'))
  await expect(card(page)).toContainText(words('empty'))
  await card(page).locator('[data-code-index-show-off]').click()
  await box(page, 'acme/removed').check()
  await expect(card(page).locator('[data-code-index-build]')).toBeDisabled()
  await expect(card(page).locator('[data-code-index-remove]')).toBeDisabled()

  const context = await browser.newContext()
  try {
    const viewer = await context.newPage()
    await signInAs(viewer, 'viewer@acme.test')
    await viewer.goto(gitPage(org))
    await expect(card(viewer).locator('tbody tr')).toHaveCount(1)
    await expect(card(viewer).locator('[data-code-index-build], [data-code-index-remove], [data-code-index-change], [data-code-index-choose-all]')).toHaveCount(0)
    await expect(card(viewer)).toContainText(words('scope.isAll'))
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await expect(async () => {
      await viewer.reload()
      await expect(viewer.getByRole('heading', { name: en('web.settings.git.title'), level: 1 })).toBeVisible()
      await expect(card(viewer)).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
  } finally {
    await context.close()
  }
})
