/**
 * WIS-2 (#2364): questions about code in the chat that needs no workspace (docs/cloud/home.md, "Ask about your code"), on the local stack.
 *
 * - The whole way with a real index: three repositories are connected, a question is answered with lines to click on, a second one goes on from there, and the way on is a
 *   workspace that gets what was found. No machine is started before.
 * - Where it looks and how deep, what it says of an index that is missing or old, every refusal in words, on a phone, in light and dark, with the keys alone, with axe.
 * - With the switch off the chat is as before.
 *
 * The first needs runner containers (`NEXGILE_DEV_RUNNERS=provider`); the others make up the answer of the platform (`support/code-questions.ts`).
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { allowClipboard } from './support/clipboard.ts'
import { ANSWER, answered, CONFIRM, indexed, madeUpCode, PLACES, REFUND, said, SEND, settings, SHOP, THREE, type Line } from './support/code-questions.ts'
import { expect, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { keptChats } from './support/kept-chats.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { gate } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { deleteWorkspaces, shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAG = 'cloud.platform_code_index'
const words = (key: string, values?: Record<string, string | number>) => en(`cloud.cowork.code.${key}`, values)
const chat = (page: Page) => page.locator('[data-direct-chat]')
const input = (page: Page) => chat(page).getByRole('textbox')
const look = (page: Page) => page.locator('[data-look-in]')
const chips = (page: Page) => look(page).locator('[data-looks-in]')
const answers = (page: Page) => chat(page).locator('[data-code-answer]')
const link = (page: Page, at: string) => chat(page).locator(`[data-code-place="${at}"]`)
const panel = (page: Page) => page.locator('[data-code-place-panel]')
const depth = (page: Page, name: 'quick' | 'thorough') => look(page).getByRole('radio', { name: words(name) })

async function shot(page: Page, name: string): Promise<void> {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}
async function open(page: Page, org: TestOrg): Promise<void> {
  await page.goto(`/o/${org.slug}/agents/open`)
  await expect(input(page)).toBeVisible({ timeout: 60_000 })
}
async function ask(page: Page, text: string): Promise<void> {
  await input(page).fill(text)
  await input(page).press('Enter')
}

/** A question about code is sent alone: not with what the company map adds to it. */
test.use({ partsOff: ['cloud.company_map'] })

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag(FLAG, '--allow-org', org.slug)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setFlag(FLAG, '--remove-allow-org', org.slug)
})

