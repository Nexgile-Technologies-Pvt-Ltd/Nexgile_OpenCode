/**
 * RPO-3.1 (#970): an Azure DevOps organisation on the Git settings page, on the local stack and its made-up Azure DevOps
 * (`infra/dev/fake-azure-devops.ts`), in Chromium, Firefox and WebKit:
 *
 * - An Admin opens the guide, and connects with a client secret. Each thing that is missing (the secret, the application's
 *   place in the organisation, its access level, a project) is named under the field it is about, until the repositories are
 *   there. The secret is nowhere afterwards: not in the page, its storage, a request address or an answer.
 * - By keyboard alone at 320 px: connect with a certificate, see a renamed repository after Refresh list, and remove it.
 * - Replace sign-in: a wrong one changes nothing; the new one is another way; the page says what the connection has.
 * - RPO-3.3 (#972): what works with the connection; Service hooks makes a password, shown once with the address and the user
 *   name, and events with it are taken, those with a wrong or an older one are not; at 320 px and by keyboard.
 * - Editors and Viewers see the repositories and no controls; with the kill switch off nobody is offered it; another
 *   organisation's member does not find it.
 * axe on the page, the dialogs and the guide.
 *
 * Each test makes its own Azure DevOps organisation and application on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

// each of them is one more line under what a connection can do
test.use({ partsOff: ['cloud.auto_review', 'cloud.comment_commands'] })

const FLAG = 'cloud.azure_devops'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.azure.${key}`, values)
const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const installation = (page: Page, name: string) => page.locator(`[data-installation="${name}"]`)
const connectButton = (page: Page) => page.locator('[data-host-connect="azure_devops"]')
const dialog = (page: Page, name: 'azure-devops-connect' | 'azure-devops-credential' | 'remove-installation') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: string) => page.locator(`[data-connection-field="${name}"]`)
const way = (page: Page, method: 'certificate' | 'client_secret' | 'token') => page.locator(`[data-choice="method:${method}"]`)
const save = (page: Page) => page.locator('[data-host-save]')
/** What stands under a field. */
const problemOf = (page: Page, name: string) => field(page, name).locator('xpath=ancestor::*[.//p][1]')

const TENANT = 'fabrikam.onmicrosoft.com'
const SHOP = 'Rückgaben & Zahlung'

async function order<T = Record<string, unknown>>(command: 'app' | 'user' | 'repository' | 'project' | 'token', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeAzureDevOps}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** An organisation with three repositories, and an application that is not a user of it yet. */
async function ownOrganisation() {
  const organisation = `shop-${randomUUID().slice(0, 8)}`
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  await order('app', app)
  for (const [project, name] of [['Shop', 'web'], ['Shop', 'Order service'], [SHOP, 'Rückgaben']]) await order('repository', { organisation, project, name })
  const user = (body: Record<string, unknown>) => order('user', { organisation, identity: app.clientId, ...body })
  return { organisation, ...app, user, ready: () => user({ level: 'express', projects: { Shop: 'contributor', [SHOP]: 'contributor' } }) }
}
type Own = Awaited<ReturnType<typeof ownOrganisation>>

const bySecret = (own: Own) => ({ method: 'client_secret' as const, tenant: TENANT, clientId: own.clientId, secret: own.secret })
const connectByApi = (page: Page, org: TestOrg, own: Own) =>
  platformClient(page.request).call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'azure_devops', baseUrl: own.organisation, label: own.organisation, signIn: bySecret(own) } }, { idempotencyKey: randomUUID() })

