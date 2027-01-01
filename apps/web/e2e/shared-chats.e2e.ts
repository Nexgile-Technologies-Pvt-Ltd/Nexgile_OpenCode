/**
 * SHW-4: one chat shared with a colleague, to read or to write in, on the local stack (docs/cloud/share-a-chat.md). `cloud.shared_chats` is turned on for the
 * test's organisation only.
 *
 * In a workspace (these need runner containers, `NEXGILE_DEV_RUNNERS=provider`, and skip without them):
 * - The whole way: **Share** at the top of a chat, the look, two steps left out, Victor reads and sees each step within three seconds; Eddie writes and answers a
 *   question of the agent; the end closes the open page within five seconds; the other chat of the workspace is nowhere.
 * - A group of which somebody is taken out; the rule of the organisation; a refusal, a server that fails and a slow one, and the way on.
 * - The runner is killed while somebody writes: the message waits, then it is in the chat, once.
 *
 * With a made-up platform for the page or the list (no containers):
 * - The page of whoever reads: light and dark, 1440, 1280, 640, 390 and 360 pixels, axe; names of every kind; it sleeps, it works, it asks; the keyboard alone.
 * - It is over, the server fails, slow answers, a message that was not sent, a sign-in that ends; a chat of 1,000 entries.
 * - The list with nothing, one and many; and nothing at all with the switch off.
 */
import type { Browser, BrowserContext, Locator, Page, Route } from '@playwright/test'
import type { SharedChatEntries, SharedChatEntry, SharedChatList, SharedChatListed, SharedChatNow, SharedChatOpened, SharedChatWaiting } from '@nexgile/platform-client'
import { autoModeVerdict, lastUserText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { containerOf, killAndStart } from './support/killed-runner.ts'
import { gotoReady } from './support/load.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { makeGroup } from './support/roles.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { newChat } from './support/screen.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const w = (key: string, values?: Record<string, string | number>) => en(`cloud.sharedChat.${key}${values?.count === undefined ? '' : values.count === 1 ? '_one' : '_other'}`, values)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const sharedOn = (org: Pick<TestOrg, 'slug'>) => setFlag('cloud.shared_chats', '--allow-org', org.slug)
const listPath = (org: Pick<TestOrg, 'slug'>) => `/o/${org.slug}/agents/shared`
const readerPath = (org: Pick<TestOrg, 'slug'>, id: string) => `${listPath(org)}/${id}`
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])

const contexts: BrowserContext[] = []
async function visitor(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web, viewport: { width: 1280, height: 860 } })
  contexts.push(context)
  const page = await context.newPage()
  await signInAs(page, email)
  return page
}
test.afterEach(async () => { for (const context of contexts.splice(0)) await context.close() })

/** The page of whoever reads. */
const reader = (page: Page) => page.locator('[data-shared-chat]')
const now = (page: Page) => page.locator('[data-shared-now]')
const block = (page: Page, text: string | RegExp) => page.locator('[data-shared-block]').filter({ hasText: text })
const composer = (page: Page) => page.getByRole('textbox', { name: w('reader.message'), exact: true })

// ── in a workspace ──────────────────────────────────────────────────────

/** The panel beside the chat. */
const panel = (page: Page) => page.getByTestId('share-chat-pane')
const look = (page: Page) => panel(page).locator('[data-share-look]')
const row = (page: Page, id: string) => panel(page).locator(`[data-share-person="${id}"]`)
const said = (page: Page) => panel(page).locator('[data-share-said]')
const problem = (page: Page) => panel(page).locator('[data-share-problem]')

async function openShare(page: Page): Promise<void> {
  await page.getByTestId('share-chat').click()
  await expect(look(page)).toHaveAttribute('data-share-look', 'ready', { timeout: 30_000 })
}
async function choose(page: Page, words: string, id: string): Promise<void> {
  const field = panel(page).getByRole('combobox', { name: w('share.whom.label') })
  await field.fill(words)
  await expect(panel(page).locator(`[data-share-found="${id}"]`)).toBeVisible()
  await field.press('Enter')
}
async function share(page: Page, words: string, id: string, can: 'read' | 'write' = 'read'): Promise<void> {
  await choose(page, words, id)
  await panel(page).locator('[data-share-add] [data-share-can]').selectOption(can)
  await panel(page).locator('[data-share-give]').click()
  await expect(row(page, id)).toContainText(w(`can.${can}`))
}
/** Another chat, from the page of the project. */
async function anotherChat(page: Page, route: string): Promise<string> {
  await page.evaluate((to) => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: to }, bubbles: true })) }, route)
  // The list of chats is still open, as the first chat left it
  await expect(page.getByTestId('threads-panel-new-chat')).toBeVisible()
  return newChat(page)
}
const say = async (page: Page, text: string): Promise<void> => {
  const box = page.locator('[contenteditable="true"]').last()
  await box.click()
  await box.fill(text)
  await page.keyboard.press('Enter')
}