test('an answer has lines to click on, says what it rests on, and is copied with its links', async ({ page, org }) => {
  const server = await madeUpCode(page)
  await open(page, org)
  await expect(chips(page)).toHaveText(['shop-demo', 'warehouse', 'mail-worker'])
  await expect(depth(page, 'quick')).toBeChecked()
  await expect(chat(page).getByText(words('placeholder'))).toBeVisible()
  await ask(page, 'Where do we send mails to customers?')
  await expect(answers(page)).toContainText('In two places. Orders put a job into a queue')
  expect(server.asked).toEqual([{ message: 'Where do we send mails to customers?', turns: [], code: { depth: 'quick' } }])
  await expect(answers(page).locator('[data-code-rests]')).toHaveText('Read 9 pieces in 3 repositories · 4 seconds · 0.02 US dollars · no machine was started')
  await expect(answers(page).locator('[data-code-notes]')).toHaveCount(0)
  await link(page, PLACES[1]!.at).click()
  await expect(panel(page).getByRole('heading')).toHaveText(`mail-worker/${SEND}`)
  await expect(panel(page)).toContainText('main at 9f3ab21')
  await expect(panel(page).locator('[data-meant]')).toHaveText(/21.*await smtp\.sendMail\(\{ to: job\.to, text \}\)/)
  await expect(panel(page).getByRole('link', { name: words('openAt', { host: 'GitHub' }) })).toHaveAttribute('href', PLACES[1]!.url!)
  await shot(page, 'answer')
  await expectNoSeriousViolations(page)
  // another one takes its place; Escape closes it, and the focus is where it was
  await link(page, PLACES[0]!.at).click()
  await expect(panel(page).getByRole('heading')).toHaveText(`shop-demo/${CONFIRM}`)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(link(page, PLACES[0]!.at)).toBeFocused()

  // with the keys alone: back from the box to the last button of the answer, and on to its places
  await input(page).focus()
  for (let i = 0; i < 8 && !(await answers(page).evaluate((one) => one.contains(document.activeElement))); i++) await page.keyboard.press('Shift+Tab')
  await expect(answers(page).getByRole('button', { name: words('copy') })).toBeFocused()
  for (let i = 0; i < 8 && !(await link(page, PLACES[2]!.at).evaluate((one) => one === document.activeElement)); i++) await page.keyboard.press('Shift+Tab')
  await expect(link(page, PLACES[2]!.at)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('button', { name: en('common.close') })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(link(page, PLACES[2]!.at)).toBeFocused()

  if (await allowClipboard(page)) {
    await answers(page).getByRole('button', { name: words('copy') }).click()
    await expect(answers(page).getByRole('button', { name: en('common.copied') })).toBeVisible()
    const [plain, html] = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      return Promise.all(['text/plain', 'text/html'].map(async (type) => (await item!.getType(type)).text()))
    })
    expect(plain).toBe(ANSWER.replace(/`([^`]+)`/g, (_, at: string) => `[${at}](${PLACES.find((one) => one.at === at)!.url})`))
    for (const { at, url } of PLACES) expect(html).toContain(`<a href="${url}">${at}</a>`)
    expect(html).not.toContain('<button')
  }
  // it is there after a reload, and with a chat of before
  await page.reload()
  await expect(link(page, PLACES[0]!.at)).toBeVisible({ timeout: 60_000 })
  await expectNoSidewaysScroll(page, 'an answer')
})

const picker = (page: Page) => look(page).getByRole('dialog', { name: words('choose') })
const choice = (page: Page, name: string) => picker(page).locator(`[data-look-choice="${name}"] input`)
const alert = (page: Page) => chat(page).getByRole('alert')
/** The chat that was there stays until the new one stands in its place: what a test types before that goes into the old one. */
const newChat = async (page: Page) => {
  await page.locator('[data-workspace-app]').getByText('New', { exact: true }).first().click()
  await expect(answers(page)).toHaveCount(0)
}

test('a person chooses where it looks and how deep, for this chat and from now on', async ({ page, org }) => {
  const server = await madeUpCode(page)
  await open(page, org)
  // a cross takes one away; the last one that goes brings all back
  await look(page).getByRole('button', { name: words('remove', { name: 'acme/warehouse' }) }).click()
  await expect(chips(page)).toHaveText(['shop-demo', 'mail-worker'])
  await expect(look(page).getByRole('button', { name: words('add') })).toBeFocused()
  await look(page).locator('label', { hasText: words('thorough') }).click()
  await expect(depth(page, 'thorough')).toBeChecked()
  await ask(page, 'Where do we send mails to customers?')
  await expect(answers(page)).toHaveCount(1)
  expect(server.asked[0]!.code).toEqual({ depth: 'thorough', repositoryIds: [THREE[0]!.repositoryId, THREE[2]!.repositoryId] })
  // kept with the chat; how deep is kept for every one. On a busy machine the answer stands there a moment before the browser has written it down
  await expect.poll(() => keptChats(page)).toContain('Where do we send mails')
  await page.reload()
  await expect(chips(page)).toHaveText(['shop-demo', 'mail-worker'], { timeout: 60_000 })
  await expect(depth(page, 'thorough')).toBeChecked()
  await newChat(page)
  await expect(chips(page)).toHaveText(['shop-demo', 'warehouse', 'mail-worker'])
  await expect(depth(page, 'thorough')).toBeChecked()

  // the list, by its keys
  const add = look(page).getByRole('button', { name: words('add') })
  await add.press('Enter')
  await expect(picker(page).getByRole('searchbox')).toBeFocused()
  await expect(choice(page, '')).toBeChecked()
  await expectNoSeriousViolations(page)
  await page.keyboard.type('ware')
  await expect(picker(page).locator('[data-look-choice]')).toHaveCount(1)
  await choice(page, 'acme/warehouse').press('Space')
  await expect(picker(page).getByRole('status')).toHaveText(words('chosen_one', { number: 1 }))
  await page.keyboard.press('Escape')
  await expect(picker(page)).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(chips(page)).toHaveText(['warehouse'])
  await ask(page, 'And refunds?')
  await expect(answers(page)).toHaveCount(1)
  expect(server.asked[1]!.code).toEqual({ depth: 'thorough', repositoryIds: [THREE[1]!.repositoryId] })
  await look(page).getByRole('button', { name: words('remove', { name: 'acme/warehouse' }) }).click()
  await expect(chips(page)).toHaveText(['shop-demo', 'warehouse', 'mail-worker'])
})

test('what is not in the index, or old, or could not be read, is said beside the answer', async ({ page, org }) => {
  const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString()
  const server = await madeUpCode(page, { says: () => answered('It is at `shop-demo/src/gone.ts:9` or nowhere.', said({
    places: [], lost: ['shop-demo/src/gone.ts:9'], missing: [{ repository: 'acme/old-tool', why: 'failed' }, { repository: 'acme/new-one', why: 'building' }], missingCount: 5,
    old: [{ repository: 'acme/warehouse', commit: '77c01de', builtAt: hoursAgo(26) }], gone: [THREE[0]!.repositoryId], heldBack: 2, ended: 'steps', usd: null,
  })) })
  await open(page, org)
  await ask(page, 'Where is the old tool?')
  const notes = answers(page).locator('[data-code-notes] li')
  await expect(notes).toHaveText([
    words('gone_one', { number: 1 }), words('missing.building_one', { names: 'acme/new-one' }), words('missing.failed_one', { names: 'acme/old-tool' }), words('missing.more_other', { number: 3 }),
    /^The index of acme\/warehouse was made .*(yesterday|day).*\. Newer changes are not in it yet\.$/, words('heldBack_other', { number: 2 }), words('lost_one', { names: 'shop-demo/src/gone.ts:9' }),
    `${words('ended.steps')} ${words('ended.askThorough')}`,
  ])
  await expect(answers(page).locator('[data-code-lost]')).toHaveText(`shop-demo/src/gone.ts:9 ${words('notFound')}`)
  await expect(answers(page).locator('[data-code-rests]')).toHaveText('Read 9 pieces in 3 repositories · 4 seconds · no machine was started')
  await shot(page, 'notes')
  await expectNoSeriousViolations(page)
  // the Git host does not know the person: what to do stands there, and leads to it
  server.says = () => answered('I found nothing.', said({ places: [], problem: 'not_linked', repositories: 0, pieces: 0 }))
  await ask(page, 'And now?')
  const link = answers(page).last().getByRole('link', { name: words('linkAccount') })
  await expect(answers(page).last().locator('[data-code-notes]')).toContainText(words('notLinked'))
  await link.click()
  await expect(page).toHaveURL(/\/account\/git-accounts/)
})

test('a long answer is read from its question on, and the next question is in sight again', async ({ page, org }) => {
  const long = `Begins here, at \`${PLACES[0]!.at}\`.\n\n${Array.from({ length: 40 }, (_, i) => `${i + 1}. One more thing that is worth to be known.`).join('\n')}\n\nEnds here.`
  await madeUpCode(page, { says: () => answered(long) })
  await open(page, org)
  for (const [n, question] of ['Everything about mails?', 'And everything about refunds?'].entries()) {
    await ask(page, question)
    await expect(answers(page)).toHaveCount(n + 1)
    await expect(chat(page).locator('.home-chat-bubble').last()).toBeInViewport({ ratio: 1 })
    await expect(answers(page).last().getByText('Begins here')).toBeInViewport({ ratio: 1 })
    await expect(answers(page).last().getByText('Ends here.')).not.toBeInViewport()
  }
})

