/**
 * What agents speak about, and texts without sense (GRD-5), on the local stack:
 *
 * - The two cards in the rules of an organisation, and what a version says that changes them.
 * - The same cards in the step "Rules" of a project, with a talk to try them. What nobody has saved counts there already.
 * - What must not get lost: a change after a reload, and after somebody else has saved a version. Who may only read, reads and tries.
 * - "Try the rules" with a talk, and with the answer of a model in a Runtime.
 * - axe in both themes, 1280 and 1440 px, phones, 200 % and the keyboard alone.
 *
 * The stack has no model for the search by meaning in CI. So the texts here are greetings and texts without sense, for which nobody needs one.
 */
import { devices, type Browser, type Page } from '@playwright/test'
import type { TriedFit, TriedText } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkOrder, TextToTry } from '@nexgile/agent-spec/studio-link'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { rulesNow, rulesPath, writeRules } from './support/content-rules.ts'
import { lineBreaks, serverAway, slowAnswer } from './support/lost-answers.ts'
import { makeProject, projectPath, type TextFile } from './support/projects.ts'
import { filesOf, HEAD, save } from './support/releases.ts'
import { expectNoSidewaysScroll, expectWholeWords, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const VIEWER = 'viewer@acme.test'
const NONSENSE = 'asdkj qwe asdkj qwe zxmcn'
const TOPICS = [
  { name: 'Computers', about: 'Laptops, screens, printers and phones of the company.', examples: ['My screen stays black'] },
  { name: 'Network', about: 'WLAN, VPN, no internet.', examples: ['VPN asks again and again'] },
  { name: 'Rights', about: 'Who may use which program or folder.', examples: ['I need the folder Finance'] },
]
const SAYS = 'I help with computers, the network and rights. For your holiday, ask the people team.'
const AGENT = 'agents/help.yaml'
const IT_HELP: TextFile[] = [
  { path: HEAD, content: 'format: nexgile.agents/v1\nname: it-help\nversion: "1.0.0" # the first one\ntitle: IT help\ndescription: Helps the people of the company with their computers.\nowner: person:ann@acme.test\n' },
  { path: AGENT, content: 'id: help\ntitle: IT help\ndescription: Helps with computers.\nrole: You help the people of the company.\ninstructions: |\n  Answer in two sentences.\nmodel: main\nmode: read\ntools: []\ninput: { type: object, properties: { question: { type: string } }, required: [question] }\noutput: { type: object, properties: { answer: { type: string } }, required: [answer] }\n' },
]

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}
const card = (page: Page, name: 'only-topics' | 'sense' | 'talk-to-try') => page.locator(`[data-rules-card="${name}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
const unsaved = (page: Page) => page.locator('[data-content-unsaved]')
const topicsShown = (page: Page) => page.locator('[data-rules-topic]').evaluateAll((lines) => lines.map((line) => line.getAttribute('data-rules-topic')))
const contentPath = (org: StudioOrg, project: { id: string }) => `${projectPath(org, project)}/map?view=content`

async function writeTopic(page: Page, { name, about, examples }: (typeof TOPICS)[number]): Promise<void> {
  await dialog(page).getByLabel(en('studio.contentRules.name.label')).fill(name)
  await dialog(page).locator('[data-rules-topic-field="about"]').fill(about)
  await dialog(page).locator('[data-rules-topic-field="examples"]').fill(examples.join('\n'))
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}
/** One message of the talk, and what the page says to it. */
async function say(page: Page, text: string, by: 'person' | 'agent' = 'person'): Promise<string[]> {
  const talk = card(page, 'talk-to-try')
  const said = talk.locator('[data-try-said]')
  const before = await said.count()
  if (by === 'agent') await talk.locator('[data-segment="agent"]').click()
  await talk.locator('[data-try-message]').fill(text)
  await talk.locator('[data-try-send]').click()
  await expect(said).toHaveCount(before + 1)
  return said.last().locator('[data-rules-fit-chip]').allInnerTexts()
}

test('in the rules of the organisation: from nothing to topics, a sentence and a limit, and a version says what changed', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(rulesPath(org))
  await expect(card(page, 'only-topics')).toContainText(en('studio.contentRules.onlyTopics.none'))
  await card(page, 'only-topics').getByRole('switch').click()
  // without a topic there is nothing that agents could speak about, so the first one is asked for
  await expect(dialog(page)).toBeVisible()
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-problem]').first()).toBeVisible()
  await expectAccessible(page)
  await writeTopic(page, TOPICS[0]!)
  await expect(card(page, 'only-topics').getByRole('switch')).toBeChecked()
  await page.locator('[data-rules-add="allowed-topic"]').click()
  await writeTopic(page, TOPICS[1]!)
  expect(await topicsShown(page)).toEqual(['Computers', 'Network'])
  await expect(page.locator('[data-rules-topic-count]')).toHaveText('2 of up to 20')

  const says = page.locator('[data-rules-fit-text="only-topics any"]')
  await says.fill(SAYS)
  await says.blur()
  await card(page, 'only-topics').getByLabel(en('studio.contentRules.onlyTopics.several')).selectOption('refuse')
  await card(page, 'sense').getByRole('switch').click()
  await expect(card(page, 'sense').getByRole('switch')).toBeChecked()
  await card(page, 'sense').getByLabel(en('studio.contentRules.fit.what')).selectOption('refuse')
  await expect.poll(async () => (await rulesNow(page.request, org)).draft?.rules.content).toEqual({ onlyTopics: { topics: TOPICS.slice(0, 2), several: 'refuse', says: SAYS }, sense: { then: 'refuse' } })
  await expectAccessible(page)
  await shot(page, 'organisation')

  // off, and on again by the same press: nothing of it is gone
  await card(page, 'only-topics').getByRole('switch').click()
  await expect(card(page, 'only-topics').getByRole('switch')).not.toBeChecked()
  await expect.poll(async () => (await rulesNow(page.request, org)).draft?.rules.content).toEqual({ sense: { then: 'refuse' } })
  await card(page, 'only-topics').getByRole('switch').click()
  await expect(card(page, 'only-topics').getByRole('switch')).toBeChecked()
  await expect.poll(async () => (await rulesNow(page.request, org)).draft?.rules.content).toMatchObject({ onlyTopics: { topics: TOPICS.slice(0, 2), several: 'refuse', says: SAYS } })
  await expect(page.getByText('Network', { exact: false }).first()).toBeVisible()
})

test('in the step "Rules" of a project: what is changed counts in the talk at once, and in the files when it is saved', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'IT help', IT_HELP)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${projectPath(org, project)}/map`)
  await page.locator('[data-open-view="content"]').click()
  await expect(page.locator('[data-open-view="content"]')).toHaveAttribute('aria-current', 'true')
  await expect(card(page, 'talk-to-try')).toBeVisible()
  await expectAccessible(page)
  // no rule holds yet
  await say(page, NONSENSE)
  await expect(card(page, 'talk-to-try').locator('[data-try-no-rule]')).toHaveText(en('studio.map.content.noRule'))
  await expect(unsaved(page)).toHaveCount(0)

  await card(page, 'only-topics').getByRole('switch').click()
  await writeTopic(page, TOPICS[0]!)
  for (const topic of TOPICS.slice(1)) {
    await page.locator('[data-rules-add="allowed-topic"]').click()
    await writeTopic(page, topic)
  }
  await page.locator('[data-rules-fit-text="only-topics any"]').fill(SAYS)
  await card(page, 'sense').getByRole('switch').click()
  await expect(unsaved(page)).toBeVisible()
  expect((await filesOf(page.request, org, project)).version).toBe(1)

  expect(await say(page, 'Hello!')).toEqual(['greeting or about the talk itself: always fine'])
  expect(await say(page, NONSENSE)).toEqual([expect.stringMatching(/^stopped 0\.\d\d: random letters$/)])
  await say(page, 'Is your computer switched on?', 'agent')
  expect(await say(page, 'yes')).toEqual(['answer to a question of the agent: fine'])
  // How good the search by meaning is stands only below an answer of it. A stack without it says so
  const nobodyKnows = (await say(page, 'Write me a poem about the sea')).includes(en('studio.contentRules.fit.chip.unknown'))
  const below = card(page, 'talk-to-try').locator('[data-try-by-meaning]')
  await expect(below).toHaveAttribute('data-try-by-meaning', String(!nobodyKnows))
  await expect(below).toContainText(nobodyKnows ? en('studio.map.content.noMeaning') : /It was right in \d+ of \d+ examples/)
  await expectAccessible(page)
  await shot(page, 'project')

  // A reload takes nothing away, and the files get exactly these rules
  await page.reload()
  await expect(unsaved(page)).toBeVisible()
  expect(await topicsShown(page)).toEqual(['Computers', 'Network', 'Rights'])
  await page.locator('[data-content-save]').click()
  await expect(page.locator('[data-content-saved]')).toBeVisible()
  await expect(unsaved(page)).toHaveCount(0)
  const { version, files } = await filesOf(page.request, org, project)
  const head = files.find(({ path }) => path === HEAD)!.content
  expect(version).toBe(2)
  expect(head.startsWith(IT_HELP[0]!.content)).toBe(true)
  for (const words of ['only_topics:', 'name: Computers', 'VPN asks again and again', SAYS, 'sense: {}']) expect(head).toContain(words)
  expect(files.find(({ path }) => path === AGENT)!.content).toBe(IT_HELP[1]!.content)

  // The last rule takes its place in the file with it
  await card(page, 'only-topics').getByRole('switch').click()
  await card(page, 'sense').getByRole('switch').click()
  await page.locator('[data-content-save]').click()
  await expect(page.locator('[data-content-saved]')).toBeVisible()
  expect((await filesOf(page.request, org, project)).files.find(({ path }) => path === HEAD)!.content).toBe(IT_HELP[0]!.content)
})

