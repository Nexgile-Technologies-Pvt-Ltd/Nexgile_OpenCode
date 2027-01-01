/**
 * The first day of somebody who starts with Cowork today (LST-6, docs/cloud/walks.md): from an empty browser to their first merged pull request and their first budget,
 * through the pages alone and in the order in which the guides tell it, once in English and once in German. Marco signs up with a code from an email and sets his
 * company up. He says what he wants in Cowork's box; the page asks for the code and the model as it needs them. A colleague comes in by an invitation. The first thread
 * is offered to him, opens a pull request, is reviewed by itself and repairs what the review found. Then the company's Slack, an app to look at, and what it all may cost.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_PICTURES=/tmp/walk bun run test:walk first-day      (in apps/web)
 *
 * In German every page on the way is read as well: nothing on it may be left in English.
 */
import { randomBytes } from 'node:crypto'
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { CHAT_FLAG } from '../support/chat-programs.ts'
import { expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from '../support/fixtures.ts'
import { GITHUB_ACCOUNTS, signedInAtGithub, unlinkGithub } from '../support/git-accounts.ts'
import { englishLeft, readsInTheirLanguage, said, setLanguages, waitsForItsWords } from '../support/languages.ts'
import { MADE_UP_CHATS } from '../support/made-up-chats.ts'
import { mailTo, waitForMail } from '../support/notifications.ts'
import { platformClient } from '../support/platform.ts'
import { commentAt } from '../support/previews.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy } from '../support/scripted.ts'
import { linkSlackAccount, slack } from '../support/slack.ts'
import { stack } from '../support/stack.ts'
import { deleteWorkspacesAs } from '../support/workspace.ts'
import { FINDING, PRICES, REPORTS, storyModel, taskOf, titleOf } from './story-model.ts'
import { Walk } from './walk.ts'

/** What the operator turned on for the company: the parts that this day goes through. */
const FLAGS = ['cloud.start_outside', CHAT_FLAG, 'cloud.auto_review', 'cloud.previews', 'cloud.person_budgets', 'cloud.pull_request_page', 'cloud.person_commits', 'cloud.handoff']
const LONG = 300_000
const PORT = 5173

/** Who the person is at the made-up GitHub: one of its people, as an account of a company is nobody who can sign in. */
const AT_GITHUB = 'acme-owner'

interface Somebody { page: Page; email: string; name: string }
const contexts: BrowserContext[] = []
test.use({ hasForItself: GITHUB_ACCOUNTS })
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

/** The person's model plays the coordinator too: it offers a thread for what they ask, once for each. */
function firstDayModel() {
  const story = storyModel()
  const offered = new Set<string>()
  return {
    ...story,
    respond(body: unknown): FakeTurn | undefined {
      const offer = askedBy(body) === 'coordinator' ? offeredToolName(body, /propose_threads$/) : undefined
      const cue = offer && /TASK (cue[0-9a-f]{8})/.exec(lastUserText(body))?.[1]
      if (!cue || lastMessageRole(body) !== 'user' || offered.has(cue)) return story.respond(body)
      offered.add(cue)
      return { toolCalls: [{ name: offer, arguments: { operation: 'post', threads: [{ key: cue, title: titleOf(cue), task: taskOf(cue) }] } }] }
    },
  }
}

/** The first answer of the made-up model. */
const ANSWER = 'It takes the voucher off in src/checkout/cart.ts.'
/** What people, agents, the repository and the Git host wrote. */
const WRITTEN = '[data-testid="chat-message"], [data-message-role], [data-chat-kind] [data-thread-title], [data-user-text]'
/** The same where it stands in a title, a list or a diff, and names that are the same everywhere: a key, a field at Slack, a channel there. */
const AS_WRITTEN = [ANSWER.slice(0, 27), 'TASK cue', REPORTS.task, '/** The price of a basket', 'with-northwind']
const NAMES = new Set(['Ctrl', 'Client ID'])

interface Day {
  marco: Somebody
  org: TestOrg
  code: 'en' | 'de'
  w: (key: string, values?: Record<string, string | number>) => string
  walk: Walk
  at: (path: string) => Promise<unknown>
  dialog: (name: string) => Locator
  look: (what: string, whose?: Page, except?: string) => Promise<void>
  browser: Browser
  fakeGithub: FakeGithubHelpers
  scriptedModel: StartScriptedModel
  tag: string
}

async function somebody(browser: Browser, code: 'en' | 'de', name: string, email: string): Promise<Somebody> {
  const context = await browser.newContext({ baseURL: stack.web, locale: code === 'de' ? 'de-DE' : 'en-GB', viewport: { width: 1440, height: 900 } })
  contexts.push(context)
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  if (code === 'de') await readsInTheirLanguage(page)
  return { page, email, name }
}

const codeIn = ({ Text }: { Text: string }): string => /\b(\d{4}[ -]?\d{4}|\d{6,8})\b/.exec(Text)![1]!

/** From the address in the field of the sign-in to the first page after it: the code is in their mail. */
async function signsUp({ page, email }: Somebody, from = '/'): Promise<void> {
  if (from) await page.goto(from)
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=email]').press('Enter')
  const field = page.locator('[data-sign-in-code] input')
  await expect(field).toBeVisible()
  await field.fill(codeIn(await waitForMail(email, /code/i)))
  await page.locator('[data-sign-in-code] button[type="submit"]').click()
  await expect(page.getByRole('checkbox')).toBeVisible()
}

