/**
 * CTL-9 (#2389): the card "Your own key" on the local stack, with the made-up clouds, whose key services check as strictly as the real ones.
 *
 * - Not there while the switch is off. An Owner enters the text of the card in Amazon as it stands, names the key, tries it and puts the data under it; then the
 *   key is switched off in the cloud, and everybody sees a page that says so, until it is switched on again and an Owner presses Check.
 * - The commands for Google and Azure, run as they stand in a real shell.
 * - What is wrong, what somebody else changed meanwhile, no answer, and a sign-in to Nexgile that ends: said in a sentence, and what was typed stays.
 * - By keyboard alone at 360 px, in light and dark, with a name as long as one can be.
 */
import type { CustomerKey } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { typedAwsKey, typedAzure, typedGoogle } from '../../../infra/dev/fake-clouds/typed.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { pressUntilFocused } from './support/keys.ts'
import { consoles, inClouds, OWN } from './support/made-up-clouds.ts'
import { localStack } from './support/notifications.ts'
import { signInAs as signInTo, signInEnds } from './support/people.ts'
import { percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch')

const w = (key: string, values?: Record<string, string | number>) => en(`web.settings.ownKey.${key}`, values)
const KEY = `arn:aws:kms:eu-central-1:${OWN.number}:key/1234abcd-12ab-34cd-56ef-1234567890ab`
const OTHER_KEY = `arn:aws:kms:eu-central-1:${OWN.number}:key/99999999-12ab-34cd-56ef-1234567890ab`
const ROLE = `arn:aws:iam::${OWN.number}:role/nexgile-key`
const address = (org: { slug: string }) => `/o/${org.slug}/settings/sign-in-data`
const card = (page: Page) => page.locator('[data-own-key]')
const press = (page: Page, what: string) => page.locator(`[data-own-key-open="${what}"]`).click()
const dialog = (page: Page, name = 'own-key') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => dialog(page).locator(`[data-key-value="${name}"]`)
const save = (page: Page) => dialog(page).locator('[data-key-save]')
const said = (page: Page) => page.locator('[data-own-key-said]')
const checked = (page: Page) => page.locator('[data-own-key-check]')
const gate = (page: Page, org: { slug: string }) => page.locator(`[data-key-refused="${org.slug}"]`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const text = (page: Page, id: string) => dialog(page).locator(`[data-key-text="${id}"] [data-key-text-of]`).innerText()
const ownKeysOn = (org: { slug: string }) => setFlag('cloud.customer_keys', '--enabled', 'true', '--allow-org', org.slug)
const atCloud = (name: string, change: object) => inClouds('key', { name, ...change })
const keyOf = async (page: Page, org: TestOrg): Promise<CustomerKey> => (await platformClient(page.request).call('customerKey.get', { params: { orgId: org.id } })).key!

async function open(page: Page, org: { slug: string }): Promise<void> {
  await expect(async () => {
    await page.goto(address(org))
    await expect(card(page)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}
const fill = async (page: Page, to: Record<string, string>) => {
  for (const [name, value] of Object.entries(to)) await field(page, name).fill(value)
}
/** What the card says is entered in Amazon, as it stands. */
async function enterInAmazon(page: Page, org: TestOrg): Promise<void> {
  const told = (id: string) => dialog(page).locator(`[data-told="${id}"] code`).innerText()
  await consoles({ aws: typedAwsKey(await text(page, 'trust'), await text(page, 'rights'), { issuer: await told('issuer'), audience: await told('audience'), role: ROLE, keys: [KEY, OTHER_KEY] }) })
  // a test before this one may have deleted it there
  await atCloud(KEY, { standing: 'on' })
  await expect(dialog(page).locator('[data-key-subject]')).toHaveText(`org:${org.slug}:customer-key`)
}
/** Named, tried and in use, without the page. */
async function inUse(page: Page, org: TestOrg): Promise<void> {
  await open(page, org)
  await press(page, 'name')
  await fill(page, { key: KEY, role: ROLE })
  await enterInAmazon(page, org)
  await save(page).click()
  await expect(said(page)).toHaveText(w('said.named'))
  const api = platformClient(page.request)
  await api.call('customerKey.use', { params: { orgId: org.id }, body: { version: (await keyOf(page, org)).version } })
  await expect.poll(async () => (await keyOf(page, org)).state, { timeout: 90_000 }).toBe('in_use')
}

test('an Owner puts the data under a key in Amazon, takes the right away and gives it back, and changes back', async ({ page, browser, org, addMember, signInAs, consoleGuard }) => {
  test.setTimeout(420_000)
  consoleGuard.allow(/status of (?:403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, org.owner.email, address(org))
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  // a secret that lies under the key from here on
  const api = platformClient(page.request)
  await api.call('secrets.org.put', { params: { orgId: org.id, name: 'REPORTS_TOKEN' }, body: { value: 'made-up-for-this-test', kind: 'env' } })

  await ownKeysOn(org)
  await open(page, org)
  await expect(card(page)).toHaveAttribute('data-own-key', 'none')
  await expect(page.locator('[data-own-key-kind]')).toHaveCount(7)
  await expectNoSeriousViolations(page)
  await shot(page, 'none')

  // the text for the cloud fills in by itself, and is taken by the made-up Amazon as it stands
  await press(page, 'name')
  await save(page).click()
  await expect(dialog(page)).toContainText(w('fault.missing'))
  await fill(page, { key: KEY, role: 'nexgile-key' })
  await save(page).click()
  await expect(dialog(page)).toContainText(w('fault.form', { example: 'arn:aws:iam::123456789012:role/nexgile-key' }))
  await expect(dialog(page).locator('[data-key-blanks]')).toHaveCount(0)
  await fill(page, { role: ` ${ROLE} ` })
  await enterInAmazon(page, org)
  await expectNoSeriousViolations(page)
  await shot(page, 'naming')
  await save(page).dblclick()
  await expect(said(page)).toHaveText(w('said.named'))
  await expect(page.locator('[data-own-key-state]')).toHaveText(w('state.named'))
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'never')

  // tried: the cloud refuses, in its own words, and then it works
  await atCloud(KEY, { standing: 'off' })
  await page.locator('[data-own-key-check-now]').click()
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'switched_off')
  await expect(page.locator('[data-own-key-fault]')).toContainText('DisabledException')
  await shot(page, 'check-failed')
  await atCloud(KEY, { standing: 'on' })
  const from = Date.now()
  await page.locator('[data-own-key-check-now]').click()
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'works')
  const checkMs = Date.now() - from
  expect(checkMs).toBeLessThan(5_000)

  // asked before it begins, and what it means
  await press(page, 'use')
  await expect(dialog(page, 'own-key-use')).toContainText(w('use.lost'))
  await expectNoSeriousViolations(page)
  await shot(page, 'use')
  await dialog(page, 'own-key-use').getByRole('button', { name: w('use.confirm'), exact: true }).click()
  await expect(card(page)).toHaveAttribute('data-own-key', 'in_use', { timeout: 90_000 })
  await expect(said(page)).toHaveText(w('said.done'))
  await expect(page.locator('[data-own-key-state]')).toContainText(w('state.inUseSince', { day: '' }).trim())
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `in-use-${colorScheme}`)
  }

  // an Admin reads it and has nothing to press; an Editor has no such card, also not by its address
  const other = await browser.newContext()
  try {
    const admin = await other.newPage()
    await signInTo(admin, 'admin@acme.test', address(org))
    await expect(card(admin)).toBeVisible()
    await expect(admin.locator('[data-own-key-reads]')).toHaveText(w('ownersOnly'))
    await expect(admin.locator('[data-own-key-buttons], [data-own-key-check-now]')).toHaveCount(0)
    const editor = await (await browser.newContext()).newPage()
    await signInTo(editor, 'editor@acme.test', address(org))
    await expect(editor.locator('main h1').first()).toBeVisible()
    await expect(card(editor)).toHaveCount(0)
    await editor.goto(`/o/${org.slug}/home`)
    await expect(editor.locator('main')).toBeVisible()

    // the right is taken away in the cloud: refused a second time, nobody opens the organisation any more
    const away = Date.now()
    await atCloud(KEY, { standing: 'off' })
    await page.locator('[data-own-key-check-now]').click()
    await expect(checked(page)).toHaveAttribute('data-own-key-check', 'switched_off')
    await expect.poll(async () => (await keyOf(page, org)).trouble?.isLocked, { timeout: 150_000, intervals: [1_000] }).toBe(true)
    const lockMs = Date.now() - away
    await editor.goto(`/o/${org.slug}/home`)
    await expect(gate(editor, org)).toBeVisible()
    await expect(gate(editor, org)).toContainText(en('web.keyRefused.nothingLost'))
    await expect(editor.locator('[data-key-refused-key]')).toHaveCount(0)
    await expect(editor.locator('body')).not.toContainText(KEY)
    await admin.goto(`/o/${org.slug}`)
    await expect(admin.locator('[data-key-refused-key]')).toContainText(KEY)
    await expect(admin.locator('[data-key-refused-check]')).toHaveCount(0)
    await page.goto(`/o/${org.slug}`)
    await expect(gate(page, org)).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `refused-${colorScheme}`)
    }
    // still off: it says so. On again: one press, and everybody is back
    await page.locator('[data-key-refused-check]').click()
    await expect(page.locator('[data-key-refused-fault="switched_off"]')).toBeVisible()
    await atCloud(KEY, { standing: 'on' })
    const back = Date.now()
    await expect(async () => {
      if (await gate(page, org).isVisible()) await page.locator('[data-key-refused-check]').click({ timeout: 2_000 })
      await expect(gate(page, org)).toHaveCount(0, { timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    test.info().annotations.push({ type: 'check, locked after, back after, ms', description: [checkMs, lockMs, Date.now() - back].join(', ') })
    await editor.locator('[data-refused-again]').click()
    await expect(gate(editor, org)).toHaveCount(0)
    await editor.context().close()
  } finally {
    await other.close()
  }

  // another key of theirs, and back to the key of Nexgile
  await open(page, org)
  await expect(card(page)).toHaveAttribute('data-own-key', 'in_use')
  await press(page, 'name')
  await fill(page, { key: OTHER_KEY })
  await consoles({ aws: typedAwsKey(await text(page, 'trust'), (await text(page, 'rights')).replaceAll(OTHER_KEY, '*'), { issuer: await dialog(page).locator('[data-told="issuer"] code').innerText(), audience: 'sts.amazonaws.com', role: ROLE, keys: [KEY, OTHER_KEY] }) })
  // a test before this one may have deleted it there
  await atCloud(KEY, { standing: 'on' })
  await save(page).click()
  await expect(said(page)).toHaveText(w('said.another'))
  await expect(page.locator('[data-own-key-name]')).toHaveText(OTHER_KEY)
  await atCloud(KEY, { standing: 'gone' })
  await page.locator('[data-own-key-check-now]').click()
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'works')
  await press(page, 'return')
  await dialog(page, 'own-key-return').getByRole('button', { name: w('return.confirm'), exact: true }).click()
  await expect(card(page)).toHaveAttribute('data-own-key', 'named', { timeout: 90_000 })
  await expect(said(page)).toHaveText(w('said.done'))
  await press(page, 'remove')
  await dialog(page, 'own-key-remove').getByRole('button', { name: w('remove.confirm'), exact: true }).click()
  await expect(said(page)).toHaveText(w('said.removed'))
  await expect(card(page)).toHaveAttribute('data-own-key', 'none')
})

test('Google and Azure: the commands of the card, run as they stand, and the check', async ({ page, org, signInAs }) => {
  test.setTimeout(180_000)
  await signInAs(page, org.owner.email, '/')
  await ownKeysOn(org)
  await open(page, org)

  const google = `projects/acme-${OWN.number}/locations/europe-west3/keyRings/nexgile/cryptoKeys/data`
  await press(page, 'name')
  await dialog(page).locator('[data-key-cloud]').selectOption('google')
  await expect(dialog(page).locator('[data-key-blanks]')).toBeVisible()
  await fill(page, { key: google, provider: `projects/${OWN.number}/locations/global/workloadIdentityPools/nexgile/providers/nexgile-key` })
  await consoles({ google: await typedGoogle(await text(page, 'commands'), { number: OWN.number, buckets: [] }) })
  await save(page).click()
  await expect(said(page)).toHaveText(w('said.named'))
  await page.locator('[data-own-key-check-now]').click()
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'works')
  await page.locator('[data-own-key-in-cloud] summary').click()
  await expectNoSeriousViolations(page)
  await shot(page, 'google')

  // what was typed for one cloud is still there after a look at another one
  const azure = `https://acme-${OWN.number}.vault.azure.net/keys/nexgile`
  await press(page, 'name')
  await dialog(page).locator('[data-key-cloud]').selectOption('azure')
  await fill(page, { key: azure, tenant: OWN.tenant, client: OWN.client })
  await dialog(page).locator('[data-key-cloud]').selectOption('google')
  await expect(field(page, 'key')).toHaveValue(google)
  await dialog(page).locator('[data-key-cloud]').selectOption('azure')
  await expect(field(page, 'client')).toHaveValue(OWN.client)
  // two names that only whoever runs the commands knows
  const commands = (await text(page, 'commands')).replace('SUBSCRIPTION-ID', crypto.randomUUID()).replace('RESOURCE-GROUP', 'keys')
  await consoles({ azure: await typedAzure(commands, { id: OWN.tenant, storage: [] }) })
  await save(page).click()
  await expect(said(page)).toHaveText(w('said.named'))
  await page.locator('[data-own-key-check-now]').click()
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'works')
})