async function openPage(page: Page, org: TestOrg): Promise<void> {
  await page.goto(gitPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.git.title') })).toBeVisible()
}

const repositoriesOf = (page: Page, name: string) => installation(page, name).locator('[data-repository]')

test('an Admin connects with a client secret; each thing that is missing is named under its field, and the secret is nowhere afterwards', async ({ page, org, addMember, signInAs, consoleGuard, browser }) => {
  // the first tries are refused on purpose
  consoleGuard.allow(/status of 400/)
  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/general`)
  const own = await ownOrganisation()
  const traffic: Array<{ what: string; text: string }> = []
  page.on('request', request => traffic.push({ what: `${request.method()} ${new URL(request.url()).pathname}`, text: `${request.url()} ${request.postData() ?? ''}` }))
  page.on('response', async (response) => {
    if (response.url().startsWith(stack.web)) traffic.push({ what: `answer ${response.status()}`, text: await response.text().catch(() => '') })
  })

  await openPage(page, org)
  await connectButton(page).click()
  const form = dialog(page, 'azure-devops-connect')
  await expect(way(page, 'certificate')).toBeChecked()
  await expect(form).toContainText(words('method.tokenHint'))

  // the guide opens without an account
  const guide = await page.locator('[data-host-guide]').getAttribute('href')
  const visitor = await browser.newContext()
  try {
    const it = await visitor.newPage()
    await it.goto(`${stack.web}${guide}`)
    await expect(it.getByRole('heading', { level: 1, name: 'Connect Azure DevOps to Nexgile' })).toBeVisible()
    await expect(it.getByText('openssl req -x509')).toBeVisible()
    await expectNoSeriousViolations(it)
  } finally {
    await visitor.close()
  }

  // an empty form names what is missing and sends nothing
  await save(page).click()
  await expect(field(page, 'organisation')).toBeFocused()
  for (const name of ['organisation', 'tenant', 'clientId', 'certificate', 'privateKey']) await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
  await expectNoSeriousViolations(page)
  await way(page, 'client_secret').check()
  await expect(field(page, 'certificate')).toHaveCount(0)

  await field(page, 'organisation').fill(`https://dev.azure.com/${own.organisation}`)
  await field(page, 'tenant').fill(TENANT)
  await field(page, 'clientId').fill(own.clientId)
  await field(page, 'secret').fill('made-up-wrong-secret')
  const refusedAt = async (name: string, key: string) => {
    await save(page).click()
    await expect(field(page, name)).toBeFocused()
    await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
    await expect(problemOf(page, name)).toContainText(words(`problem.${key}`))
  }
  await refusedAt('secret', 'credentialRefused')
  await field(page, 'secret').fill(own.secret)
  await refusedAt('clientId', 'notInOrganisation')
  await own.user({ level: 'stakeholder' })
  await refusedAt('clientId', 'accessLevel')
  await own.user({ level: 'express' })
  await refusedAt('clientId', 'noProject')
  await expectNoSeriousViolations(page)
  await expect(repositoriesOf(page, own.organisation)).toHaveCount(0)

  await own.ready()
  await save(page).click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-host-saved]')).toHaveText(words('connected_other', { account: own.organisation, number: 3 }))
  await expect(repositoriesOf(page, own.organisation)).toHaveText([`${own.organisation}/${SHOP}/Rückgaben`, `${own.organisation}/Shop/Order service`, `${own.organisation}/Shop/web`])
  await expect(installation(page, own.organisation).locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ok')
  await expect(installation(page, own.organisation)).toContainText(en('web.settings.git.credential.canPush'))
  await expect(connectButton(page)).toBeFocused()
  await expectNoSeriousViolations(page)

  // the requests of the form carried the secret, and nothing else has it
  const withSecret = traffic.filter(t => t.text.includes(own.secret)).map(t => t.what)
  expect(new Set(withSecret)).toEqual(new Set([`POST /api/v1/orgs/${org.id}/git/connections`]))
  expect(await page.content()).not.toContain(own.secret)
  expect(await browserStorageText(page)).not.toContain(own.secret)
  await page.reload()
  await expect(repositoriesOf(page, own.organisation)).toHaveCount(3)

  // the same organisation once more: said before it is sent
  await connectButton(page).click()
  await field(page, 'organisation').fill(own.organisation.toUpperCase())
  await expect(page.locator('[data-host-again]')).toHaveText(words('again', { name: own.organisation.toUpperCase() }))
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: connect with a certificate, see a renamed repository, and remove it; nothing is cut off', async ({ page, org }) => {
    const own = await ownOrganisation()
    const { apps } = (await (await fetch(`${stack.fakeAzureDevOps}/_dev`)).json()) as { apps: { certificateApp: { clientId: string; certificate: string; privateKey: string } } }
    const { clientId, certificate, privateKey } = apps.certificateApp
    await order('user', { organisation: own.organisation, identity: clientId, projects: { Shop: 'reader' } })
    const press = async (key: string, times = 1) => {
      for (let i = 0; i < times; i++) await page.keyboard.press(key)
    }
    /** Tab until this has the focus, as a person does. */
    const tabTo = async (target: ReturnType<Page['locator']>) => {
      for (let i = 0; i < 60; i++) {
        if (await target.evaluate(el => el === document.activeElement).catch(() => false)) return
        await press('Tab')
      }
      await expect(target).toBeFocused()
    }
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

    await openPage(page, org)
    await expect(connectButton(page)).toBeVisible()
    await fits()
    await tabTo(connectButton(page))
    await press('Enter')
    await expect(dialog(page, 'azure-devops-connect')).toBeVisible()
    for (const [name, value] of [['organisation', own.organisation], ['tenant', TENANT], ['clientId', clientId], ['certificate', certificate], ['privateKey', privateKey]] as const) {
      await tabTo(field(page, name))
      await page.keyboard.insertText(value)
    }
    await fits()
    await expectNoSeriousViolations(page)
    await tabTo(save(page))
    await press('Enter')
    await expect(dialog(page, 'azure-devops-connect')).toHaveCount(0)
    // a reader: it lists, and says that it cannot push
    await expect(page.locator('[data-host-saved]')).toContainText(words('cannotPush'))
    const mine = installation(page, own.organisation)
    await expect(mine).toContainText(en('web.settings.git.credential.readsOnly'))
    await expect(repositoriesOf(page, own.organisation)).toHaveText([`${own.organisation}/Shop/Order service`, `${own.organisation}/Shop/web`])
    await fits()
    await expectNoSeriousViolations(page)

    await order('repository', { organisation: own.organisation, project: 'Shop', name: 'web', rename: 'web shop' })
    await tabTo(mine.getByRole('button', { name: en('web.settings.git.syncOf', { account: own.organisation }) }))
    await press('Enter')
    await expect(mine).toContainText(en('web.settings.git.syncQueued', { host: 'Azure DevOps' }))
    await expect(repositoriesOf(page, own.organisation).last()).toHaveText(`${own.organisation}/Shop/web shop`, { timeout: 20_000 })

    await tabTo(mine.getByRole('button', { name: en('web.settings.git.removeOf', { account: own.organisation }) }))
    await press('Enter')
    const remove = dialog(page, 'remove-installation')
    await expect(remove).toBeVisible()
    await tabTo(remove.getByLabel(en('web.settings.git.removeType')))
    await page.keyboard.insertText(own.organisation)
    await press('Enter')
    await expect(remove).toHaveCount(0)
    await expect(page.getByRole('link', { name: words('removeUserLink') })).toHaveAttribute('href', `https://dev.azure.com/${own.organisation}/_settings/users`)
    await expect(mine).toHaveCount(0)
    await fits()
  })
})

