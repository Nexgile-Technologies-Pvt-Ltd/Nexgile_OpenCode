/**
 * RPO-4 (#973): Bitbucket on the Git settings page, on the local stack and its made-up Bitbucket Cloud and Data Center server
 * (`infra/dev/fake-bitbucket.ts`), in Chromium, Firefox and WebKit:
 *
 * - An Admin opens the guide, and connects a workspace. Each thing that is wrong (no address, a refused token, one that may
 *   not read, one for a single repository, a workspace that is not there) is named under the field it is about,
 *   until the repositories are there. The token is nowhere afterwards: not in the page, its storage, a request address or an
 *   answer.
 * - By keyboard alone at 320 px: connect one repository with a token that may only read, see it renamed after Refresh list,
 *   and remove it; the page of its tokens is linked.
 * - Replace sign-in: a wrong token changes nothing; the new one may write, and ends soon.
 * - Webhook makes a secret, shown once with the address, by mouse and by keyboard at 320 px: an event that is signed with it is
 *   taken, one with another signature, without one or for another connection is not, and a new secret stops the old one.
 * - A project of a Data Center server: the form's hint and guide are the server's as soon as its address is there; an address
 *   without a server, a project that is not there, a refused token and an older version are named; the card, the webhook's steps
 *   and an event with the server's headers; at 320 px, one repository by its clone address with a token that only reads.
 * - Editors and Viewers see the repositories and no controls; another organisation's member does not find it; with the switch
 *   off the connection stays and can only be removed.
 * axe on the page, the dialogs and the guide.
 *
 * Each test makes its own workspace and tokens on the shared fake.
 */
import { createHmac, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

// each of them is one more line under what a connection can do
test.use({ partsOff: ['cloud.auto_review', 'cloud.comment_commands'] })

const FLAG = 'cloud.bitbucket'
/** The made-up server of the local stack, below a path of its host. */
const SERVER = 'https://bitbucket.contoso.test/git'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.bitbucket.${key}`, values)
const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const installation = (page: Page, name: string) => page.locator(`[data-installation="${name}"]`)
const connectButton = (page: Page) => page.locator('[data-host-connect="bitbucket"]')
const dialog = (page: Page, name: 'bitbucket-connect' | 'bitbucket-credential' | 'host-hooks' | 'remove-installation') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const field = (page: Page, name: 'address' | 'token' | 'ends') => page.locator(`[data-connection-field="${name}"]`)
const save = (page: Page) => page.locator('[data-host-save]')
const saved = (page: Page) => page.locator('[data-host-saved]')
const repositoriesOf = (page: Page, name: string) => installation(page, name).locator('[data-repository]')
/** What stands under a field. */
const problemOf = (page: Page, name: 'address' | 'token' | 'ends') => field(page, name).locator('xpath=ancestor::*[.//p][1]')
const states = (page: Page, name: string) => installation(page, name).locator('[data-connection-function]').evaluateAll(all => all.map(e => `${e.getAttribute('data-connection-function')} ${e.getAttribute('data-state')}`))
/** `yyyy-mm-dd`, in this many days. */
const dayIn = (days: number) => {
  const day = new Date(Date.now() + days * 86_400_000)
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-')
}

async function order<T = Record<string, unknown>>(command: 'repository' | 'token' | 'server_repository' | 'server_token', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeBitbucket}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A workspace with three repositories, two of them in the project SHOP. */
async function ownWorkspace() {
  const workspace = `shop-${randomUUID().slice(0, 8)}`
  for (const [name, project] of [['web', 'SHOP'], ['order-service', 'SHOP'], ['infrastructure', 'OPS']]) await order('repository', { workspace, name, project })
  const token = async (body: Record<string, unknown> = {}) => {
    const value = `made-up-${randomUUID()}`
    await order('token', { token: value, target: workspace, ...body })
    return value
  }
  return { workspace, address: `https://bitbucket.org/${workspace}`, token }
}
type Own = Awaited<ReturnType<typeof ownWorkspace>>

