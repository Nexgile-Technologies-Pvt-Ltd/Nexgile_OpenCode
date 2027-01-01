/**
 * MCH-13 (#2338): the page "Cloud sign-in" on the local stack, with the made-up clouds, which check as strictly as the real ones.
 *
 * - Not there while the switch is off. An Admin adds a sign-in, copies the text of the page into the cloud as it stands, enters the role and checks; then the
 *   cloud takes the permission away, and the page says so in the cloud's words. The same for Google, Azure and Vault.
 * - What is taken, what somebody else changed meanwhile, no answer, and a sign-in to Nexgile that ends: said in a sentence, and what was typed stays.
 * - By keyboard alone at 360 px, in light and dark, with names that are long or look like HTML, and with 1,000 entries.
 */
import { subjectPart } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { typedAws, typedAzure, typedGoogle, typedVault } from '../../../infra/dev/fake-clouds/typed.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { pressUntilFocused } from './support/keys.ts'
import { cloudSignInsOn, consoles, OWN, OWN_ROLE as ROLE } from './support/made-up-clouds.ts'
import { localStack } from './support/notifications.ts'
import { signInAs as signInTo, signInEnds } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { makeSet, ruleSetsOn } from './support/rule-sets.ts'
import { en } from './support/session-checks.ts'
import { literal, systemSql } from './specs/support/chat-turns.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch')