/** Nobody of this day is known to the stack's own sign-in: who made the company signs in with a new code and deletes it. */
async function deletes(browser: Browser, { email }: Somebody, org: TestOrg): Promise<void> {
  const context = await browser.newContext({ baseURL: stack.web })
  try {
    const page = await context.newPage()
    const codes = async () => (await mailTo(email)).filter(({ Subject }) => /code/i.test(Subject)).length
    const before = await codes()
    await page.goto('/')
    await page.locator('input[type=email]').fill(email)
    await page.locator('input[type=email]').press('Enter')
    await expect.poll(codes).toBeGreaterThan(before)
    await page.locator('[data-sign-in-code] input').fill(codeIn(await waitForMail(email, /code/i)))
    await page.locator('[data-sign-in-code] button[type="submit"]').click()
    await expect(page.locator('[data-home]')).toBeVisible()
    const client = platformClient(page.request)
    await deleteWorkspacesAs(client, org.id)
    await client.call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: org.slug } })
  } finally {
    await context.close()
  }
}

async function day({ marco, org, w, walk, at, dialog, look, browser, fakeGithub, scriptedModel, tag, code }: Day): Promise<void> {
  const { page } = marco
  const account = `northwind-${tag}`
  const repo = `${account}/shop-demo`
  const story = firstDayModel()
  const model = await scriptedModel(story.respond, { reply: ANSWER })

  // Cowork's box: what he wants, where the code is, and who answers
  const chat = page.locator('[data-direct-chat]')
  const words = chat.getByRole('textbox')
  const whichCode = () => chat.getByRole('button', { name: new RegExp(`^${w('cloud.cowork.repository')}`) })
  const choice = page.locator(`[data-code-choice="${repo}"]`).getByRole('radio')
  await walk.step({ what: 'Connect the code, from the box in which the wish stands', task: 'first-run' }, async () => {
    await page.locator('[data-product-link="agents"]').click()
    await words.fill('Where does the shop take a voucher off?')
    await look('Cowork on the first day')
    await whichCode().click()
    await page.locator('[data-code-picker]').getByRole('link', { name: w('cloud.start.code.connect') }).click()
    await page.getByRole('button', { name: w('cloud.github.connect') }).click()
    await expect(page).toHaveURL(url => url.origin === new URL(stack.fakeGithub).origin)
    await page.getByRole('textbox', { name: 'Account', exact: true }).fill(account)
    await page.getByRole('checkbox', { name: /shop-demo/ }).check()
    await page.getByRole('button', { name: /install/i }).click()
    const installed = page.locator('[data-git-installed]')
    await expect(installed).toBeVisible()
    await look('The code is connected')
    await installed.getByRole('button', { name: w('specs.start.wayBack') }).click()
    await expect(words).toHaveText('Where does the shop take a voucher off?')
    await whichCode().click()
    await choice.check()
    await chat.getByRole('button', { name: w('common.done'), exact: true }).click()
  })
  await walk.step({ what: 'Connect the model, where the box says that there is none', task: 'first-run' }, async () => {
    await page.locator('[data-no-model]').getByRole('button', { name: w('cloud.start.noModel.connect'), exact: true }).click()
    const form = dialog('add-ai-connection')
    const field = (name: string) => form.locator(`[data-ai-field="${name}"]`)
    await field('preset').selectOption('custom')
    await field('name').fill('Northwind')
    await field('baseUrl').fill(model.baseUrl)
    await field('models').fill(model.model)
    await field('apiKey').fill('e2e-fake-model-key')
    const price = (name: string) => form.locator(`[data-ai-model-field="${name}"]`).first()
    await price('inputPrice').fill(String(PRICES.inputPrice))
    await price('outputPrice').fill(String(PRICES.outputPrice))
    await look('A model for the company')
    await form.locator('[data-ai-connection-save]').click()
    await expect(form).toHaveCount(0, { timeout: 30_000 })
  })
  const workspaceId = await walk.step({ what: 'The first answer, from a workspace that is made for it', task: 'first-run', goalSeconds: 180 }, async () => {
    await chat.locator('button[type=submit]').click()
    await chat.getByRole('link', { name: w('cloud.cowork.direct.openTask') }).click({ timeout: 180_000 })
    await expect(page.getByText(ANSWER).filter({ visible: true }).first()).toBeVisible({ timeout: 180_000 })
    return /\/agents\/w\/([0-9a-f-]{36})/.exec(new URL(page.url()).pathname)![1]!
  })
  await look('The first answer')

  // The people
  const mia = await somebody(browser, code, 'Mia Moss', `mia@northwind-${tag}.test`)
  await walk.step({ what: 'Invite a colleague, who signs up and comes in', task: 'first-run' }, async () => {
    await at('/settings/members')
    await page.getByRole('button', { name: w('web.settings.members.invite'), exact: true }).click()
    await page.locator('[data-invite-people]').getByLabel(w('web.settings.invite.addresses'), { exact: true }).fill(mia.email)
    await look('Invite people')
    await page.locator('[data-invite-send]').click()
    await expect(page.locator(`[data-invited="${mia.email}"]`)).toHaveAttribute('data-emailed', 'true')
    const link = /https?:\/\/\S+\/invite#token=[\w-]+/.exec((await waitForMail(mia.email, /Northwind/)).Text)![0]
    await mia.page.goto(link)
    const signIn = mia.page.getByRole('button', { name: w('web.invite.signIn') })
    await expect(signIn).toBeVisible()
    await look('The invitation', mia.page)
    await signIn.click()
    await signsUp(mia, '')
    await mia.page.getByRole('checkbox').check()
    await mia.page.getByRole('button', { name: w('web.legal.accept.submit') }).click()
    await mia.page.getByLabel(w('web.welcome.name.label')).fill(mia.name)
    await mia.page.getByRole('button', { name: w('web.invite.accept') }).click()
    await expect(mia.page).toHaveURL(url => url.pathname === `/o/${org.slug}/home`)
    await look('Home of the colleague', mia.page)
  })

  // The first thread, with the review that the company turned on for its repository
  await walk.step({ what: 'Turn the automatic review on for the repository', task: 'PRQ-1' }, async () => {
    await at('/settings/git')
    await page.locator('[data-review-page]').first().click()
    const row = page.locator('[data-settings-table="review-repositories"] tbody tr').filter({ has: page.locator(`[title="${repo}"]`) })
    await row.locator('[data-review-change]').click()
    await expect(row.getByRole('switch')).toBeChecked()
    await look('The automatic review')
  })
  const cue = `cue${randomBytes(4).toString('hex')}`
  story.begin(cue)
  const number = await walk.step({ what: 'The first thread, offered and started with one press, opens a pull request', task: 'THR' }, async () => {
    await at(`/agents/w/${workspaceId}`)
    await page.locator('[data-testid="project-chat-input"]').or(page.getByRole('button', { name: 'shop-demo', exact: true })).first().click({ timeout: 120_000 })
    const input = page.getByTestId('project-chat-input')
    await input.fill(taskOf(cue))
    await input.press('Enter')
    const offer = page.getByTestId('suggested-threads-card')
    await expect(offer).toBeVisible({ timeout: 120_000 })
    await look('A thread is offered')
    await offer.getByRole('button', { name: w('threads.cards.suggested.start', { title: titleOf(cue) }) }).click()
    // It waits, and the page says for what: threads work on their own, so the owner says once that the repository may bring its own commands
    const notice = page.getByText(w('threads.folder.untrustedBody', { folder: 'shop-demo' }))
    await expect(notice).toBeVisible()
    await look('The thread waits until the repository is trusted')
    await page.getByRole('button', { name: w('chat.folderTrust.action') }).click()
    await expect(notice).toHaveCount(0)
    await expect.poll(async () => (await fakeGithub.pullRequests(repo)).filter(({ title }) => title === titleOf(cue)).length, { timeout: LONG }).toBe(1)
    return (await fakeGithub.pullRequests(repo)).find(({ title }) => title === titleOf(cue))!.number
  })
  await look('The thread in the chat of the project')
  await walk.step({ what: 'The first review finds one thing, and the thread repairs it', task: 'PRQ-1' }, async () => {
    await expect.poll(async () => (await fakeGithub.reviewComments(repo, number)).filter(({ body }) => body.includes(FINDING)).length, { timeout: LONG }).toBe(1)
    await expect.poll(() => story.heard.includes(`${cue} finding`), { timeout: LONG }).toBe(true)
    await expect.poll(() => story.reviews.includes(`${cue} again`), { timeout: LONG }).toBe(true)
  })
  await walk.step({ what: 'Link the own GitHub account, read the pull request and merge it', task: 'PRQ-7' }, async () => {
    await fakeGithub.setCollaboratorRole(repo, AT_GITHUB, 'admin')
    await signedInAtGithub(page, AT_GITHUB)
    await at('/agents/pull-requests')
    const inTheList = page.locator(`a[href$="/${number}"]`).filter({ visible: true }).first()
    await expect(inTheList).toBeVisible()
    await look('The pull requests of the company')
    await inTheList.click()
    await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible()
    await look('The first pull request', page, ', [data-pull-request-text], [data-one-pull-request] pre')
    // Nobody works at the Git host in their own name until the company says so: the page leads there
    await page.getByRole('link', { name: w('web.pullRequests.decide.account.settings') }).click()
    await page.locator('[data-choice="commit-names:person"]').click()
    await expect(page.locator('[data-commit-names]')).toHaveAttribute('data-commit-names', 'person')
    await look('In whose name agents commit')
    await page.goto('/account/git-accounts')
    const mine = page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)
    await mine.locator('[data-commit-link]').click()
    await expect(mine).toHaveAttribute('data-state', 'works', { timeout: 30_000 })
    await look('The own account at the Git host')
    await at('/agents/pull-requests')
    await inTheList.click()
    await page.locator('[data-merge]').click()
    await page.locator('[data-merge-now]').click()
    await expect(page.locator('[data-not-open]')).toHaveText(w('web.pullRequests.merge.done'), { timeout: 60_000 })
  })

  // Slack
  const channel = `shop-${tag}`
  await walk.step({ what: 'Connect Slack, and a message there ends in a pull request', task: 'EVR-1' }, async () => {
    await slack.reset()
    await at('/settings/chat-programs')
    await page.locator('[data-chat-connect]').click()
    const form = page.getByRole('dialog')
    const [made] = await Promise.all([page.context().waitForEvent('page'), form.locator('[data-chat-make]').click()])
    await made.getByRole('button', { name: 'Create' }).click()
    for (const [field, label] of [['clientId', 'Client ID'], ['clientSecret', 'Client Secret'], ['signingSecret', 'Signing Secret']] as const) await form.locator(`[data-chat-field="${field}"]`).fill(await made.getByLabel(label).inputValue())
    await made.close()
    await look('Connect Slack')
    await form.locator('[data-chat-connect-now]').click()
    await page.waitForURL(url => url.href.startsWith(MADE_UP_CHATS))
    await page.getByText('Adam Admin').click()
    await expect(page.locator('[data-chat-program]')).toHaveAttribute('data-state', 'works')
    await slack.does('channel', { name: channel, people: ['olivia'] })
    await slack.does('invite', { person: 'olivia', channel })
    await at('/settings/chat-programs')
    const room = page.getByRole('row').filter({ hasText: channel })
    await room.locator('[data-chat-change]').click()
    await form.locator('select').first().selectOption({ label: repo })
    await form.locator('[data-chat-save]').click()
    await expect(room).toContainText(repo)
    await look('A channel with its repository')

    const second = `cue${randomBytes(4).toString('hex')}`
    story.begin(second)
    const { ts } = await slack.does('say', { person: 'olivia', channel, text: `${titleOf(second)}\n${taskOf(second)}` })
    await expect.poll(async () => (await slack.under(channel, ts)).length, { timeout: 60_000 }).toBeGreaterThan(0)
    await linkSlackAccount(page, 'olivia', (await slack.under(channel, ts))[0]!.user, () => look('The number that links the own account'))
    await slack.waitFor(channel, ts, REPORTS.task, LONG)
    expect((await fakeGithub.pullRequests(repo)).filter(({ title }) => title === titleOf(second))).toHaveLength(1)
  })

  // An app to look at
  await walk.step({ what: 'Show a running app to the colleague, who writes a comment at a button', task: 'SHW-1' }, async () => {
    await at(`/agents/w/${workspaceId}?route=allSessions`)
    await page.getByRole('button', { name: new RegExp(`^${w('sidebar.new')}`) }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: w('terminal.togglePane'), exact: true }).click()
    await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
    await page.locator('[data-terminal-view]').first().click()
    await page.keyboard.type(`mkdir -p site && echo '<!doctype html><h1>Basket</h1><button>Pay now</button>' > site/index.html && (python3 -m http.server ${PORT} -d site >/dev/null 2>&1 &) ; sleep 1; curl -s localhost:${PORT} | wc -l\n`)
    await page.getByRole('button', { name: w('browser.togglePane'), exact: true }).click()
    await expect(page.locator('[data-browser-live-view]')).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
    await page.getByRole('button', { name: w('browser.sessions.takeOver'), exact: true }).click()
    const address = page.getByRole('textbox', { name: w('browser.urlPlaceholder'), exact: true })
    await address.fill(`http://localhost:${PORT}`)
    await address.press('Enter')
    await page.locator('[data-share]').filter({ visible: true }).first().click()
    const card = page.locator('[data-share-card]')
    await card.locator('[data-share-with="org"]').check()
    await look('Share a running app')
    await card.locator('[data-share-now]').click()
    await expect(card).toHaveAttribute('data-share-card', 'shared', { timeout: 30_000 })
    await mia.page.goto(await card.locator('[data-share-link]').inputValue())
    const open = mia.page.getByRole('button', { name: w('web.preview.first.open') })
    await expect(open).toBeVisible()
    await look('The first look at a preview', mia.page)
    await open.click()
    const pay = mia.page.getByRole('button', { name: 'Pay now' })
    const frame = await commentAt(mia.page, pay, 'Order and pay', code)
    await look('A comment at a button', mia.page)
    await frame.locator('#send').click()
    await page.keyboard.press('Escape')
    await expect(page.getByText('Order and pay').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  })

  // What it may cost
  await walk.step({ what: 'A budget for each person, with what is used of it', task: 'CTL-1' }, async () => {
    await at('/settings/usage')
    await page.locator('[data-budget-add]').click()
    const form = dialog('budget')
    await form.locator('[data-budget-scope-field]').selectOption('each_person')
    await form.locator('[data-budget-amount-field]').fill('25')
    await form.locator('[data-budget-period-field]').selectOption('day')
    await look('A budget')
    await form.locator('[data-budget-save]').click()
    await expect(form).toHaveCount(0)
    await expect(page.locator('tr[data-budget]')).toHaveCount(1)
    await look('What everything costs')
  })
  await walk.step({ what: 'All of the day in one list', task: 'EVR-1' }, async () => {
    await at('/agents/work')
    await expect(page.locator('[data-testid="all-work-row"]').filter({ hasText: titleOf(cue) })).toBeVisible()
    await look('All work')
  })
  expect(await platformClient(page.request).call('budgets.list', { params: { orgId: org.id } })).toMatchObject({ budgets: [{ amountUsd: 25 }] })
}