/** What the model does on a message with `DO-<name>`: one step for each call. */
type Step = { say?: string; tool?: RegExp; arguments?: Record<string, unknown> }
const DOES: Record<string, Step[]> = {
  tax: [
    { say: 'I look at how the tax is calculated today.', tool: /(^|_)bash$/i, arguments: { command: 'mkdir -p src && printf \'export const TAX = 0.19\\n\' > src/tax.ts && cat src/tax.ts' } },
    { tool: /(^|_)bash$/i, arguments: { command: 'printf \'name,email,phone\\nErika Mustermann,erika.mustermann@example.org,+49 30 901820\\nMax Muster,max.muster@example.org,+49 30 901821\\n\' > customers.csv; cat customers.csv' } },
    { say: 'The tax is **19 %** in one place, `src/tax.ts`.' },
  ],
  ask: [
    { say: 'I have a question first.', tool: /ask_questions$/i, arguments: { questions: [{ question: 'Which countries need the tax?', header: 'Countries', multiple: true, default: null, options: [{ label: 'Germany', description: '19 percent' }, { label: 'France', description: '20 percent' }, { label: 'Spain', description: '21 percent' }] }] } },
    { say: 'Thank you, I go on with that.' },
  ],
}
const respond = (body: unknown) => {
  const who = askedBy(body)
  if (who === 'reviewer') return { content: autoModeVerdict('allow') }
  if (who === 'coordinator') return { content: 'NO_REPLY' }
  if (!hasTools(body)) return undefined
  const text = lastUserText(body)
  const name = /DO-(\w+)/.exec(text)?.[1]
  const echo = /SAY ([\w ]+)\./.exec(text)?.[1]
  if (!name || !DOES[name]) return { content: echo ? `I heard: ${echo}.` : 'Done.' }
  const { messages } = body as { messages: Array<{ role: string; content: unknown }> }
  const from = messages.findLastIndex(m => m.role === 'user' && JSON.stringify(m.content).includes(`DO-${name}`))
  const step = DOES[name][messages.slice(from).filter(m => m.role === 'assistant').length] ?? { say: 'Done.' }
  return { content: step.say ?? '', ...(step.tool && { toolCalls: [{ name: offeredToolName(body, step.tool)!, arguments: step.arguments ?? {} }] }) }
}