const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.cloudSignIn.${key}`, values)
const address = (org: { slug: string }) => `/o/${org.slug}/settings/cloud-sign-in`
const steps = (page: Page) => page.locator('[data-steps]')
const told = (page: Page, what: string) => steps(page).locator(`[data-told="${what}"]`)
const check = (page: Page) => page.locator('[data-check]')
const list = (page: Page) => page.locator('[data-settings-table="cloud-sign-ins"]')
const row = (page: Page, name: string) => list(page).locator('[data-row-key]').filter({ has: page.locator(`[data-sign-in="${name}"]`) })
const dialog = (page: Page, name = 'cloud-sign-in') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const said = (page: Page) => page.locator('[data-sign-ins-said]')
const save = (page: Page) => dialog(page).locator('[data-sign-in-save]')
const place = (page: Page, name: string) => dialog(page).locator('[data-sign-in-places]').getByRole('checkbox', { name })
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const listed = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('cloudSignIns.list', { params: { orgId: org.id } })).items

async function open(page: Page, org: { slug: string }): Promise<void> {
  await expect(async () => {
    await page.goto(address(org))
    await expect(steps(page)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}
/** The whole text for the cloud, as somebody copies it. */
async function text(page: Page): Promise<string> {
  const whole = page.locator('[data-policy]')
  if ((await whole.getAttribute('open')) === null) await whole.locator('summary').click()
  return whole.locator('[data-policy-text]').innerText()
}
const checks = async (page: Page, result: 'works' | 'made' | 'refused') => {
  await check(page).locator('[data-check-now]').click()
  await expect(check(page).locator('[data-check-result]')).toHaveAttribute('data-check-result', result)
}
const values = async (page: Page, to: Record<string, string>) => {
  for (const [name, value] of Object.entries(to)) await dialog(page).locator(`[data-sign-in-value="${name}"]`).fill(value)
}

test('an Admin allows a sign-in to Amazon, copies the policy as it stands, checks it, and reads what the cloud says when the permission is gone', async ({ page, org, addMember, signInAs, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (?:403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'hello-world'] })
  const shop = repositories.find((one) => one.fullName.endsWith('/shop-demo'))!.fullName
  await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/secrets`)
  await expect(page.locator('[data-settings-nav="secrets"]')).toBeVisible()
  await expect(page.locator('[data-settings-nav="cloud-sign-in"]')).toHaveCount(0)

  await cloudSignInsOn(org)
  await open(page, org)
  // nothing there yet: what will stand there, and what to do first
  await expect(list(page)).toHaveCount(0)
  await expect(told(page, 'example')).toHaveText(w('steps.example', { start: `org:${org.slug}` }))
  await expect(check(page).locator('[data-check-before]')).toHaveText(w('check.none'))
  await expect(page.locator('[data-org-name]')).toHaveText(w('nameNotFixed', { name: org.slug }))
  const issuer = await told(page, 'issuer').locator('code').innerText()
  await expectNoSeriousViolations(page)
  await shot(page, 'nothing-yet')

  await steps(page).locator('[data-steps-add]').click()
  await expect(dialog(page).locator('[data-sign-in-name]')).toHaveValue('amazon')
  await save(page).click()
  await expect(dialog(page).locator('[data-sign-in-fault="places"]')).toHaveText(w('fault.noPlace'))
  await place(page, shop).check()
  // Enter and a second press while it is saved make one
  await save(page).dblclick()
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText(w('said.added', { name: 'amazon' }))
  await expect(row(page, 'amazon').locator('[data-sign-in-lack]')).toHaveText(w('lack.names'))
  await expect(page.locator('[data-org-name]')).toHaveText(w('nameFixed', { name: org.slug }))
  // the local stack's GitHub is no github.com, so its address stands before the name
  const [first] = await listed(page, org)
  const repository = first!.repositories[0]!.name
  expect(repository.endsWith(shop)).toBe(true)
  await expect(told(page, 'subject').locator('code')).toHaveText(`org:${org.slug}:repo:${subjectPart(repository)}:branch:main`)
  await checks(page, 'made')
  await expect(check(page).locator('[data-check-why]')).toHaveText(w('why.notFilledIn'))

  // the role is made in the cloud, and its name entered here
  await steps(page).locator('[data-steps-change]').click()
  await values(page, { role: 'nexgile-readonly' })
  await save(page).click()
  await expect(dialog(page)).toContainText(w('fault.value', { example: 'arn:aws:iam::123456789012:role/nexgile-readonly' }))
  await values(page, { role: ` ${ROLE} `, region: 'eu-central-1' })
  await save(page).click()
  await expect(said(page)).toHaveText(w('said.changed', { name: 'amazon' }))
  await expect(told(page, 'name')).toHaveText(ROLE)
  const amazon = typedAws(await text(page), { issuer, audience: await told(page, 'audience').innerText(), role: ROLE, allow: [], buckets: [] })
  await consoles({ aws: amazon })
  await checks(page, 'works')
  const says = (key: string) => check(page).locator(`[data-check-row="${key}"] dd`)
  await expect(says('who')).toHaveText(w('check.whoRepository', { repository, branch: 'main' }))
  await expect(says('by')).toHaveText('Adam Admin')
  await expect(says('for')).toHaveText('sts.amazonaws.com')
  await expect(says('ends')).toHaveText('15 minutes')
  await expect(check(page).locator('[data-check-words]')).toContainText('assumed-role/nexgile-readonly/nexgile-check')
  // what stands in the token is shown, and the token is not
  await check(page).locator('summary').click()
  await expect(check(page).locator('[data-check-claims]')).toContainText('"check": true')
  expect(await page.content()).not.toMatch(/eyJ[\w-]{20,}\./)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `works-${colorScheme}`)
  }

  // the permission is taken away in the cloud
  await consoles({ aws: { ...amazon, roles: [] } })
  await checks(page, 'refused')
  await expect(check(page).locator('[data-check-words]')).toContainText('AccessDenied')

  // it is asked before it goes, and is gone on every tab
  const other = await page.context().newPage()
  await open(other, org)
  await row(page, 'amazon').locator('[data-sign-in-delete]').click()
  await dialog(page, 'cloud-sign-in-delete').getByRole('button', { name: w('delete'), exact: true }).click()
  await expect(said(page)).toHaveText(w('said.deleted', { name: 'amazon' }))
  await expect(list(page)).toHaveCount(0)
  await other.reload()
  await expect(steps(other)).toBeVisible()
  await expect(list(other)).toHaveCount(0)
  await other.close()

  // an Editor has no such page, also not by its address
  await signInAs(page, 'editor@acme.test', address(org))
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(steps(page)).toHaveCount(0)
  await expect(page.locator('[data-settings-nav="cloud-sign-in"]')).toHaveCount(0)
})

