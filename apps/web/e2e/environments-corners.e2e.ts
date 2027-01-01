/**
 * What goes wrong and what is unusual on the page of environments (MCH-4, docs/cloud/environments.md), with the platform's own answers on the local
 * stack; the versions are rows that are put in, so no machine has to build them:
 *
 * - Answers that take five seconds, a press twice, two tabs, a reload in the middle, 200 % zoom.
 * - The keyboard alone with little movement; names of every writing; Back and Forward.
 * - A sign-in that ends while somebody types a description, and a right that is taken away meanwhile.
 * - A personal space: nothing speaks of an organisation, an owner or a colleague.
 * - 100 environments, 300 versions and 1,000 workspaces: how long the page takes, and how somebody finds one of them.
 */
import type { Locator, Page } from '@playwright/test'
import { platformScript, setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { tabRound } from './support/keys.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

const FLAG = 'cloud.environments'
const MANY = { environments: 100, versions: 300, workspaces: 1_000 }

test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

const environmentsPage = (slug: string, query = '') => `/o/${slug}/settings/environments${query}`
const e = (key: string, values?: Record<string, string | number>) => en(`web.settings.environments.${key}`, values)
const rows = (page: Page) => page.locator('[data-settings-table="environments"] tbody tr')
const version = (page: Page, number: number) => page.locator(`[data-version="${number}"]`)
const dialogOf = (page: Page) => page.locator('dialog[data-settings-dialog]')
const picture = async (page: Page, name: string) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png` })
}

/** Environments of one repository, one for each folder, each with `versions` good builds of which the newest five are kept; workspaces began with the newest of the first one. */
async function putIn(org: Pick<TestOrg, 'id' | 'owner'>, repositoryId: string, many: { environments: number; versions: number; workspaces?: number }): Promise<string[]> {
  const values = JSON.stringify({ orgId: org.id, userId: org.owner.userId, repositoryId, workspaces: 0, ...many })
  return JSON.parse(await platformScript(['-e', `
    const v = ${values}
    const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
    const ids = Array.from({ length: v.environments }, () => crypto.randomUUID())
    await sql.begin(async (tx) => {
      for (const [i, id] of ids.entries()) {
        const versions = i === 0 ? v.versions : Math.min(v.versions, 6)
        await tx\`insert into environments (org_id, id, folder, next_number, rebuild, created_by, created_at, changed_at)
          values (\${v.orgId}, \${id}, \${i === 0 ? '' : 'services/part-' + String(i).padStart(3, '0')}, \${versions + 1}, '{}', \${v.userId}, now() - make_interval(secs => \${1000 - i}), now())\`
        await tx\`insert into environment_repositories (org_id, environment_id, repository_id, position) values (\${v.orgId}, \${id}, \${v.repositoryId}, 0)\`
        await tx\`insert into environment_builds (org_id, id, environment_id, number, state, cause, asked_at, resource_class, look_at, commits, started_at, ended_at, bytes, disk_of, copy_ref, copy_state)
          select \${v.orgId}, gen_random_uuid(), \${id}, n, 'good', 'nightly', now() - make_interval(hours => \${versions} - n, secs => 90), 'medium', now(),
            jsonb_build_array(jsonb_build_object('repositoryId', \${v.repositoryId}::text, 'branch', 'main', 'commit', lpad(to_hex(n), 40, '0'))),
            now() - make_interval(hours => \${versions} - n, secs => 80), now() - make_interval(hours => \${versions} - n), 1000000 * n, gen_random_uuid(),
            'nexgile-copy-' || substr(md5(\${id}::text || n), 1, 20), case when n > \${versions} - 5 then 'kept' else 'gone' end
          from generate_series(1, \${versions}) n\`
      }
      if (v.workspaces > 0) {
        await tx\`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, provider, environment_build_id)
          select gen_random_uuid(), \${v.orgId}, 'Workspace ' || n, \${v.userId}, 'stopped', 'stopped', 'none', (select id from environment_builds where org_id = \${v.orgId} and environment_id = \${ids[0]} order by number desc limit 1)
          from generate_series(1, \${v.workspaces}) n\`
      }
    })
    await sql.end()
    console.log(JSON.stringify(ids))
  `])) as string[]
}