/** A project of the Data Center server with two repositories. */
async function ownProject() {
  const project = `S${randomUUID().slice(0, 8).toUpperCase()}`
  for (const name of ['web', 'order.service']) await order('server_repository', { project, name })
  const token = async (body: Record<string, unknown> = {}) => {
    const value = `made-up-${randomUUID()}`
    await order('server_token', { token: value, target: project, ...body })
    return value
  }
  return { project, address: `${SERVER}/projects/${project}`, token }
}

const connectByApi = (page: Page, org: TestOrg, own: Own, token: string, expiresAt: string | null = null) =>
  platformClient(page.request).call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'bitbucket', baseUrl: own.address, label: own.workspace, token, expiresAt } }, { idempotencyKey: randomUUID() })

async function openPage(page: Page, org: TestOrg): Promise<void> {
  await page.goto(gitPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.git.title') })).toBeVisible()
}
test('an Admin connects a workspace; each thing that is wrong is named under its field, and the token is nowhere afterwards', async ({ page, org, addMember, signInAs, consoleGuard, browser }) => {
  // the first tries are refused on purpose
  consoleGuard.allow(/status of 400/)
  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/general`)
  const own = await ownWorkspace()
  const token = await own.token()
  const traffic: Array<{ what: string; text: string }> = []
  page.on('request', request => traffic.push({ what: `${request.method()} ${new URL(request.url()).pathname}`, text: `${request.url()} ${request.postData() ?? ''}` }))
  page.on('response', async (response) => {
    if (response.url().startsWith(stack.web)) traffic.push({ what: `answer ${response.status()}`, text: await response.text().catch(() => '') })
  })

  await openPage(page, org)
  await connectButton(page).click()
  const form = dialog(page, 'bitbucket-connect')

  // the guide opens without an account
  const guide = await page.locator('[data-host-guide]').getAttribute('href')
  const visitor = await browser.newContext()
  try {
    const it = await visitor.newPage()
    await it.goto(`${stack.web}${guide}`)
    await expect(it.getByRole('heading', { level: 1, name: 'Connect Bitbucket to Nexgile' })).toBeVisible()
    await expect(it.getByRole('heading', { name: 'Which token' })).toBeVisible()
    await expectNoSeriousViolations(it)
    await it.setViewportSize({ width: 320, height: 800 })
    expect(await it.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  } finally {
    await visitor.close()
  }

  // an empty form names what is missing and sends nothing
  await save(page).click()
  await expect(field(page, 'address')).toBeFocused()
  for (const name of ['address', 'token'] as const) await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'ends')).not.toHaveAttribute('aria-invalid', 'true')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-connect.png') })

  // found here: a name instead of an address, and a day that has passed
  await field(page, 'address').fill(`${own.workspace}/web`)
  await field(page, 'token').fill(token)
  await field(page, 'ends').fill(dayIn(0))
  await save(page).click()
  await expect(problemOf(page, 'address')).toContainText(words('problem.addressInvalid'))
  await expect(problemOf(page, 'ends')).toContainText(en('web.settings.connections.form.endsPast'))
  expect(traffic.filter(t => t.what.endsWith('/git/connections'))).toEqual([])
  await field(page, 'ends').fill('')

  const refusedAt = async (name: 'address' | 'token', key: string, change: { address?: string; token?: string }) => {
    for (const [at, value] of Object.entries(change)) await field(page, at as 'address' | 'token').fill(value)
    await save(page).click()
    await expect(field(page, name)).toBeFocused()
    await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
    await expect(problemOf(page, name)).toContainText(words(`problem.${key}`))
  }
  await refusedAt('token', 'tokenRefused', { address: own.address, token: 'made-up-unknown-token' })
  await refusedAt('token', 'scopeMissing', { token: await own.token({ scopes: ['pipeline'] }) })
  const forOne = await own.token({ kind: 'repository', target: `${own.workspace}/web` })
  await refusedAt('address', 'tokenForRepository', { token: forOne })
  await refusedAt('address', 'repositoryUnknown', { address: `${own.address}/not-there` })
  await refusedAt('address', 'workspaceUnknown', { address: `${own.address}-2`, token })
  await refusedAt('address', 'noRepository', { address: `${own.address}/workspace/projects/EMPTY` })
  await expectNoSeriousViolations(page)
  await expect(repositoriesOf(page, own.workspace)).toHaveCount(0)

  await field(page, 'address').fill(` ${own.address}/ `)
  await field(page, 'ends').fill(dayIn(200))
  // a double click makes one connection
  await save(page).dblclick()
  await expect(form).toHaveCount(0)
  await expect(saved(page)).toHaveText(words('connected_other', { account: own.workspace, number: 3 }))
  await expect(installation(page, own.workspace)).toHaveCount(1)
  await expect(repositoriesOf(page, own.workspace)).toHaveCount(3)
  const mine = installation(page, own.workspace)
  await expect(mine).toContainText(en('web.settings.git.type.bitbucketWorkspace'))
  await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ok')
  await expect(mine).toContainText(en('web.settings.git.credential.canPush'))
  expect(await states(page, own.workspace)).toEqual(['clone works', 'push works', 'code works', 'pushes later', 'follow later', 'checks works', 'export works', 'drift webhook'])
  await expect(mine).not.toContainText(/GitHub|GitLab|Azure|merge request/i)
  await expect(connectButton(page)).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-connected.png'), fullPage: true })

  // the requests of the form carried the token, and nothing else has it
  const withToken = traffic.filter(t => t.text.includes(token)).map(t => t.what)
  expect(new Set(withToken)).toEqual(new Set([`POST /api/v1/orgs/${org.id}/git/connections`]))
  expect(await page.content()).not.toContain(token)
  expect(await browserStorageText(page)).not.toContain(token)
  await page.reload()
  await expect(repositoriesOf(page, own.workspace)).toHaveCount(3)

  // the same place once more is said before it is sent; a project of it is another place
  await connectButton(page).click()
  await expect(field(page, 'token')).toHaveValue('')
  await field(page, 'address').fill(own.address)
  await expect(page.locator('[data-host-again]')).toHaveText(words('again', { name: own.workspace }))
  await field(page, 'address').fill(`${own.address}/workspace/projects/shop`)
  await expect(page.locator('[data-host-again]')).toHaveCount(0)
  await field(page, 'token').fill(token)
  await save(page).click()
  await expect(repositoriesOf(page, `${own.workspace}/SHOP`)).toHaveCount(2)
  await expect(installation(page, `${own.workspace}/SHOP`)).toContainText(en('web.settings.git.type.bitbucketProject'))
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: connect one repository with a token that only reads, see it renamed, and remove it; nothing is cut off', async ({ page, org }) => {
    const own = await ownWorkspace()
    const token = await own.token({ kind: 'repository', target: `${own.workspace}/web`, scopes: ['repository', 'pullrequest'] })
    const name = `${own.workspace}/web`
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
    await fits()
    await tabTo(connectButton(page))
    await press('Enter')
    await expect(dialog(page, 'bitbucket-connect')).toBeVisible()
    // as it is copied from the page of the repository
    for (const [at, value] of [['address', `git@bitbucket.org:${name}.git`], ['token', token]] as const) {
      await tabTo(field(page, at))
      await page.keyboard.insertText(value)
    }
    await fits()
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('bitbucket-connect-320.png') })
    await press('Enter')
    await expect(dialog(page, 'bitbucket-connect')).toHaveCount(0)
    // it lists, and says that it cannot push and what does not work
    await expect(saved(page)).toContainText(words('cannotPush'))
    const mine = installation(page, name)
    await expect(mine).toContainText(en('web.settings.git.credential.readsOnly'))
    expect(await states(page, name)).toEqual(['clone works', 'push scope', 'code works', 'pushes later', 'follow later', 'checks scope', 'export scope', 'drift webhook'])
    await expect(mine).toContainText(words('functions.needsWrite'))
    await expect(repositoriesOf(page, name)).toHaveText([name])
    await fits()
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('bitbucket-connected-320.png'), fullPage: true })

    await order('repository', { workspace: own.workspace, name: 'web', rename: 'web-shop' })
    await tabTo(mine.getByRole('button', { name: en('web.settings.git.syncOf', { account: name }) }))
    await press('Enter')
    await expect(mine).toContainText(en('web.settings.git.syncQueued', { host: 'Bitbucket' }))
    await expect(repositoriesOf(page, name)).toHaveText([`${own.workspace}/web-shop`], { timeout: 20_000 })

    await tabTo(mine.getByRole('button', { name: en('web.settings.git.removeOf', { account: name }) }))
    await press('Enter')
    const remove = dialog(page, 'remove-installation')
    await expect(remove).toBeVisible()
    await tabTo(remove.getByLabel(en('web.settings.git.removeType')))
    await page.keyboard.insertText(name)
    await press('Enter')
    await expect(remove).toHaveCount(0)
    await expect(page.getByRole('link', { name: en('web.settings.git.revokeTokenLink') })).toHaveAttribute('href', `https://bitbucket.org/${name}/admin/access-tokens`)
    await expect(mine).toHaveCount(0)
    await fits()
  })
})