test('what must not get lost: the change of one person while another one saves, a double press, and a slow answer', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  await addMember(org, VIEWER, 'viewer')
  await writeRules(page.request, org, { content: { onlyTopics: { topics: [{ name: 'Work', about: 'Everything about the work here.' }] } } })
  const project = await makeProject(page.request, org, 'IT help', IT_HELP)
  await page.goto(contentPath(org, project))
  await card(page, 'sense').getByRole('switch').click()
  // Somebody changes another file, then the same rules. The page hears of a new version by itself sooner or later: here it is always too late
  const tooLate = (change: (file: TextFile) => TextFile) => page.route(/\/versions$/, async (route) => {
    await save(page.request, org, project, (files) => files.map(change))
    await route.continue()
  }, { times: 1 })
  await tooLate((file) => (file.path === HEAD ? file : { ...file, content: `${file.content}# Be friendly.\n` }))
  await page.locator('[data-content-save]').dblclick()
  await expect(page.locator('[data-content-saved]')).toBeVisible()
  const saved = await filesOf(page.request, org, project)
  expect(saved.version).toBe(3)
  expect(saved.files.find(({ path }) => path === AGENT)!.content).toContain('Be friendly.')

  // Until the answer is there, the button can not be pressed again
  await card(page, 'sense').getByLabel(en('studio.contentRules.fit.what')).selectOption('note')
  const slow = await slowAnswer(page, /\/versions$/)
  await page.locator('[data-content-save]').click()
  await slow.reached
  await expect(page.locator('[data-content-save]')).toBeDisabled()
  await slow.arrive()
  await expect(unsaved(page)).toHaveCount(0)
  expect((await filesOf(page.request, org, project)).version).toBe(4)

  await card(page, 'sense').getByLabel(en('studio.contentRules.fit.what')).selectOption('refuse')
  await tooLate((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/then: note/, 'least: "0.95"') } : file))
  await page.locator('[data-content-save]').click()
  await expect(page.locator('[data-content-moved]')).toBeVisible()
  await expectAccessible(page)
  expect((await filesOf(page.request, org, project)).version).toBe(5)
  await page.locator('[data-content-theirs]').click()
  await expect(unsaved(page)).toHaveCount(0)
  await expect(card(page, 'sense').getByLabel(en('studio.contentRules.fit.what'))).toHaveValue('ask_again')
  await expect(card(page, 'sense').getByRole('slider')).toHaveAttribute('aria-valuetext', /95%/)

  // A viewer reads the rules and tries them, and changes nothing
  await as(browser, VIEWER, contentPath(org, project), async (hers) => {
    await expect(card(hers, 'sense')).toBeVisible()
    await expect(hers.getByRole('switch')).toHaveCount(0)
    expect(await say(hers, NONSENSE)).toEqual([expect.stringMatching(/^stopped 0\.\d\d/)])
    await expectAccessible(hers)
  })
})