test('Replace sign-in: what is known is filled in, a wrong one changes nothing, and another way takes its place', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  const own = await ownOrganisation()
  await own.ready()
  await connectByApi(page, org, own)
  await openPage(page, org)
  const mine = installation(page, own.organisation)
  await expect(mine).toContainText(words('method.secret'))
  await mine.locator('[data-replace-sign-in]').click()
  const form = dialog(page, 'azure-devops-credential')
  await expect(field(page, 'organisation')).toHaveCount(0)
  await expect(way(page, 'client_secret')).toBeChecked()
  await expect(field(page, 'tenant')).toHaveValue(TENANT)
  await expect(field(page, 'clientId')).toHaveValue(own.clientId)
  await expect(field(page, 'secret')).toHaveValue('')
  await expectNoSeriousViolations(page)

  await way(page, 'token').check()
  await field(page, 'token').fill('made-up-unknown-token')
  await save(page).click()
  await expect(problemOf(page, 'token')).toContainText(words('problem.tokenRefused'))
  // closed and opened again: nothing that was typed is there
  await form.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(form).toHaveCount(0)
  await expect(mine).toContainText(words('method.secret'))
  await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ok')

  const [person, token] = [`${randomUUID().slice(0, 8)}@fabrikam.test`, `made-up-${randomUUID()}`]
  await order('user', { organisation: own.organisation, identity: person, projects: { Shop: 'contributor' } })
  await order('token', { organisation: own.organisation, token, person })
  await mine.locator('[data-replace-sign-in]').click()
  await way(page, 'token').check()
  await expect(field(page, 'token')).toHaveValue('')
  await field(page, 'token').fill(token)
  const soon = new Date(Date.now() + 5 * 86_400_000)
  await field(page, 'ends').fill([soon.getFullYear(), String(soon.getMonth() + 1).padStart(2, '0'), String(soon.getDate()).padStart(2, '0')].join('-'))
  await save(page).click()
  await expect(form).toHaveCount(0)
  // the person sees one project less than the application did, and the page says what that means
  await expect(page.locator('[data-host-saved]')).toHaveText(`${words('replaced_other', { account: own.organisation, number: 2 })} ${en('web.settings.git.lost_one', { number: 1 })}`)
  await expect(mine).toContainText(words('method.token'))
  await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ends_soon')
  await expect(repositoriesOf(page, own.organisation)).toHaveCount(2)
  await expectNoSeriousViolations(page)
})

