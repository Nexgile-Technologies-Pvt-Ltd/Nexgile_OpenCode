/**
 * What is unusual and what goes wrong at the pages of pull requests (PRQ-4), on the local stack:
 *
 * - Every kind of change: a picture, a file that is not text, a file of 5 MB, a rename with one changed line, a deleted folder, a submodule, code that moved.
 * - Text from outside: HTML, a script, a picture and a form of another server, a link that says another address; names of 200 signs in other scripts.
 * - Two tabs, Back and Forward, a press twice, 200 % zoom. Answers that take long, that fail, and no line at all; the Git host is away.
 * - A personal space: nothing speaks of an organisation or its other people.
 * - 300 files, 50 files within two seconds, and 1,000 pull requests within one.
 */
import { randomUUID } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import type { PullRequestPageAnswer } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { OFFLINE_ERRORS } from './support/guards.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { AFTER, connectShops, fillShop, openChange, setPullRequests, shareExplainer, TITLE, type Shop } from './support/pull-requests.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setPullRequests(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setPullRequests(page.request, org, false)
})

const WIDE = { width: 1440, height: 900 }
const words = (key: string, values?: Record<string, string | number>) => en(`web.pullRequests.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/pull-requests${rest}`
const entries = (page: Page) => page.locator('[data-pull-request]')
const file = (page: Page, path: string) => page.locator(`[data-file=${JSON.stringify(path)}]`)
const row = (page: Page, path: string, line: number) => file(page, path).locator(`tr[data-new="${line}"]`)
const progress = (page: Page) => page.locator('[data-progress]')
const read = (done: number, all: number) => words('order.progress_other', { read: done, number: all })
async function openPage(page: Page, org: TestOrg, shop: Shop, number: number, hash = ''): Promise<void> {
  await page.goto(pathOf(org, `/${shop.id}/${number}${hash}`))
  await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible()
}
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}

/** A picture of one colour, 64 by 64. */
function png(red: number, green: number, blue: number): Uint8Array {
  const chunk = (kind: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(64, 0)
  head.writeUInt32BE(64, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: 64 }, () => Buffer.from([red, green, blue])))])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 64 }, () => line)))), chunk('IEND', Buffer.alloc(0))])
}

