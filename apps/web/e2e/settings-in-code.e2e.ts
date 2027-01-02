/**
 * CLI-10 (#2379, docs/cloud/settings-api.md): what a person sees of settings that a program keeps with a token. The program is a script of this test: it
 * calls the platform's API at the app's address, with its token and nothing of a browser.
 *
 * 1. While `cloud.settings_api` is off nothing of it is on the pages, and the program is refused.
 * 2. The page says which token keeps a setting. A change by hand is asked about first; Cancel leaves everything as it is; "Change anyway" goes on, and the
 *    program sees the difference. Whoever may not change the setting reads the fact and gets no button.
 * 3. "What a token can set" on Settings, API tokens.
 * 4. Every page that holds a kind says it, below its heading.
 */
import { type ApiTokenScope, type ManagedSetting, SETTINGS_AREAS, type SettingsCatalogue, type SettingsItem, settingsScopes } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { BUDGETS_FLAG } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { signedInRequestContext } from './support/people.ts'
import { pictures } from './support/pictures.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'

const FLAG = 'cloud.settings_api'
const EVERYTHING: ApiTokenScope[] = [...SETTINGS_AREAS.map((area) => settingsScopes(area).write), 'settings_protected:write']
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.${key}`, values)
const settings = (org: TestOrg, page: string) => `/o/${org.slug}/settings/${page}`
const kept = (page: Page) => page.locator('[data-kept-in-code]')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)

interface Program {
  ask<T>(method: string, path: string, body?: object, etag?: string): Promise<{ status: number; body: T }>
  /** Writes a setting and says that it is kept in code. */
  keep(kind: string, id: string, value: object): Promise<void>
}

/** What a pipeline has: a token of `email` with the scopes of the settings. */
async function program(org: TestOrg, email: string, name = 'infra-repo'): Promise<Program> {
  const { request } = await signedInRequestContext(email)
  const { token } = await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name, scopes: EVERYTHING, expiresInDays: 1 } }).finally(() => request.dispose())
  const ask = async <T>(method: string, path: string, body?: object, etag?: string) => {
    const answer = await fetch(`${stack.web}/api/v1/orgs/${org.id}/config${path}`, {
      method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(etag && { 'if-match': etag }) }, ...(body && { body: JSON.stringify(body) }),
    })
    return { status: answer.status, body: (answer.status === 204 ? null : await answer.json()) as T }
  }
  return {
    ask,
    async keep(kind, id, value) {
      const { status, body } = await ask<SettingsItem>('PATCH', `/${kind}/${id}`, { value, managedByCode: true }, '*')
      expect({ kind, status, body }).toMatchObject({ kind, status: 200 })
    },
  }
}
const turn = async (org: TestOrg, by: Program, on: boolean) => {
  await setFlag(FLAG, ...(on ? ['--enabled', 'true', '--allow-org', org.slug] : ['--deny-org', org.slug]))
  await expect.poll(async () => (await by.ask('GET', '')).status, { timeout: 30_000 }).toBe(on ? 200 : 403)
}

test('the page says which token keeps a setting, and asks before a person changes it', async ({ page, org, addMember, signInAs }, testInfo) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await setFlag(BUDGETS_FLAG, '--enabled', 'true', '--allow-org', org.slug)
  await signInAs(page, org.owner.email, settings(org, 'general'))
  const code = await program(org, org.owner.email)
  const zone = page.locator('[data-org-time-zone] select')
  const save = page.locator('[data-org-time-zone]').getByRole('button', { name: words('general.timeZone.save'), exact: true })
  const isSaved = page.locator('[data-org-time-zone]').getByText(words('general.timeZone.saved'))

  // off: the program is refused, and the page is as it was
  await expect(zone).toBeVisible()
  expect(await code.ask('GET', '/time-zone/org')).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled' } } })
  await zone.selectOption('Europe/Berlin')
  await save.click()
  await expect(isSaved).toBeVisible()
  await expect(kept(page)).toHaveCount(0)

  await turn(org, code, true)
  await code.keep('time-zone', 'org', { timeZone: 'Asia/Kolkata' })
  await page.reload()
  await expect(zone).toHaveValue('Asia/Kolkata')
  await expect(kept(page)).toContainText('Managed by code')
  await expect(kept(page)).toContainText('The time zone in which a day starts, also for budgets')
  await expect(kept(page)).toContainText(/Changed by the token “infra-repo”, .+\. A change here is written over by the next run\./)
  await pictures(page, page.locator('[data-settings-content]'), testInfo, 'general')

  // Cancel, also with Escape: nothing was sent, and nothing went wrong
  await zone.selectOption('Europe/Paris')
  for (const leave of [() => dialog(page, 'kept-in-code').locator('[data-kept-cancel]').click(), () => page.keyboard.press('Escape')]) {
    await save.click()
    await expect(dialog(page, 'kept-in-code')).toContainText('This setting is kept in code')
    await expect(dialog(page, 'kept-in-code')).toContainText('“infra-repo”')
    await leave()
    await expect(page.locator('dialog[open]')).toHaveCount(0)
  }
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await code.ask<SettingsItem>('GET', '/time-zone/org')).body.value).toEqual({ timeZone: 'Asia/Kolkata' })

  await save.click()
  await expect(dialog(page, 'kept-in-code')).toBeVisible()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="kept-in-code"]' })
  await page.screenshot({ path: testInfo.outputPath('question.png') })
  await dialog(page, 'kept-in-code').locator('[data-kept-anyway]').click()
  await expect(isSaved).toBeVisible()
  await expect(kept(page)).toContainText('You can change it here now.')

  // the program sees it, and writes it back; what it wrote since is asked about again
  const seen = await code.ask<{ settings: { what: string; differences: unknown[] }[] }>('POST', '/check', { settings: [{ kind: 'time-zone', id: 'org', value: { timeZone: 'Asia/Kolkata' } }] })
  expect(seen.body.settings[0]).toMatchObject({ what: 'change', differences: [{ field: 'timeZone', from: 'Europe/Paris', to: 'Asia/Kolkata', isSecret: false }] })
  await code.keep('time-zone', 'org', { timeZone: 'Asia/Kolkata' })
  await page.reload()
  await expect(zone).toHaveValue('Asia/Kolkata')

  // "Change anyway" on the page: no question then. The keyboard stays at the text that takes its place
  await kept(page).locator('[data-kept-anyway]').focus()
  await page.keyboard.press('Enter')
  await expect(kept(page).getByRole('status')).toBeFocused()
  await zone.selectOption('Europe/Paris')
  await save.click()
  await expect(isSaved).toBeVisible()

  // a budget, as in the picture of the plan
  const made = await code.ask<SettingsItem>('POST', '/budgets', { value: { scope: 'each_person', work: 'all', period: 'day', amountUsd: 25, warnPercent: 80 }, managedByCode: true })
  expect(made.status, JSON.stringify(made.body)).toBe(201)
  await page.goto(settings(org, 'usage'))
  await expect(kept(page)).toContainText('Budgets of the organisation and of single people')
  await pictures(page, page.locator('[data-settings-content]'), testInfo, 'usage')

  // of several the person says which of them are not kept in code any more
  await code.keep('budget-raises', 'org', {})
  await page.reload()
  await expect(kept(page).locator('[data-kept-kind]')).toHaveCount(2)
  await kept(page).locator('[data-kept-forget]').click()
  const forget = dialog(page, 'kept-forget').getByRole('button', { name: words('keptInCode.forgetConfirm'), exact: true })
  await forget.click()
  await expect(dialog(page, 'kept-forget')).toContainText(words('keptInCode.chooseOne'))
  await dialog(page, 'kept-forget').locator('[data-forget-kind="budgets"]').check()
  await forget.click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(kept(page).locator('[data-kept-kind]')).toHaveCount(1)
  await expect(kept(page).locator('[data-kept-kind="budget-raises"]')).toBeVisible()

  // whoever may not change it reads the fact, and gets no button
  await signInAs(page, 'viewer@acme.test', settings(org, 'general'))
  await expect(kept(page)).toContainText('Changed by the token “infra-repo”')
  await expect(kept(page)).not.toContainText('written over')
  await expect(kept(page).getByRole('button')).toHaveCount(0)

  // a team that stopped: the mark goes, the setting stays, and nobody is asked any more
  await signInAs(page, org.owner.email, settings(org, 'general'))
  await kept(page).locator('[data-kept-forget]').click()
  await expect(dialog(page, 'kept-forget')).toBeVisible()
  await expectNoSeriousViolations(page, { include: 'dialog[data-settings-dialog="kept-forget"]' })
  await dialog(page, 'kept-forget').getByRole('button', { name: words('keptInCode.forgetConfirm'), exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(kept(page)).toHaveCount(0)
  await expect(zone).toHaveValue('Europe/Paris')
  await zone.selectOption('Asia/Kolkata')
  await save.click()
  await expect(isSaved).toBeVisible()

  await turn(org, code, false)
  await page.goto(settings(org, 'usage'))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(kept(page)).toHaveCount(0)
})

test('what a token can set stands on the page of the API tokens', async ({ page, org, signInAs }, testInfo) => {
  await signInAs(page, org.owner.email, settings(org, 'api-tokens'))
  await expect(page.locator('[data-org-tokens-create]')).toBeVisible()
  await expect(page.locator('[data-can-set]')).toHaveCount(0)
  const code = await program(org, org.owner.email)
  await turn(org, code, true)

  const table = page.locator('[data-can-set]')
  // the company map has a switch of its own, and nobody is told that there is one while it is off (#2481)
  for (const isOn of [false, true]) {
    await setFlag('cloud.company_map', ...(isOn ? ['--enabled', 'true', '--allow-org', org.slug] : ['--deny-org', org.slug]))
    await expect.poll(async () => (await code.ask<SettingsCatalogue>('GET', '')).body.kinds.some((k) => k.area === 'company_map'), { timeout: 30_000 }).toBe(isOn)
    await page.reload()
    await expect(table.locator('[data-can-set-area]')).toHaveCount(SETTINGS_AREAS.length - (isOn ? 0 : 1))
    await expect(table.getByText(words('apiTokens.canSet.area.companyMap'))).toHaveCount(isOn ? 1 : 0)
  }
  const row = (name: string) => table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
  const cells = async (name: string) => (await row(name).getByRole('cell').allInnerTexts()).slice(0, 2)
  expect(await cells(words('apiTokens.canSet.area.people'))).toEqual(['Yes', 'Yes'])
  expect(await cells(words('apiTokens.canSet.area.secrets'))).toEqual(['Names only', 'Yes'])
  expect(await cells('Single sign-on, the domains of the organisation and the link to its directory')).toEqual(['Yes', 'No'])
  expect(await cells('Closing, restoring and handing over the organisation')).toEqual(['No', 'No'])
  await expect(row('Closing, restoring and handing over the organisation')).toContainText('An owner who has just signed in does it')

  // the kinds of an area, and everything that only a person does: as many as the platform says
  const { body } = await code.ask<SettingsCatalogue>('GET', '')
  await row(words('apiTokens.canSet.area.budgets')).getByRole('button').click()
  await expect(table.locator('[data-can-set-kinds] > li')).toHaveCount(body.kinds.filter((k) => k.area === 'budgets').length)
  await pictures(page, page.getByRole('region', { name: words('apiTokens.canSet.title') }), testInfo, 'can-set')
  await page.locator('[data-can-set-all]').click()
  await expect(table.locator('[data-can-set-not]')).toHaveCount(body.not.length)
  await expectNoSeriousViolations(page)

  // the guide that it links to
  const guide = page.getByRole('link', { name: words('apiTokens.canSet.guide') })
  await page.goto((await guide.getAttribute('href'))!)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings through the API' })).toBeVisible()
})

test('every page of the settings says what is kept in code, below its heading', async ({ page, org, signInAs }) => {
  test.setTimeout(180_000)
  const code = await program(org, org.owner.email)
  await turn(org, code, true)
  const { body } = await code.ask<SettingsCatalogue>('GET', '')
  const inOrg = new Set(['general', 'members', 'guests', 'roles', 'workspaces', 'environments', 'machines', 'databases', 'git', 'automatic-review', 'rule-sets', 'secrets', 'cloud-sign-in', 'ai', 'network', 'message-rules', 'sign-in-data', 'previews', 'usage', 'knowledge', 'connections', 'automations', 'chat-programs'])
  // what an organisation has once is there from the start: nothing about it changes, only that it is kept in code
  // (the people of a domain join by themselves only in a plan that this organisation does not have)
  const once = body.kinds.filter((k) => k.one && k.isOn && k.may.includes('change') && inOrg.has(k.page) && k.kind !== 'company-domain')
  for (const { kind } of once) await code.keep(kind, 'org', {})
  const { items } = (await code.ask<{ items: ManagedSetting[] }>('GET', '/managed')).body
  expect(items.map((i) => i.kind).sort()).toEqual(once.map((k) => k.kind).sort())

  await signInAs(page, org.owner.email, settings(org, 'general'))
  for (const id of [...new Set(once.map((k) => k.page))]) {
    await page.goto(settings(org, id))
    const card = kept(page)
    await expect(card, id).toBeVisible()
    await expect(card, id).toHaveAttribute('data-kept-in-code', id)
    const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!
    const at = (await card.boundingBox())!
    expect({ id, below: at.y >= heading.y + heading.height, near: at.y < heading.y + heading.height + 160 }).toEqual({ id, below: true, near: true })
    expect({ id, out: await sideways(page) }).toEqual({ id, out: [] })
    const count = once.filter((k) => k.page === id).length
    if (count > 4) await card.locator('[data-kept-all]').click()
    await expect(card.locator('[data-kept-kind]'), id).toHaveCount(count)
  }
})