test('nothing in the index: who can change it is told how, the others whom to ask, and the chat answers all the same', async ({ page, org }) => {
  const none = { waiting: 0, working: 0, ready: 0, failed: 0, off: 0, over_limit: 0 }
  const server = await madeUpCode(page, { repositories: [], settings: settings({ counts: none }), says: () => [{ model: 'made-up' }, { text: 'Hello.' }, { done: true, scope: null, code: said({ places: [], pieces: 0, repositories: 0 }) }] })
  const strip = (state: string) => page.locator(`[data-look-in="${state}"]`)
  await open(page, org)
  await expect(strip('nothing')).toContainText(words('nothing'))
  await expect(chat(page).getByText(en('chatInput.placeholder.describeTask'))).toBeVisible()
  await expectNoSeriousViolations(page)
  await ask(page, 'Hello')
  await expect(chat(page).locator('[data-direct-answer]')).toContainText('Hello.')
  await strip('nothing').getByRole('link', { name: words('openGit') }).click()
  await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/settings/git`))

  server.settings = settings({ counts: none, mayManage: false })
  await open(page, org)
  await expect(strip('nothing')).toHaveText(words('nothingAsk'))
  server.settings = settings({ counts: { ...none, working: 1 } })
  server.repositories = [indexed(1, 'acme/shop-demo', { state: 'working', step: 'cloning', index: null })]
  await open(page, org)
  await expect(strip('making')).toHaveText(words('making'))
  // it is ready meanwhile: the strip says so by itself
  server.settings = settings({ counts: { ...none, ready: 1 } })
  server.repositories = THREE.slice(0, 1)
  await expect(chips(page)).toHaveText(['shop-demo'], { timeout: 45_000 })
  // the only one there is has no cross
  await expect(chips(page).getByRole('button')).toHaveCount(0)
  // some are ready, but none that this person may open
  server.repositories = []
  await open(page, org)
  await expect(strip('closed')).toHaveText(words('noneOpen'))
  server.problem = 'not_linked'
  await open(page, org)
  await expect(strip('notLinked')).toContainText(words('linkFirst'))
  await expect(strip('notLinked').getByRole('link', { name: words('linkAccount') })).toHaveAttribute('href', '/account/git-accounts')
})

test('every refusal and failure is one sentence, and what was typed is still there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (500|429)|ERR_CONNECTION|Failed to load/)
  const server = await madeUpCode(page)
  await open(page, org)
  const step = { step: { do: 'search', of: 'refund' } }
  const cases: Array<[string, Line[], RegExp | string]> = [
    ['access', [{ model: 'made-up' }, step, { error: 'access' }], words('noAccess')],
    ['steps', [{ model: 'made-up' }, step, { error: 'steps' }], words('noAnswer')],
    ['provider', [{ model: 'made-up' }, step, { error: 'provider' }], /provider/],
    ['limited', [{ model: 'made-up' }, { error: 'limited' }], /./],
    // the line ended in the middle: no word of it is taken for an answer
    ['cut', [{ model: 'made-up' }, step, { text: 'In two pla' }], /./],
  ]
  for (const [name, lines, says] of cases) {
    server.says = () => lines
    await ask(page, `A question, ${name}`)
    await expect(alert(page), name).toContainText(says)
    await expect(input(page), name).toHaveText(`A question, ${name}`)
    await expect(answers(page), name).toHaveCount(0)
  }
  await shot(page, 'failure')
  await expectNoSeriousViolations(page)
  server.says = async (_body, _n, route) => {
    await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up', requestId: 'made-up' } } })
    return null
  }
  await ask(page, 'A question, 500')
  await expect(alert(page)).toBeVisible()
  await expect(input(page)).toHaveText('A question, 500')
  server.says = async (_body, _n, route) => {
    await route.abort('connectionreset')
    return null
  }
  await ask(page, 'A question, no line')
  await expect(alert(page)).toBeVisible()
  await expect(input(page)).toHaveText('A question, no line')

  // slow: it says that it works, a second Enter sends nothing, and the answer comes
  let go = () => {}
  const held = new Promise<void>((resolve) => { go = resolve })
  server.says = async () => {
    await held
    return answered(ANSWER)
  }
  const before = server.asked.length
  await input(page).press('Enter')
  await expect(chat(page).getByText(en('cloud.cowork.waitingForReply'))).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(look(page).getByRole('button', { name: words('add') })).toBeDisabled()
  go()
  await expect(answers(page)).toHaveCount(1)
  await expect(alert(page)).toHaveCount(0)
  expect(server.asked).toHaveLength(before + 1)
  await expect(input(page)).toHaveText('')
})

test('@speed names as they were typed, and a thousand repositories that open at once and can be searched', async ({ page, org }) => {
  const LONG = `acme/${'sehr-langer-name-'.repeat(12)}`.slice(0, 200)
  const strange = ['acme/<b>Zoë 😀', 'acme/مخزن-الطلبات', LONG].map((name, i) => indexed(i + 1, name))
  const server = await madeUpCode(page, { repositories: strange })
  await open(page, org)
  await expect(chips(page)).toHaveCount(3)
  await expect(chips(page).first()).toHaveText('<b>Zoë 😀')
  expect(await chips(page).nth(1).innerText()).toContain('مخزن-الطلبات')
  await expect(chips(page).nth(2)).toHaveAttribute('title', LONG)
  await expectNoSidewaysScroll(page, 'strange names')
  await look(page).getByRole('button', { name: words('add') }).click()
  await expect(picker(page).locator('[data-look-choice]')).toHaveText([/All repositories/, /acme\/<b>Zoë 😀/, /مخزن-الطلبات/, new RegExp(LONG)])
  await expectNoSidewaysScroll(page, 'strange names in the list')
  await shot(page, 'names')

  const many = Array.from({ length: 1_000 }, (_, i) => indexed(i + 1, `acme/service-${String(i + 1).padStart(4, '0')}`))
  server.repositories = many
  server.settings = settings({ counts: { waiting: 0, working: 0, ready: 1_000, failed: 0, off: 0, over_limit: 0 } })
  await open(page, org)
  await expect(chips(page)).toHaveText([words('all')])
  const times: number[] = []
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      const from = performance.now()
      const watch = new MutationObserver(() => {
        if (document.querySelectorAll('[data-look-choice]').length < 50) return
        watch.disconnect()
        requestAnimationFrame(() => { (window as unknown as { __took: number }).__took = performance.now() - from })
      })
      ;(window as unknown as { __took?: number }).__took = undefined
      watch.observe(document.body, { childList: true, subtree: true })
      document.querySelector<HTMLButtonElement>('.code-add')!.click()
    })
    times.push(await page.waitForFunction(() => (window as unknown as { __took?: number }).__took).then((one) => one.jsonValue() as Promise<number>))
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
  }
  console.log(`[code questions] the list of 1,000 repositories: ${percentile(times, 0.95)} ms (p95 of ${times.length})`)
  if (await budgetCounts(page)) expect(percentile(times, 0.95)).toBeLessThan(1_000)
  await look(page).getByRole('button', { name: words('add') }).click()
  await picker(page).getByRole('searchbox').fill('service-0987')
  await expect(picker(page).locator('[data-look-choice]')).toHaveText([/acme\/service-0987/])
  await choice(page, 'acme/service-0987').check()
  await picker(page).getByRole('button', { name: en('common.done') }).click()
  await expect(chips(page)).toHaveText(['service-0987'])
})

for (const width of [390, 360]) {
  test(`on a phone, ${width} pixels wide, in the dark: a place opens over the chat, and closes back to it`, async ({ page, org }) => {
    await madeUpCode(page)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.setViewportSize({ width, height: 800 })
    await open(page, org)
    await expect(chips(page)).toHaveCount(3)
    await ask(page, 'Where do we send mails to customers?')
    await expect(answers(page)).toHaveCount(1)
    await expectNoSidewaysScroll(page, 'an answer on a phone')
    expect((await onPhone(page)).wide).toEqual([])
    await shot(page, `phone-${width}`)
    await expectNoSeriousViolations(page)
    await link(page, PLACES[2]!.at).click()
    const over = page.getByRole('dialog', { name: words('placeAt', { name: PLACES[2]!.at }) })
    await expect(over).toBeVisible()
    await expect(over.getByRole('button', { name: en('common.close') })).toBeFocused()
    // what is under it cannot be reached
    for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
      await page.keyboard.press(key)
      expect(await page.evaluate(() => !!document.activeElement?.closest('[data-direct-chat]')), key).toBe(false)
    }
    await expectNoSidewaysScroll(page, 'a place on a phone')
    await shot(page, `phone-${width}-place`)
    await expectNoSeriousViolations(page)
    await over.getByRole('button', { name: en('common.close') }).click()
    await expect(over).toHaveCount(0)
    await expect(link(page, PLACES[2]!.at)).toBeFocused()
    await look(page).getByRole('button', { name: words('add') }).click()
    await expect(picker(page).locator('[data-look-choice]')).toHaveCount(4)
    expect((await onPhone(page)).wide).toEqual([])
    await shot(page, `phone-${width}-picker`)
    await expectNoSeriousViolations(page)
  })
}

test('the same chat in two tabs, and one chat after another', async ({ page, org, context }) => {
  const server = await madeUpCode(page)
  await open(page, org)
  await ask(page, 'Where do we send mails to customers?')
  await expect(answers(page)).toHaveCount(1)
  const other = await context.newPage()
  await madeUpCode(other)
  await open(other, org)
  await other.locator('[data-direct-history]').getByRole('button', { name: 'Where do we send mails to customers?', exact: true }).click()
  await expect(answers(other)).toHaveCount(1)
  await link(other, PLACES[0]!.at).click()
  await expect(panel(other)).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  await other.close()
  // a place that is open belongs to its chat
  await link(page, PLACES[0]!.at).click()
  await newChat(page)
  await expect(panel(page)).toHaveCount(0)
  await expect(answers(page)).toHaveCount(0)
  await page.goBack()
  await page.goForward()
  await expect(input(page)).toBeVisible()
  expect(server.asked).toHaveLength(1)
})

test('with the switch off the chat is as before: no strip, and nothing about code is sent', async ({ page, org }) => {
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  const server = await madeUpCode(page, { says: () => [{ model: 'made-up' }, { text: 'Hello.' }, { done: true, scope: null }] })
  await open(page, org)
  await expect(chat(page).getByText(en('chatInput.placeholder.describeTask'))).toBeVisible()
  await ask(page, 'Hello')
  await expect(chat(page).locator('[data-direct-answer]')).toHaveText('Hello.')
  await expect(look(page)).toHaveCount(0)
  await expect(answers(page)).toHaveCount(0)
  expect(server.asked).toEqual([{ message: 'Hello', turns: [] }])
})

test('a personal space: nothing speaks of an organisation', async ({ browser, signInAs, org }) => {
  const context = await browser.newContext()
  const own = await context.newPage()
  await signInAs(own, 'member@acme.test')
  const { org: space } = await platformClient(own.request).call('me.personalSpace.create', {})
  const personal: TestOrg = { ...org, id: space.id, slug: space.slug, name: space.name }
  await setFlag(FLAG, '--allow-org', space.slug)
  try {
    const nothing = settings({ counts: { waiting: 0, working: 0, ready: 0, failed: 0, off: 0, over_limit: 0 } })
    const server = await madeUpCode(own, { repositories: [], settings: nothing })
    await open(own, personal)
    await expect(own.locator('[data-look-in="nothing"]')).toContainText(words('nothing'))
    server.repositories = THREE
    server.settings = settings()
    await open(own, personal)
    await newChat(own)
    await ask(own, 'Where do we send mails to customers?')
    await expect(answers(own)).toHaveCount(1)
    expect(await own.locator('.code-chat').innerText()).not.toMatch(/organi[sz]ation|\badmins?\b|\bowners?\b|colleague/i)
  } finally {
    await own.goto('about:blank').catch(() => {})
    await setFlag(FLAG, '--remove-allow-org', space.slug)
    await context.close()
  }
})

/** Three repositories of the made-up shop at the Git host, each with its index. Answers with their full names, and the commit of each. */
async function realShop(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Record<keyof typeof SHOP, { fullName: string; commit: string }>> {
  const from = { 'shop-demo': 'hello-world', warehouse: 'specs-demo', 'mail-worker': 'billing-demo' } as const
  const { repositories } = await fakeGithub.installApp(org, { repositories: Object.values(from) })
  const made = {} as Record<keyof typeof SHOP, { fullName: string; commit: string }>
  for (const [name, source] of Object.entries(from) as Array<[keyof typeof SHOP, string]>) {
    const { fullName: before } = repositories.find((one) => one.fullName.endsWith(`/${source}`))!
    const fullName = `${before.split('/')[0]}/${name}`
    await fakeGithub.renameRepository(before, fullName)
    const commit = await fakeGithub.pushCommit(fullName, SHOP[name], 'The shop', { replace: true })
    await fakeGithub.sendWebhook('push', undefined, { repo: fullName })
    made[name] = { fullName, commit }
  }
  const api = platformClient(page.request)
  await expect.poll(async () => {
    const { items } = await api.call('codeIndex.list', { params: { orgId: org.id }, query: { limit: 50, state: 'wanted' } })
    return Object.values(made).map((one) => items.find((row) => row.fullName === one.fullName)?.index?.commit)
  }, { timeout: 300_000, intervals: [2_000] }).toEqual(Object.values(made).map((one) => one.commit))
  return made
}

test('with a real index: ask, ask further, open the line, and go on in a workspace that gets what was found', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(900_000)
  const reads = gate()
  const call = (name: string, args: Record<string, unknown>) => ({ toolCalls: [{ name, arguments: args }] })
  const SECOND = `The mail worker takes it out of the queue, \`mail-worker/${SEND}:19-23\`, and the shop puts it there, \`shop-demo/src/queue.ts:1\`. There is no \`shop-demo/src/mail.ts:4\`.`
  const model = await scriptedModel((body) => {
    const asked = lastUserText(body)
    const results = ((body as { messages: Array<{ role: string }> }).messages.length - 1) - (body as { messages: Array<{ role: string }> }).messages.findLastIndex((one) => one.role === 'user')
    if (asked.includes('Send refunds over the queue')) return { text: 'I will do it.' }
    if (asked.includes('Where do we send mails')) return results === 0 ? call('search_code', { query: 'smtp send mail customer' }) : results < 3 ? { ...call('read_file', { repository: 'mail-worker', path: SEND }), holdUntil: reads.promise } : { text: ANSWER }
    // what it named wrong is given back to it once, and it says the same
    if (asked.includes('not in the code')) return { text: SECOND }
    if (asked.includes('Who takes it')) return results === 0 ? call('who_uses', { name: 'queue' }) : { text: SECOND }
    if (asked.includes('Quickly')) return results === 0 ? call('search_code', { query: 'refund' }) : { text: `At \`warehouse/${REFUND}:137\`.` }
    return lastMessageRole(body) === 'user' ? { text: 'Hello.' } : undefined
  })
  const name = `direct/${model.model}`
  const api = platformClient(page.request)
  const params = { orgId: org.id }
  await api.call('ai.connections.create', { params, body: { slug: 'quick', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [name], defaultModel: name, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' } })
  const shop = await realShop(page, org, fakeGithub)

  try {
    await open(page, org)
    await expect(chips(page)).toHaveCount(3)
    await look(page).locator('label', { hasText: words('thorough') }).click()
    await ask(page, 'Where do we send mails to customers?')
    // it says what it looks at while it looks
    const now = chat(page).locator('[data-code-steps]')
    await expect(now).toContainText(words('step.search', { of: 'smtp send mail customer' }))
    await shot(page, 'looks')
    reads.open()
    await expect(answers(page)).toContainText('In two places.')
    await expect(answers(page).locator('[data-code-notes]')).toHaveCount(0)
    await expect(answers(page).locator('[data-code-rests]')).toHaveText(/^Read \d+ pieces in 3 repositories · \d+ seconds? · .*no machine was started$/)
    // the line, as it is at the commit that was pushed, and its page at the Git host
    const { fullName, commit } = shop['mail-worker']
    await link(page, `mail-worker/${SEND}:21`).click()
    await expect(panel(page)).toContainText(`main at ${commit.slice(0, 7)}`)
    await expect(panel(page).locator('[data-meant] code')).toHaveText(SHOP['mail-worker'][SEND]!.split('\n')[20]!.trim())
    const href = (await panel(page).getByRole('link').getAttribute('href'))!
    expect(href).toMatch(new RegExp(`/${fullName}/blob/${commit}/${SEND}#L21$`))
    await shot(page, 'real')
    await page.keyboard.press('Escape')

    // further: the chat knows what was said; a line that is not there is said to be missing
    await ask(page, 'Who takes it out of the queue?')
    await expect(answers(page)).toHaveCount(2)
    await expect(answers(page).last().locator('[data-code-lost]')).toContainText('shop-demo/src/mail.ts:4')
    await expect(link(page, `mail-worker/${SEND}:19-23`)).toBeVisible()
    await link(page, `mail-worker/${SEND}:19-23`).click()
    await expect(panel(page).locator('[data-meant]')).toHaveCount(5)
    await page.keyboard.press('Escape')

    // from the question to the first words
    const times: number[] = []
    await look(page).locator('label', { hasText: words('quick') }).click()
    for (let i = 0; i < 12; i++) {
      const count = await answers(page).count()
      await input(page).fill(`Quickly, ${i + 1}: where is a refund made?`)
      const from = Date.now()
      await input(page).press('Enter')
      await expect(answers(page)).toHaveCount(count + 1)
      times.push(Date.now() - from)
    }
    console.log(`[code questions] from the question to the words: ${percentile(times, 0.5)} ms (p50), ${percentile(times, 0.95)} ms (p95 of ${times.length})`)
    expect(percentile(times, 0.95)).toBeLessThan(3_000)
    expect((await api.call('workspaces.list', { params })).items).toEqual([])

    // on, where something can be changed. Nothing starts before the person says what
    await newChat(page)
    await ask(page, 'Where do we send mails to customers?')
    await expect(answers(page)).toHaveCount(1)
    // the made-up provider of this chat is not reached from a workspace, which has a model of its own
    await shareModel(org, model)
    await answers(page).getByRole('button', { name: words('goOn') }).click()
    await expect(input(page)).toBeFocused()
    await expect(chat(page).getByText(words('whatToChange'))).toBeVisible()
    await expect(look(page)).toHaveCount(0)
    // each of the three has one place: the one that is named first
    await expect(chat(page).getByText(en('cloud.cowork.direct.confirmRepo', { name: shop['shop-demo'].fullName }))).toBeVisible()
    await shot(page, 'goes-on')
    expect((await api.call('workspaces.list', { params })).items).toEqual([])
    await page.keyboard.type('Send refunds over the queue too')
    await page.keyboard.press('Enter')
    const found = `${REFUND}:140 in ${shop.warehouse.fullName} at ${shop.warehouse.commit.slice(0, 10)}`
    await expect.poll(() => model.requests.map(({ body }) => JSON.stringify(body)).some((body) => body.includes('Send refunds over the queue too') && body.includes(found)), { timeout: 240_000, intervals: [2_000] }).toBe(true)
    const { items } = await api.call('workspaces.list', { params })
    expect(items).toHaveLength(1)
    expect(items[0]!.repositories.map((one) => one.fullName)).toEqual([shop['shop-demo'].fullName])
    await shot(page, 'in-the-workspace')
  } finally {
    await page.goto('about:blank').catch(() => {})
    await deleteWorkspaces(org)
  }
})