test('every kind of change says what it is: pictures, bytes, a rename, a deleted folder, a submodule, a very large file', async ({ page, org, fakeGithub }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  const [shop] = await connectShops(org, fakeGithub)
  const text = (count: number, last: string) => `${Array.from({ length: count }, (_, n) => `line ${n + 1} of the file`).join('\n')}\n${last}\n`
  const block = Array.from({ length: 12 }, (_, n) => `  step ${n + 1} of the block that moves`).join('\n')
  const base = await fillShop(fakeGithub, shop!, {
    'logo.png': png(10, 120, 90), 'data.bin': Uint8Array.from([0, 1, 2, 3, 0, 255]), 'src/old-name.ts': text(40, 'export const a = 1'), 'legacy/a.ts': 'a\n', 'legacy/deep/b.ts': 'b\n', 'moved.txt': `${block}\n${text(30, 'end')}`, 'huge.txt': 'small\n',
  })
  await fakeGithub.pointRef(shop!.fullName, 'refs/heads/kinds', base)
  await fakeGithub.pushCommit(shop!.fullName, {
    'logo.png': png(200, 60, 40), 'new.png': png(20, 20, 200), 'data.bin': Uint8Array.from([0, 9, 9, 9, 0, 255]), 'src/old-name.ts': null, 'src/new-name.ts': text(40, 'export const a = 2'), 'legacy/a.ts': null, 'legacy/deep/b.ts': null,
    'moved.txt': `${text(30, 'end')}${block}\n`, 'huge.txt': `${'a line of a very large file, which nobody reads to its end\n'.repeat(90_000)}`,
    '.gitmodules': '[submodule "vendor/money"]\n\tpath = vendor/money\n\turl = https://git.example.test/money.git\n',
  }, 'Every kind of change', { branch: 'kinds', submodules: { 'vendor/money': base } })
  const number = await openChange(fakeGithub, shop!, { title: 'Every kind of change', head: 'kinds', files: undefined })
  await openPage(page, org, shop!, number)

  const pictures = file(page, 'logo.png').locator('img')
  await file(page, 'logo.png').scrollIntoViewIfNeeded()
  await expect(pictures).toHaveCount(2)
  for (const n of [0, 1]) await expect.poll(() => pictures.nth(n).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(64)
  await shot(page, 'pictures')
  await file(page, 'new.png').scrollIntoViewIfNeeded()
  await expect(file(page, 'new.png').locator('img')).toHaveCount(1)
  await file(page, 'data.bin').locator('[data-toggle]').click()
  await expect(file(page, 'data.bin')).toContainText(words('without.binary'))
  await file(page, 'src/new-name.ts').scrollIntoViewIfNeeded()
  await expect(file(page, 'src/new-name.ts')).toContainText(words('file.renamed', { path: 'src/old-name.ts' }))
  await expect(row(page, 'src/new-name.ts', 41)).toContainText('export const a = 2')
  for (const path of ['legacy/a.ts', 'legacy/deep/b.ts']) await expect(file(page, path)).toContainText(words('file.removed'))
  await file(page, 'vendor/money').scrollIntoViewIfNeeded()
  await expect(file(page, 'vendor/money')).toContainText(base)
  await file(page, 'moved.txt').scrollIntoViewIfNeeded()
  await expect(file(page, 'moved.txt')).toContainText(words('file.moved'))

  // five megabytes: folded, and it opens to what the Git host gives
  const huge = file(page, 'huge.txt')
  await huge.scrollIntoViewIfNeeded()
  if (await huge.locator('[data-long]').count()) await huge.locator('[data-long] button').click()
  await expect(huge.locator('[data-without="too_large"], [data-cut]')).toBeVisible()
  expect(await page.locator('tr').count()).toBeLessThan(4_000)
  await shot(page, 'kinds')
  await expectNoSidewaysScroll(page, 'every kind of change')
})

test('text from outside stands there as text: no HTML, no script, nothing loaded, and a link says where it goes', async ({ page, org, fakeGithub, requestGuard }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const long = `Prüfung der Zahlung 🧾 دفع الطلب <b>fett</b> ${'Donaudampfschifffahrtsgesellschaft'.repeat(3)}`.padEnd(200, ' x').slice(0, 200).trim()
  const body = [
    '<script>document.title = "taken over"</script>', '', '<img src="https://evil.example.test/pixel.png" onerror="document.title = 1">', '', '![the chart](https://evil.example.test/chart.png)', '',
    '<form action="https://evil.example.test"><input name="password"></form>', '', '<iframe src="https://evil.example.test"></iframe>', '', `[${stack.web}/sign-in](https://evil.example.test/sign-in)`, '', '[press](javascript:alert(1))',
    '', 'pay\u202Eyap', '', '<details><summary>More</summary>', '', '**inside**', '', '</details>',
  ].join('\n')
  const path = `src/<b>größe</b> ${'sehr-'.repeat(20)}lang.ts`
  const number = await openChange(fakeGithub, shop!, { title: long, body, files: { [path]: 'if (isAdmin\u202E \u2066) {\n<script>alert(1)</script>\n', 'a.md': `${'x'.repeat(20_000)}\n` } })
  await page.goto(pathOf(org))
  await expect(entries(page).getByRole('link')).toHaveText(long, { timeout: 60_000 })
  await expectNoSidewaysScroll(page, 'a long title in the list')
  await entries(page).getByRole('link').click()
  await expect(page.locator('[data-one-pull-request][data-ready]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(long)
  const about = page.locator('[data-about]')
  await page.locator('[data-whole-text]').click()
  await expect(about).toContainText('<script>document.title = "taken over"</script>')
  expect(await about.locator('script, img, form, input, iframe, details').count()).toBe(0)
  await expect(about.getByRole('link', { name: words('text.picture', { name: 'the chart' }) })).toHaveAttribute('rel', /noopener.*nofollow/)
  await expect(about).toContainText('(evil.example.test)')
  expect(await about.locator('a[href^="javascript"]').count()).toBe(0)
  await expect(about).toContainText('pay[U+202E]yap')
  await expect(page).not.toHaveTitle('taken over')
  await file(page, path).scrollIntoViewIfNeeded()
  await expect(row(page, path, 1).locator('[data-sign]')).toHaveCount(2)
  await expect(row(page, path, 2)).toContainText('<script>alert(1)</script>')
  await file(page, 'a.md').scrollIntoViewIfNeeded()
  await expect(file(page, 'a.md').locator('[data-whole-line]')).toBeVisible()
  // the address of its lines works with every sign of the name
  await page.locator('[data-search]').fill('isAdmin')
  await page.locator('[data-hit="1"]').click()
  await expect(row(page, path, 1)).toHaveAttribute('data-spot', '')
  await page.reload()
  await expect(row(page, path, 1)).toBeInViewport()
  for (const width of [1280, 640, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `text from outside at ${width} px`)
  }
  expect(requestGuard.requests.filter((one) => one.includes('evil.example.test'))).toEqual([])
})

test('two tabs, Back and Forward, a press twice; answers that take long or fail, no line, and a Git host that is away', async ({ page, context, org, fakeGithub, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (500|503)/)
  consoleGuard.allow(OFFLINE_ERRORS)
  await page.setViewportSize(WIDE)
  await shareExplainer(org)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const number = await openChange(fakeGithub, shop!)

  // both tabs open it for the first time: it is explained once
  const second = await context.newPage()
  await second.setViewportSize(WIDE)
  await Promise.all([openPage(page, org, shop!, number), openPage(second, org, shop!, number)])
  for (const tab of [page, second]) await expect(tab.locator('[data-explanation="written"]')).toBeVisible({ timeout: 60_000 })
  const at = { orgId: org.id, repositoryId: shop!.id, number }
  expect(await page.locator('[data-what]').innerText()).toBe(await second.locator('[data-what]').innerText())
  const mark = file(page, 'src/mail.ts').locator('[data-mark-read]')
  await mark.check()
  await expect(progress(page)).toContainText(read(1, 6))
  await second.reload()
  await expect(progress(second)).toContainText(read(1, 6))
  await second.close()
  // twice at once is once there and once back
  await mark.dblclick()
  await expect(progress(page)).toContainText(read(1, 6))
  await page.locator('[data-step]').first().click()
  await page.locator('[data-step]').nth(1).click()
  const there = page.url()
  await page.goBack()
  await expect(page).not.toHaveURL(there)
  await page.goForward()
  await expect(page).toHaveURL(there)
  await expect(page.locator('[data-group]').nth(1).locator('[data-toggle]').first()).toBeInViewport()

  // the lines take long: the page is there and says that it reads them; then they fail, and a press brings them
  let release = () => {}
  let mode: 'wait' | 'fail' = 'wait'
  const held = new Promise<void>((resolve) => { release = resolve })
  const lines = '**/pull-requests/*/differences?**'
  await page.route(lines, async (route) => {
    if (mode === 'wait') await held
    await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: randomUUID() } } })
  })
  await page.reload()
  await expect(page.locator('[data-one-pull-request][data-ready]')).toBeVisible()
  // loaded again, the page goes to the group of its address first
  await expect(async () => {
    await file(page, 'src/checkout.ts').scrollIntoViewIfNeeded()
    await expect(file(page, 'src/checkout.ts')).toContainText(words('difference.reading'), { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await expect(page.locator('[data-steps]')).toBeVisible()
  await shot(page, 'waits-for-lines')
  mode = 'fail'
  release()
  const failed = file(page, 'src/checkout.ts').locator('[data-difference-failed]')
  await expect(failed).toBeVisible()
  await page.unroute(lines)
  await failed.locator('[data-try-again]').click()
  await expect(row(page, 'src/checkout.ts', 87)).toBeVisible()

  // no line: the mark goes back and says why, and what is there stays
  await context.setOffline(true)
  await file(page, 'src/checkout.ts').locator('[data-mark-read]').click()
  await expect(page.locator('[data-mark-refused]')).toContainText(words('file.notMarked'))
  await expect(file(page, 'src/checkout.ts').locator('[data-mark-read]')).not.toBeChecked()
  await expect(progress(page)).toContainText(read(1, 6))
  // nothing was folded for a mark that was not kept
  await expect(row(page, 'src/checkout.ts', 86)).toBeAttached()
  await context.setOffline(false)
  await file(page, 'src/checkout.ts').locator('[data-mark-read]').click()
  await expect(progress(page)).toContainText(read(2, 6))
  await expect(page.locator('[data-mark-refused]')).toHaveCount(0)

  // the Git host does not answer: what was known, and when
  const one = `**/pull-requests/${number}`
  await page.route(one, async (route) => {
    const response = await route.fetch()
    const answer = (await response.json()) as PullRequestPageAnswer
    await route.fulfill({ response, json: { ...answer, known: { at: new Date(Date.now() - 600_000).toISOString(), problem: 'away' } } satisfies PullRequestPageAnswer })
  })
  await page.reload()
  await expect(page.locator('[data-known-before]')).toContainText(words('host.away', { host: 'GitHub' }))
  await expect(row(page, 'src/total.ts', 42)).toBeAttached()
  await expectNoSeriousViolations(page)
  await shot(page, 'host-away')
  await page.unroute(one)
  await page.route(one, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'The Git host does not answer.', requestId: randomUUID() } } }))
  await page.reload()
  await expect(page.locator('[data-not-read]')).toBeVisible()
  await page.unroute(one)
  await page.locator('[data-not-read]').getByRole('button').click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(TITLE)
  const { files } = await platformClient(page.request).call('pullRequests.files', { params: at, query: { head: (await page.locator('[data-one-pull-request]').getAttribute('data-head'))! } })
  expect(files.filter((f) => f.isRead).map((f) => f.path).sort()).toEqual(['src/checkout.ts', 'src/mail.ts'])
})