test('Google for a set of rules, Azure and Vault: the commands of the page, typed as they stand, and the check', async ({ page, org, signInAs, fakeGithub }) => {
  test.setTimeout(180_000)
  await signInAs(page, org.owner.email, '/')
  await cloudSignInsOn(org)
  await ruleSetsOn(org)
  await makeSet(platformClient(page.request), org, { name: 'Payments "all"', ready: null, description: '', rules: {} } as never)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'hello-world'] })
  const [one, two] = repositories.map((repository) => repository.fullName) as [string, string]
  await open(page, org)
  const pick = (cloud: string) => page.locator(`[data-cloud="${cloud}"]`).click()

  await pick('google')
  await steps(page).locator('[data-steps-add]').click()
  await place(page, 'Payments "all"').check()
  await dialog(page).locator('[data-sign-in-name]').fill('pay')
  const [number, account] = [OWN.number, 'reader@shop-demo.iam.gserviceaccount.com']
  await values(page, { provider: `projects/${number}/locations/global/workloadIdentityPools/nexgile-pay/providers/nexgile`, account })
  await save(page).click()
  await expect(steps(page).locator('[data-steps-rules]')).toHaveText(w('steps.rulesClaim'))
  await consoles({ google: await typedGoogle(await text(page), { number, buckets: [] }) })
  await checks(page, 'works')
  await expect(check(page).locator('[data-check-words]')).toContainText(account)

  await pick('azure')
  await steps(page).locator('[data-steps-add]').click()
  await expect(dialog(page).locator('[data-sign-in-places]')).not.toContainText('Payments')
  for (const repository of [one, two]) await place(page, repository).check()
  const { tenant, client } = OWN
  await values(page, { tenant, client })
  await save(page).click()
  await expect(told(page, 'subject')).toHaveCount(2)
  await consoles({ azure: await typedAzure(await text(page), { id: tenant, storage: [] }) })
  await checks(page, 'works')
  const other = (await listed(page, org)).flatMap(({ repositories: all }) => all).find(({ name }) => name.endsWith(two))!.name
  await check(page).locator('[data-check-repository]').selectOption({ label: other })
  await checks(page, 'works')
  await expect(check(page).locator('[data-check-row="subject"] dd')).toHaveText(`org:${org.slug}:repo:${subjectPart(other)}:branch:main`)

  await pick('vault')
  await steps(page).locator('[data-steps-add]').click()
  await place(page, one).check()
  await values(page, { address: `https://${OWN.vault}/`, role: 'nexgile' })
  await dialog(page).locator('[data-sign-in-outside]').check()
  await dialog(page).locator('[data-sign-in-minutes]').selectOption('5')
  await save(page).click()
  await expect(told(page, 'subject')).toHaveCount(2)
  await consoles({ vault: await typedVault(await text(page), { host: OWN.vault, policies: { POLICY: [] }, secrets: {} }) })
  await checks(page, 'works')
  await expect(check(page).locator('[data-check-row="ends"] dd')).toHaveText('5 minutes')

  // the page shows the steps of the one that is pressed in the list
  await row(page, 'pay').locator('[data-sign-in-show]').click()
  await expect(page.locator('[data-steps-of="pay"]')).toBeVisible()
  await expect(page.locator('[data-cloud="google"]')).toHaveAttribute('aria-pressed', 'true')
})