test('Replace sign-in: a wrong token changes nothing, and a new one takes its place', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  const own = await ownWorkspace()
  const reads = await own.token({ scopes: ['repository'] })
  await connectByApi(page, org, own, reads)
  await openPage(page, org)
  const mine = installation(page, own.workspace)
  await expect(mine).toContainText(en('web.settings.git.credential.readsOnly'))
  await mine.locator('[data-replace-sign-in]').click()
  const form = dialog(page, 'bitbucket-credential')
  await expect(form).toContainText(words('replaceHelp'))
  await expect(field(page, 'address')).toHaveCount(0)
  await expect(field(page, 'token')).toHaveValue('')
  await expectNoSeriousViolations(page)

  await field(page, 'token').fill('made-up-unknown-token')
  await save(page).click()
  await expect(problemOf(page, 'token')).toContainText(words('problem.tokenRefused'))
  // a token of another workspace: the only thing to change here is the token, so the sentence does not speak of the address
  await field(page, 'token').fill(await own.token({ target: `other-${own.workspace}` }))
  await save(page).click()
  await expect(problemOf(page, 'token')).toContainText(words('problem.tokenElsewhere'))
  // closed and opened again: nothing that was typed is there
  await form.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(form).toHaveCount(0)
  await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ok')

  await order('repository', { workspace: own.workspace, name: 'web', rename: 'web-shop' })
  const writes = await own.token()
  await mine.locator('[data-replace-sign-in]').click()
  await expect(field(page, 'token')).toHaveValue('')
  await field(page, 'token').fill(writes)
  await field(page, 'ends').fill(dayIn(5))
  await save(page).click()
  await expect(form).toHaveCount(0)
  await expect(saved(page)).toHaveText(words('replaced_other', { account: own.workspace, number: 3 }))
  await expect(mine.locator('[data-connection-credential]')).toHaveAttribute('data-connection-credential', 'ends_soon')
  await expect(mine).toContainText(en('web.settings.git.credential.canPush'))
  await expect(repositoriesOf(page, own.workspace).getByText(`${own.workspace}/web-shop`)).toBeVisible()
  await expect(repositoriesOf(page, own.workspace)).toHaveCount(3)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-ends-soon.png'), fullPage: true })

  // one that reads a single project takes the repository of the other away, and says so
  await mine.locator('[data-replace-sign-in]').click()
  await field(page, 'token').fill(await own.token({ kind: 'project', target: `${own.workspace}/SHOP` }))
  await field(page, 'ends').fill(dayIn(90))
  await save(page).click()
  await expect(form).toHaveCount(0)
  await expect(saved(page)).toHaveText(`${words('replaced_other', { account: own.workspace, number: 2 })} ${en('web.settings.git.lost_one', { number: 1 })}`)
  await expect(repositoriesOf(page, own.workspace)).toHaveCount(2)
})