test('a personal space: no word is about an organisation or its other people', async ({ org, browser, fakeGithub }) => {
  test.slow()
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  await setPullRequests(page.request, space, true)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect((await page.locator('[data-pull-requests-area]').innerText()).replaceAll('Olivia Owner', ''), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague/i)
    await page.goto(pathOf(space))
    // the space of a seeded person stays, with what earlier runs connected
    await expect(page.locator('[data-no-repository], [data-look]').first()).toBeVisible()
    await speaksOfNoOrganisation('the list before')
    const [shop] = await connectShops(space, fakeGithub)
    await fillShop(fakeGithub, shop!)
    const number = await openChange(fakeGithub, shop!)
    await page.goto(pathOf(space))
    await expect(page.locator(`[data-pull-request="${shop!.fullName}#${number}"]`)).toBeVisible({ timeout: 60_000 })
    await speaksOfNoOrganisation('the list')
    await openPage(page, space, shop!, number)
    await expect(page.locator('[data-explain-problem="no_model"]')).toBeVisible()
    for (const fold of ['commits', 'checks', 'reviewers']) {
      await page.locator(`[data-fold="${fold}"]`).click()
      await expect(page.locator(`[data-fold-open="${fold}"]`)).toBeVisible()
    }
    await speaksOfNoOrganisation('the page')
  } finally {
    await setPullRequests(page.request, space, false)
    await context.close()
  }
})