test('what goes wrong is said in a sentence, and what was typed stays', async ({ page, org, signInAs, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (?:401|409|500)|Failed to load resource/)
  await signInAs(page, org.owner.email, '/')
  await cloudSignInsOn(org)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const shop = repositories[0]!
  const api = platformClient(page.request)
  const make = (name: string) => api.call('cloudSignIns.create', { params: { orgId: org.id }, body: { name, settings: { cloud: 'aws', role: ROLE, region: '' }, repositoryIds: [shop.id] } })
  const reports = await make('reports')
  await open(page, org)

  // somebody else takes the name while the form is open
  await page.locator('[data-sign-in-add]').click()
  await dialog(page).locator('[data-sign-in-name]').fill('logs')
  await place(page, shop.fullName).check()
  const logs = await make('logs')
  await save(page).click()
  await expect(dialog(page)).toContainText(w('fault.nameTaken'))
  await dialog(page).locator('[data-sign-in-name]').fill('more-logs')

  // no answer, then a slow one
  await page.route('**/cloud-sign-ins', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : route.fallback()))
  await save(page).click()
  await expect(dialog(page).getByRole('alert').last()).toBeVisible()
  await expect(dialog(page).locator('[data-sign-in-name]')).toHaveValue('more-logs')
  await page.unroute('**/cloud-sign-ins')
  let answers = () => {}
  const held = new Promise<void>((done) => (answers = done))
  await page.route('**/cloud-sign-ins', async (route) => {
    if (route.request().method() === 'POST') await held
    await route.continue()
  })
  await save(page).click()
  await expect(save(page)).toHaveText(en('web.settings.network.saving'))
  await expect(save(page)).toBeDisabled()
  answers()
  await expect(said(page)).toHaveText(w('said.added', { name: 'more-logs' }))
  await page.unroute('**/cloud-sign-ins')
  expect((await listed(page, org)).map((one) => one.name)).toEqual(['logs', 'more-logs', 'reports'])

  // two people change the same one
  await row(page, 'reports').locator('[data-sign-in-change]').click()
  await dialog(page).locator('[data-sign-in-minutes]').selectOption('60')
  await api.call('cloudSignIns.update', { params: { orgId: org.id, signInId: reports.id }, body: { expectedVersion: reports.version, name: 'reports', settings: reports.settings, minutes: 30, repositoryIds: [shop.id] } })
  await save(page).click()
  await expect(dialog(page).getByRole('alert').last()).toContainText(w('problem.changedMeanwhile'))
  expect((await listed(page, org)).find((one) => one.name === 'reports')!.minutes).toBe(30)
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await listed(page, org)).find((one) => one.name === 'reports')!.minutes).toBe(60)

  // one that is gone meanwhile
  await row(page, 'logs').locator('[data-sign-in-show]').click()
  await api.call('cloudSignIns.delete', { params: { orgId: org.id, signInId: logs.id }, query: { expectedVersion: logs.version } })
  await check(page).locator('[data-check-now]').click()
  await expect(check(page).getByRole('alert')).toBeVisible()

  // back, forward and a reload: the page is there again, and nothing was made or changed by it
  const before = await listed(page, org)
  await page.locator('[data-settings-nav="secrets"]').click()
  await expect(steps(page)).toHaveCount(0)
  await page.goBack()
  await expect(steps(page)).toBeVisible()
  await page.reload()
  await expect(row(page, 'more-logs')).toBeVisible()
  expect(await listed(page, org)).toEqual(before)

  // the sign-in to Nexgile ends while a form is filled in
  const typed = 'arn:aws:iam::123456789012:role/for-the-monthly-reports'
  await row(page, 'reports').locator('[data-sign-in-change]').click()
  await values(page, { role: typed })
  await signInEnds(page, save(page))
  await signInAs(page, org.owner.email, address(org))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: typed })).toHaveText(typed)
})