test.describe('in a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ page, consoleGuard }) => {
    allowFakeGithubFavicon(consoleGuard)
    page.setDefaultTimeout(20_000)
    page.setDefaultNavigationTimeout(90_000)
  })
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('to read with two steps left out, live; to write, and to answer the agent; the end closes the page; no sign of the other chat', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(400_000)
    consoleGuard.allow(/status of 404/)
    await sharedOn(org)
    const victor = await addMember(org, 'viewer@acme.test', 'viewer')
    const eddie = await addMember(org, 'editor@acme.test', 'editor')
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(respond), guard: consoleGuard })
    await newChat(page)
    await say(page, 'SAY the salaries.')
    await expect(page.getByText('I heard: the salaries.')).toBeVisible({ timeout: 60_000 })
    const chatId = await anotherChat(page, route)
    await say(page, 'Why is the total wrong? DO-tax')
    await expect(page.getByText('in one place')).toBeVisible({ timeout: 60_000 })
    await openShare(page)

    // The look: what may hold personal data is left out until somebody lets it through
    const personal = look(page).locator('li').filter({ has: page.locator('[data-share-pill]') })
    await expect(personal).toContainText('customers.csv')
    await expect(personal.getByRole('switch')).not.toBeChecked()
    await look(page).locator('[data-share-each]').click()
    const each = look(page).locator('[data-share-items] [data-share-switch]')
    const total = await each.count()
    // Two more are left out by hand: the message and the first words of the agent
    await look(page).locator('[data-share-items]').getByRole('switch', { name: /Why is the total wrong/ }).click()
    await look(page).locator('[data-share-items]').getByRole('switch', { name: /I look at how the tax/ }).click()
    await expect(look(page).locator('[data-share-switch="all"]').locator('xpath=ancestor::label')).toContainText(w('share.look.some', { shown: total - 3, count: total }))
    await share(page, 'victor', victor)
    await expect(said(page)).toContainText('Victor Viewer')
    await expectNoSeriousViolations(page)
    await shot(page, 'panel')

    // Victor finds this one chat in the list, and opens it
    const his = await visitor(browser, 'viewer@acme.test')
    await gotoReady(his, listPath(org), () => expect(his.locator('[data-shared-chat-link]')).toHaveCount(1))
    await his.locator('[data-shared-chat-link]').click()
    await expect(block(his, 'in one place')).toBeVisible({ timeout: 30_000 })
    await expect(his.locator('[data-shared-can]')).toHaveAttribute('data-shared-can', 'read')
    await expect(composer(his)).toHaveCount(0)
    await expect(his.locator('[data-shared-left-out]').first()).toBeVisible()
    // The chat was called by the words of its first message, and that is left out
    await expect(his.getByRole('heading', { level: 1 })).toHaveText(w('untitled'))
    for (const hidden of ['Why is the total wrong', 'I look at how the tax', 'erika.mustermann', 'the salaries']) await expect(reader(his)).not.toContainText(hidden)
    await expect(page.locator('[data-share-reading]')).toContainText('Victor Viewer', { timeout: 20_000 })
    await shot(his, 'reader')

    // Each step is there within three seconds
    const delays: number[] = []
    for (const [n, word] of ['one', 'two', 'three', 'four', 'five'].entries()) {
      const from = his.evaluate((text) => new Promise<number>((resolve) => {
        const look = () => (document.body.textContent?.includes(text) ? resolve(Date.now()) : setTimeout(look, 20))
        look()
      }), `I heard: word ${word}.`)
      await say(page, `SAY word ${word}.`)
      const here = await page.waitForFunction((text) => (document.body.textContent?.includes(text) ? Date.now() : 0), `I heard: word ${word}.`, { polling: 20, timeout: 30_000 })
      delays.push((await from) - (await here.jsonValue()))
      expect(delays).toHaveLength(n + 1)
    }
    await test.info().attach('delay between the workspace and the reader', { body: delays.join(' ms, '), contentType: 'text/plain' })
    expect(Math.max(...delays)).toBeLessThan(3_000)

    // Eddie writes in the chat, in his own name, and answers the agent; Victor sees the question and cannot
    await share(page, 'eddie', eddie, 'write')
    const theirs = await visitor(browser, 'editor@acme.test')
    const { share: shared } = await asOwner(org, (client) => client.call('sharedChats.ofChat', { params: { orgId: org.id, workspaceId: workspace.id, chatId } }))
    await gotoReady(theirs, readerPath(org, shared!.id), () => expect(composer(theirs)).toBeVisible())
    await composer(theirs).fill('Please check the countries. DO-ask')
    await composer(theirs).press('Enter')
    await expect(composer(theirs)).toHaveValue('')
    const question = theirs.locator('[data-shared-ask="question"]')
    await expect(question).toContainText('Which countries need the tax?', { timeout: 60_000 })
    await expect(his.locator('[data-shared-ask="question"]')).toContainText(w('reader.ask.titleRead'))
    await expect(his.locator('[data-shared-ask="question"]').getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByText('Eddie Editor').first()).toBeVisible()
    await expectNoSeriousViolations(theirs)
    await shot(theirs, 'question')
    await question.getByRole('checkbox', { name: /France/ }).check()
    await question.getByRole('button', { name: w('reader.ask.send') }).click()
    await expect(block(theirs, 'Thank you, I go on with that.')).toBeVisible({ timeout: 60_000 })
    await expect(block(his, 'Thank you, I go on with that.')).toBeVisible()
    await expect(page.getByText('Thank you, I go on with that.')).toBeVisible()

    // The end, for one of them: his page closes, hers goes on
    const from = Date.now()
    await row(page, victor).locator('[data-share-end]').click()
    await expect(reader(his)).toHaveAttribute('data-shared-state', 'over')
    expect(Date.now() - from).toBeLessThan(5_000)
    await expect(his.getByText(w('problem.over'))).toBeVisible()
    await expect(block(theirs, 'in one place')).toBeVisible()
    await gotoReady(his, listPath(org), () => expect(his.getByText(w('list.emptyWithMe'))).toBeVisible())

    // Eddie reads only from now on: what he was writing is still his
    await composer(theirs).fill('Half a sentence')
    await row(page, eddie).locator('[data-share-change]').click()
    await row(page, eddie).locator('[data-share-can]').selectOption('read')
    await row(page, eddie).locator('[data-share-save]').click()
    await expect(row(page, eddie)).toContainText(w('can.read'))
    await expect(theirs.locator('[data-shared-unsent]')).toContainText('Half a sentence')
    await expect(composer(theirs)).toHaveCount(0)

    // Without the switch there is no button, no panel and no page
    // What the open panel asks in the moment before it hears of that is refused
    consoleGuard.allow(/status of 403/)
    await setFlag('cloud.shared_chats', '--deny-org', org.slug)
    await page.reload()
    await expect(page.getByText('in one place')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('share-chat')).toHaveCount(0)
    await expect(panel(page)).toHaveCount(0)
  })

  test('a group and whoever leaves it, the rule of the organisation, a refusal, a server that fails and a slow one', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(400_000)
    consoleGuard.allow(/status of (403|404|409|503)/)
    await sharedOn(org)
    const victor = await addMember(org, 'viewer@acme.test', 'viewer')
    const eddie = await addMember(org, 'editor@acme.test', 'editor')
    const support = await asOwner(org, (client) => makeGroup(client, org, 'Support', [victor, eddie]))
    await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(respond), guard: consoleGuard })
    await newChat(page)
    await say(page, 'SAY hello.')
    await expect(page.getByText('I heard: hello.')).toBeVisible({ timeout: 60_000 })

    // The look fails, and comes when it is asked for again
    const lookUrl = /\/shared-chats\/[^/]+\/look$/
    const down = (route: Route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } })
    await page.route(lookUrl, down)
    await page.getByTestId('share-chat').click()
    await expect(look(page)).toHaveAttribute('data-share-look', 'failed')
    await expectNoSeriousViolations(page)
    await page.unroute(lookUrl)
    await look(page).getByRole('button', { name: w('reader.again') }).click()
    await expect(look(page)).toHaveAttribute('data-share-look', 'ready')

    // Nobody chosen; a server that fails keeps who was chosen; pressed twice while it is slow it happens once
    await panel(page).locator('[data-share-give]').click()
    await expect(panel(page).locator('[data-share-whom-problem]')).toContainText(w('share.whom.choose'))
    await choose(page, 'supp', support)
    const people = /\/shared-chats\/[^/]+\/people$/
    await page.route(people, down)
    await panel(page).locator('[data-share-give]').click()
    await expect(problem(page)).toBeVisible()
    await expect(panel(page).getByRole('combobox', { name: w('share.whom.label') })).toHaveValue(/Support/)
    await shot(page, 'failed')
    await page.unroute(people)
    let asked = 0
    let letGo = () => {}
    const held = new Promise<void>((resolve) => { letGo = resolve })
    await page.route(people, async (route) => { asked += 1; await held; await route.continue() })
    await panel(page).locator('[data-share-give]').click()
    await expect(panel(page).locator('[data-share-give]')).toBeDisabled()
    await expect(panel(page).locator('[data-share-give]')).toHaveText(w('share.adding'))
    letGo()
    await expect(row(page, support)).toContainText('Support (2 people)')
    expect(asked).toBe(1)
    await page.unroute(people)

    // Both of the group open it; whoever is taken out of the group cannot any more
    const his = await visitor(browser, 'viewer@acme.test')
    await gotoReady(his, listPath(org), () => expect(his.locator('[data-shared-chat-link]')).toHaveCount(1))
    await his.locator('[data-shared-chat-link]').click()
    await expect(block(his, 'I heard: hello.')).toBeVisible({ timeout: 30_000 })
    const theirs = await visitor(browser, 'editor@acme.test')
    await gotoReady(theirs, new URL(his.url()).pathname, () => expect(block(theirs, 'I heard: hello.')).toBeVisible({ timeout: 30_000 }))
    await asOwner(org, (client) => client.call('studio.groups.remove', { params: { orgId: org.id, groupId: support, userId: victor }, body: {} }))
    await expect(reader(his)).toHaveAttribute('data-shared-state', 'over')
    await expect(block(theirs, 'I heard: hello.')).toBeVisible()
    await expect(row(page, support)).toContainText('Support (1 person)', { timeout: 20_000 })

    // The rule of the organisation: for reading only, then not at all
    const rule = (most: 'read' | 'nobody') => asOwner(org, async (client) => {
      const { revision } = await client.call('sharedChats.rules', { params: { orgId: org.id } })
      await client.call('sharedChats.saveRules', { params: { orgId: org.id }, body: { most, revision } })
    })
    await rule('read')
    await expect(panel(page).locator('[data-share-rule]')).toContainText(w('share.onlyRead'), { timeout: 20_000 })
    await expect(panel(page).locator('[data-share-add] [data-share-can] option[value="write"]')).toBeDisabled()
    await rule('nobody')
    await expect(reader(theirs)).toHaveAttribute('data-shared-state', 'over')
    // Somebody whose panel does not know it yet is refused, in words
    await expect(row(page, support)).toHaveCount(0, { timeout: 20_000 })
    await expect(panel(page).locator('[data-share-give]')).toHaveCount(0)
    await expect(page.getByText('I heard: hello.')).toBeVisible()
  })

  test('the runner is killed while somebody writes: the message waits and is in the chat once; what was read stays', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(500_000)
    consoleGuard.allow(/.*/)
    await sharedOn(org)
    const eddie = await addMember(org, 'editor@acme.test', 'editor')
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(respond), guard: consoleGuard })
    const chatId = await newChat(page)
    await say(page, 'SAY before.')
    await expect(page.getByText('I heard: before.')).toBeVisible({ timeout: 60_000 })
    await asOwner(org, (client) => client.call('sharedChats.give', { params: { orgId: org.id, workspaceId: workspace.id, chatId }, body: { to: { userId: eddie }, can: 'write', until: null, was: null } }))
    const theirs = await visitor(browser, 'editor@acme.test')
    await gotoReady(theirs, listPath(org), () => expect(theirs.locator('[data-shared-chat-link]')).toHaveCount(1))
    await theirs.locator('[data-shared-chat-link]').click()
    await expect(block(theirs, 'I heard: before.')).toBeVisible({ timeout: 30_000 })
    expect(containerOf(workspace.id)).not.toBe('')
    const isBack = killAndStart(org, workspace.id)
    await composer(theirs).fill('SAY after.')
    await composer(theirs).press('Enter')
    await isBack
    await expect(block(theirs, 'I heard: after.')).toBeVisible({ timeout: 120_000 })
    await expect(theirs.locator('[data-shared-sent]')).toHaveCount(0)
    await expect(block(theirs, 'I heard: before.')).toBeVisible()
    expect((await reader(theirs).innerText()).split('SAY after.')).toHaveLength(2)
  })
})