test('@speed 300 files open, are searched and scrolled, and the page does not stand still', async ({ page, org, fakeGithub }) => {
  test.setTimeout(300_000)
  await page.setViewportSize(WIDE)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!, { 'README.md': 'The shop\n' })
  const files = Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`src/area-${n % 12}/part-${String(n).padStart(3, '0')}.ts`, `${Array.from({ length: 60 }, (_, line) => `export const value_${n}_${line} = ${line}`).join('\n')}\n`]))
  const number = await openChange(fakeGithub, shop!, { title: 'Three hundred files', files })
  await page.addInitScript(() => {
    const long: number[] = ((window as unknown as { __long: number[] }).__long = [])
    new PerformanceObserver((list) => { for (const one of list.getEntries()) long.push(Math.round(one.duration)) }).observe({ type: 'longtask', buffered: true })
  })
  await openPage(page, org, shop!, number)
  await expect(page.locator('[data-files="300"]')).toBeVisible()
  await expect(progress(page)).toContainText(read(0, 300))
  await page.locator('[data-search]').fill('value_287_33')
  await expect(page.locator('[data-hit]')).toHaveCount(1)
  await page.locator('[data-hit]').click()
  await expect(row(page, 'src/area-11/part-287.ts', 34)).toBeInViewport()
  await expect(row(page, 'src/area-11/part-287.ts', 34)).toHaveAttribute('data-spot', '')
  await page.locator('[data-search]').fill('')
  await page.locator('[data-show="all"]').click()
  await page.locator('[data-all-files] a').first().click()
  await expect(row(page, 'src/area-0/part-000.ts', 1)).toBeInViewport()
  // down the whole page with the wheel: the lines come before somebody waits for them
  await page.locator('[data-file]').first().hover()
  for (let n = 0; n < 40; n++) await page.mouse.wheel(0, 1_500)
  await expect(page.locator('[data-file] tr[data-new]:visible').first()).toBeVisible()
  await expect(file(page, 'src/area-0/part-000.ts')).not.toBeInViewport()
  await page.locator('[data-group] [data-mark-group]').first().click()
  await expect(progress(page)).not.toContainText(read(0, 300))
  const longest = await page.evaluate(() => Math.max(0, ...(window as unknown as { __long: number[] }).__long))
  test.info().annotations.push({ type: 'the longest task in ms', description: String(longest) })
  console.log('300 files: the longest task in ms', longest)
  if (await budgetCounts(page)) expect(longest).toBeLessThan(500)
})