test('Webhook: what works says that it is missing; a secret is made and shown once; its events are taken, others are not; a new one replaces it', async ({ page, org, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const own = await ownWorkspace()
  await connectByApi(page, org, own, await own.token())
  await openPage(page, org)
  const mine = installation(page, own.workspace)
  const works = ['clone works', 'push works', 'code works', 'pushes works', 'follow works', 'checks works', 'export works', 'drift works']
  expect(await states(page, own.workspace)).toEqual(works.map(f => f.replace('pushes works', 'pushes later').replace('follow works', 'follow later').replace('drift works', 'drift webhook')))
  await expect(mine).toContainText(en('web.settings.git.functions.needsWebhook'))
  await expect(mine).not.toContainText(/GitLab|Azure|merge request/i)

  const hooks = dialog(page, 'host-hooks')
  const open = mine.getByRole('button', { name: words('hooks.title', { name: own.workspace }) })
  const told = (name: string) => hooks.locator(`[data-told="${name}"] dd`).first().innerText()
  const make = async () => {
    await hooks.locator('[data-hooks-make]').click()
    await expect(hooks.locator('[data-hooks-made]')).toBeFocused()
    return { url: await told('url'), secret: await told('secret') }
  }
  /** A push to a repository that the connection does not have, signed as Bitbucket signs it. */
  const send = async (at: { url: string; secret: string } | null, url = at!.url) => {
    const body = JSON.stringify({ repository: { uuid: `{${randomUUID()}}`, full_name: 'fabrikam/other' }, push: { changes: [{ old: null, new: { type: 'branch', name: 'main', target: { hash: '1'.repeat(40) } } }] } })
    const headers = { 'content-type': 'application/json', 'x-event-key': 'repo:push', 'x-request-uuid': randomUUID(), ...(at ? { 'x-hub-signature': `sha256=${createHmac('sha256', at.secret).update(body).digest('hex')}` } : {}) }
    return (await fetch(`${stack.api}${new URL(url).pathname}`, { method: 'POST', headers, body })).status
  }

  // closing it before a secret is made changes nothing
  await open.click()
  await expect(hooks).toContainText(words('hooks.help'))
  await expect(hooks.locator('[data-hooks-again]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(hooks).toHaveCount(0)
  await expect(open).toBeFocused()

  await open.click()
  const first = await make()
  expect(first.url).toMatch(/\/api\/v1\/webhooks\/bitbucket\/[0-9a-f-]{36}$/)
  expect(first.secret.length).toBeGreaterThanOrEqual(32)
  await expect(hooks.locator('[data-told="username"]')).toHaveCount(0)
  await expect(hooks.getByRole('listitem')).toHaveCount(4)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-webhook.png') })
  await hooks.getByRole('button', { name: en('web.common.copyValueOf', { name: words('hooks.secret') }) }).click()
  if (browserName === 'chromium') {
    await expect(hooks.locator('[data-told="secret"]')).toContainText(en('web.common.valueCopied'))
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first.secret)
  }
  expect(await send(first)).toBe(202)
  expect(await send({ ...first, secret: `${first.secret}x` })).toBe(401)
  expect(await send(null, first.url)).toBe(401)
  expect(await send(first, `${stack.api}/api/v1/webhooks/bitbucket/${randomUUID()}`)).toBe(401)
  await hooks.locator('[data-hooks-done]').click()
  await expect(hooks).toHaveCount(0)
  await expect(open).toBeFocused()
  expect(await states(page, own.workspace)).toEqual(works)

  // never shown again: not in the page, nor in the browser's storage
  await openPage(page, org)
  await expect(mine.locator('[data-connection-function="drift"]')).toHaveAttribute('data-state', 'works')
  expect(await page.content()).not.toContain(first.secret)
  expect(await browserStorageText(page)).not.toContain(first.secret)

  // by keyboard at 320 px: the warning, and a new one that takes the place of the old one
  await page.setViewportSize({ width: 320, height: 720 })
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(hooks.locator('[data-hooks-again]')).toHaveText(words('hooks.again'))
  await expectNoSeriousViolations(page)
  await hooks.locator('[data-hooks-make]').focus()
  await page.keyboard.press('Enter')
  await expect(hooks.locator('[data-hooks-made]')).toBeFocused()
  const second = { url: await told('url'), secret: await told('secret') }
  expect(second.url).toBe(first.url)
  expect(second.secret).not.toBe(first.secret)
  expect(await hooks.evaluate(el => [...el.querySelectorAll('dd, li, button')].every(e => e.getBoundingClientRect().right <= el.getBoundingClientRect().right))).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-webhook-320.png') })
  expect(await send(second)).toBe(202)
  expect(await send(first)).toBe(401)
  await page.keyboard.press('Escape')
  await expect(hooks).toHaveCount(0)
})

test('a project of a Bitbucket Data Center server: its own hints and guide, what is wrong, the card, and its webhook', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  const own = await ownProject()
  const token = await own.token()
  await openPage(page, org)
  await connectButton(page).click()
  const form = dialog(page, 'bitbucket-connect')
  const guide = page.locator('[data-host-guide]')
  await expect(guide).toHaveAttribute('href', '/guides/connect-bitbucket')
  await expect(form).toContainText(words('tokenHint'))
  await field(page, 'address').fill(own.address)
  await expect(guide).toHaveAttribute('href', '/guides/connect-bitbucket-server')
  await expect(form).toContainText(words('tokenHintServer'))
  await expect(form).not.toContainText(words('tokenHint'))

  const refusedAt = async (name: 'address' | 'token', key: string, change: { address?: string; token?: string }) => {
    for (const [at, value] of Object.entries(change)) await field(page, at as 'address' | 'token').fill(value)
    await save(page).click()
    await expect(field(page, name)).toBeFocused()
    await expect(field(page, name)).toHaveAttribute('aria-invalid', 'true')
    await expect(problemOf(page, name)).toContainText(words(`problem.${key}`))
  }
  await refusedAt('token', 'tokenRefused', { token: 'made-up-unknown-token' })
  await refusedAt('address', 'notBitbucket', { address: `https://bitbucket.contoso.test/projects/${own.project}`, token })
  await refusedAt('address', 'projectUnknown', { address: `${own.address}X` })
  await refusedAt('address', 'repositoryUnknown', { address: `${own.address}/repos/not-there` })
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-server-connect.png') })

  // as the browser shows it on the project's page
  await field(page, 'address').fill(`${own.address}/repos?visibility=private`)
  await save(page).click()
  await expect(form).toHaveCount(0)
  await expect(saved(page)).toHaveText(words('connected_other', { account: own.project, number: 2 }))
  const mine = installation(page, own.project)
  await expect(mine).toContainText(en('web.settings.git.type.bitbucketProject'))
  await expect(mine).toContainText('bitbucket.contoso.test')
  await expect(mine).toContainText(en('web.settings.git.credential.canPush'))
  await expect(repositoriesOf(page, own.project)).toHaveCount(2)
  await expect(repositoriesOf(page, own.project).getByText(`${own.project}/order.service`)).toBeVisible()
  expect(await states(page, own.project)).toEqual(['clone works', 'push works', 'code works', 'pushes later', 'follow later', 'export works', 'drift webhook'])
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-server-connected.png'), fullPage: true })

  const hooks = dialog(page, 'host-hooks')
  await mine.getByRole('button', { name: words('hooks.title', { name: own.project }) }).click()
  await expect(hooks).toContainText(words('hooks.whoServer'))
  await hooks.locator('[data-hooks-make]').click()
  await expect(hooks.locator('[data-hooks-made]')).toBeFocused()
  await expect(hooks.getByRole('listitem')).toHaveText(['stepOpenServer', 'stepFields', 'stepEventsServer', 'stepSaveServer'].map(step => words(`hooks.${step}`)))
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-server-webhook.png') })
  const told = (name: string) => hooks.locator(`[data-told="${name}"] dd`).first().innerText()
  const [url, secret] = [await told('url'), await told('secret')]
  const send = async (key: string) => {
    const body = JSON.stringify({ eventKey: 'repo:refs_changed', date: '2026-12-23T10:00:00+0000', repository: { id: 999_999, slug: 'web', project: { key: own.project } }, changes: [{ ref: { id: 'refs/heads/main', displayId: 'main', type: 'BRANCH' }, refId: 'refs/heads/main', fromHash: '1'.repeat(40), toHash: '2'.repeat(40), type: 'UPDATE' }] })
    const headers = { 'content-type': 'application/json; charset=utf-8', 'x-event-key': 'repo:refs_changed', 'x-request-id': randomUUID(), 'x-hub-signature': `sha256=${createHmac('sha256', key).update(body).digest('hex')}` }
    return (await fetch(`${stack.api}${new URL(url).pathname}`, { method: 'POST', headers, body })).status
  }
  expect(await send(secret)).toBe(202)
  expect(await send(`${secret}x`)).toBe(401)
  await hooks.locator('[data-hooks-done]').click()
  expect(await states(page, own.project)).toEqual(['clone works', 'push works', 'code works', 'pushes works', 'follow works', 'export works', 'drift works'])

  // the same project once more is said before it is sent, in whatever way its address is written
  await connectButton(page).click()
  await field(page, 'address').fill(own.address.replace('bitbucket.contoso', 'Bitbucket.Contoso').replace(own.project, own.project.toLowerCase()))
  await expect(page.locator('[data-host-again]')).toHaveText(words('again', { name: own.project }))
})

test('one repository of a Bitbucket Data Center server at 320 px: by its clone address, with a person’s token that only reads; the guide', async ({ page, org }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const own = await ownProject()
  const token = await own.token({ kind: 'person', target: '*', person: 'jose.müller', permission: 'read' })
  const name = `${own.project}/web`
  await openPage(page, org)
  await connectButton(page).click()
  await field(page, 'address').fill(`${SERVER}/scm/${own.project.toLowerCase()}/web.git`)
  await field(page, 'token').fill(token)
  await fits()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-server-connect-320.png') })
  await page.keyboard.press('Enter')
  await expect(saved(page)).toContainText(words('cannotPush'))
  const mine = installation(page, name)
  await expect(mine).toContainText(en('web.settings.git.type.bitbucketRepository'))
  await expect(mine).toContainText(en('web.settings.git.credential.readsOnly'))
  expect(await states(page, name)).toEqual(['clone works', 'push scope', 'code works', 'pushes later', 'follow later', 'export scope', 'drift both'])
  await expect(mine).toContainText(words('functions.needsServerWriteAndWebhook'))
  await expect(repositoriesOf(page, name)).toHaveText([name])
  await fits()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('bitbucket-server-connected-320.png'), fullPage: true })

  await page.goto('/guides/connect-bitbucket-server')
  await expect(page.getByRole('heading', { level: 1, name: 'Connect a Bitbucket Data Center server to Nexgile' })).toBeVisible()
  await fits()
  await expectNoSeriousViolations(page)
})