test('Service hooks: what works says that they are missing; a password is made and shown once; its events are taken, others are not; a new one replaces it', async ({ page, org, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const own = await ownOrganisation()
  await own.ready()
  await connectByApi(page, org, own)
  await openPage(page, org)
  const mine = installation(page, own.organisation)
  const states = () => mine.locator('[data-connection-function]').evaluateAll(all => all.map(e => `${e.getAttribute('data-connection-function')} ${e.getAttribute('data-state')}`))
  await expect.poll(states).toEqual(['clone works', 'push works', 'code works', 'pushes later', 'follow later', 'checks works', 'export works', 'drift webhook'])
  await expect(mine).toContainText(words('functions.needsHooks'))
  await expect(mine).not.toContainText(/GitLab|merge request/i)

  const hooks = page.locator('dialog[data-settings-dialog="host-hooks"]')
  const open = mine.getByRole('button', { name: words('hooks.title', { name: own.organisation }) })
  const told = (name: string) => hooks.locator(`[data-told="${name}"] dd`).first().innerText()
  const make = async () => {
    await open.click()
    await expect(hooks).toContainText(words('hooks.help'))
    await hooks.locator('[data-hooks-make]').click()
    await expect(hooks.locator('[data-hooks-made]')).toBeFocused()
    return { url: await told('url'), username: await told('username'), password: await told('secret') }
  }
  /** What Azure DevOps' own button "Test" sends: a push to a repository that is not there. */
  const send = async (at: { url: string; username: string; password: string } | null, url = at!.url) => {
    const body = { id: randomUUID(), eventType: 'git.push', publisherId: 'tfs', resource: { refUpdates: [{ name: 'refs/heads/main', oldObjectId: '0'.repeat(40), newObjectId: '1'.repeat(40) }], repository: { id: '278d5cd2-584d-4b63-824a-2ba458937249', name: 'Fabrikam-Fiber-Git', project: { id: '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c', name: 'Fabrikam-Fiber-Git' }, defaultBranch: 'refs/heads/main' } } }
    const headers = { 'content-type': 'application/json', ...(at ? { authorization: `Basic ${Buffer.from(`${at.username}:${at.password}`).toString('base64')}` } : {}) }
    return (await fetch(`${stack.api}${new URL(url).pathname}`, { method: 'POST', headers, body: JSON.stringify(body) })).status
  }

  // closing it before a password is made changes nothing
  await open.click()
  await expect(hooks.locator('[data-hooks-again]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(hooks).toHaveCount(0)
  await expect(open).toBeFocused()

  const first = await make()
  expect(first.url).toMatch(/\/api\/v1\/webhooks\/azure-devops\/[0-9a-f-]{36}$/)
  expect(first.username).toBe('nexgile')
  expect(first.password.length).toBeGreaterThanOrEqual(32)
  await expect(hooks).toContainText('Pull request updated')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('azure-service-hooks.png') })
  await hooks.getByRole('button', { name: en('web.common.copyValueOf', { name: words('hooks.password') }) }).click()
  if (browserName === 'chromium') {
    await expect(hooks.locator('[data-told="secret"]')).toContainText(en('web.common.valueCopied'))
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first.password)
  }
  expect(await send(first)).toBe(202)
  expect(await send({ ...first, username: 'anything' })).toBe(202)
  expect(await send({ ...first, password: `${first.password}x` })).toBe(401)
  expect(await send(null, first.url)).toBe(401)
  expect(await send(first, `${stack.api}/api/v1/webhooks/azure-devops/${randomUUID()}`)).toBe(401)
  await hooks.locator('[data-hooks-done]').click()
  await expect(hooks).toHaveCount(0)
  await expect(open).toBeFocused()
  expect(await states()).toEqual(['clone works', 'push works', 'code works', 'pushes works', 'follow works', 'checks works', 'export works', 'drift works'])

  // never shown again: not in the page, nor in the browser's storage
  await openPage(page, org)
  await expect(mine.locator('[data-connection-function="drift"]')).toHaveAttribute('data-state', 'works')
  expect(await page.content()).not.toContain(first.password)
  expect(await browserStorageText(page)).not.toContain(first.password)

  // by keyboard at 320 px: the warning, and a new one that takes the place of the old one
  await page.setViewportSize({ width: 320, height: 720 })
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(hooks.locator('[data-hooks-again]')).toHaveText(words('hooks.again'))
  await expectNoSeriousViolations(page)
  await hooks.locator('[data-hooks-make]').focus()
  await page.keyboard.press('Enter')
  await expect(hooks.locator('[data-hooks-made]')).toBeFocused()
  const second = { url: await told('url'), username: await told('username'), password: await told('secret') }
  expect(second.url).toBe(first.url)
  expect(second.password).not.toBe(first.password)
  expect(await hooks.evaluate(el => [...el.querySelectorAll('dd, li, button')].every(e => e.getBoundingClientRect().right <= el.getBoundingClientRect().right))).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('azure-service-hooks-320.png') })
  expect(await send(second)).toBe(202)
  expect(await send(first)).toBe(401)
  await page.keyboard.press('Escape')
  await expect(hooks).toHaveCount(0)
})

test('Editors and Viewers see the repositories and no controls; with the switch off nobody is offered it; another organisation’s member does not find it', async ({ page, org, addMember, signInAs }) => {
  const own = await ownOrganisation()
  await own.ready()
  // off: the page is as before
  await setFlag(FLAG, '--deny-org', org.slug)
  await expect(async () => {
    await openPage(page, org)
    await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toBeVisible()
    await expect(connectButton(page)).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toBeVisible()
  await expect(connectButton(page)).toHaveCount(0)

  await setFlag(FLAG, '--allow-org', org.slug)
  await expect(async () => void (await connectByApi(page, org, own))).toPass({ timeout: 30_000 })
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, gitPage(org))
    await expect(repositoriesOf(page, own.organisation)).toHaveCount(3)
    await expect(installation(page, own.organisation).getByRole('button')).toHaveCount(0)
    await expect(connectButton(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
  }
  await signInAs(page, 'owner@globex.test', gitPage(org))
  await expect(page.locator('[data-installation]')).toHaveCount(0)
  await expect(connectButton(page)).toHaveCount(0)
})