test('with 50 files the first difference stands within two seconds of the press @speed', async ({ page, org, fakeGithub }) => {
  test.setTimeout(300_000)
  await page.setViewportSize(WIDE)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const more = Object.fromEntries(Array.from({ length: 43 }, (_, n) => [`src/more/part-${n}.ts`, `${Array.from({ length: 40 }, (_, line) => `export const value_${line} = ${n}`).join('\n')}\n`]))
  // each one is another pull request: nothing of it was read before the press
  for (let n = 0; n < 10; n++) await openChange(fakeGithub, shop!, { title: `Fifty files, number ${n}`, files: { ...AFTER, ...more, 'src/number.ts': `export const number = ${n}\n` } })
  await page.goto(pathOf(org))
  await expect(entries(page)).toHaveCount(10, { timeout: 90_000 })
  const { value: times } = await alone(async () => {
    const all: number[] = []
    for (let n = 0; n < 10; n++) {
      const begun = performance.now()
      await entries(page).nth(n).getByRole('link').click()
      await expect(page.locator('[data-file] tr[data-new]').first()).toBeVisible()
      all.push(performance.now() - begun)
      await page.goBack()
      await expect(entries(page)).toHaveCount(10)
    }
    return all
  })
  const p95 = percentile(times, 0.95)
  test.info().annotations.push({ type: '50 files: p95 in ms', description: String(p95) })
  console.log('50 files: p95 in ms', p95, times.map(Math.round).join(' '))
  if (await budgetCounts(page)) expect(p95).toBeLessThan(2_000)
})

test('with 1,000 open pull requests the list stands within a second, and is filtered and searched @speed', async ({ page, org }) => {
  test.setTimeout(600_000)
  await page.setViewportSize(WIDE)
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  try {
    const [workspace, token] = [`shop-${randomUUID().slice(0, 8)}`, `made-up-${randomUUID()}`]
    const order = async (command: string, body: object) => {
      const answer = await fetch(`${stack.fakeBitbucket}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
      if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
    }
    const names = Array.from({ length: 20 }, (_, n) => `service-${String(n).padStart(2, '0')}`)
    await Promise.all(names.map(async (name, at) => {
      await order('repository', { workspace, name, project: 'SHOP' })
      const branches = Array.from({ length: 50 }, (_, n) => `work-${n}`)
      await order('commit', { workspace, name, branch: branches[0], files: { 'work.md': 'words\n' }, also: branches.slice(1) })
      for (const n of branches.keys()) {
        await order('pull_request', { workspace, name, source: `work-${n}`, title: `Change ${at * 50 + n} of the shop` })
      }
    }))
    await order('token', { token, target: workspace })
    await platformClient(page.request).call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'bitbucket', baseUrl: `https://bitbucket.org/${workspace}`, label: workspace, token, expiresAt: null } })
    await page.goto(pathOf(org))
    await expect(page.locator('[data-view="open"] [data-count]')).toHaveText('1,000', { timeout: 300_000 })
    await expect(page.locator('[data-look="read"]')).toBeVisible({ timeout: 120_000 })
    const { value: times } = await alone(async () => {
      const all: Record<'open' | 'find' | 'filter', number[]> = { open: [], find: [], filter: [] }
      const since = async (kind: keyof typeof all, what: () => Promise<void>) => { const begun = performance.now(); await what(); all[kind].push(performance.now() - begun) }
      for (let n = 0; n < 12; n++) {
        await page.locator('[data-back-to-cowork]').click()
        await expect(page.locator('[data-open-pull-requests]')).toBeVisible()
        await since('open', async () => { await page.locator('[data-open-pull-requests]').click(); await expect(entries(page)).toHaveCount(50) })
        // each word counts for itself, so the repository and the branch together name one of them
        await since('find', async () => { await page.locator('[data-find]').fill(`${names[n]} work-${n * 3 + 11}`); await expect(entries(page)).toHaveCount(1) })
        await page.locator('[data-find]').fill('')
        await expect(entries(page)).toHaveCount(50)
        await since('filter', async () => { await page.locator('[data-filter="repository"]').selectOption({ index: n + 1 }); await expect(page.locator('[data-entries][aria-busy]')).toHaveCount(0); await expect(entries(page).first()).toHaveAttribute('data-pull-request', new RegExp(`/${names[n]!}#`)) })
      }
      return all
    })
    const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, percentile(all, 0.95)]))
    test.info().annotations.push({ type: '1,000 entries: p95 in ms', description: JSON.stringify(p95) })
    console.log('1,000 entries: p95 in ms', JSON.stringify(p95))
    if (await budgetCounts(page)) for (const ms of Object.values(p95)) expect(ms).toBeLessThan(1_000)
    // all of them can be reached
    await page.goto(pathOf(org))
    for (let shown = 50; shown < 300; shown += 50) {
      await expect(entries(page)).toHaveCount(shown)
      await page.locator('[data-more]').click()
    }
    await expect(entries(page)).toHaveCount(300)
    expect(new Set(await entries(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-pull-request')))).size).toBe(300)
  } finally {
    await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
  }
})