for (const code of ['en', 'de'] as const) test(`the first day, in ${code === 'de' ? 'German' : 'English'}`, async ({ browser, fakeGithub, scriptedModel, requestGuard, consoleGuard }) => {
  test.setTimeout(40 * 60_000)
  requestGuard.allow(MADE_UP_CHATS)
  // the session's first look at somebody who has no account yet, and the made-up GitHub has no picture of its own for a tab
  consoleGuard.allow(/status of 40[134]/)
  const tag = randomBytes(4).toString('hex')
  const w = (key: string, values?: Record<string, string | number>) => said(code, key, values)
  const walk = new Walk(code === 'de' ? 'The first day, in German' : 'The first day')
  walk.begin()
  const english: string[] = []
  const waiting = new Set<string>()
  const marco = await somebody(browser, code, 'Marco Ruiz', `marco@northwind-${tag}.test`)
  const { page } = marco
  const slug = `northwind-${tag}`
  const at = (path: string) => page.goto(`/o/${slug}${path}`)
  const dialog = (name: string) => page.locator(`dialog[data-settings-dialog="${name}"], [data-settings-dialog="${name}"]`).first()
  /** The page as it is now: kept as a picture, and read for what is left in English. */
  const look = async (what: string, whose = page, except = '') => {
    await expect(whose.getByText(w('web.shell.loading'), { exact: true }).filter({ visible: true })).toHaveCount(0)
    await walk.picture(what, whose)
    if (code === 'en') return
    const left = await englishLeft(whose, code, WRITTEN + except)
    english.push(...left.filter(text => !NAMES.has(text) && !AS_WRITTEN.some(own => text.includes(own))).map(text => `${what}: ${text}`))
    for (const text of await waitsForItsWords(whose, code, WRITTEN + except)) waiting.add(text)
  }
  let org: TestOrg | undefined
  try {
    org = await walk.step({ what: 'Sign up with a code from an email, and set the company up', task: 'first-run' }, async () => {
      await signsUp(marco)
      await look('The first page after the first sign-in')
      await page.locator('#first-run-company').fill(`Northwind ${tag}`)
      await page.locator('#first-run-name').fill(marco.name)
      await page.getByRole('checkbox').check()
      await page.locator('[data-first-run] button[type="submit"]').click()
      await expect(page).toHaveURL(url => url.pathname === `/o/${slug}/home`, { timeout: 30_000 })
      await expect(page.locator('[data-home]')).toBeVisible()
      const { user, memberships: [membership] } = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string }; memberships: Array<{ orgId: string }> }
      const made: TestOrg = { id: membership!.orgId, slug, name: `Northwind ${tag}`, owner: { email: marco.email, userId: user.id } }
      return made
    })
    for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', slug)
    await setLanguages(page.request, org, true)
    await page.reload()
    await expect(page.locator('[data-home]')).toBeVisible()
    await look('Home on the first day')
    await day({ marco, org, code, w, walk, at, dialog, look, browser, fakeGithub, scriptedModel, tag })
    if (code !== 'en') walk.fact('Texts on the way that nobody has translated yet', waiting.size === 0 ? 'none' : `${waiting.size}: ${[...waiting].join(' · ')}`)
    expect([...new Set(english)], 'left in English').toEqual([])
    await deletes(browser, marco, org)
    org = undefined
  } finally {
    await unlinkGithub(page).catch(() => {})
    for (const context of contexts.splice(0)) await context.close()
    if (org) await deletes(browser, marco, org).catch((error: unknown) => console.warn(`[walk] ${org!.slug} was not deleted:`, error))
    console.log(`[walk] its page: ${walk.write(`first-day-${code}`)}`)
  }
})