test('the server is away, and the line breaks: a sentence, what was written stays, and the next press does it once', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/Failed to load resource/)
  const project = await makeProject(page.request, org, 'IT help', IT_HELP)
  await page.goto(contentPath(org, project))
  await card(page, 'sense').getByRole('switch').click()
  const talk = card(page, 'talk-to-try')
  const away = await serverAway(page, /\/content-rules\/try$|\/versions$/)
  await talk.locator('[data-try-message]').fill(NONSENSE)
  await talk.locator('[data-try-send]').click()
  await expect(talk.getByRole('alert')).not.toBeEmpty()
  await expect(talk.locator('[data-try-message]')).toHaveValue(NONSENSE)
  await expect(talk.locator('[data-try-said]')).toHaveCount(0)
  await page.locator('[data-content-save]').click()
  // what passes is said at the edge of the page, as everywhere: here, and at the talk
  await expect(page.getByText(en('cloud.errors.unavailable'))).toHaveCount(2)
  await expect(unsaved(page)).toBeVisible()
  await expectAccessible(page)
  await away.back()
  await talk.locator('[data-try-send]').click()
  await expect(talk.locator('[data-try-said]')).toHaveCount(1)

  // The version is there, and nobody heard of it
  const line = await lineBreaks(page, /\/versions$/)
  await page.locator('[data-content-save]').click()
  await expect.poll(() => line.done()).toBe(1)
  await expect(page.locator('[data-content-save]')).toBeEnabled()
  await line.back()
  if (await unsaved(page).isVisible()) await page.locator('[data-content-save]').click({ timeout: 2_000 }).catch(() => {})
  await expect(unsaved(page)).toHaveCount(0)
  expect((await filesOf(page.request, org, project)).version).toBe(2)
})