test('what goes wrong is said in a sentence, and what was typed stays', async ({ page, org, signInAs, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (?:401|409|500)|Failed to load resource/)
  await signInAs(page, org.owner.email, '/')
  await ownKeysOn(org)
  const api = platformClient(page.request)
  const name = (key: string, version: number | null) => api.call('customerKey.set', { params: { orgId: org.id }, body: { settings: { cloud: 'aws', role: ROLE, key }, version } })
  await open(page, org)

  // no answer, then a slow one
  await press(page, 'name')
  await fill(page, { key: KEY, role: ROLE })
  await enterInAmazon(page, org)
  const trust = await text(page, 'trust')
  const rights = await text(page, 'rights')
  const sent = (route: { request(): { method(): string } }) => route.request().method() === 'PUT'
  await page.route('**/customer-key', (route) => (sent(route) ? route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : route.fallback()))
  await save(page).click()
  await expect(dialog(page).getByRole('alert').last()).toBeVisible()
  await expect(field(page, 'key')).toHaveValue(KEY)
  await page.unroute('**/customer-key')
  let answers = () => {}
  const held = new Promise<void>((done) => (answers = done))
  await page.route('**/customer-key', async (route) => {
    if (sent(route)) await held
    await route.continue()
  })
  await save(page).click()
  await expect(save(page)).toHaveText(en('web.settings.network.saving'))
  await expect(save(page)).toBeDisabled()
  answers()
  await expect(said(page)).toHaveText(w('said.named'))
  await page.unroute('**/customer-key')

  // two Owners name one at the same time: the second reads that, and their words are still there
  await press(page, 'name')
  await fill(page, { key: OTHER_KEY })
  const { version } = await keyOf(page, org)
  await name(KEY.replace('1234abcd', 'abcd1234'), version)
  await save(page).click()
  await expect(dialog(page).getByRole('alert').last()).toContainText(w('problem.changedMeanwhile'))
  await expect(field(page, 'key')).toHaveValue(OTHER_KEY)
  await save(page).click()
  await expect(said(page)).toHaveText(w('said.named'))
  expect((await keyOf(page, org)).settings.key).toBe(OTHER_KEY)

  // a key whose cloud lets in everybody at Nexgile is not used, and it says what to change
  const everybody = trust.replace(/"StringEquals": (\{[^}]*\})/, (_all, names: string) => `"StringLike": ${names.replace(`org:${org.slug}:customer-key`, 'org:*')}`)
  const { issuer } = await api.call('customerKey.get', { params: { orgId: org.id } })
  await consoles({ aws: typedAwsKey(everybody, rights.replaceAll(KEY, OTHER_KEY), { issuer, audience: 'sts.amazonaws.com', role: ROLE, keys: [KEY, OTHER_KEY] }) })
  // a test before this one may have deleted it there
  await atCloud(KEY, { standing: 'on' })
  await press(page, 'use')
  await dialog(page, 'own-key-use').getByRole('button', { name: w('use.confirm'), exact: true }).click()
  await expect(dialog(page, 'own-key-use').getByRole('alert').last()).toHaveText(w('wrong.letsInOthers'))
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveAttribute('data-own-key', 'named')
  await expect(checked(page)).toHaveAttribute('data-own-key-check', 'lets_in_others')
  await shot(page, 'lets-in-others')

  // somebody takes it out on another tab; back, forward and a reload change nothing
  await api.call('customerKey.remove', { params: { orgId: org.id }, query: { version: (await keyOf(page, org)).version } })
  await page.locator('[data-own-key-check-now]').click()
  await expect(card(page)).toHaveAttribute('data-own-key', 'none')
  await page.locator('[data-settings-nav="general"]').click()
  await expect(card(page)).toHaveCount(0)
  await page.goBack()
  await expect(card(page)).toBeVisible()
  await page.reload()
  await expect(card(page)).toHaveAttribute('data-own-key', 'none')

  // the sign-in to Nexgile ends while the form is filled in
  await press(page, 'name')
  await fill(page, { key: KEY, role: ROLE })
  await signInEnds(page, save(page))
  await signInAs(page, org.owner.email, address(org))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: KEY })).toHaveText(KEY)
})

