/** What the people of the made-up company do in their installation: the steps of the walk (installation.walk.ts). Each one begins on any page, signed in. */
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { COMPANY, type CompanyName, addressOf, MODEL, PREVIEWS, SITE } from '../../../../../infra/single-customer/walk/names.ts'
import { MACHINE } from '../../../../../infra/single-customer/walk/network.ts'
import { TASK } from '../../../../../infra/single-customer/walk/model.ts'
import { m, machinesPage, row } from '../../support/machines-page.ts'
import { cardState, threadCard } from '../../support/scripted.ts'
import { en } from '../../support/session-checks.ts'

export const APP = `https://${SITE.app}`
/** What a browser of the company finds: the installation, the sign-in and the Git host. Every other name leads nowhere, as it would from behind its own firewall. */
const OPEN_TO_BROWSERS: readonly CompanyName[] = ['login', 'github']
const NAMES = [...[...Object.values(SITE), `*.${PREVIEWS}`].map((name) => `MAP ${name} ${MACHINE}`), ...OPEN_TO_BROWSERS.map((name) => `MAP ${COMPANY[name]} ${addressOf(COMPANY[name])}`), 'MAP * ~NOTFOUND']
export const BROWSER_ARGS = [`--host-resolver-rules=${NAMES.join(', ')}`, '--no-proxy-server']

/** A person at a computer of the company. `asked`: every host that their browser wanted something from. */
export async function personAt(browser: Browser, asked: Set<string>): Promise<{ context: BrowserContext; page: Page }> {
  // the certificate is of the company's own authority, which the company's computers know and this one does not
  const context = await browser.newContext({ baseURL: APP, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } })
  context.on('request', (request) => asked.add(new URL(request.url()).host))
  return { context, page: await context.newPage() }
}

/** At the company's own sign-in, which a page led to. `name`: as it stands there. */
export async function signInThere(page: Page, name: string): Promise<void> {
  await page.waitForURL((url) => url.host === COMPANY.login)
  await page.getByRole('button', { name: new RegExp(name) }).click()
  await page.waitForURL((url) => url.host === SITE.app)
}

/** On the page of the installation: a line to outside closes at once, and opens again. Whoever signed in more than five minutes ago does it again first, and comes back to the page. */
export async function closesAndOpens(page: Page, kind: string, name: string): Promise<void> {
  const line = page.locator(`[data-outgoing="${kind}"]`)
  const close = async () => {
    await line.getByRole('switch').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Switch off' }).click()
  }
  const isAskedAgain = () => new URL(page.url()).host === COMPANY.login
  await close()
  await expect.poll(async () => isAskedAgain() || (await line.and(page.locator('[data-state="off"]')).count()) === 1, { timeout: 30_000, message: 'it is closed, or the sign-in is asked for again' }).toBe(true)
  if (isAskedAgain()) {
    await signInThere(page, name)
    await page.locator('[data-installation-more]').click()
    await expect(line).toHaveAttribute('data-state', 'on')
    await close()
  }
  await expect(line).toHaveAttribute('data-state', 'off')
  await line.getByRole('switch').click()
  await expect(line).toHaveAttribute('data-state', 'on')
}

/** With a link for somebody new, all in one page: what the link says is kept in this tab alone. */
export async function comeIn(page: Page, link: string, name: string, accept: Parameters<typeof en>[0]): Promise<void> {
  await page.goto(link)
  await page.getByRole('button', { name: en('web.invite.signIn'), exact: true }).click()
  await page.getByRole('button', { name: en('web.oneOrg.continue'), exact: true }).click()
  await signInThere(page, name)
  await page.getByRole('checkbox', { name: en('web.legal.accept.checkbox') }).check()
  await page.getByRole('button', { name: en('web.legal.accept.submit'), exact: true }).click()
  await page.getByRole('button', { name: en(accept), exact: true }).click()
  await page.waitForURL((url) => url.pathname.startsWith('/o/'), { timeout: 30_000 })
}