// ── the page, with a made-up platform ───────────────────────────────────

const ID = '01a2c000-0000-7000-9000-000000000011'
const someone = (n: number, name: string) => ({ id: `01a2c000-0000-7000-b000-00000000001${n}`, name })
const AT = Date.parse('2027-01-07T10:00:00.000Z')
/** One pixel. */
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const DOT_KEY = '0d'.repeat(32)
const LONG = `Ünïcödé 🧾 العربية <b>not bold</b> ${'averyveryverylongwordwithoutaspace'.repeat(4)}`
const CHAT: SharedChatEntry[] = [
  { id: 'a1', type: 'left_out', at: AT, content: '', why: 'author' },
  { id: 'a2', type: 'left_out', at: AT + 1, content: '', why: 'personal_data' },
  { id: 'm1', type: 'user', at: AT + 2, content: 'Why is the total wrong?', author: someone(1, 'Mia Member'), files: [
    { key: DOT_KEY, kind: 'picture', name: 'total.png', type: 'image/png', size: DOT.length },
    { key: null, why: 'held', kind: 'file', name: 'settings.env', type: 'text/plain', size: 40 },
  ] },
  { id: 's1', type: 'tool', at: AT + 3, content: '', turnId: 't1', toolName: 'Bash', toolUseId: 'u1', toolInput: { command: 'cat src/tax.ts' }, toolResult: 'export const TAX = 0.19', toolStatus: 'completed' },
  { id: 's2', type: 'tool', at: AT + 4, content: '', turnId: 't1', toolName: 'Write', toolUseId: 'u2', toolInput: { file_path: 'src/tax.test.ts' }, toolStatus: 'completed', isWroteHidden: true, wrote: ['src/tax.test.ts'] },
  { id: 'm2', type: 'assistant', at: AT + 5, turnId: 't1', content: 'The tax is **19 %** in one place.\n\n```ts\nexport const TAX = 0.19\n```\n\n| Country | Rate |\n| --- | --- |\n| Germany | 19 % |' },
]
const QUIET: SharedChatNow = { isWorking: false, doing: null, ask: null, repository: 'acme-dev/shop', branch: 'tax', pullRequest: { number: 418, url: 'https://github.com/acme-dev/shop/pull/418', state: 'open' }, isCutAtStart: false }
const SHARE: SharedChatOpened = { id: ID, title: 'Fix the total in the basket', can: 'read', until: '2027-04-07T10:00:00.000Z', sharedBy: someone(1, 'Mia Member'), sharedAt: '2027-01-07T10:00:00.000Z', chat: null, mayEnd: false }