test('answers that take five seconds, a press twice, two tabs, a reload in the middle, and 200 % zoom', async ({ page, org, fakeGithub }) => {
  test.slow()
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const [id] = await putIn(org, repositories[0]!.id, { environments: 1, versions: 6 })
  let wait = 5_000
  await page.route(`**/api/v1/orgs/${org.id}/environments**`, async (route) => {
    await new Promise(done => setTimeout(done, wait))
    await route.continue().catch(() => {})
  })
  await page.goto(environmentsPage(org.slug))
  // something says that it is read, and nothing says that there is none
  await expect(page.locator('main').getByRole('status').or(page.locator('main [aria-busy="true"]')).first()).toBeVisible()
  await expect(page.getByText(e('empty'))).toHaveCount(0)
  await expect(rows(page)).toHaveCount(1, { timeout: 20_000 })
  await expect(version(page, 6)).toContainText(e('nowUsed'), { timeout: 20_000 })

  // pressed twice while the platform is slow: one change
  wait = 1_500
  const asked: string[] = []
  page.on('request', request => { if (request.method() !== 'GET' && request.url().includes('/environments/')) asked.push(`${request.method()} ${request.postData() ?? ''}`) })
  await page.locator('[data-version-use="4"]').dblclick()
  await expect(page.locator('[data-environment-unpin]')).toBeVisible({ timeout: 15_000 })
  expect(asked).toEqual(['PUT {"number":4}'])
  wait = 0

  // another tab has the page open, takes the pin out and chooses another one: the first shows it after the next look
  const other = await page.context().newPage()
  await other.goto(environmentsPage(org.slug))
  await other.locator('[data-environment-unpin]').click()
  await expect(other.locator('[data-environment-unpin]')).toHaveCount(0)
  await other.goto(`/o/${org.slug}/settings/api-tokens`)
  await other.goBack()
  await expect(version(other, 6)).toContainText(e('nowUsed'))
  await other.close()
  await page.reload()
  await expect(version(page, 6)).toContainText(e('nowUsed'))
  await expect(page.locator('[data-environment-unpin]')).toHaveCount(0)

  // a reload with a form open: nothing is changed
  await page.locator('[data-environment-change]').click()
  await dialogOf(page).getByRole('textbox', { name: e('nameLabel') }).fill('Never saved')
  await page.reload()
  await expect(rows(page)).toHaveCount(1)
  await expect(dialogOf(page)).toHaveCount(0)
  await expect(page.getByText('Never saved')).toHaveCount(0)
  expect(id).toBeTruthy()

  // 200 % of 1280 pixels
  await page.setViewportSize({ width: 640, height: 400 })
  expect(await sideways(page)).toEqual([])
  await page.locator('[data-environment-change]').click()
  await expect(dialogOf(page).getByRole('button', { name: e('save'), exact: true })).toBeAttached()
  expect(await sideways(page)).toEqual([])
  await expectNoSeriousViolations(page)
})

/** The Tab key until `target` has the focus, as whoever has no mouse gets there. */
async function tabTo(page: Page, target: Locator, back = false): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate(el => el === document.activeElement)) return
    if (back) await page.keyboard.press('Shift+Tab')
    else await tabRound(page)
  }
  throw new Error(`The Tab key never came to ${target}`)
}

test('the keyboard alone, with little movement: every step of the normal way, the focus is seen and comes back, Escape closes', async ({ page, org, fakeGithub }) => {
  test.slow()
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  await putIn(org, repositories[0]!.id, { environments: 2, versions: 6 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(environmentsPage(org.slug))
  await expect(version(page, 6)).toContainText(e('nowUsed'))

  const focused = async () => expect(await page.evaluate(() => {
    const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(document.activeElement!)
    return (outlineStyle !== 'none' && parseFloat(outlineWidth) > 0) || boxShadow !== 'none'
  }), 'the focus is seen').toBe(true)
  // each window opens with Enter, keeps the focus inside, closes with Escape, and the focus is where it was
  for (const opener of ['[data-environment-add]', '[data-environment-change]', '[data-environment-compare]', '[data-environment-delete]']) {
    await tabTo(page, page.locator(opener).first())
    await focused()
    await page.keyboard.press('Enter')
    await expect(dialogOf(page)).toBeVisible()
    for (let i = 0; i < 25; i++) await page.keyboard.press('Tab')
    expect(await dialogOf(page).evaluate(el => el.contains(document.activeElement) || document.activeElement === document.body), `the focus stays in the window of ${opener}`).toBe(true)
    // a list that is open takes the first Escape for itself
    await expect.poll(async () => {
      if (await dialogOf(page).count()) await page.keyboard.press('Escape')
      return dialogOf(page).count()
    }).toBe(0)
    await expect(page.locator(opener).first()).toBeFocused()
  }

  // back to an older version, out of the pin again, and the other environment
  await tabTo(page, page.locator('[data-version-use="4"]'))
  await focused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-environment-pin="4"]')).toBeVisible()
  await expect(page.locator('[data-environment-unpin]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-environment-pin]')).toHaveCount(0)
  await tabTo(page, rows(page).nth(1).getByRole('button'), true)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-environment]').first()).toContainText('services/part-001')

  // nothing moves for longer than a moment, and what is read first stands first
  expect(await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && Number(a.effect?.getComputedTiming().duration) > 1).length)).toBe(0)
  const order = await page.locator('main').evaluate(main => [...main.querySelectorAll('h1, h2, [data-settings-table="environments"], [data-version="6"]')].map(el => ({ top: el.getBoundingClientRect().top, level: el.tagName })))
  expect(order[0]!.level).toBe('H1')
  expect(order.map(o => o.top)).toEqual(order.map(o => o.top).sort((x, y) => x - y))
  await expectNoSeriousViolations(page)
})