test('Editors and Viewers see the repositories and no controls; with the switch off nobody is offered it; another organisation’s member does not find it', async ({ page, org, addMember, signInAs }) => {
  const own = await ownWorkspace()
  const token = await own.token()
  await connectByApi(page, org, own, token)
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    await signInAs(page, email, gitPage(org))
    await expect(repositoriesOf(page, own.workspace)).toHaveCount(3)
    await expect(installation(page, own.workspace).getByRole('button')).toHaveCount(0)
    await expect(connectButton(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
  }
  await signInAs(page, 'owner@globex.test', gitPage(org))
  await expect(page.locator('[data-installation]')).toHaveCount(0)
  await expect(connectButton(page)).toHaveCount(0)

  // off: the connection stays and can be removed, and nothing that asks Bitbucket is offered
  await signInAs(page, 'owner@acme.test', gitPage(org))
  await expect(connectButton(page)).toBeVisible()
  await setFlag(FLAG, '--deny-org', org.slug)
  try {
    await expect(async () => {
      await openPage(page, org)
      await expect(repositoriesOf(page, own.workspace)).toHaveCount(3)
      await expect(connectButton(page)).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    const mine = installation(page, own.workspace)
    await expect(mine.locator('[data-replace-sign-in], [data-hooks]')).toHaveCount(0)
    await expect(mine.getByRole('button', { name: en('web.settings.git.removeOf', { account: own.workspace }) })).toBeVisible()
    await expect(connectByApi(page, org, own, token)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
  } finally {
    await setFlag(FLAG, '--remove-deny-org', org.slug)
  }
})