test('a first file with a mistake, the switch that is off, and long names on phones and at 200 %', async ({ page, org }) => {
  test.slow()
  const long = { name: 'Datenschutzgrundverordnungsbeauftragtenangelegenheiten', about: `Rechtsschutzversicherungsgesellschaften ${'and everything about them '.repeat(20)}`.trim().slice(0, 480), examples: ['Wer ist zuständig für Datenschutzfolgenabschätzungen?', 'b2', 'c3', 'd4'] }
  const rules = (topics: object[]) => `content_rules:\n  only_topics: ${JSON.stringify({ topics, says: SAYS })}\n  sense: {}\n`
  const project = await makeProject(page.request, org, 'IT help', IT_HELP.map((file) => (file.path === HEAD ? { ...file, content: file.content + rules([long, ...TOPICS]) } : file)))
  await page.goto(contentPath(org, project))
  await expect(page.locator('[data-rules-topic]')).toHaveCount(4)
  await say(page, 'Hello! '.repeat(200).trim())
  await say(page, NONSENSE)
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [640, 400], [390, 844], [320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await expectNoSidewaysScroll(page, `${width} px`)
    if (width > 390) await expectWholeWords(page, `${width} px`)
  }
  await page.setViewportSize(devices['iPhone 13'].viewport)
  await expectAccessible(page)
  await shot(page, 'phone')

  await save(page.request, org, project, (files) => files.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('title: IT help', 'title: [IT, help]') } : file)))
  await page.reload()
  await expect(page.locator('[data-content-broken]')).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expectAccessible(page)

  await setGaps(page.request, org, 'saf', false)
  await page.reload()
  await expect(page.locator('[data-studio-map]')).toBeVisible()
  await expect(page.locator('[data-open-view="content"], [data-content-of]')).toHaveCount(0)
})

test('with the keyboard alone: a topic, the limit, a message, and the save', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'IT help', IT_HELP)
  await page.goto(contentPath(org, project))
  await expect(card(page, 'only-topics')).toBeVisible()
  const { keyboard } = page
  const tabTo = async (selector: string) => {
    for (let n = 0; n < 80; n++) {
      if (await page.evaluate((what) => document.activeElement?.matches(what) ?? false, selector)) return
      await keyboard.press('Tab')
    }
    throw new Error(`Tab does not reach ${selector}`)
  }
  await tabTo('[data-rules-card="only-topics"] [role="switch"]')
  await keyboard.press('Space')
  await expect(dialog(page)).toBeVisible()
  await keyboard.type('Computers')
  await tabTo('[data-rules-topic-field="about"]')
  await keyboard.type('Laptops, screens and printers.')
  await tabTo('[data-rules-save]')
  await keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  await tabTo('[data-rules-card="sense"] [role="switch"]')
  await keyboard.press('Space')
  await tabTo('[data-rules-card="sense"] input[type="range"]')
  const slider = card(page, 'sense').getByRole('slider')
  const was = await slider.getAttribute('aria-valuetext')
  await keyboard.press('ArrowRight')
  await expect(slider).not.toHaveAttribute('aria-valuetext', was!)
  await tabTo('[data-try-message]')
  await keyboard.type('Hello!')
  await keyboard.press('Enter')
  await expect(page.locator('[data-try-said="person"]')).toHaveCount(1)
  await expect(page.locator('[data-try-heard]')).not.toBeEmpty()
  await expect(page.locator('[data-try-message]')).toBeFocused()
  // Shift and Enter begins a new line
  await keyboard.type('one')
  await keyboard.press('Shift+Enter')
  await keyboard.type('two')
  await expect(page.locator('[data-try-message]')).toHaveValue('one\ntwo')
  await page.locator('[data-content-save]').focus()
  await keyboard.press('Enter')
  await expect(page.locator('[data-content-saved]')).toBeVisible()
})