test('names of every writing, Back and Forward', async ({ page, org, fakeGithub }) => {
  test.slow()
  const names = ['Größe & Übermut ß', '🚀 Rakete 👩‍👩‍👧 é', 'متجر الكتب', '<b>bold</b><img src=x onerror=alert(1)>', 'प्रयोगशाला', 'x'.repeat(100)]
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const ids = await putIn(org, repositories[0]!.id, { environments: names.length, versions: 2 })
  const client = platformClient(page.request)
  for (const [i, name] of names.entries()) await client.call('environments.update', { params: { orgId: org.id, environmentId: ids[i]! }, body: { name, version: 1 } })
  page.on('dialog', () => { throw new Error('a name ran as a program') })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(environmentsPage(org.slug))
    await expect(rows(page)).toHaveCount(names.length)
    for (const [i, name] of names.entries()) {
      await rows(page).nth(i).getByRole('button').click()
      await expect(page.locator(`[data-environment="${ids[i]}"]`)).toContainText(name)
    }
    await expect(page.locator('main b, main img[src="x"]')).toHaveCount(0)
    expect(await sideways(page), `${width} px`).toEqual([])
    await expectNoSeriousViolations(page)
    await page.locator('[data-environment-delete]').click()
    await expect(dialogOf(page)).toContainText(names.at(-1)!)
    expect(await dialogOf(page).evaluate(el => el.scrollWidth <= el.clientWidth), `the window at ${width} px`).toBe(true)
    await page.keyboard.press('Escape')
    await expect(dialogOf(page)).toHaveCount(0)
    await picture(page, `environments-names-${width}`)
  }

  // the address names the chosen one, and choosing is no page of its own: Back leaves, Forward comes back to it
  const chosen = page.locator(`[data-environment="${ids.at(-1)}"]`)
  await expect(chosen).toBeVisible()
  await page.locator('a[href$="/settings/api-tokens"]').first().evaluate(el => (el as HTMLElement).click())
  await expect(page).toHaveURL(/api-tokens/)
  await page.goBack()
  await expect(chosen).toBeVisible()
  await expect(rows(page)).toHaveCount(names.length)
  await page.goForward()
  await expect(page).toHaveURL(/api-tokens/)
  await page.goBack()
  await expect(chosen).toBeVisible()
})