/** The machine of the installation gets a key from the page; `type` types on that machine. */
export async function pairMachine(page: Page, slug: string, type: (...words: string[]) => string, start: () => void): Promise<void> {
  await page.goto(machinesPage({ slug } as never))
  await expect(page.getByRole('heading', { level: 1, name: m('heading') })).toBeVisible()
  await page.locator('[data-machine-pair]').click()
  const commands = page.locator('[data-pair-commands]')
  await expect(commands).toContainText(`--server ${APP}`)
  expect(type('pair', /NXM(?:-[0-9A-Z]{4}){4}/.exec(await commands.innerText())![0], '--no-service')).toContain('machine-1')
  start()
  await expect(page.locator('[data-pair-came]')).toContainText(m('pair.ready'), { timeout: 60_000 })
  await expect(row(page, 'machine-1')).toContainText(m('state.works'))
  await page.locator('[data-pair-close]').click()
}

/** The company's own GitHub, with these of its repositories. */
export async function connectGitHub(page: Page, slug: string, account: string, repositories: readonly string[]): Promise<void> {
  await page.goto(`/o/${slug}/settings/git`)
  await page.getByRole('button', { name: en('cloud.github.connect') }).first().click()
  await page.waitForURL((url) => url.host === COMPANY.github && url.pathname.endsWith('/installations/new'))
  await page.getByRole('textbox', { name: 'Account', exact: true }).fill(account)
  for (const name of repositories) await page.getByRole('checkbox', { name: new RegExp(name) }).check()
  // the made-up GitHub makes its repositories at the first time
  await page.getByRole('button', { name: /install/i }).click({ timeout: 90_000 })
  await expect(page.locator('[data-git-installed]')).toContainText(en('cloud.github.installed.title'))
}

/** The company's model, which its workspaces ask from their next start on. */
export async function connectModel(page: Page, slug: string): Promise<void> {
  await page.goto(`/o/${slug}/settings/ai#connect`)
  const form = page.locator('[data-settings-dialog="add-ai-connection"]')
  const field = (name: string) => form.locator(`[data-ai-field="${name}"]`)
  await field('preset').selectOption('custom')
  await field('name').fill('Our model')
  await field('baseUrl').fill(`https://${COMPANY.models}/v1`)
  await field('apiKey').fill('made-up-model-key')
  await field('models').fill(MODEL)
  await form.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(form).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText('Our model').first()).toBeVisible()
}

/** A workspace on the company's machine, with the repository trusted. Its first start brings the image of workspaces to life. */
export async function makeWorkspace(page: Page, slug: string, repo: string): Promise<string> {
  await page.goto(`/o/${slug}/agents/new`)
  await page.getByRole('checkbox', { name: repo }).check({ timeout: 20_000 })
  const place = page.getByLabel(en('cloud.newWorkspace.place.label'), { exact: true })
  if (await place.count()) await place.selectOption({ label: en('cloud.newWorkspace.place.ownMachines') })
  await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/agents/w/[0-9a-f-]{36}`))
  await expect(page.getByTestId('project-name-menu')).toBeVisible({ timeout: 240_000 })
  await page.getByRole('button', { name: 'Trust folder' }).click({ timeout: 30_000 })
  return page.url()
}

/** A thread repairs the test and its work becomes a pull request. `title`: TASK, with a number for the next one. */
export async function threadToPullRequest(page: Page, title = TASK): Promise<void> {
  const input = page.getByTestId('project-chat-input')
  await input.fill(title)
  // in the second in which the line moves to the next version a message is refused: the page says so, and the words are back in the box for another try
  await expect(async () => {
    if ((await input.inputValue()) === title) await input.press('Enter')
    await expect(page.locator('[data-chat-kind="user"]').filter({ hasText: title }).last()).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  const card = threadCard(page, title)
  // A workstream suggests its threads until a person says otherwise, and a person starts them
  await page.getByRole('button', { name: `Start “${title}”` }).last().click({ timeout: 90_000 })
  await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 180_000 })
  await card.locator('[data-pr-action="create_pr"]').click()
  await expect(prCard(page, title)).toHaveAttribute('data-pr-state', 'open', { timeout: 30_000 })
}

const prCard = (page: Page, title: string) => page.locator('[data-chat-kind="pr-card"]').filter({ hasText: title }).last()

/** A person merges the pull request of a thread, with the button of its card. */
export async function merge(page: Page, title = TASK): Promise<void> {
  const card = prCard(page, title)
  await card.locator('[data-pr-action="merge_it"]').click({ timeout: 60_000 })
  await expect(card).toHaveAttribute('data-pr-state', 'merged', { timeout: 120_000 })
}
