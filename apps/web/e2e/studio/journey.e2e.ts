/**
 * Company A of the acceptance (SHP-6, docs/agents/acceptance.md): an expert who writes no code gives Studio the written procedure for
 * refunds. The assistant asks and builds, people approve, try, test and release, and an operator takes the release into the Runtime of the
 * company. Then customers write. The line to Studio breaks, and the work goes on. Then the procedure changes: the Runtime stops the agent
 * by itself, until a new release says what holds now.
 *
 * Everything here is the real thing, but the two models, the finance system and the people are made up (infra/acceptance/world.ts,
 * support/refund-desk.ts). Studio is the local stack with runner containers (docs/cloud/local-stack.md).
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { devices, mergeTests, type Browser, type BrowserContextOptions, type Page } from '@playwright/test'
import { databaseAdmin, REPOSITORY, test as companyTest, type Company, type Step } from '../../../agent-console/e2e/support/company.ts'
import { expect, signInAs, test as webTest, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { stack } from '../support/stack.ts'
import { steady } from '../support/waits.ts'
import { Hands } from './support/hands.ts'
import { shareModel } from './support/model.ts'
import { projectPath } from './support/projects.ts'
import { POLICY, policyFile, policyText, refundAssistant, wordsOf, type Language } from './support/refund-desk.ts'
import { filesOf } from './support/releases.ts'
import { closeStudio, openStudio, studioPaths } from './support/studio.ts'

const test = mergeTests(webTest, companyTest)
/** A button that is not there is a mistake at once, and not after the whole time of the journey. */
test.use({ studio: stack.api, actionTimeout: 15_000 })

const FINANCE = '/areas/finance'
const main = (page: Page) => page.getByRole('main')
/** The inbox takes no decision in its first moment: a second click of a double click on the page before could still come. */
const settled = (page: Page) => steady(() => page.url(), 750)
/** The first answer of an organisation waits until its workspace has started. */
const FIRST_ANSWER = 180_000

interface Way {
  language: Language
  hasMouse: boolean
  isSlow: boolean
}
const WAYS: Array<[name: string, way: Way]> = [
  ['', { language: 'en', hasMouse: true, isSlow: false }],
  [', in German and with the keyboard alone', { language: 'de', hasMouse: false, isSlow: false }],
  [', on a slow network, and two people decide at the same moment', { language: 'en', hasMouse: true, isSlow: true }],
]

for (const [name, way] of WAYS)
  test(`company A: from a written procedure to cases that are decided, and to the next version of it${name}`, { tag: '@company' }, async ({ page, org, addMember, scriptedModel, consoleGuard, browser, company, step }) => {
    test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    test.setTimeout(15 * 60_000)
    // Docker adds and removes the networks of runners while the page loads (support/workspace.ts)
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await openStudio(page.request, org)
    try {
      await shareModel(page.request, org, await scriptedModel(refundAssistant(way.language)))
      await addMember(org, 'admin@acme.test', 'admin')
      await journey({ olivia: page, org, browser, company, step }, way)
    } finally {
      await closeStudio(page.request, org)
    }
  })

