/**
 * RPO-4 (#973): Bitbucket on the Git settings page, on the local stack and its made-up Bitbucket Cloud
 * (`infra/dev/fake-bitbucket.ts`), in Chromium, Firefox and WebKit:
 *
 * - An Admin opens the guide, and connects a workspace. Each thing that is wrong (a server of their own, a refused token, one
 *   that may not read, one for a single repository, a workspace that is not there) is named under the field it is about,
 *   until the repositories are there. The token is nowhere afterwards: not in the page, its storage, a request address or an
 *   answer.
 * - By keyboard alone at 320 px: connect one repository with a token that may only read, see it renamed after Refresh list,
 *   and remove it; the page of its tokens is linked.
 * - Replace sign-in: a wrong token changes nothing; the new one may write, and ends soon.
 * - Editors and Viewers see the repositories and no controls; with the switch off nobody is offered it; another
 *   organisation's member does not find it.
 * axe on the page, the dialogs and the guide.
 *
 * Each test makes its own workspace and tokens on the shared fake.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const FLAG = 'cloud.bitbucket'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.bitbucket.${key}`, values)
const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const installation = (page: Page, name: string) => page.locator(`[data-installation="${name}"]`)
const connectButton = (page: Page) => page.locator('[data-host-connect="bitbucket"]')
const dialog = (page: Page, name: 'bitbucket-connect' | 'bitbucket-credential' | 'remove-installation') => page.locator(`dialog[data-settings-dialog="${name}"]`)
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

async function order<T = Record<string, unknown>>(command: 'repository' | 'token', body: Record<string, unknown>): Promise<T> {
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

/** The switch is off until the last part of the story (docs/runbooks): each test turns it on for its organisation. */
const turnOn = (org: TestOrg) => setFlag(FLAG, '--allow-org', org.slug)
const connectByApi = (page: Page, org: TestOrg, own: Own, token: string, expiresAt: string | null = null) =>
  platformClient(page.request).call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'bitbucket', baseUrl: own.address, label: own.workspace, token, expiresAt } }, { idempotencyKey: randomUUID() })

async function openPage(page: Page, org: TestOrg): Promise<void> {
  await page.goto(gitPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.git.title') })).toBeVisible()
}
/** Opens the page until the switch has reached the service. */
async function openOffered(page: Page, org: TestOrg): Promise<void> {
  await expect(async () => {
    await openPage(page, org)
    await expect(connectButton(page)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

test('an Admin connects a workspace; each thing that is wrong is named under its field, and the token is nowhere afterwards', async ({ page, org, addMember, signInAs, consoleGuard, browser }) => {
  // the first tries are refused on purpose
  consoleGuard.allow(/status of 400/)
  await turnOn(org)
  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', `/o/${org.slug}/settings/general`)
  const own = await ownWorkspace()
  const token = await own.token()
  const traffic: Array<{ what: string; text: string }> = []
  page.on('request', request => traffic.push({ what: `${request.method()} ${new URL(request.url()).pathname}`, text: `${request.url()} ${request.postData() ?? ''}` }))
  page.on('response', async (response) => {
    if (response.url().startsWith(stack.web)) traffic.push({ what: `answer ${response.status()}`, text: await response.text().catch(() => '') })
  })

  await openOffered(page, org)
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

  // found here: an address elsewhere, and a day that has passed
  await field(page, 'address').fill('https://git.example.com/projects/SHOP')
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
  expect(await states(page, own.workspace)).toEqual(['code works', 'export works'])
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
    await turnOn(org)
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

    await openOffered(page, org)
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
    expect(await states(page, name)).toEqual(['code works', 'export scope'])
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
  await turnOn(org)
  const own = await ownWorkspace()
  const reads = await own.token({ scopes: ['repository'] })
  await expect(async () => void (await connectByApi(page, org, own, reads))).toPass({ timeout: 30_000 })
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
  // what the server says of the address stands under the token, the only thing to change here
  await field(page, 'token').fill(await own.token({ target: `other-${own.workspace}` }))
  await save(page).click()
  await expect(problemOf(page, 'token')).toContainText(words('problem.workspaceUnknown'))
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
})

test('Editors and Viewers see the repositories and no controls; with the switch off nobody is offered it; another organisation’s member does not find it', async ({ page, org, addMember, signInAs }) => {
  const own = await ownWorkspace()
  // off, as it is for everybody now: the page is as before, and the service refuses
  await openPage(page, org)
  await expect(page.getByRole('button', { name: en('cloud.github.install') })).toBeVisible()
  await expect(connectButton(page)).toHaveCount(0)
  const token = await own.token()
  await expect(connectByApi(page, org, own, token)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })

  await turnOn(org)
  await expect(async () => void (await connectByApi(page, org, own, token))).toPass({ timeout: 30_000 })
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
})