interface World {
  share: SharedChatOpened; now: SharedChatNow | null; isAwake: boolean; entries: SharedChatEntry[]; waiting: SharedChatWaiting[]; wakers: string[]
  answer: 'open' | 'gone' | 'fails' | 'signed out'; slow: number
  /** What became of a message: into the chat, onto the list, or a server that fails. */
  says: 'arrives' | 'waits' | 'fails' | 'signed out'
  asked: Array<{ what: 'say' | 'answer'; body: Record<string, unknown> }>
  /** Something changed: a held question is answered. */
  tell(): void
}
/** The platform's answers for one shared chat: as the real one, a question with `waitFor` is held until something changes. */
async function world(page: Page, org: Pick<TestOrg, 'id'>, start: Partial<World> = {}): Promise<World> {
  let n = 1
  let changed = new Set<() => void>()
  const it: World = {
    share: SHARE, now: QUIET, isAwake: true, entries: [...CHAT], waiting: [], wakers: [], answer: 'open', slow: 0, says: 'arrives', asked: [], ...start,
    tell() { n += 1; const held = changed; changed = new Set(); for (const go of held) go() },
  }
  const refuse = (route: Route, status: number, code: string) => route.fulfill({ status, json: { error: { code, message: 'x', requestId: 'r' } } })
  const base = `/api/v1/orgs/${org.id}/shared-chats/${ID}`
  await page.route(url => url.pathname.startsWith(base), async (route) => {
    const url = new URL(route.request().url())
    const what = url.pathname.slice(base.length)
    if (it.slow) await new Promise(resolve => setTimeout(resolve, it.slow))
    if (what === '/entries' && url.searchParams.get('waitFor') === 'change' && Number(url.searchParams.get('after')) === n) await Promise.race([new Promise<void>((resolve) => changed.add(resolve)), page.waitForEvent('close').catch(() => undefined)])
    if (page.isClosed()) return
    if (it.answer === 'gone') return refuse(route, 404, 'not_found')
    if (it.answer === 'fails') return refuse(route, 503, 'unavailable')
    if (it.answer === 'signed out') return refuse(route, 401, 'unauthenticated')
    if (what === `/files/${DOT_KEY}`) return route.fulfill({ contentType: 'application/octet-stream', body: DOT })
    if (what === '/messages' || what === '/answer') {
      const body = route.request().postDataJSON() as { id: string; text: string }
      it.asked.push({ what: what === '/answer' ? 'answer' : 'say', body })
      if (it.says === 'fails') return refuse(route, 503, 'unavailable')
      if (it.says === 'signed out') return refuse(route, 401, 'unauthenticated')
      if (what === '/answer') return route.fulfill({ json: { result: 'taken' } })
      if (it.says === 'waits') it.waiting = [...it.waiting, { id: body.id, text: body.text, at: '2027-01-07T10:05:00.000Z' }]
      else it.entries = [...it.entries, { id: `x${body.id}`, type: 'user', at: AT + 1_000, content: body.text, author: someone(2, 'Olivia Owner'), sentAs: body.id }]
      await route.fulfill({ json: { id: body.id } })
      return it.tell()
    }
    const before = Number(url.searchParams.get('before') ?? it.entries.length)
    const from = Math.max(0, before - 200)
    const answer: SharedChatEntries = {
      share: it.share, now: it.now, isAwake: it.isAwake, waiting: it.waiting, wakers: it.wakers, n, mark: String(n), total: it.entries.length, isWhole: !url.searchParams.has('before'),
      entries: it.entries.slice(from, before).map((entry, i) => ({ place: from + i, entry })),
    }
    return route.fulfill({ json: answer })
  })
  return it
}
const openReader = (page: Page, org: Pick<TestOrg, 'slug'>, text = 'in one place') => gotoReady(page, readerPath(org, ID), () => expect(block(page, text).first()).toBeVisible())

