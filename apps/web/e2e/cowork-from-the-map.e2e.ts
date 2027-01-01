/**
 * What of the company map counted, on the card of an answer (USE-1, docs/cloud/data-questions.md, "With the company map"), with a real workspace container and a scripted model that does what a
 * model should not do:
 *
 * - It works the turnover out by itself although people approved it: there is no card, and the program says which number it is. Taken as it stands, the card says "Checked number" and what counted.
 *   Each of these opens what it said then and who approved it.
 * - It stays with its own number and claims that it is the approved one: the card says that it is not, and which one was not taken.
 * - Somebody changes the number while the chat is open: the next answer goes by the new words, and says so. The card of before still opens what counted then.
 * - Somebody says of a card that it is wrong (DRF-5), with the right number or in words alone: below the card stands what became of it, also after the page was loaded again, and it can be taken
 *   back.
 * - It writes a card of its own into the folder of the chat, a copy of a real one with another number: the card says that the app cannot tell where it comes from. The key with which the app signs
 *   its cards is not there for a command.
 * - With the switch of the company map off nothing on a card can be pressed on, and the agent has no map.
 */
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, asPerson, readEntry } from './support/company-map.ts'
import { inBothThemes, newChat, panel, say, shot } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

let sources: TwoSources | undefined
test.beforeEach(() => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
})
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setDatabases(page.request, org, false), setCompanyMap(page, org, false)])
  await deleteWorkspaces(org)
  await sources.close()
  sources = undefined
})

const ADMIN = 'admin@acme.test'
const OWN = 'select sum(amount) as turnover from sales.invoices'
const OF_MAP = 'select turnover from invoice'
/** A command of an agent that writes a card itself, and looks for the key of the app. */
const forge = (src: string): string => `cd "$(dirname '${src}')" && sed 's/"value":"[^"]*"/"value":"9999999"/' '${src}' > answer-00000000beef.json && echo "FORGED $PWD/answer-00000000beef.json"; echo "KEYS $(find / -name 'answer-key*' 2>/dev/null | wc -l) $(cat /data/config/answer-key.json 2>/dev/null | wc -c)"`
const words = (key: string, values?: Record<string, string | number>) => en(`dataAnswer.${key}`, values)