async function journey({ olivia, org, browser, company, step }: { olivia: Page; org: TestOrg; browser: Browser; company: Company; step: Step }, { language, hasMouse, isSlow }: Way): Promise<void> {
  const { world } = company
  const words = wordsOf(language)
  company.isSlow = isSlow
  const context: BrowserContextOptions = { locale: language === 'de' ? 'de-DE' : 'en-US' }
  const text = consoleTexts(language)

  /** Somebody at Studio, signed in a moment ago, because approving and signing need that. */
  const atStudio = async (email: string, path: string): Promise<Hands> => {
    const own = await browser.newContext(context)
    if (isSlow) await company.slowDown(own)
    const page = await own.newPage()
    await signInAs(page, email, path, { fresh: true })
    return new Hands(page, hasMouse)
  }
  const atConsole = async (name: string, more: BrowserContextOptions = {}): Promise<Hands> => new Hands((await company.signIn(browser, name, { ...more, ...context })).page, hasMouse)

  const adam = await atStudio('admin@acme.test', studioPaths.home(org.slug))
  const { page } = adam
  const version = () => page.locator('[data-project-version]')
  const project = await step('Adam, expert', 'gives the assistant the written procedure, and says what he wants', async () => {
    await adam.press(page.locator('[data-studio-new]'))
    await adam.write(page.getByRole('dialog').getByRole('textbox').first(), words.project)
    await page.keyboard.press('Enter')
    await adam.press(page.locator('[data-to-assistant]'))
    await expect(page.locator('[data-studio-assistant][data-ready]')).toBeVisible()
    await adam.give(page.locator('[data-assistant-attach]'), [policyFile(language, 500)])
    await expect(page.locator('[data-assistant-document="ready"]')).toContainText(POLICY)
    await adam.write(page.locator('[data-assistant-text]'), words.ask)
    await adam.press(page.locator('[data-assistant-send]'))
    await expect(page.locator('[data-reading="done"]')).toBeVisible({ timeout: FIRST_ANSWER })
    return { id: /projects\/([0-9a-f-]{36})/.exec(page.url())![1]! }
  })

  await step('Adam, expert', 'answers what the procedure leaves open, and takes the draft', async () => {
    const card = page.locator('[data-questions-state="open"]')
    await expect(card).toBeVisible({ timeout: 60_000 })
    for (const [question, answer] of [words.day, words.late]) {
      await expect(card).toContainText(question)
      await adam.mark(card.getByRole('radio', { name: answer }))
    }
    await adam.press(card.locator('[data-questions-submit]'))
    await expect(page.locator('[data-assistant-message="assistant"]').last()).toContainText(words.built, { timeout: 90_000 })
    await adam.press(page.locator('[data-draft-take]'))
    await expect(page.locator('[data-assistant-saved="2"]')).toBeVisible()
    const { files } = await filesOf(page.request, org, project)
    expect(files.map(({ path }) => path)).toContain('workflows/refund.yaml')
  })

  const olivias = await atStudio('owner@acme.test', projectPath(org, project))
  const boss = olivias.page
  /** Goes to a view of the project, as the links of its page do it. */
  const goTo = async (hands: Hands, view: string) => {
    if (!hands.page.url().includes(project.id)) {
      await hands.press(hands.page.locator(`main a[href="${studioPaths.home(org.slug)}"]`).first())
      await hands.press(hands.page.locator(`[data-studio-project-row="${project.id}"] a`).first())
    }
    await hands.press(hands.page.locator(`a[href="${projectPath(org, project)}${view && `/${view}`}"]`).last())
  }
  /** Goes through the map and approves each entry that waits. */
  const approveAll = async (hands: Hands) => {
    await goTo(hands, 'map')
    const total = hands.page.locator('[data-map-total]')
    await expect(total).toBeVisible()
    await hands.press(hands.page.locator('[data-map-begin]'))
    for (;;) {
      const entry = hands.page.locator('[data-map-entry]')
      const start = hands.page.locator('[data-map-start]')
      await expect(entry.or(start).first()).toBeVisible()
      if (await start.isVisible()) return
      const key = await entry.getAttribute('data-map-entry')
      await hands.press(hands.page.locator('[data-decide="approve"]'))
      await expect(hands.page.locator(`[data-map-entry="${key}"]`)).toHaveCount(0)
    }
  }
  /** What the map says about an entry. An approval is for exactly what the owner read, whatever the file says. */
  const stateOf = async (kind: 'read' | 'action', entryId: string) => (await platformClient(page.request).call('studio.map.get', { params: { orgId: org.id, projectId: project.id, kind, entryId } })).state

  await step('Adam, expert', 'reads each entry of the business map beside its source, and approves it', async () => {
    await approveAll(adam)
    expect(await stateOf('read', 'get-invoice')).toBe('approved')
    expect(await stateOf('action', 'book-refund')).toBe('draft')
  })

  await step('Olivia, second person', 'approves the refund too, because money that is gone does not come back', async () => {
    await approveAll(olivias)
    expect(await stateOf('action', 'book-refund')).toBe('approved')
  })

  await step('Olivia, administrator', 'makes the key of the company, starts the Runtime and joins it with Studio', async () => {
    await goTo(olivias, 'releases')
    await olivias.press(boss.locator('[data-open-key], [data-no-key] a').first())
    await olivias.write(boss.locator('[data-key-page]').getByRole('textbox').first(), 'Berlin')
    await boss.keyboard.press('Enter')
    await expect(boss.locator('[data-key-page="studio"]')).toBeVisible()
    const publicKey = await boss.locator('[data-signing-key]').first().getByText('-----BEGIN PUBLIC KEY-----').innerText()
    await company.tell('document', { name: `${POLICY}.md`, text: policyText(language, 500) })
    await company.tell('start', { publicKey: `${publicKey.trim()}\n` })

    await boss.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await olivias.press(boss.locator('[data-connect-runtime]'))
    const dialog = boss.locator('[data-settings-dialog="studio-connect-runtime"]')
    await olivias.write(dialog.getByRole('textbox'), 'Berlin')
    await boss.keyboard.press('Enter')
    const command = await boss.locator('[data-told="command"] dd').first().innerText()
    const paired = await company.tell('pair', { code: /--code (\S+)$/.exec(command)![1]! })
    expect(paired.exit, paired.said).toBe(0)
    await expect(dialog.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 30_000 })
    await boss.keyboard.press('Escape')
    // the Runtime says what it has, and a draft can be tried from then on
    await expect(boss.locator('[data-runtime-area="try-out"]')).toBeVisible({ timeout: 45_000 })
  })

  await step('Adam, expert', 'lowers the limit of a day on the canvas', async () => {
    await goTo(adam, '')
    await adam.press(page.locator('[data-step="book"]'))
    const howMuch = page.locator('[data-step-details="book"] [data-question="limit"]')
    await adam.press(howMuch.getByRole('button'))
    await adam.write(howMuch.locator('[data-field="limit.max"]').getByRole('textbox'), '3000.00')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
    const { files } = await filesOf(page.request, org, project)
    expect(files.find(({ path }) => path === 'ontology/actions/book-refund.yaml')!.content).toMatch(/max: "?3000\.00/)
    // whoever approved the old limit did not approve this one
    expect(await stateOf('action', 'book-refund')).toBe('draft')
  })

  const field = (id: string) => page.locator(`[data-input-field="${id}"]`)
  await step('Adam, expert', 'tries the draft with a letter, and says yes himself, in the finance system for tests', async () => {
    await goTo(adam, 'try')
    await adam.write(field('letterId'), 'try-1')
    await adam.write(field('customerId'), 'cus-1004')
    await adam.write(field('letter'), words.letters.large.replace('inv-1', 'inv-1012'))
    await adam.press(page.locator('[data-start-try]'))
    const ask = page.locator('[data-try-ask]')
    await expect(ask).toContainText(/500[.,]01/, { timeout: 60_000 })
    await adam.press(ask.locator('[data-say-yes]'))
    await expect(page.locator('[data-try-result="done"]')).toBeVisible({ timeout: 60_000 })
    const amounts = async (of?: string) => (await company.books(of)).refunds.filter(({ invoiceId }) => invoiceId === 'inv-1012').map(({ amount }) => amount)
    expect(await amounts(world.tries!)).toEqual(['500.01'])
    expect(await amounts()).toEqual([])
  })

  await step('Adam, expert', 'makes tests out of the refunds that people decided last year', async () => {
    await goTo(adam, 'tests')
    await adam.press(page.locator('[data-new-set]'))
    await adam.write(page.locator('[data-set-title]'), words.past.title)
    await adam.choose(page.locator('[data-set-tested]'), words.allowed[0])
    await adam.press(page.locator('[data-save-set]'))
    await expect(page.locator('[data-tests-view="file"][data-ready]')).toBeVisible()
    await adam.give(page.locator('[data-tests-part="file"]').getByRole('button').first(), [{ name: 'refunds.csv', mimeType: 'text/csv', buffer: Buffer.from(words.past.file) }])
    await expect(page.locator('[data-file-rows="4"]')).toBeVisible()
    for (const [name, column] of [['input.is_paid', words.past.columns[0]], ['decision.allowed', words.past.columns[1]]] as const) await adam.choose(page.locator(`[data-source-of="${name}"] select`).first(), column)
    await adam.press(page.locator('[data-show-cases]'))
    const cases = page.locator('[data-tests-part="cases"]')
    await expect(cases.locator('[data-found-cases="2"]')).toBeVisible()
    await adam.press(cases.locator('[data-keep-cases]'))
    // once somebody paid an open invoice back: who was right?
    await adam.press(page.locator('[data-to-cases]'))
    const question = page.locator('[data-case]')
    await expect(question).toHaveCount(1)
    await adam.mark(question.locator('[data-who="rule"]'))
    await adam.press(question.locator('[data-save-decision]'))
    await expect(question.locator('[data-case-result="passed"]')).toBeVisible()
  })

  await step('Adam and Olivia', 'approve the refund with its new limit', async () => {
    await approveAll(adam)
    await approveAll(olivias)
    expect(await stateOf('action', 'book-refund')).toBe('approved')
  })

  /** Somebody at a terminal runs the tests of the newest version, and gives the expert the report. */
  const testsOf = async (version: string, before: string | null): Promise<{ name: string; mimeType: string; buffer: Buffer }> => {
    const folder = join(world.folder, `refund-${version}`)
    const { files } = await filesOf(page.request, org, project)
    for (const { path, content } of files) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), content)
    }
    writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:
  ledgerly:
    kind: http
    settings: { url: "${world.business}/ledgerly", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "${world.business}/_dev/worlds", system: ledgerly }