test.describe('whoever reads', () => {
  test('light and dark, wide and narrow, with what is left out, a picture, a file that is held back and names of every kind', async ({ page, org }) => {
    test.setTimeout(150_000)
    await sharedOn(org)
    await world(page, org, { share: { ...SHARE, title: LONG }, entries: [...CHAT, { id: 'm3', type: 'user', at: AT + 9, content: LONG, author: someone(3, `${LONG}`.slice(0, 200)) }] })
    await openReader(page, org)
    await expect(page.locator('[data-shared-left-out]')).toHaveText(w('reader.leftOut.both', { count: 2 }))
    await expect(page.locator('[data-shared-picture] img')).toBeVisible()
    await expect(page.locator('[data-shared-no-file="held"]')).toContainText(w('reader.file.held'))
    await expect(reader(page)).toContainText('<b>not bold</b>')
    // A change that is left out names its file, and opens as that
    await reader(page).getByRole('button', { name: 'Ran a command, changed tax.test.ts' }).click()
    await reader(page).getByText(w('reader.wroteOne', { file: 'src/tax.test.ts' })).click()
    await expect(page.getByRole('dialog')).toContainText(w('reader.wroteOne', { file: 'src/tax.test.ts' }))
    await expectNoSeriousViolations(page)
    await shot(page, 'left-out-change')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      // (640: 1280 at 200 %)
      for (const width of [1440, 1280, 640, 390, 360]) {
        await page.setViewportSize({ width, height: 860 })
        await expect(block(page, 'in one place')).toBeVisible()
        await fits(page)
        await expectNoSeriousViolations(page)
        await shot(page, `reader-${colorScheme}-${width}`)
      }
    }
  })

  test.describe('on a phone', () => {
    test.use({ hasTouch: true, isMobile: true })
    test('nothing is too wide, and everything can be hit with a thumb: the page, the question of the agent, the list', async ({ page, org }) => {
      await sharedOn(org)
      const ask = { kind: 'question' as const, id: 'q1', questions: [{ header: 'Countries', text: 'Which countries?', isMultiple: true, choices: [{ label: 'Germany', description: '19 percent' }, { label: 'France', description: '' }] }] }
      await world(page, org, { share: { ...SHARE, title: LONG, can: 'write', chat: { workspaceId: ID, chatId: 'c1' } }, now: { ...QUIET, ask } })
      await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/shared-chats`, route => route.fulfill({ json: { chats: [listed(1, { title: LONG }), listed(2)], nextCursor: null, total: 2 } satisfies SharedChatList }))
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 800 })
        await openReader(page, org)
        for (const part of [page.getByRole('heading', { level: 1 }), block(page, 'in one place'), page.locator('[data-shared-ask]')]) {
          await part.scrollIntoViewIfNeeded()
          expect.soft(await onPhone(page), `the page at ${width}`).toEqual({ wide: [], small: [] })
        }
        await gotoReady(page, listPath(org), () => expect(page.locator('[data-shared-chat-link]')).toHaveCount(2))
        expect.soft(await onPhone(page), `the list at ${width}`).toEqual({ wide: [], small: [] })
      }
    })
  })

  test('it works, asks and sleeps; an answer and a message with the keyboard; a message that waits, and one that was not sent', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 503/)
    await sharedOn(org)
    const ask = { kind: 'question' as const, id: 'q1', questions: [{ header: 'Countries', text: 'Which countries?', isMultiple: true, choices: [{ label: 'Germany', description: '19 percent' }, { label: 'France', description: '20 percent' }] }] }
    const it = await world(page, org, { share: { ...SHARE, can: 'write' }, now: { ...QUIET, isWorking: true, doing: 'bun test' } })
    await openReader(page, org)
    await expect(now(page)).toHaveText(w('reader.doing', { doing: 'bun test' }))
    it.now = { ...QUIET, isWorking: true, ask }
    it.tell()
    await expect(now(page)).toHaveAttribute('data-shared-now', 'asks')
    const question = page.locator('[data-shared-ask="question"]')
    await expectNoSeriousViolations(page)
    await expect(question.getByRole('button', { name: w('reader.ask.send') })).toBeDisabled()
    await question.getByRole('checkbox', { name: /Germany/ }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await expect(question.getByRole('textbox')).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(question.getByRole('button', { name: w('reader.ask.taken') })).toBeDisabled()
    expect(it.asked).toEqual([{ what: 'answer', body: { askId: 'q1', answer: { choices: [['Germany', 'France']] } } }])
    it.now = QUIET
    it.tell()
    await expect(question).toHaveCount(0)

    // Pressed twice it is sent once, and it is in the chat once
    await composer(page).fill('Also for France, please.')
    await composer(page).press('Enter')
    await composer(page).press('Enter')
    await expect(block(page, 'Also for France, please.')).toHaveCount(1)
    await expect(page.locator('[data-shared-sent]')).toHaveCount(0)
    expect(it.asked.filter(({ what }) => what === 'say')).toHaveLength(1)
    await expect(composer(page)).toBeFocused()

    // The workspace sleeps, and nobody here can start it
    it.isAwake = false
    it.says = 'waits'
    it.wakers = ['Mia Member', 'Adam Admin']
    it.tell()
    await expect(now(page)).toHaveAttribute('data-shared-now', 'sleeps')
    await composer(page).fill('And for Spain.')
    await composer(page).press('Enter')
    await expect(page.locator('[data-shared-sent="waits"]')).toContainText('Mia Member or Adam Admin can start it')
    await expectNoSeriousViolations(page)

    // A server that fails: the words are there, sent again or taken back
    it.says = 'fails'
    await composer(page).fill('One more thing.')
    await composer(page).press('Enter')
    const failed = page.locator('[data-shared-sent="failed"]')
    await expect(failed).toContainText(w('reader.notSent'), { timeout: 15_000 })
    await failed.getByRole('button', { name: w('reader.takeBack') }).click()
    await expect(composer(page)).toHaveValue('One more thing.')
    await composer(page).press('Enter')
    await expect(failed).toBeVisible({ timeout: 15_000 })
    it.says = 'arrives'
    await failed.getByRole('button', { name: w('reader.again') }).click()
    await expect(block(page, 'One more thing.')).toHaveCount(1)
    await expect(failed).toHaveCount(0)
  })

  test('it is over, no such chat, no answer and the way back, answers that take five seconds, a sign-in that ends', async ({ page, org, consoleGuard }) => {
    test.setTimeout(150_000)
    consoleGuard.allow(/status of (401|404|503)/)
    await sharedOn(org)
    const it = await world(page, org, { answer: 'gone', share: { ...SHARE, can: 'write' } })
    await gotoReady(page, readerPath(org, ID), () => expect(page.getByText(w('problem.over'))).toBeVisible())
    await expectNoSeriousViolations(page)
    // Slow: something says that it is on its way
    it.answer = 'open'
    it.slow = 5_000
    await page.reload()
    await expect(reader(page)).toHaveAttribute('data-shared-state', 'loading')
    await expect(reader(page).getByRole('status').first()).toBeVisible()
    await expect(block(page, 'in one place')).toBeVisible({ timeout: 30_000 })
    it.slow = 0
    // No answer: what was read stays, and it says so; it goes on by itself
    it.answer = 'fails'
    it.tell()
    await expect(page.getByText(w('reader.late'))).toBeVisible({ timeout: 20_000 })
    await expect(block(page, 'in one place')).toBeVisible()
    it.answer = 'open'
    await expect(page.getByText(w('reader.late'))).toHaveCount(0, { timeout: 40_000 })
    // It ends while somebody writes: their words are theirs
    await composer(page).fill('I was writing this')
    it.answer = 'gone'
    it.tell()
    await expect(reader(page)).toHaveAttribute('data-shared-state', 'over')
    await expect(page.locator('[data-shared-unsent]')).toContainText('I was writing this')
  })

  test('a sign-in that ends while somebody writes: the words are there again after it', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 401/)
    await sharedOn(org)
    const it = await world(page, org, { share: { ...SHARE, can: 'write' } })
    const kept = page.locator('[data-kept-typing] [data-kept-words]')
    const sayings = ['Half of a long sentence about the tax in France', 'A whole sentence about the tax in Spain']
    // … in the field, when the page's own question finds out; and sent, when nobody had found out yet
    for (const [n, words] of sayings.entries()) {
      it.answer = 'open'
      await openReader(page, org)
      await composer(page).pressSequentially(words)
      const goes = page.waitForURL((url) => url.pathname === '/sign-in', { timeout: 30_000 })
      if (n === 0) {
        it.answer = 'signed out'
        it.tell()
      } else {
        it.says = 'signed out'
        await composer(page).press('Enter')
      }
      await goes
      it.says = 'arrives'
      it.answer = 'open'
      await page.context().clearCookies()
      await signInAs(page, org.owner.email, readerPath(org, ID))
      await expect(kept).toHaveText([words])
      await page.locator('[data-kept-put-back]').click()
      await expect(composer(page)).toHaveValue(words)
      await expect(kept).toHaveCount(0)
      await composer(page).fill('')
    }
  })

  test('@speed a chat of 1,000 entries is there within a second, and older ones come in front', async ({ page, org }) => {
    test.setTimeout(180_000)
    await sharedOn(org)
    const entries: SharedChatEntry[] = Array.from({ length: 1_000 }, (_, n) => (n % 2 === 0
      ? { id: `e${n}`, type: 'user', at: AT + n * 1_000, content: `Question ${n}`, author: someone(1, 'Mia Member') }
      : { id: `e${n}`, type: 'assistant', at: AT + n * 1_000, turnId: `t${n}`, content: `Answer ${n}: the tax is **19 %** in \`src/tax.ts\`.\n\n- one\n- two` }))
    // The answers come from inside the page: `page.route` would take every file of the app through the test, and none from the browser's cache
    // And the page itself notes when the newest answer is there: asked from outside, a poll adds up to half a second
    await page.addInitScript(({ id, answer }) => {
      const look = (): void => {
        if ([...document.querySelectorAll('[data-shared-block]')].at(-1)?.textContent?.includes('Answer 999')) (window as { __newestAt?: number }).__newestAt = performance.now()
        else requestAnimationFrame(look)
      }
      look()
      const real = window.fetch.bind(window)
      window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href)
        if (!url.pathname.endsWith(`/shared-chats/${id}/entries`)) return real(input, init)
        if (url.searchParams.get('waitFor')) return new Promise(() => {})
        const before = Number(url.searchParams.get('before') ?? answer.total)
        const from = Math.max(0, before - 200)
        return Promise.resolve(new Response(JSON.stringify({ ...answer, isWhole: !url.searchParams.has('before'), entries: answer.entries.slice(from, before) }), { headers: { 'content-type': 'application/json' } }))
      }) as typeof fetch
    }, { id: ID, answer: { share: SHARE, now: QUIET, isAwake: true, waiting: [], wakers: [], n: 1, mark: '1', total: 1_000, isWhole: true, entries: entries.map((entry, place) => ({ place, entry })) } satisfies SharedChatEntries })
    await openReader(page, org, 'Answer 999')
    // Its end is drawn first; what is above follows by itself, and the reader stays at the end
    await expect(block(page, 'Question 800')).toHaveCount(1)
    await expect(block(page, 'Answer 999')).toBeInViewport()
    await page.locator('[data-shared-older]').click()
    await expect(block(page, 'Question 600')).toBeVisible()
    await expect(block(page, 'Answer 999')).toHaveCount(1)
    const { value: samples } = await alone(async () => {
      const took: number[] = []
      for (let i = 0; i < 10; i++) {
        await page.goto(readerPath(org, ID), { waitUntil: 'commit' })
        await block(page, 'Answer 999').waitFor()
        took.push(Math.round(await page.evaluate(() => (window as { __newestAt?: number }).__newestAt!)))
      }
      return took
    })
    await test.info().attach('measured', { body: samples.join(' ms, '), contentType: 'text/plain' })
    if (await budgetCounts(page)) expect(percentile(samples, 0.95)).toBeLessThan(1_000)
  })

  test('with the switch off there is no such address, no entry and nothing is asked', async ({ page, org }) => {
    const asked: string[] = []
    page.on('request', (request) => { if (/\/shared-chat/.test(new URL(request.url()).pathname) && request.url().includes('/api/')) asked.push(request.url()) })
    await setFlag('cloud.shared_chats', '--deny-org', org.slug)
    await gotoReady(page, `/o/${org.slug}/agents`, () => expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible())
    await expect(page.locator(`a[href="${listPath(org)}"]`)).toHaveCount(0)
    for (const path of [listPath(org), readerPath(org, ID)]) await gotoReady(page, path, () => expect(page.locator('[data-shared-chats], [data-shared-chat]')).toHaveCount(0))
    expect(asked).toEqual([])
  })
})