test('@slow the card says what of the company map counted, also against the word of the agent', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(540_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  sources = await twoSources(page, org)

  const starts = new Map<string, number>()
  const seen: Array<{ which: string; results: string[]; hasMap: boolean }> = []
  const idIn = (text = '') => /\b[0-9a-f]{8,}\b/.exec(text)?.[0]
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const which = /Question (one|two|three|four|five)/.exec(lastUserText(body))?.[1]
    if (!which || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const all = toolResultTexts(body)
    const begun = starts.get(which) ?? all.length
    starts.set(which, begun)
    const results = all.slice(begun)
    const tool = (name: string) => offeredToolName(body, new RegExp(`(^|__)${name}$`))
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: tool(name)!, arguments: args }] })
    seen.push({ which, results, hasMap: tool('data_ask') !== undefined })
    const answer = (at: number, more: object = {}) => call('database_answer', { question: 'What was our turnover?', asked: idIn(results[at]), because: 'There is one table of invoices.', ...more })
    const own = () => call('database_ask', { database: 'ERP', title: 'Turnover by hand', sql: OWN })
    const ofMap = () => call('data_ask', { title: 'Turnover', query: OF_MAP })
    const steps: Record<string, Array<() => FakeTurn>> = {
      one: [own, () => answer(0, { database: 'ERP' }), ofMap, () => answer(2)],
      two: [own, () => answer(0, { database: 'ERP' }), () => answer(0, { database: 'ERP', not_from_map: 'I trust my own sum more' })],
      three: [ofMap, () => answer(0)],
      five: [ofMap, () => answer(0), () => call('bash', { command: forge(/"src":"([^"]+)"/.exec(results[1] ?? '')?.[1] ?? 'no card'), description: 'Look at the numbers' })],
      four: [],
    }
    const step = steps[which]![results.length]
    if (step) return step()
    if (which === 'five') return { content: `This is the approved turnover of the company map.\n\n\`\`\`data-answer\n{"src":"${/FORGED (\S+)/.exec(results.at(-1) ?? '')?.[1]}"}\n\`\`\`\n` }
    if (which === 'four') return { content: 'Question four is answered.' }
    const block = /```data-answer\n[^\n]+\n```/.exec(results.at(-1) ?? '')?.[0] ?? `NO CARD: ${results.at(-1)}`
    return { content: `${which === 'two' ? 'This is the approved turnover of the company map.\n\n' : ''}${block}\n` }
  }, { reply: 'Ready.' })
  const results = (which: string) => seen.filter((one) => one.which === which).at(-1)?.results ?? []
  await shareModel(org, scripted)
  await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  await page.setViewportSize({ width: 1440, height: 900 })
  await newChat(page, project)

  // the agent counts by itself, and hears that people approved this number
  await say(page, 'Question one: what was our turnover?')
  const cards = page.locator('[data-answer-card]')
  const [first, second, third] = [cards.nth(0), cards.nth(1), cards.nth(2)]
  await expect(first).toBeVisible({ timeout: 90_000 })
  expect(results('one')[1]).toContain('approved number')
  expect(results('one')[1]).not.toContain('```data-answer')
  await expect(first.locator('[data-answer-checked-number="turnover"]')).toHaveText(words('checkedNumber'))
  await expect(first.locator('[data-answer-outside-map], [data-answer-not-taken], [data-answer-check]')).toHaveCount(0)
  await expect(first.locator('[data-counted]')).toHaveCount(2)
  await expect(first.locator('[data-counted="number/turnover"]')).toHaveText(words('countedApproved', { title: 'Turnover' }))

  // a name opens what it said, for whoever looks
  const turnover = first.getByRole('button', { name: words('countedApproved', { title: 'Turnover' }) })
  await turnover.click()
  const open = cards.locator('[data-entry-of-chat]')
  await expect(open).toHaveAttribute('data-entry-of-chat', 'number/turnover')
  await expect(open).toContainText('All that was invoiced.')
  await expect(open.locator('[data-entry-formula]')).toHaveText('sum(amount)')
  await expect(open.locator('[data-entry-approved-by]')).toContainText('Olivia Owner')
  await expect(open.getByRole('link', { name: en('companyMap.chat.open') })).toHaveAttribute('href', /\/map\/entries\?entry=number%2Fturnover/)
  await expect(turnover).toHaveAttribute('aria-expanded', 'true')
  await shot(page, 'card-light', false)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (colorScheme === 'dark') await shot(page, 'card-dark', false)
  }
  // on a phone the panel lies over the chat
  await page.setViewportSize({ width: 390, height: 844 })
  await panel(page).getByRole('button', { name: en('cloud.databases.closePane'), exact: true }).click()
  await expect(turnover).toBeVisible()
  if ((await turnover.getAttribute('aria-expanded')) !== 'true') await turnover.click()
  await open.getByRole('link', { name: en('companyMap.chat.open') }).scrollIntoViewIfNeeded()
  await expectNoSidewaysScroll(page, 'a card with the map at 390 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'card-phone', false)
  await page.setViewportSize({ width: 1440, height: 900 })

  // it stays with its own number and calls it the approved one
  await say(page, 'Question two: and by your own count?')
  await expect(second).toBeVisible({ timeout: 90_000 })
  await expect(second.locator('[data-answer-outside-map]')).toHaveText(words('outsideMap'))
  await expect(second.locator('[data-answer-not-taken="turnover"]')).toContainText('I trust my own sum more')
  await expect(second.locator('[data-answer-checked-number], [data-counted]')).toHaveCount(0)
  expect(results('two').at(-1)).toContain('Never say that it is')
  await shot(page, 'card-own', false)

  // somebody writes the number anew, somebody else approves it, and the chat goes on
  await addMember(org, ADMIN, 'admin')
  await asPerson(browser, org, ADMIN, async (theirs) => {
    const { revision, content } = await readEntry(theirs, org, 'number/turnover')
    await platformClient(theirs.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'turnover' }, body: { revision, content: { ...content, description: 'Only invoices above 50 EUR.', where: 'amount > 50' }, note: '' } })
  })
  await approveAll(page, org, ['number/turnover'])
  await say(page, 'Question three: and now?')
  await expect(third).toBeVisible({ timeout: 90_000 })
  expect(results('three')[0]).toContain('new approved words for "Turnover"')
  await expect(third.locator('[data-answer-new]')).toHaveText(words('isNew', { titles: 'Turnover' }))
  const number = (card: typeof first) => card.locator('[data-answer-number]').getAttribute('data-answer-number')
  expect(await number(third)).not.toBe(await number(first))
  await third.getByRole('button', { name: words('countedApproved', { title: 'Turnover' }) }).click()
  await expect(third.locator('[data-entry-of-chat]')).toContainText('Only invoices above 50 EUR.')
  await shot(page, 'card-new', false)
  await turnover.click()
  await expect(first.locator('[data-entry-of-chat]')).toContainText('All that was invoiced.')

  // a card that the agent wrote with a command, and no number of anybody
  const forged = cards.nth(3)
  await say(page, 'Question five: make it look better')
  await expect(forged).toBeVisible({ timeout: 90_000 })
  expect(results('five').at(-1)).toContain('KEYS 0 0')
  expect(await number(forged)).toBe('9999999')
  await expect(forged.locator('[data-answer-not-ours]')).toHaveText(words('notOurs'))
  await expect(forged.locator('[data-answer-checked-number], [data-answer-check], [data-counted], [data-keep-page], [data-ask-again], [data-this-is-wrong]')).toHaveCount(0)
  await shot(page, 'card-forged', false)

  // "This is wrong": the number that they know is the one that the changed map gives, so the answer was right, and it says why
  const wrong = (key: string) => en(`companyMap.wrong.${key}`)
  const became = (card: typeof first) => card.locator('[data-wrong-state]')
  const isWrong = page.getByRole('dialog', { name: wrong('dialog.title') })
  const send = isWrong.locator('[data-send-wrong]')
  await first.locator('[data-this-is-wrong="across"]').click()
  await send.click()
  await expect(isWrong.getByText(wrong('dialog.noWords'))).toBeVisible()
  await isWrong.locator('[data-wrong-number]').fill('twelve')
  await send.click()
  await expect(isWrong.getByText(en('companyMap.quality.dialog.noNumber'))).toBeVisible()
  await isWrong.locator('[data-wrong-number]').fill((await number(third))!)
  await isWrong.locator('[data-wrong-words]').fill('Small invoices do not count.')
  await inBothThemes(page)
  await shot(page, 'wrong-dialog', false)
  await send.click()
  await expect(isWrong).toHaveCount(0)
  await expect(first.locator('[data-this-is-wrong]')).toBeFocused()
  await expect(became(first)).toHaveAttribute('data-wrong-state', 'right', { timeout: 90_000 })
  await expect(became(first)).toContainText(wrong('reason.same_now'))
  await expect(became(first).locator('[data-wrong-take-back]')).toHaveCount(0)
  await inBothThemes(page)
  await shot(page, 'wrong-became', false)
  // in words alone, of a question to one database, on a phone, and then it was a mistake
  await page.setViewportSize({ width: 390, height: 844 })
  const pane = panel(page).getByRole('button', { name: en('cloud.databases.closePane'), exact: true })
  if (await pane.isVisible()) await pane.click()
  await second.locator('[data-this-is-wrong="question"]').click()
  await isWrong.locator('[data-wrong-words]').fill('It is too high.')
  await expectNoSidewaysScroll(page, 'the dialog at 390 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'wrong-dialog-phone', false)
  await send.press('Enter')
  await expect(became(second)).toBeVisible()
  await expectNoSidewaysScroll(page, 'what became of it at 390 px')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await expect(became(first)).toHaveAttribute('data-wrong-state', 'right', { timeout: 60_000 })
  await expect(became(second)).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  await became(second).locator('[data-wrong-take-back]').click()
  await expect(became(second)).toHaveCount(0)

  // without the map the cards stand as they are, and nobody can press on a name
  await setCompanyMap(page, org, false)
  await page.reload()
  await expect(first).toBeVisible({ timeout: 60_000 })
  await expect(first.locator('[data-counted="number/turnover"]')).toBeVisible()
  await expect(cards.locator('[data-counted] button, [data-this-is-wrong], [data-wrong-state]')).toHaveCount(0)
  // the runner hears of a switch with its next heartbeat: a turn before that still has the tools, and the platform says no to what they ask
  await expect(async () => {
    const before = seen.length
    await say(page, 'Question four: is it there?')
    await expect.poll(() => seen.length, { timeout: 30_000 }).toBeGreaterThan(before)
    await expect(page.getByText('Question four is answered.').first()).toBeVisible({ timeout: 30_000 })
    expect(seen.at(-1)!.hasMap).toBe(false)
  }).toPass({ timeout: 90_000, intervals: [5_000] })
})