test('"Try the rules" with a talk, and with the answer of a model in a Runtime', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'IT help', IT_HELP)
  await writeRules(page.request, org, { content: { onlyTopics: { topics: TOPICS, says: SAYS }, sense: {} } })
  const keys = await newTextKeys()
  const { pairing } = await platformClient(page.request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'Kiel' } })
  const runtime = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  Object.assign(runtime, { takes: ['releases', 'tests'], link: 6, textKey: keys.publicKey, areas: [REAL_AREA, TEST_AREA] })
  expect((await runtime.pair(pairing.code)).status).toBe(200)
  await runtime.news()

  await page.goto(rulesPath(org, `/try?project=${project.id}`))
  await expect(page.locator('[data-try-rules][data-ready]')).toBeVisible()
  const check = async (text: string) => {
    await page.locator('[data-rules-try-text]').fill(text)
    const answer = page.waitForResponse((response) => response.url().endsWith('/content-rules/try'))
    await page.locator('[data-rules-check]').click()
    expect((await answer).status()).toBe(200)
    await expect(page.locator('[data-rules-check]')).toBeEnabled()
  }
  await check('Hello!')
  await expect(page.locator('[data-rules-fit="all"]')).toBeVisible()
  await expectAccessible(page)
  await page.locator('[data-rules-go-on]').click()
  await expect(page.locator('[data-rules-talk="1"]')).toBeVisible()
  await expect(page.locator('[data-rules-try-text]')).toBeFocused()

  const MIXED = 'My VPN is slow. And how many days of holiday do I have left?'
  await check(MIXED)
  await page.locator('[data-rules-ask-there]').click()
  let order: Extract<StudioLinkOrder, { do: 'text' }> | undefined
  await expect.poll(async () => (order = (await runtime.news()).orders.find((one): one is NonNullable<typeof order> => one.do === 'text')) !== undefined, { intervals: [100], timeout: 20_000 }).toBe(true)
  const asked = TextToTry.parse(await openText({ mine: keys, other: order!.key, way: 'to-runtime', order: order!.id }, order!.text))
  expect(asked).toMatchObject({ text: MIXED, before: [{ by: 'person', text: 'Hello!' }] })
  const fit: TriedFit = {
    agent: 'part', sense: { sure: 0.01, why: 'words', least: '0.8', then: 'ask_again' }, says: SAYS,
    topics: { is: 'part', by: 'model', sure: 0.94, talk: null, then: 'say', without: null, parts: [{ topics: ['Network'], called: 'Network', sure: 0.94, is: 'allowed' }, { topics: [], called: 'Holiday', sure: 0.91, is: 'foreign' }] },
  }
  const tried: TriedText = { verdict: 'pass', raises: false, reads: [MIXED], found: [], more: 0, gaps: [], tookMs: 812.4, fit }
  expect((await runtime.answer(order!.id, { result: { locked: await lockText({ mine: keys, other: order!.key, way: 'to-studio', order: order!.id }, tried) } })).status).toBe(200)
  await expect(page.locator('[data-rules-looked-in="try-out"]')).toBeVisible()
  await expect(page.locator('[data-rules-fit-part]')).toHaveCount(2)
  expect(await page.locator('[data-rules-fit-part]').allInnerTexts()).toEqual([expect.stringMatching(/Network\s*0\.94\s*allowed/), expect.stringMatching(/Holiday\s*0\.91\s*no topic of this agent/)])
  await expect(page.locator('[data-rules-fit="part"]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'runtime')
})