// ── the list ────────────────────────────────────────────────────────────

const listed = (n: number, more: Partial<SharedChatListed> = {}): SharedChatListed => ({
  id: `01a2c000-0000-7000-9000-${String(n).padStart(12, '0')}`, title: `Chat ${n}`, can: n % 3 === 0 ? 'write' : 'read', until: null, sharedBy: someone(1, 'Mia Member'), sharedAt: '2027-01-07T10:00:00.000Z', changedAt: '2027-01-07T10:00:00.000Z',
  isWorking: n === 1, isAsking: n === 2, people: null, workspace: null, mayEnd: false, ...more,
})
test.describe('the list', () => {
  test('nothing, one, and 1,000 of them; a search, more of them, a failure and the way back; narrow and dark', async ({ page, org, consoleGuard }) => {
    test.setTimeout(120_000)
    consoleGuard.allow(/status of 503/)
    await sharedOn(org)
    let all: SharedChatListed[] = []
    let fails = false
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/shared-chats`, (route) => {
      if (fails) return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } })
      const q = new URL(route.request().url()).searchParams
      const words = (q.get('words') ?? '').toLowerCase()
      const found = all.filter(({ title }) => title.toLowerCase().includes(words))
      const from = Number(q.get('cursor') ?? 0)
      return route.fulfill({ json: { chats: found.slice(from, from + 50), nextCursor: from + 50 < found.length ? String(from + 50) : null, total: found.length } satisfies SharedChatList })
    })
    const links: Locator = page.locator('[data-shared-chat-link]')
    await gotoReady(page, listPath(org), () => expect(page.getByText(w('list.emptyWithMe'))).toBeVisible())
    await expectNoSeriousViolations(page)
    all = [listed(1, { title: LONG })]
    await gotoReady(page, listPath(org), () => expect(links).toHaveCount(1))
    await expect(links).toContainText('<b>not bold</b>')
    all = Array.from({ length: 1_000 }, (_, n) => listed(n + 1, n === 4 ? { title: LONG } : {}))
    await gotoReady(page, listPath(org), () => expect(links.first()).toHaveText('Chat 1'))
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1440, 390, 360]) {
        await page.setViewportSize({ width, height: 860 })
        await expect(links.first()).toBeVisible()
        await fits(page)
        await expectNoSeriousViolations(page)
      }
    }
    await page.getByRole('searchbox', { name: w('list.search') }).fill('chat 777')
    await expect(links).toHaveCount(1)
    await expect(links).toHaveText('Chat 777')
    fails = true
    await page.reload()
    await expect(page.getByRole('alert')).toBeVisible()
    fails = false
    await page.getByRole('button', { name: en('web.shell.retry') }).click()
    await expect(links.first()).toHaveText('Chat 1')
  })
})