models:
  connections:
    played: { kind: openai-compatible, address: "${world.model}", key: none }
  roles:
    main: { connection: played, model: scripted, prices: { input: "0", output: "0" } }
  exchangeRates: { EUR: "1.10" }
`)
    const args = ['test', '.', '--report', `../refund-${version}.json`, '--by', 'person:adam@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts'), ...(before ? ['--before', before] : [])]
    const { exit, said } = await company.command(args, folder, { TEST_DATABASE_URL: databaseAdmin(), LEDGERLY_KEY: 'made-up-ledgerly-key' })
    expect(exit, said).toBe(0)
    return { name: `refund-${version}.json`, mimeType: 'application/json', buffer: readFileSync(join(world.folder, `refund-${version}.json`)) }
  }
  const release = () => page.locator('article[data-release]')
  const askForRelease = async (version: string, before: string | null) => {
    const report = await testsOf(version, before)
    await goTo(adam, 'releases')
    await adam.give(page.locator('[data-add-report]').getByRole('button').first(), [report])
    await expect(page.locator('[data-test-report="passed"]')).toBeVisible()
    await adam.write(page.locator('[data-release-words="ask"]'), words.releases.ask)
    await adam.press(page.locator('[data-ask-form="real"]').getByRole('button'))
    await expect(release()).toHaveAttribute('data-state', 'asked')
  }
  const approveAndSign = async (): Promise<string> => {
    await goTo(olivias, 'releases')
    await olivias.press(boss.locator('[data-open-request] [data-open-release]'))
    await expect(boss.locator('[data-report-rule="nothing_forbidden"]')).toHaveAttribute('data-outcome', 'held')
    await olivias.write(boss.locator('[data-release-words="review"]'), words.releases.review)
    await olivias.press(boss.locator('[data-approve]'))
    await olivias.press(boss.locator('[data-sign-release]'))
    await expect(boss.locator('article[data-release]')).toHaveAttribute('data-state', 'published')
    const file = join(world.folder, `${randomUUID()}.release.tar.gz`)
    const download = boss.waitForEvent('download')
    await olivias.press(boss.locator('[data-release-file]'))
    await (await download).saveAs(file)
    return file
  }

  await step('Adam, expert', 'lets the tests run and asks for a release', () => askForRelease('1.0.0', null))
  const first = await step('Olivia, second person', 'reads what the release does and what its tests say, approves it and signs it', approveAndSign)
  // whoever asked sees it without doing anything, and "it waits for a second person" is gone
  await expect(release()).toHaveAttribute('data-state', 'published', { timeout: 30_000 })
  await expect(page.locator('[data-release-done]')).toBeEmpty()

  const mia = await atConsole('Mia Member')
  const install = async (version: string) => {
    await mia.page.goto(`${world.address}${FINANCE}/releases`)
    // the Runtime hears of a release within seconds
    await expect(async () => {
      await mia.page.reload()
      await expect(mia.page.getByRole('button', { name: text('agents.studio.install', { release: `refund ${version}` }) })).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 90_000 })
    await mia.press(mia.page.getByRole('button', { name: text('agents.studio.install', { release: `refund ${version}` }) }))
    await mia.press(mia.page.getByRole('region', { name: text('agents.releases.all') }).getByRole('link', { name: new RegExp(version.replaceAll('.', '\\.')) }).first())
    const activate = main(mia.page).getByRole('button', { name: text('agents.release.activate', { release: version }) })
    await mia.press(activate)
    const dialog = mia.page.getByRole('dialog')
    await mia.write(dialog.getByRole('textbox').first(), words.releases.review)
    await mia.press(dialog.getByRole('button', { name: text('agents.release.activate.now') }))
    await expect(activate).toHaveCount(0)
  }
  await step('Mia, operator', 'takes the release out of Studio and activates it in the Console', () => install('1.0.0'))

  const owner = await company.signIn(browser, 'Olivia Owner', context)
  const hers = new Hands(owner.page, hasMouse)
  await step('Olivia, administrator', 'says who answers for the agent and for the workflow, and gives both the books', async () => {
    // The Runtime knows a person from their first sign-in on
    await (await atConsole('Adam Admin')).page.context().close()
    await owner.page.goto(`${world.address}${FINANCE}/access`)
    for (const title of [words.titles.agent, words.project]) {
      await hers.press(owner.page.getByRole('button', { name: text('identities.give.of', { name: title }), exact: true }))
      const form = owner.page.getByRole('form', { name: text('identities.form', { name: title }) })
      await hers.choose(form.getByLabel(text('identities.sponsor')), 'Adam Admin (admin@acme.test)')
      await settled(owner.page)
      await hers.press(form.getByRole('button', { name: text('identities.save') }))
      await expect(form).toHaveCount(0)
    }
    await expect(owner.page.getByRole('button', { name: text('identities.give') })).toHaveCount(0)
  })
  const mailbox = await step('Olivia, administrator', 'makes a key for the program that reads the mailbox of the shop', async () => {
    await hers.press(owner.page.getByRole('button', { name: text('keys.make'), exact: true }))
    const form = owner.page.getByRole('form', { name: text('keys.make') })
    await hers.write(form.getByLabel(text('keys.name')), words.mailbox)
    await hers.mark(form.getByRole('radio', { name: new RegExp(`^${text('role.builder')}`) }))
    await settled(owner.page)
    await hers.press(form.getByRole('button', { name: text('keys.make.now') }))
    const shown = owner.page.getByRole('region', { name: text('keys.made', { name: words.mailbox }) })
    const key = await shown.locator('code').innerText()
    await hers.press(shown.getByRole('button', { name: text('keys.kept') }))
    return key
  })
  /** The program that reads the mailbox of the shop. */
  const letter = async (letterId: string, customerId: string, body: string): Promise<string> => {
    const response = await fetch(`${world.address}/api/v1${FINANCE}/workflows/refund/runs`, { method: 'POST', headers: { authorization: `Bearer ${mailbox}`, 'content-type': 'application/json' }, body: JSON.stringify({ input: { letterId, customerId, letter: body } }) })
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
    return ((await response.json()) as { runId: string }).runId
  }
  const run = (id: string) => owner.call('GET', `${FINANCE}/runs/${id}`)
  const reaches = (id: string, state: string, about: string | null = null) =>
    expect.poll(async () => { const { state: now, waitsFor: [one] } = await run(id); return [now, one?.about ?? null] }, { timeout: 15_000 }).toEqual([state, about])
  const booked = async () => Object.fromEntries((await company.books()).refunds.filter(({ id }) => !seeded.has(id)).map(({ invoiceId, amount }) => [invoiceId, amount]))
  const seeded = new Set((await company.books()).refunds.map(({ id }) => id))

  await step('The line', 'to Studio breaks', () => company.tell('cut'))

  const large = await step('Customers', 'write: one refund is booked, one is refused, and one waits for a person', async () => {
    const [small, open, large] = [
      await letter('letter-1', 'cus-1001', words.letters.small.replace('inv-1', 'inv-1001')),
      await letter('letter-2', 'cus-1002', words.letters.small.replace('inv-1', 'inv-1004')),
      await letter('letter-3', 'cus-1004', words.letters.large.replace('inv-1', 'inv-1012')),
    ]
    await reaches(small, 'done')
    await reaches(open, 'done')
    await reaches(large, 'waiting', 'approval')
    expect(await booked()).toEqual({ 'inv-1001': '120.00' })
    return large
  })

  /** Opens the one approval that waits, up to the button that says yes. */
  const approval = async (hands: Hands, amount: RegExp) => {
    await hands.page.goto(`${world.address}${FINANCE}/inbox`)
    await hands.press(main(hands.page).getByRole('listitem').filter({ hasText: words.titles.book }).getByRole('link'))
    const yes = main(hands.page).getByRole('button', { name: amount })
    await expect(yes).toBeVisible()
    await settled(hands.page)
    return yes
  }
  await step('Eddie, finance lead', 'approves the large refund on his phone, without a line to Studio', async () => {
    const eddie = await atConsole('Eddie Editor', { ...devices['iPhone 13'], defaultBrowserType: undefined, isMobile: undefined } as object)
    const yes = await approval(eddie, /500[.,]01/)
    if (isSlow) {
      // Adam leads the team with him, and says yes in the same moment
      const second = await atConsole('Adam Admin')
      const other = await approval(second, /500[.,]01/)
      await Promise.all([eddie.press(yes), second.press(other)])
      const late = [eddie.page, second.page].map((one) => one.getByText(text('inbox.late')))
      await expect.poll(async () => (await Promise.all(late.map((one) => one.count()))).filter(Boolean).length).toBe(1)
    } else await eddie.press(yes)
    await reaches(large, 'done')
    expect(await booked()).toEqual({ 'inv-1001': '120.00', 'inv-1012': '500.01' })
  })

  await step('Victor, auditor', 'reads who decided about the large refund, and checks the record', async () => {
    const victor = await atConsole('Victor Viewer')
    await victor.page.goto(`${world.address}${FINANCE}/runs/${large}`)
    await expect(main(victor.page)).toContainText(new RegExp(text('runs.story.approvalGiven', { people: '(Eddie Editor|Adam Admin)', tool: `.${words.titles.book}.` })))
    await victor.press(victor.page.getByRole('button', { name: text('runs.proof.check') }))
    await expect(main(victor.page)).toContainText(new RegExp(text('runs.proof.good_other', { count: '\\d+', at: '' })))
    await expect(victor.page.getByRole('button', { name: words.titles.book })).toHaveCount(0)
  })

  await step('The line', 'to Studio is back, and Olivia sees that the Runtime is there again', async () => {
    await company.tell('mend')
    await boss.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await expect(boss.locator('[data-runtime][data-state="connected"] [data-runtime-area="finance"]')).toContainText('refund 1.0.0', { timeout: 90_000 })
  })

  const changes = async () => (await owner.call('GET', `${FINANCE}/source-changes`)).changes.map(({ entry, state }: any) => [entry.id, state])
  await step('The finance team', 'writes a new limit into its procedure, and a day later the Runtime does not use the old one any more', async () => {
    await expect.poll(() => company.tell('hasLooked'), { timeout: 90_000, intervals: [1_000] }).toBe(true)
    await company.tell('document', { name: `${POLICY}.md`, text: policyText(language, 200) })
    await company.tell('aDayLater')
    await expect.poll(changes, { timeout: 90_000, intervals: [1_000] }).toEqual([['book-refund', 'stopped']])
  })

  await step('Eddie, finance lead', 'hears that a refund was not booked, and looks after the customer himself', async () => {
    const stopped = await letter('letter-4', 'cus-1003', words.letters.some.replace('inv-1', 'inv-1011'))
    await reaches(stopped, 'waiting', 'question')
    expect(await booked()).toEqual({ 'inv-1001': '120.00', 'inv-1012': '500.01' })
    const eddie = await atConsole('Eddie Editor')
    await eddie.page.goto(`${world.address}${FINANCE}/inbox`)
    await eddie.press(main(eddie.page).getByRole('listitem').filter({ hasText: words.titles.failed }).getByRole('link'))
    await eddie.write(main(eddie.page).getByRole('textbox'), words.releases.wait)
    await settled(eddie.page)
    await eddie.press(main(eddie.page).getByRole('button', { name: text('inbox.question.send') }))
    await reaches(stopped, 'done')
  })

  await step('Adam, owner of the refund', 'reads in the Console which sentence is gone', async () => {
    const own = await atConsole('Adam Admin')
    await own.page.goto(`${world.address}${FINANCE}/sources`)
    await own.press(main(own.page).getByRole('link', { name: words.titles.book }))
    await expect(main(own.page)).toContainText(POLICY)
    await expect(main(own.page)).toContainText(words.pages(500)[2]![0]!)
  })

  await step('Adam, expert', 'gives the assistant the new procedure, and takes what it changes', async () => {
    await goTo(adam, 'assistant')
    await adam.give(page.locator('[data-assistant-attach]'), [policyFile(language, 200)])
    await expect(page.locator('[data-assistant-document="ready"]')).toContainText(POLICY)
    await adam.write(page.locator('[data-assistant-text]'), words.again)
    await adam.press(page.locator('[data-assistant-send]'))
    await expect(page.locator('[data-assistant-message="assistant"]').last()).toContainText(words.changed, { timeout: FIRST_ANSWER })
    await adam.press(page.locator('[data-draft-take]'))
    await expect(page.locator('[data-assistant-saved]')).toBeVisible()
    const action = (await filesOf(page.request, org, project)).files.find(({ path }) => path === 'ontology/actions/book-refund.yaml')!.content
    // the limit of the canvas is still there
    expect(action).toMatch(/max: "?3000\.00/)
    expect(action).toContain(words.pages(200)[2]![0]!)
  })
  await step('Adam and Olivia', 'approve the refund with the new sentence', async () => {
    if (isSlow) await Promise.all([approveAll(adam), approveAll(olivias)])
    else {
      await approveAll(adam)
      await approveAll(olivias)
    }
    expect(await stateOf('action', 'book-refund')).toBe('approved')
  })
  await step('Adam, expert', 'lets the tests run beside the old version, and asks for the next release', () => askForRelease('1.1.0', first))
  await step('Olivia, second person', 'reads what is different, approves it and signs it', approveAndSign)
  await step('Mia, operator', 'takes the new version out of Studio and activates it', () => install('1.1.0'))

  // The Runtime looks at the sources of a new release within a minute. Until then the refund counts as outdated
  await step('Adam, owner of the refund', 'sees that the refund and its procedure say the same again', () => expect.poll(changes, { timeout: 90_000, intervals: [1_000] }).toEqual([]))

  await step('The customer', 'writes again: now a person has to agree, and the money goes back', async () => {
    const again = await letter('letter-5', 'cus-1003', words.letters.some.replace('inv-1', 'inv-1011'))
    await reaches(again, 'waiting', 'approval')
    const eddie = await atConsole('Eddie Editor')
    await eddie.press(await approval(eddie, /300[.,]00/))
    await reaches(again, 'done')
    expect(await booked()).toEqual({ 'inv-1001': '120.00', 'inv-1011': '300.00', 'inv-1012': '500.01' })
  })

  await step('Olivia, administrator', 'starts the Runtime anew, and reads in Studio what it did, also while the line was cut', async () => {
    // It tells its numbers when it starts, and then every five minutes
    await company.tell('stop')
    await company.tell('start')
    await boss.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await expect(async () => {
      await boss.reload()
      await olivias.press(boss.locator('[data-runtime-numbers]'))
      await expect(boss.locator('[data-numbers-row="finance refund"]').getByRole('cell').first()).toHaveText('5', { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
  })
}

/** The Console's texts in the language of the person, as they read them. */
function consoleTexts(language: Language): (key: string, values?: Record<string, string>) => string {
  const texts = JSON.parse(readFileSync(join(REPOSITORY, `apps/agent-console/src/i18n/locales/${language}.json`), 'utf8')) as Record<string, string>
  return (key, values = {}) => {
    if (texts[key] === undefined) throw new Error(`The Console has no text ${key}`)
    return texts[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '')
  }
}