test('a sign-in that ends while a description is typed, and a right that is taken away meanwhile', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403)/)
  const typed = 'repositories: [shop-demo, warehouse]\nsteps:\n  - npm ci # says who typed it\n'
  await page.goto(environmentsPage(org.slug))
  const open = async (on: Page) => {
    await on.locator('[data-environment-add]').click()
    await dialogOf(on).getByRole('radio', { name: e('bySeveral') }).check()
    await on.locator('[data-environment-field="description"]').fill(typed)
  }
  await open(page)
  await signInEnds(page, dialogOf(page).getByRole('button', { name: e('addAndBuild') }))
  expect(await page.evaluate(() => document.body.innerText)).not.toContain('says who typed it')
  await signInAs(page, org.owner.email, environmentsPage(org.slug))
  await expect(page.locator('[data-kept-typing] [data-kept-words]')).toContainText('says who typed it')
  await expectNoSeriousViolations(page)

  // an administrator who is made an editor while the form is open
  const userId = await addMember(org, 'admin@acme.test', 'admin')
  const context = await page.context().browser()!.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'admin@acme.test', environmentsPage(org.slug))
    await open(theirs)
    await platformClient(page.request).call('orgs.members.update', { params: { orgId: org.id, userId }, body: { role: 'editor' } })
    await dialogOf(theirs).getByRole('button', { name: e('addAndBuild') }).click()
    await expect.poll(async () => (await theirs.locator('body').innerText()).includes(en('web.settings.notAllowed'))).toBe(true)
    await theirs.reload()
    await expect(theirs.getByText(e('empty'))).toBeVisible()
    await expect(theirs.locator('[data-environment-add], [data-environment-write]')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('a personal space: no word is about an organisation', async ({ browser }) => {
  test.slow()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await signInAs(page, 'member@acme.test')
  const { org: space } = await platformClient(page.request).call('me.personalSpace.create', {})
  await setFlag(FLAG, '--allow-org', space.slug)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect((await page.locator('main, dialog[open]').allInnerTexts()).join('\n'), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague/i)
    await page.goto(environmentsPage(space.slug))
    await expect(page.getByText(e('empty'))).toBeVisible()
    await speaksOfNoOrganisation('the page without an environment')
    await page.locator('[data-environment-add]').click()
    await speaksOfNoOrganisation('one repository')
    await dialogOf(page).getByRole('radio', { name: e('bySeveral') }).check()
    await expect(page.locator('[data-environment-field="description"]')).toBeVisible()
    await speaksOfNoOrganisation('several repositories')
    await picture(page, 'environments-personal')
  } finally {
    await setFlag(FLAG, '--remove-allow-org', space.slug)
    await context.close()
  }
})

test('@speed 100 environments, 300 versions and 1,000 workspaces: there in under a second, found by typing, and what was chosen is seen', async ({ page, org, fakeGithub }) => {
  test.setTimeout(180_000)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const ids = await putIn(org, repositories[0]!.id, MANY)
  await page.goto(environmentsPage(org.slug))
  await expect(rows(page)).toHaveCount(10)
  await expect(page.locator('#settings-environments')).toContainText('100')

  // from another page of the settings to the content of this one, twenty times
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.locator('nav a[href$="/settings/api-tokens"]').first().click()
    await expect(rows(page)).toHaveCount(0)
    times.push(await page.evaluate(async () => {
      const link = document.querySelector<HTMLAnchorElement>('nav a[href$="/settings/environments"]')!
      const at = performance.now()
      link.click()
      while (!document.querySelector('[data-settings-table="environments"] tbody tr') || !document.querySelector('[data-version]') || !document.querySelector('[data-environment-workspaces-others], [data-environment-workspace]')) await new Promise(requestAnimationFrame)
      return performance.now() - at
    }))
  }
  times.sort((a, b) => a - b)
  console.log(`[environments] with ${MANY.environments} environments, ${MANY.versions} versions, ${MANY.workspaces} workspaces: median ${Math.round(times[10]!)} ms, p95 ${Math.round(times[18]!)} ms`)
  if (await budgetCounts(page)) expect(times[18]).toBeLessThan(1_000)

  // more rows, and one that is found by typing; what was chosen is brought into view, and stays in the table
  await page.getByRole('button', { name: en('web.settings.table.loadMore') }).first().click()
  await expect(rows(page)).toHaveCount(35)
  await page.reload()
  await page.getByRole('searchbox', { name: e('search') }).fill('SHOP part-073')
  await expect(rows(page)).toHaveCount(1)
  await rows(page).getByRole('button').click()
  await expect(page.locator(`[data-environment="${ids[73]}"]`)).toBeVisible()
  await page.getByRole('searchbox', { name: e('search') }).fill('')
  await expect(rows(page)).toHaveCount(11)
  await expect(rows(page).last()).toContainText('services/part-073')
  await page.setViewportSize({ width: 390, height: 844 })
  await rows(page).nth(1).getByRole('button').click()
  await expect(page.locator(`[data-environment="${ids[1]}"]`)).toBeInViewport({ ratio: 0.1 })
  expect(await sideways(page)).toEqual([])
  await page.getByRole('searchbox', { name: e('search') }).fill('no such folder')
  await expect(page.getByText(en('web.settings.table.noMatch'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await picture(page, 'environments-many-phone')
})