test('a personal space: the card speaks of no organisation', async ({ org, browser }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const email = 'viewer@acme.test'
    await signInTo(page, email)
    const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
    const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
    await ownKeysOn(space)
    await open(page, space)
    expect(await card(page).innerText()).not.toMatch(/organi[sz]ation/i)
    await press(page, 'name')
    for (const cloud of ['aws', 'google', 'azure']) {
      await dialog(page).locator('[data-key-cloud]').selectOption(cloud)
      expect(await dialog(page).innerText()).not.toMatch(/organi[sz]ation/i)
    }
  } finally {
    await context.close()
  }
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('by keyboard alone at 360 px, in light and dark, and the page that says that the key is away', async ({ page, org, signInAs, consoleGuard }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(/status of 403/)
    await signInAs(page, org.owner.email, '/')
    await ownKeysOn(org)
    const api = platformClient(page.request)
    await api.call('orgs.update', { params: { orgId: org.id }, body: { name: `${'Langer Name '.repeat(6)}<b>بيت</b> 🏠`.slice(0, 80) } as never }).catch(() => undefined)
    await page.setViewportSize({ width: 360, height: 740 })
    await open(page, org)
    await pressUntilFocused(page.locator('[data-own-key-open="name"]'), 'Tab', 90)
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await pressUntilFocused(field(page, 'key'), 'Tab', 25)
    await page.keyboard.type(KEY)
    await page.keyboard.press('Tab')
    await expect(field(page, 'role')).toBeFocused()
    await page.keyboard.type(ROLE)
    await enterInAmazon(page, org)
    expect(await onPhone(page)).toMatchObject({ wide: [], small: [] })
    await shot(page, 'phone-naming')
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText(w('said.named'))
    await pressUntilFocused(page.locator('[data-own-key-check-now]'), 'Tab', 90)
    await page.keyboard.press('Enter')
    await expect(checked(page)).toHaveAttribute('data-own-key-check', 'works')
    await pressUntilFocused(page.locator('[data-own-key-open="use"]'), 'Tab', 30)
    await page.keyboard.press('Enter')
    const confirm = dialog(page, 'own-key-use').getByRole('button', { name: w('use.confirm'), exact: true })
    await pressUntilFocused(confirm, 'Tab', 5)
    await page.keyboard.press('Enter')
    await expect(card(page)).toHaveAttribute('data-own-key', 'in_use', { timeout: 90_000 })

    await page.locator('[data-own-key-way] summary').click()
    await page.locator('[data-own-key-in-cloud] summary').click()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      // 640 and 720: what a browser of 1,280 and 1,440 pixels has left at a zoom of 200 %
      for (const width of [360, 390, 640, 720, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        for (const part of ['[data-own-key-check-now]', '[data-own-key-kinds]', '[data-own-key-in-cloud]', '[data-own-key-buttons]']) {
          await page.locator(part).scrollIntoViewIfNeeded()
          expect({ colorScheme, width, ...(await onPhone(page)) }).toMatchObject({ wide: [], ...(width < 640 && { small: [] }) })
        }
      }
      await expectNoSeriousViolations(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await shot(page, `phone-${colorScheme}`)
    }

    await page.setViewportSize({ width: 1280, height: 800 })
    const times: number[] = []
    for (let i = 0; i < 10; i++) {
      await page.locator('[data-settings-nav="general"]').click()
      await expect(card(page)).toHaveCount(0)
      const from = Date.now()
      await page.locator('[data-settings-nav="sign-in-data"]').click()
      await expect(card(page)).toBeVisible()
      times.push(Date.now() - from)
    }
    test.info().annotations.push({ type: 'page, ms', description: times.join(', ') })
    expect(percentile(times, 0.95)).toBeLessThan(1_000)

    // the key is gone: the same page on a phone, by keyboard alone
    await page.setViewportSize({ width: 360, height: 740 })
    await atCloud(KEY, { standing: 'off' })
    await expect.poll(async () => (await keyOf(page, org)).trouble?.isLocked, { timeout: 200_000, intervals: [2_000] }).toBe(true)
    await page.goto(`/o/${org.slug}`)
    await expect(gate(page, org)).toBeVisible()
    await expect(page.locator('[data-key-refused-check]')).toBeVisible()
    expect(await onPhone(page)).toMatchObject({ wide: [], small: [] })
    await expectNoSeriousViolations(page)
    await shot(page, 'phone-refused')
    await atCloud(KEY, { standing: 'on' })
    await expect(async () => {
      if (await gate(page, org).isVisible()) {
        await pressUntilFocused(page.locator('[data-key-refused-check]'), 'Tab', 15)
        await page.keyboard.press('Enter')
      }
      await expect(gate(page, org)).toHaveCount(0, { timeout: 3_000 })
    }).toPass({ timeout: 40_000 })
  })
})
