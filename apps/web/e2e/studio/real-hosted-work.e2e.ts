/**
 * Real work in a Runtime that Nexgile hosts (RDY-6, docs/agents/hosted-runtime.md), on the local stack, where one is a real Runtime as a program of this machine behind a gateway of its own: a signed release
 * is installed, a run calls a business system once somebody allowed its address, a person approves, the size changes while a run waits, and the customer takes another sign-in service. The finance system, both services and
 * the people are made up; nothing else is.
 */
import type { Browser, Page } from '@playwright/test'
import { refundByHand, REFUND_BY_HAND } from '../../../../packages/agent-runtime/src/releases/testing/refund-by-hand.ts'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { StudioHosted } from '@nexgile/platform-client'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { holds, steady } from '../support/waits.ts'
import { makeProject } from './support/projects.ts'
import { ADMIN, as, EDITOR, makeKey, signRelease } from './support/releases.ts'
import { leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'
import { theirSignIn } from './support/their-sign-in.ts'

const MADE_MS = 90_000
/** The port of STUDIO_HOSTED_HERE_REACHES for business systems, and their name in the gateway of a Runtime of this computer. */
const BUSINESS_PORT = 4151
const BUSINESS = `business.test:${BUSINESS_PORT}`
const [ADA, BO] = ['ada@acme.test', 'bo@acme.test']
const RELEASE = `${REFUND_BY_HAND.name} 1.0.0`

/** Somebody of the customer in the Console of their Runtime. */
class AtConsole {
  constructor(readonly page: Page, private readonly address: string) {}
  static async signIn(browser: Browser, address: string, name: string): Promise<AtConsole> {
    const page = await (await browser.newContext()).newPage()
    await page.goto(`${address}/areas/finance`)
    await page.getByRole('link', { name: 'Sign in' }).click()
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible({ timeout: 30_000 })
    return new AtConsole(page, address)
  }
  /** From the page itself: outside a browser nobody knows the names below `localhost`. */
  async call(method: 'GET' | 'POST' | 'PUT', rest: string, body?: object): Promise<any> {
    const { status, text } = await this.page.evaluate(async ([method, url, body]) => {
      const response = await fetch(url, { method, ...(body && { headers: { 'content-type': 'application/json' }, body }) })
      return { status: response.status, text: await response.text() }
    }, [method, `/api/v1/areas/finance${rest}`, body ? JSON.stringify(body) : ''] as const)
    if (status >= 400) throw new Error(`${method} ${rest}: ${status} ${text}`)
    return JSON.parse(text)
  }
  /** A page of the Console takes nothing in its first moment: a second click of a double click on the page before could still come. */
  moment = () => steady(() => this.page.url(), 1_000)
  go = (rest: string) => this.page.goto(`${this.address}/areas/finance${rest}`)
}

test('a signed release, a system behind an address that is allowed, an approval, another machine while a run waits, and another sign-in service', async ({ page, org, addMember, browser }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.setTimeout(420_000)
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  let people = await theirSignIn({ users: [{ email: ADA, name: 'Ada' }, { email: BO, name: 'Bo' }] })
  const business = await startFakeBusiness({ port: BUSINESS_PORT })
  const customers: AtConsole[] = []
  try {
    await openStudio(page.request, org)
    await setGaps(page.request, org, 'hst', true)
    const hosted = async (): Promise<StudioHosted> => (await client.call('studio.hosted.get', { params })).hosted!
    const settled = (what: (now: StudioHosted) => boolean) => expect.poll(async () => what(await hosted()), { timeout: MADE_MS }).toBe(true)

    // Studio: a release that three people made. Meanwhile the Runtime is made
    const { text } = await (async () => {
      await client.call('studio.hosted.order', { params, body: { region: 'here', size: 'small', key: { kind: 'ours' }, area: { name: 'Finance', timeZone: 'Europe/Berlin' }, administrators: { groups: [], people: [ADA, BO] } } }, { idempotencyKey: crypto.randomUUID() })
      await client.call('studio.hosted.setSignIn', { params, body: { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null, groupsClaim: 'groups' } })
      return client.call('studio.hosted.settings', { params })
    })()
    await addMember(org, EDITOR, 'editor')
    await addMember(org, ADMIN, 'admin')
    await makeKey(page.request, org, 'Key of 2027')
    await as(EDITOR, async (editor) => {
      const project = await makeProject(editor, org, REFUND_BY_HAND.title, [...refundByHand()].map(([path, content]) => ({ path, content })))
      await as(ADMIN, (admin) => signRelease(org, project, { owner: editor, people: [page.request, admin] }))
    })

    // their own part of the settings: the finance system with its key, and who decides
    const mine = `${text}      finance-lead: { people: [${ADA}, ${BO}] }
      finance-head: { people: [${ADA}, ${BO}] }
    connections:
      ledgerly:
        kind: http
        settings: { url: "http://${BUSINESS}/ledgerly", tls: off, sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
`
    await settled(({ steps }) => steps.find(({ step }) => step === 'sign_in')!.doneAt !== null)
    await client.call('studio.hosted.setSettings', { params, body: { was: (await hosted()).edits, text: mine, secrets: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk } } })
    await settled(({ state, problem, refused, takesOver }) => {
      if (refused.length > 0) throw new Error(JSON.stringify(refused))
      return state === 'ready' && !takesOver && problem === null
    })

    const { address } = await hosted()
    const ada = await AtConsole.signIn(browser, address, 'Ada')
    const bo = await AtConsole.signIn(browser, address, 'Bo')
    customers.push(ada, bo)
    const main = ada.page.getByRole('main')
    // Ada installs the release and activates it, as in every Runtime
    const install = ada.page.getByRole('button', { name: `Install ${RELEASE} from Studio` })
    await expect(async () => {
      await ada.go('/releases')
      await expect(install).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 40_000 })
    await install.click()
    await ada.page.getByRole('region', { name: 'All that are installed' }).getByRole('link', { name: /1\.0\.0/ }).first().click()
    await main.getByRole('button', { name: 'Activate 1.0.0' }).click()
    await ada.page.getByRole('dialog').getByRole('textbox').first().fill('The first one.')
    await ada.page.getByRole('dialog').getByRole('button', { name: 'Activate now' }).click()
    await expect(ada.page.getByRole('dialog')).toHaveCount(0)
    await settled(({ steps }) => steps.every(({ doneAt }) => doneAt !== null))
    // the workflow gets the access to the finance system, and somebody who answers for it
    await ada.go('/access')
    await ada.page.getByRole('button', { name: `Give access to “${REFUND_BY_HAND.title}”`, exact: true }).click()
    const form = ada.page.getByRole('form', { name: `Who answers for “${REFUND_BY_HAND.title}”` })
    await form.getByLabel('Who answers for it?').selectOption({ label: `Bo (${BO})` })
    await ada.moment()
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form).toHaveCount(0)

    // the address of the finance system is not allowed yet, so nothing gets there, and the run tries again
    const refund = async (invoiceId: string, customerId: string, amount: string): Promise<string> => (await ada.call('POST', `/workflows/${REFUND_BY_HAND.name}/runs`, { input: { invoiceId, customerId, amount } })).runId
    const stateOf = async (id: string) => (await ada.call('GET', `/runs/${id}`)).state as string
    const books = async () => ((await (await fetch(`${business.url}/_dev/state`)).json()) as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string }> } }).ledgerly.refunds
    const asked = async () => ((await (await fetch(`${business.url}/_dev/calls`)).json()) as { calls: unknown[] }).calls.length
    const before = (await books()).length
    const small = await refund('inv-1001', 'cus-1001', '120.00')
    await expect.poll(() => stateOf(small)).toBe('running')
    await holds(async () => [await stateOf(small), await asked()], ['running', 0], 6_000, 'the run and the calls that the system got')
    // somebody allows it, and it goes on without a new start
    await page.goto(`${studioPaths.home(org.slug)}/runtimes/hosted`)
    await page.locator('[data-hosted-action="address"]').click()
    const dialog = page.locator('[data-settings-dialog="hosted-address"]')
    await dialog.getByLabel(en('studio.hosted.reach.address'), { exact: true }).fill(BUSINESS)
    await dialog.getByRole('button', { name: en('studio.hosted.reach.allow') }).click()
    await expect(page.locator(`[data-hosted-address="${BUSINESS}"]`)).toBeVisible()
    await expect.poll(() => stateOf(small), { timeout: 60_000 }).toBe('done')
    expect((await books()).slice(before).map(({ invoiceId, amount }) => [invoiceId, amount])).toEqual([['inv-1001', '120.00']])

    // a large one waits for a person, and meanwhile the Runtime gets another machine
    const large = await refund('inv-1012', 'cus-1004', '500.01')
    await expect.poll(() => stateOf(large), { timeout: 30_000 }).toBe('waiting')
    await page.locator('[data-hosted-action="size"]').click()
    await page.locator('[data-settings-dialog="hosted-size"]').getByRole('radio', { name: /Medium/ }).check()
    await page.locator('[data-settings-dialog="hosted-size"]').getByRole('button', { name: en('studio.hosted.size.change') }).click()
    await settled(({ size, state, takesOver }) => size === 'medium' && state === 'ready' && !takesOver)
    // nobody approves what they started
    await ada.go('/inbox')
    await expect(main.getByRole('listitem').filter({ hasText: 'Book the refund' })).toHaveCount(0)
    await bo.go('/inbox')
    await bo.page.getByRole('main').getByRole('listitem').filter({ hasText: 'Book' }).getByRole('link').first().click()
    const yes = bo.page.getByRole('main').getByRole('button', { name: /500[.,]01/ })
    await expect(yes).toBeVisible()
    await bo.page.screenshot({ path: test.info().outputPath('approval.png'), fullPage: true })
    await bo.moment()
    await yes.click()
    await expect.poll(() => stateOf(large), { timeout: 30_000 }).toBe('done')
    expect((await books()).slice(before).map(({ invoiceId, amount }) => [invoiceId, amount])).toEqual([['inv-1001', '120.00'], ['inv-1012', '500.01']])
    await ada.go(`/runs/${large}`)
    await expect(main).toContainText('Bo')
    await ada.page.screenshot({ path: test.info().outputPath('record.png'), fullPage: true })

    await page.reload()
    await expect(page.locator('[data-hosted-state="ready"]')).toBeVisible()
    // everything is done, so nothing says any more how far it is
    await expect(page.locator('[data-hosted-steps]')).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('works.png'), fullPage: true })

    // the customer takes another sign-in service, which gives everybody another number. Whether they are the same people only they know
    const meOf = (one: AtConsole) => one.page.evaluate(async () => { const { id, areas } = await (await fetch('/api/v1/me')).json() as { id: string; areas: Array<{ id: string; roles: string[] }> }; return { id, areas: areas.map(({ id, roles }) => [id, roles]) } })
    const was = await meOf(bo)
    await people.close()
    people = await theirSignIn({ users: [{ email: ADA, name: 'Ada', sub: 'next-1' }, { email: BO, name: 'Bo', sub: 'next-2' }] }, '/next')
    await page.locator('[data-hosted-action="changeSignIn"]').click()
    const signIn = page.locator('[data-settings-dialog="hosted-sign-in"]')
    const same = signIn.getByRole('radio', { name: en('studio.hosted.signIn.people.same') })
    await expect(same).toHaveCount(0)
    await signIn.getByLabel(en('studio.hosted.signIn.issuer'), { exact: true }).fill(people.issuer)
    await expect(same).not.toBeChecked()
    await signIn.getByRole('button', { name: en('common.save') }).click()
    await expect(signIn.getByRole('alert')).toHaveText(en('studio.hosted.signIn.peopleMissing'))
    await expect(same).toBeFocused()
    await same.check()
    await page.screenshot({ path: test.info().outputPath('another-sign-in.png') })
    await signIn.getByRole('button', { name: en('common.save') }).click()
    await expect(signIn).toHaveCount(0)
    await expect(page.locator('[data-hosted-formerly]')).toBeVisible()
    await settled(({ state, takesOver, steps }) => state === 'ready' && !takesOver && steps.every(({ doneAt }) => doneAt !== null))
    await expect.poll(() => bo.page.evaluate(async () => (await fetch('/api/v1/me')).status), { timeout: 60_000 }).toBe(401)
    const again = await AtConsole.signIn(browser, address, 'Bo')
    customers.push(again)
    expect(await meOf(again)).toEqual(was)
    await page.screenshot({ path: test.info().outputPath('another-sign-in-done.png'), fullPage: true })
  } catch (error) {
    // where each of them was
    await Promise.all(customers.map((one, at) => one.page.screenshot({ path: test.info().outputPath(`console-${at + 1}.png`), fullPage: true }).catch(() => {})))
    throw error
  } finally {
    await Promise.all(customers.map((one) => one.page.context().close()))
    const { hosted } = await client.call('studio.hosted.get', { params }).catch(() => ({ hosted: null }))
    if (hosted && hosted.state !== 'ended') await client.call('studio.hosted.end', { params, body: { hostedId: hosted.id } }).catch(() => {})
    await setGaps(page.request, org, 'hst', false)
    await leaveStudio(page, org)
    await Promise.all([people.close(), business.stop()])
  }
})