test('a personal space: the page speaks of no organisation, and its sign-in counts for the person alone', async ({ org, browser }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const email = 'viewer@acme.test'
    await signInTo(page, email)
    const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
    const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
    await cloudSignInsOn(space)
    await open(page, space)
    await expect(told(page, 'issuer')).toBeVisible()
    await page.locator('main details').evaluateAll((all) => all.forEach((one) => one.setAttribute('open', '')))
    expect(await page.locator('main').innerText()).not.toMatch(/organi[sz]ation(?! number)/i)
    await steps(page).locator('[data-steps-add]').click()
    await expect(dialog(page)).toBeVisible()
    expect(await dialog(page).innerText()).not.toMatch(/organi[sz]ation/i)
  } finally {
    await context.close()
  }
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('@speed by keyboard alone at 360 px, in light and dark, with strange names, and with 1,000 entries', async ({ page, org, signInAs, fakeGithub }) => {
    test.setTimeout(240_000)
    await signInAs(page, org.owner.email, '/')
    await cloudSignInsOn(org)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const shop = repositories[0]!
    await page.setViewportSize({ width: 360, height: 740 })
    await open(page, org)
    await pressUntilFocused(steps(page).locator('[data-steps-add]'), 'Tab', 90)
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await pressUntilFocused(place(page, shop.fullName), 'Tab', 10)
    await page.keyboard.press('Space')
    await expect(place(page, shop.fullName)).toBeChecked()
    await pressUntilFocused(dialog(page).locator('[data-sign-in-value="role"]'), 'Tab', 15)
    await page.keyboard.type(ROLE)
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(said(page)).toHaveText(w('said.added', { name: 'amazon' }))
    await pressUntilFocused(check(page).locator('[data-check-now]'), 'Tab', 60)
    await expect(check(page).locator('[data-check-now]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(check(page).locator('[data-check-result]')).toBeVisible()

    // names as people choose them, and a list as long as it can be
    const strange = `${'langer-name/'.padEnd(150, 'ü')}<b>بيت</b> 🏠`
    const [orgId, at] = [literal(org.id), 'now()']
    await systemSql([
      `insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
         select gen_random_uuid(), org_id, installation_id, provider, 'strange-' || external_id, ${literal(strange)}, ${literal('größe/*')}, true, html_url, clone_url, ${at} from repositories where id = ${literal(shop.id)}`,
      `with made as (insert into cloud_sign_ins (org_id, id, name, settings, audience, created_at, updated_at)
         select ${orgId}, gen_random_uuid(), 'entry-' || n, jsonb_build_object('cloud', (array['aws','google','azure','vault'])[1 + n % 4]) || case n % 4 when 0 then '{"role":"","region":""}'::jsonb when 1 then '{"provider":"","account":"","project":""}'::jsonb when 2 then '{"tenant":"","client":"","subscription":""}'::jsonb else '{"address":"","role":"","mount":"jwt","namespace":""}'::jsonb end, '', ${at}, ${at} from generate_series(1, 999) n returning id)
       insert into cloud_sign_in_places (org_id, sign_in_id, repository_id) select ${orgId}, made.id, r.id from made, repositories r where r.org_id = ${orgId}`,
    ])
    await open(page, org)
    await expect(page.locator('[data-sign-ins-found="1000"]')).toBeVisible()
    await expect(page.locator('[data-sign-in-add]')).toBeDisabled()
    await page.locator('[data-cloud="google"]').click()
    await expect(told(page, 'subject')).toHaveCount(2)
    for (const subject of await told(page, 'subject').locator('code').allInnerTexts()) {
      expect(subject.length).toBeLessThanOrEqual(119)
      expect(subject).toMatch(/^org:[A-Za-z0-9._/@:%~-]+$/)
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      // 640 and 720: what a browser of 1,280 and 1,440 pixels has left at a zoom of 200 %
      for (const width of [360, 390, 640, 720, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        for (const part of [list(page), steps(page), check(page), page.locator('[data-sign-ins-guide]')]) {
          await part.scrollIntoViewIfNeeded()
          expect({ colorScheme, width, ...(await onPhone(page)) }).toMatchObject({ wide: [], ...(width < 640 && { small: [] }) })
        }
      }
      await expectNoSeriousViolations(page)
    }
    await page.setViewportSize({ width: 360, height: 740 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await row(page, 'amazon').locator('[data-sign-in-change]').click()
    await expect(dialog(page)).toBeVisible()
    expect(await page.evaluate(() => document.getAnimations().filter((one) => Number(one.effect?.getComputedTiming().duration) > 50).length)).toBe(0)
    expect(await onPhone(page)).toMatchObject({ wide: [], small: [] })
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)

    await page.setViewportSize({ width: 1280, height: 800 })
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      await page.locator('[data-settings-nav="general"]').click()
      await expect(steps(page)).toHaveCount(0)
      const from = Date.now()
      await page.locator('[data-settings-nav="cloud-sign-in"]').click()
      await expect(row(page, 'amazon')).toBeVisible()
      times.push(Date.now() - from)
    }
    test.info().annotations.push({ type: 'page with 1,000 entries, ms', description: times.join(', ') })
    if (await budgetCounts(page)) expect(percentile(times, 95)).toBeLessThan(1_000)
    const search = page.getByRole('searchbox', { name: w('search') })
    for (const [words, count] of [['entry-77', 11], ['vault', 250], ['nexgile-readonly', 1], ['nothing like it', 0]] as const) {
      await search.fill(words)
      await expect(page.locator(`[data-sign-ins-found="${count}"]`)).toBeVisible()
    }
  })
})
