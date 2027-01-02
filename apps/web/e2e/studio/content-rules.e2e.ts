/**
 * The content rules of an organisation (SAF-1) on the local stack:
 *
 * - From an empty page to a version that works in a Runtime: one person changes rules of every kind, a second one approves, and going back takes one press.
 *   With the keyboard, with axe in both themes, at 1280 and 1440 px, on a phone and at 200 %.
 * - Who may do what: an editor and a viewer change nothing and do not see secret words, nobody approves what they wrote, and another company sees nothing.
 * - What must not get lost: changes of two people at the same time, a press whose answer never arrives, and words before a new sign-in.
 * - Long lists, names of any kind, a Runtime with 50 areas, and a key that stays with the customer.
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { type OrganizationRules, verifyRules } from '@nexgile/agent-spec/content-rules'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { approveRules, askForRules, rulesNow, rulesPath, RulesRuntime, signedRules, writeRules } from './support/content-rules.ts'
import { loseAnswers, slowAnswer } from './support/lost-answers.ts'
import { ADMIN, as as withRequest, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const OLIVIA_OF_GLOBEX = 'owner@globex.test', VIEWER = 'viewer@acme.test'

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
const ready = (page: Page) => expect(page.locator('[data-content-rules][data-ready]:not([data-saving])')).toBeVisible()
const open = async (page: Page, org: StudioOrg, query = '') => {
  await page.goto(rulesPath(org, query))
  await ready(page)
}
const card = (page: Page, name: string) => page.locator(`[data-rules-card="${name}"]`)
const choice = (page: Page, name: string) => page.locator(`[data-rules-choice="${name}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
/** The version is one change further than before, and it is there. */
const revision = (page: Page) => page.locator('[data-rules-draft]').getAttribute('data-revision').then(Number)
const saveDialog = async (page: Page) => {
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
}
const said = (page: Page) => page.locator('[data-rules-done]')
const rulesIn = async (page: Page, org: StudioOrg) => (await rulesNow(page.request, org)).draft!.rules as OrganizationRules
const client = (page: Page) => platformClient(page.request)

test('from an empty page to a version that works in a Runtime, and back again in one press', async ({ page, org, addMember, browser }) => {
  test.slow()
  await setGaps(page.request, org, 'mdl', false) // without it nothing asks for makers and places of models; the next test turns it on
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/o/${org.slug}/studio`)
  await page.getByRole('link', { name: en('studio.contentRules.pageTitle') }).click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.contentRules.pageTitle') })).toBeFocused()
  await ready(page)
  await expect(page.locator('[data-rules-note="new"]')).toContainText('goes into version 1, a draft')
  await expect(page.locator('[data-rules-where-none]')).toBeVisible()
  await expect(page.locator('[data-rules-badge], [data-rules-ask], [data-rules-draft]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'nothing')

  // One choice begins the draft, with the keyboard alone
  await pickWithArrow(choice(page, 'hate'), 'ArrowDown')
  await expect(choice(page, 'hate')).toHaveValue('note')
  await choice(page, 'hate').selectOption('refuse_medium')
  await expect(choice(page, 'hate')).toHaveValue('refuse_medium')
  await expect(choice(page, 'self_harm')).toHaveValue('ask')
  await ready(page)
  await expect(page.locator('[data-rules-draft="draft"]')).toBeVisible()
  expect((await rulesIn(page, org)).content!.harm).toEqual({ places: { input: { hate: { medium: 'refuse' } }, from_outside: { hate: { medium: 'refuse' } }, to_system: { hate: { medium: 'refuse' } } } })

  // Kinds of data, one of them not the same everywhere
  await page.locator('[data-rules-change="personal"]').click()
  await expect(dialog(page)).toBeVisible()
  await choice(page, 'name').selectOption('models')
  await choice(page, 'iban').selectOption('hide')
  await page.locator('[data-rules-kind="birth_date"] [data-rules-by-place]').click()
  await choice(page, 'birth_date to_system').selectOption('refuse')
  await expect(choice(page, 'birth_date')).toHaveValue('')
  await expectAccessible(page)
  await shot(page, 'kinds')
  await saveDialog(page)
  await expect(page.locator('[data-rules-change="personal"]')).toBeFocused()
  await expect(card(page, 'personal')).toContainText(en('studio.contentRules.kinds.choice.models'))
  await expect(page.locator('[data-rules-said="changed"]')).toContainText('Changed by Olivia Owner')

  // The levels, who is told, and what people read
  await page.locator('[data-rules-change="harm"]').click()
  await choice(page, 'threats low').selectOption('ask')
  await expect(choice(page, 'threats high')).toHaveValue('ask')
  await page.locator('[data-rules-tell="operator"]').uncheck()
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).getByText(en('studio.contentRules.harm.nobody'))).toBeVisible()
  await page.locator('[data-rules-tell="approver"]').check()
  await page.locator('textarea[data-rules-says="refused en"]').fill('Too short.')
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).getByText(en('studio.contentRules.harm.says.short'))).toBeVisible()
  await expect(page.locator('textarea[data-rules-says="refused en"]')).toBeFocused()
  await page.locator('textarea[data-rules-says="refused en"]').fill('We cannot take this text in. Ask the works council.')
  await expectAccessible(page)
  await shot(page, 'harm')
  await saveDialog(page)
  await expect(page.locator('[data-rules-told]')).toContainText('Approvers')

  // A topic, words that are secret, a check of the cloud, one of the company, a model, and names that stay readable
  await page.locator('[data-rules-add="topic"]').click()
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).getByText(en('studio.contentRules.name.missing'))).toBeVisible()
  await dialog(page).locator('[data-rules-name]').fill('Prices')
  await dialog(page).locator('[data-rules-lines="about"]').fill('Prices and discounts that are not public.')
  // at first only in what goes out, as everywhere: a model reads each text for it
  await expect(dialog(page).locator('[data-rules-place] input:checked')).toHaveCount(1)
  for (const place of ['input', 'from_outside', 'to_model']) await dialog(page).locator(`[data-rules-place="${place}"] input`).check()
  await expectAccessible(page)
  await saveDialog(page)
  await page.locator('[data-rules-add="own"]').click()
  await dialog(page).locator('[data-rules-name]').fill('Projects')
  await dialog(page).locator('[data-rules-lines="words"]').fill('Bluebird\n\n Kingfisher \nBluebird')
  await dialog(page).locator('[data-rules-pattern]').fill('P-[0-9')
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).getByText(/This pattern does not work/)).toBeVisible()
  await dialog(page).locator('[data-rules-pattern]').fill('P-[0-9]{4}')
  await dialog(page).getByText(en('studio.contentRules.own.makeSecret'), { exact: false }).first().click()
  await expectAccessible(page)
  await shot(page, 'words')
  await saveDialog(page)
  await expect(card(page, 'own').locator('[data-rules-looks-for]')).toHaveText('Bluebird, Kingfisher · Pattern: P-[0-9]{4}')
  await page.getByRole('switch', { name: 'Google Model Armor' }).click()
  await ready(page)
  await page.locator('[data-rules-change="model-armor"]').click()
  for (const place of ['input', 'from_outside', 'to_system']) await page.locator(`[data-rules-place="${place}"] input`).uncheck()
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).getByText(en('studio.contentRules.checks.nowhere'))).toBeVisible()
  await page.locator('[data-rules-place="input"] input').check()
  await saveDialog(page)
  await page.locator('[data-rules-add="check"]').click()
  await dialog(page).locator('[data-rules-check-id]').fill('Export Control')
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).getByText(en('studio.contentRules.checks.idWrong'))).toBeVisible()
  await dialog(page).locator('[data-rules-check-id]').fill('export-control')
  await expectAccessible(page)
  await saveDialog(page)
  await choice(page, 'export-control away').selectOption('ask')
  await ready(page)
  await page.locator('[data-rules-change="models"]').click()
  await dialog(page).locator('textarea, input').first().fill('claude-*')
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0)
  await saveDialog(page)
  await page.locator('[data-rules-change="readable"]').click()
  await dialog(page).locator('[data-rules-lines="readable"]').fill('Example Corp\nx\nExample GmbH')
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-problem]')).toContainText('“x” is too short')
  await dialog(page).locator('[data-rules-lines="readable"]').fill('Example Corp\nExample GmbH')
  await saveDialog(page)
  await choice(page, 'invisible_characters').selectOption('approval')
  // The sources of answers: with the first choice 80 %, and another share stays when what follows changes
  await expect(choice(page, 'sources-least')).toHaveCount(0)
  await choice(page, 'sources').selectOption('person')
  await expect(choice(page, 'sources-least')).toHaveValue('0.8')
  await choice(page, 'sources-least').selectOption('0.95')
  await choice(page, 'sources').selectOption('try_again')
  await expect(choice(page, 'sources-least')).toHaveValue('0.95')
  // How many messages of agents one person gets: with the first choice three, and whoever is left out has to be a domain, an address or a phone number
  await expect(choice(page, 'messages-most')).toHaveCount(0)
  await choice(page, 'messages').selectOption('refuse')
  await expect(choice(page, 'messages-most')).toHaveValue('3')
  await choice(page, 'messages-most').selectOption('5')
  await expect(card(page, 'messages')).toContainText(en('studio.contentRules.messages.except.none'))
  await page.locator('[data-rules-change="messages-except"]').click()
  await page.locator('[data-rules-lines="messages-except"]').fill('Example.com\nour own people')
  await page.locator('[data-rules-save]').click()
  await expect(page.locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.messages.except.wrong').replace('{{word}}', 'our own people'))
  await page.locator('[data-rules-lines="messages-except"]').fill('Example.com\nexample.com\n\n+49 30 1234567')
  await saveDialog(page)
  await expect(card(page, 'messages').getByRole('listitem')).toHaveText(['example.com', '+49 30 1234567'])
  await expect(choice(page, 'messages')).toHaveValue('refuse')
  // What stands below each email: a text for one language alone is not enough, and a list of who gets none
  await expect(card(page, 'below')).toContainText(en('studio.contentRules.areasDecide'))
  const below = (language: string) => page.locator(`[data-rules-below-text="${language}"]`)
  await page.locator('[data-rules-change="below"]').click()
  await choice(page, 'below-language').selectOption('de')
  await expect(below('de')).toBeFocused()
  await below('de').fill('Example GmbH\nMusterstadt, HRB 12345')
  await page.locator('[data-rules-save]').click()
  await expect(page.locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.below.problem.any'))
  await below('any').fill('Example')
  await expect(page.locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.below.problem.short').replace('{{least}}', '10'))
  await below('any').fill('Example GmbH\nMusterstadt, Germany, HRB 12345')
  await page.locator('[data-rules-lines="below-except"]').fill('+49 30 1234567')
  await expect(page.locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.below.except.wrong').replace('{{word}}', '+49 30 1234567'))
  await page.locator('[data-rules-lines="below-except"]').fill('Example.com')
  await saveDialog(page)
  await expect(card(page, 'below').locator('dd').first()).toHaveText('Example GmbH\nMusterstadt, HRB 12345', { useInnerText: true })
  await expect(card(page, 'below').getByRole('listitem')).toHaveText(['example.com'])
  // What an answer says was done is a rule beside it
  await expect(choice(page, 'what-was-done')).toHaveValue('agents')
  await choice(page, 'what-was-done').selectOption('say_so')
  // And what follows when something that was asked is missing is another one
  await expect(choice(page, 'what-was-asked')).toHaveValue('agents')
  await choice(page, 'what-was-asked').selectOption('try_again')
  await choice(page, 'outside').selectOption('refuse')
  // A file goes to somebody outside, and something is in it that stands on none of its pages
  await expect(choice(page, 'file-open_changes')).toHaveValue('areas')
  await choice(page, 'file-open_changes').selectOption('refuse')
  await choice(page, 'file-comments').selectOption('approval')
  // Where agents remember: the choice begins with every service, and without the last one it is nowhere outside
  await expect(choice(page, 'memory')).toHaveValue('areas')
  await choice(page, 'memory').selectOption('some')
  const services = await page.locator('[data-rules-memory]').evaluateAll((all) => all.map((one) => one.getAttribute('data-rules-memory')!).filter((id) => id !== 'agentcore'))
  expect(services).toContain('own')
  for (const service of [...services, 'agentcore']) await page.locator(`[data-rules-memory="${service}"]`).uncheck()
  await expect(choice(page, 'memory')).toHaveValue('nowhere')
  await expect(page.locator('[data-rules-memory="agentcore"]')).toBeFocused()
  await choice(page, 'memory').selectOption('some')
  for (const service of services.filter((id) => id !== 'vertex')) await page.locator(`[data-rules-memory="${service}"]`).uncheck()
  // Where code and browsers run: the same choice, for the companies outside
  await expect(choice(page, 'runs')).toHaveValue('areas')
  await choice(page, 'runs').selectOption('some')
  await page.locator('[data-rules-runs="browserbase"]').uncheck()
  await page.locator('[data-rules-change="shown"]').click()
  await dialog(page).getByText('Email addresses').click()
  await saveDialog(page)

  // All of it is there, in the service as on the page
  const written = await rulesIn(page, org)
  expect(written).toMatchObject({
    content: {
      places: { to_model: { name: 'hide', iban: 'hide' }, to_system: { birth_date: 'refuse' } }, harm: { tell: ['approver'], says: { refused: { en: 'We cannot take this text in. Ask the works council.' } } }, topics: [{ name: 'Prices', places: ['input', 'from_outside', 'to_model', 'to_system'] }], marks: { invisible_characters: 'approval' },
      own: [{ name: 'Projects', words: ['Bluebird', 'Kingfisher'], pattern: 'P-[0-9]{4}', secret: true }], readable: ['Example Corp', 'Example GmbH'], shownToPeople: ['email'], outsideCheckFails: 'refuse', filesToOutside: { open_changes: 'refuse', comments: 'approval' }, sources: { least: '0.95', below: 'try_again' }, whatWasDone: { below: 'say_so' }, everyQuestion: { below: 'try_again' }, messagesToOne: { most: 5, over: 'refuse', except: ['example.com', '+49 30 1234567'] }, belowEmails: { text: { any: 'Example GmbH\nMusterstadt, Germany, HRB 12345', de: 'Example GmbH\nMusterstadt, HRB 12345' }, except: ['example.com'] },
    },
    checks: { 'model-armor': { places: ['input'] }, 'export-control': { away: 'ask' } }, models: { names: ['claude-*'] }, memory: { services: ['agentcore', 'vertex'] }, outside: { places: ['e2b'] },
  })
  const text = await page.locator('[data-content-rules]').innerText()
  await page.reload()
  await ready(page)
  expect(await page.locator('[data-content-rules]').innerText()).toBe(text)

  // It lacks a second person and a key. The page leads to both
  await expect(page.locator('[data-rules-lacks="approver"] a')).toHaveAttribute('href', /members/)
  await addMember(org, ADMIN, 'admin')
  await page.locator('[data-rules-to-key]').click()
  await expect(page.locator('[data-key-page="none"]')).toBeVisible()
  await expect(page.locator('[data-report-days]')).toHaveCount(0)
  await page.getByLabel(en('studio.releases.key.name')).fill('Key of 2027')
  await page.getByRole('button', { name: en('studio.releases.key.make') }).click()
  await expect(page.locator('[data-key-page="studio"]')).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('link', { name: en('studio.contentRules.pageTitle') }).click()
  await ready(page)
  await expect(page.locator('[data-rules-lacks]')).toHaveCount(0)

  // She asks. An empty sentence is not enough
  await page.locator('[data-rules-ask]').click()
  await expect(dialog(page).locator('[data-rules-differences]')).toContainText('Topic “Prices”')
  await page.locator('[data-rules-ask-now]').click()
  await expect(dialog(page).locator('textarea')).toBeFocused()
  await dialog(page).locator('textarea').fill('The works council asked for it.')
  await expectAccessible(page)
  await shot(page, 'ask')
  await page.locator('[data-rules-ask-now]').click()
  await expect(said(page)).toContainText('You asked for the approval of version 1')
  await expect(page.locator('[data-rules-draft="asked"]')).toBeVisible()
  await expect(page.locator('[data-rules-may-not="edited_by_you"]')).toBeVisible()
  // While it waits nobody changes a rule
  await expect(page.locator('[data-rules-choice], [data-rules-change], [data-rules-add], [data-rules-approve]')).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Google Model Armor' })).toHaveAttribute('aria-disabled', 'true').catch(() => expect(page.getByRole('switch', { name: 'Google Model Armor' })).toBeDisabled())
  await expectAccessible(page)
  await shot(page, 'asked')

  // Adam hears of it, reads it, and approves
  const runtime = await RulesRuntime.connect(page.request, org, 'Kiel', ['finance', 'support'])
  await runtime.asks()
  await as(browser, ADMIN, rulesPath(org), async (his) => {
    await ready(his)
    await his.locator('[data-rules-to-review]').click()
    await expect(his.locator('[data-rules-review] textarea')).toBeFocused()
    await his.locator('[data-rules-approve]').click()
    await expect(his.locator('[data-rules-review] textarea')).toHaveAttribute('aria-invalid', 'true')
    await his.locator('[data-rules-review] textarea').fill('Read, and right.')
    await expectAccessible(his)
    await shot(his, 'review')
    await his.locator('[data-rules-approve]').click()
    await expect(said(his)).toContainText('Version 1 is signed')
    await expect(his.locator('[data-rules-draft]')).toHaveCount(0)
    await expect(his.locator('[data-reach="coming"]')).toContainText('the new one comes within a minute')
  })
  expect(await runtime.takesIt()).toBe(1)
  // Olivia did nothing: her page says it by itself
  await expect(page.locator('[data-rules-badge="good"]')).toHaveText('Version 1 works everywhere', { timeout: 20_000 })
  await expect(page.locator('[data-rules-area="finance"] [data-dot="good"]')).toBeVisible()

  // Version 2, and back to version 1
  await signedRules(page, org, { content: { readable: ['Example Corp'] } })
  await expect(page.locator('[data-rules-version="2"]')).toBeVisible({ timeout: 20_000 })
  await page.locator('[data-rules-open="1"]').click()
  await expect(page.locator('[data-rules-older="1"]')).toContainText('The works council asked for it.')
  await expect(card(page, 'topics')).toContainText('Prices')
  await expect(card(page, 'sources')).toContainText(en('studio.contentRules.sources.then.try_again'))
  await expect(card(page, 'sources')).toContainText('At least 95%')
  await expect(card(page, 'what-was-done')).toContainText(en('studio.contentRules.work.saySo'))
  await expect(card(page, 'what-was-asked')).toContainText(en('studio.contentRules.sources.then.try_again'))
  await expect(page.locator('[data-rules-choice], [data-rules-add]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'older')
  await page.locator('[data-rules-back="1"]').click()
  await expect(said(page)).toContainText('Version 3 is a draft with the content of version 1')
  await expect(page.locator('[data-rules-said="back"]')).toContainText('version 1')
  expect(await rulesIn(page, org)).toEqual(written)
  // whoever goes back writes nothing new, so the version of somebody else can be brought back, too
  await page.locator('[data-rules-ask]').click()
  await dialog(page).locator('textarea').fill('Version 2 was a mistake.')
  await page.locator('[data-rules-ask-now]').click()
  await withRequest(ADMIN, (admin) => approveRules(admin, org))
  expect(await runtime.takesIt()).toBe(3)
  await expect(page.locator('[data-rules-badge="good"]')).toHaveText('Version 3 works everywhere', { timeout: 20_000 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'works')
})

test('who may do what: rights, secret words, and nobody approves what they wrote', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 40[34]/)
  await addMember(org, ADMIN, 'admin')
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  await makeKey(page.request, org, 'Key of 2027')
  const SECRET: OrganizationRules = { content: { own: [{ name: 'Projects', words: ['Bluebird', 'Kingfisher'], secret: true }], places: { to_model: { name: 'hide' } } } }
  await signedRules(page, org, SECRET)
  await writeRules(page.request, org, { ...SECRET, models: { names: ['claude-*'] } })
  await askForRules(page.request, org)
  const { draft } = await rulesNow(page.request, org)
  const body = { id: draft!.version.id, revision: draft!.version.revision }

  // Not through the service either: not her own, and not as somebody who may only read
  await expect(client(page).call('studio.contentRules.approve', { params: { orgId: org.id }, body: { ...body, words: 'Mine.' } })).rejects.toMatchObject({ status: 403 })
  for (const email of [EDITOR, VIEWER]) {
    await as(browser, email, rulesPath(org), async (theirs) => {
      await ready(theirs)
      await expect(card(theirs, 'own')).toContainText('2 secret words.')
      await expect(theirs.locator('[data-content-rules]')).not.toContainText('Bluebird')
      await expect(theirs.locator('[data-rules-choice], [data-rules-change], [data-rules-add], [data-rules-ask], [data-rules-discard], [data-rules-withdraw], [data-rules-approve], [data-rules-to-review], [data-rules-file]')).toHaveCount(0)
      await expect(theirs.locator('[data-rules-may-not="role"]')).toBeVisible()
      await expect(theirs.locator('[data-rules-difference]')).toBeVisible()
      await expectAccessible(theirs)
      const params = { orgId: org.id }
      const steps = [
        () => client(theirs).call('studio.contentRules.save', { params, body: { draft: body, newest: 1, rules: {} } }), () => client(theirs).call('studio.contentRules.goBack', { params, body: { to: 1 } }), () => client(theirs).call('studio.contentRules.discard', { params, body }),
        () => client(theirs).call('studio.contentRules.ask', { params, body: { ...body, words: 'x' } }), () => client(theirs).call('studio.contentRules.withdraw', { params, body }), () => client(theirs).call('studio.contentRules.approve', { params, body: { ...body, words: 'x' } }),
        () => client(theirs).call('studio.contentRules.refuse', { params, body: { ...body, words: 'x' } }),
      ]
      for (const step of steps) await expect(step()).rejects.toMatchObject({ status: 403 })
      expect((await theirs.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/content-rules/versions/1/file`)).status()).toBe(403)
      expect(JSON.stringify(await rulesNow(theirs.request, org))).not.toContain('Bluebird')
      await theirs.goto(rulesPath(org, '?version=1'))
      await expect(theirs.locator('[data-rules-older="1"]')).toBeVisible()
      await expect(theirs.locator('[data-rules-back], [data-rules-file]')).toHaveCount(0)
    })
  }
  await as(browser, OLIVIA_OF_GLOBEX, '/', async (theirs) => {
    for (const path of ['', '/versions', '/versions/1', '/versions/1/file']) expect((await theirs.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/content-rules${path}`)).status(), path).toBe(404)
    await theirs.goto(rulesPath(org))
    await expect(theirs.locator('[data-content-rules]')).toHaveCount(0)
  })

  // The second person says no, and the writer reads why, changes it, and asks again
  await as(browser, ADMIN, rulesPath(org), async (his) => {
    await ready(his)
    await expect(card(his, 'own')).toContainText('Bluebird, Kingfisher')
    await his.locator('[data-rules-review] textarea').fill('Which contract allows <b>this</b> model?')
    await his.locator('[data-rules-refuse]').click()
    await expect(said(his)).toContainText('You said no to version 2')
  })
  await open(page, org)
  await expect(page.locator('[data-rules-was-refused]')).toContainText('Which contract allows <b>this</b> model?')
  // the ticks for makers and places come with their part (BLD-1)
  await setGaps(page.request, org, 'mdl', true)
  await page.reload()
  await page.locator('[data-rules-change="models"]').click()
  await dialog(page).locator('textarea').first().fill('')
  await dialog(page).locator('textarea').nth(1).fill('eu')
  // to whom and to where no text goes (BLD-1)
  await dialog(page).getByLabel('Groq', { exact: true }).check()
  await dialog(page).getByLabel(en('studio.contentRules.where.china'), { exact: true }).check()
  await expectAccessible(page)
  await saveDialog(page)
  await expect(card(page, 'models')).toContainText('No text goes to Groq. No text goes to these places: China.', { useInnerText: true })
  await expect(page.locator('[data-rules-was-refused]')).toHaveCount(0)
  await page.locator('[data-rules-ask]').click()
  await dialog(page).locator('textarea').fill('By label now.')
  await page.locator('[data-rules-ask-now]').click()
  // and takes it back
  await page.locator('[data-rules-withdraw]').click()
  await expect(said(page)).toContainText('Version 2 is a draft again')
  await page.locator('[data-rules-discard]').click()
  await page.locator('[data-rules-discard-now]').click()
  await expect(page.locator('[data-rules-draft]')).toHaveCount(0)
  await expect(card(page, 'models')).toContainText(en('studio.contentRules.models.all'))
})

test('two people, two tabs, a double press, a lost answer, and Studio without the switch', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403|409)|net::ERR_FAILED/)
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await writeRules(page.request, org, { content: { own: [{ name: 'Projects', words: ['Bluebird'] }], readable: ['Example Corp'] } })
  await open(page, org)

  // Adam adds a word while she has the same list open. Her page hears of it, and only what she changed goes in
  await page.locator('[data-rules-change="Projects"]').click()
  await dialog(page).locator('[data-rules-lines="words"]').fill('Bluebird\nKingfisher')
  await withRequest(ADMIN, (admin) => writeRules(admin, org, { content: { own: [{ name: 'Projects', words: ['Bluebird', 'Heron'], then: 'refuse' }], readable: ['Example Corp'] } }))
  await expect(card(page, 'own').locator('[data-rules-looks-for]')).toHaveText('Bluebird, Heron', { timeout: 20_000 })
  await saveDialog(page)
  expect((await rulesIn(page, org)).content!.own).toEqual([{ name: 'Projects', words: ['Bluebird', 'Heron', 'Kingfisher'], then: 'refuse' }])

  // He is faster than her page: it says so, nothing of his is written over, and a second press takes hers in
  await page.route(/content-rules$/, (route) => route.abort('failed'))
  await page.locator('[data-rules-change="readable"]').click()
  await dialog(page).locator('[data-rules-lines="readable"]').fill('Example Corp\nExample GmbH')
  await withRequest(ADMIN, (admin) => writeRules(admin, org, { content: { readable: ['Example Corp', 'Example Ltd'] } }))
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-refused]')).toContainText('Somebody else changed these rules meanwhile')
  await page.unroute(/content-rules$/)
  await expect(page.locator('[data-rules-readable="2"]')).toContainText('Example Ltd', { timeout: 20_000 })
  await saveDialog(page)
  expect((await rulesIn(page, org)).content!.readable).toEqual(['Example Corp', 'Example Ltd', 'Example GmbH'])

  // The answer of a change never arrives. The change is there, and it is there once
  const lost = await loseAnswers(page, /content-rules\/draft$/, 1)
  const before = await revision(page)
  await choice(page, 'outside').selectOption('refuse')
  await expect.poll(async () => (await rulesIn(page, org)).content!.outsideCheckFails).toBe('refuse')
  await expect(choice(page, 'outside')).toHaveValue('refuse', { timeout: 20_000 })
  await lost.arrive()
  expect((await rulesNow(page.request, org)).draft!.version.revision).toBe(before + 1)

  // Both wrote in it, so nobody could approve it, and the page says so before somebody asks
  await page.locator('[data-rules-ask]').click()
  await expect(dialog(page)).toContainText(en('studio.contentRules.lacks.approver'))
  await expect(page.locator('[data-rules-ask-now]')).toBeDisabled()
  await dialog(page).getByRole('button', { name: en('common.cancel') }).click()
  await addMember(org, EDITOR, 'admin')
  await expect(page.locator('[data-rules-lacks]')).toHaveCount(0, { timeout: 20_000 })

  // A double press asks once, and the answer never arrives: it is done all the same. The second tab hears of it
  const second = await page.context().newPage()
  await open(second, org)
  await page.locator('[data-rules-ask]').click()
  await dialog(page).locator('textarea').fill('The works council asked for it.')
  const lostAsk = await loseAnswers(page, /content-rules\/draft\/ask$/, 1)
  await page.locator('[data-rules-ask-now]').dblclick()
  await expect(said(page)).toContainText('You asked for the approval')
  expect(lostAsk.lost()).toBe(1)
  await lostAsk.arrive()
  await expect(page.locator('[data-rules-refused]')).toHaveCount(0)
  await expect(second.locator('[data-rules-draft="asked"]')).toBeVisible({ timeout: 20_000 })
  // the other tab takes it back, and this one decides about what is not there any more
  await as(browser, ADMIN, rulesPath(org), async (his) => {
    await ready(his)
    await expect(his.locator('[data-rules-may-not="edited_by_you"]')).toBeVisible()
  })
  await second.locator('[data-rules-withdraw]').click()
  await expect(said(second)).toContainText('is a draft again')
  const slow = await slowAnswer(page, /content-rules$/, { method: 'GET' })
  await slow.reached
  await page.locator('[data-rules-withdraw]').click().catch(() => {})
  await slow.arrive()
  await expect(page.locator('[data-rules-draft="draft"]')).toBeVisible({ timeout: 20_000 })
  await second.close()

  // Going back while somebody writes: the page asks first
  await page.locator('[data-rules-discard]').click()
  await page.locator('[data-rules-discard-now]').click()
  await expect(page.locator('[data-rules-draft]')).toHaveCount(0)
  await signedRules(page, org, { content: { readable: ['One'] } }, { content: { readable: ['Two'] } })
  await withRequest(ADMIN, (admin) => writeRules(admin, org, { content: { readable: ['Three'] } }))
  await open(page, org, '?version=1')
  await page.locator('[data-rules-back="1"]').click()
  await expect(dialog(page)).toContainText('Version 3, a draft that Adam Admin changed last, is thrown away for it.')
  await expectAccessible(page)
  await page.locator('[data-rules-back-now]').dblclick()
  await expect(said(page)).toContainText('Version 3 is a draft with the content of version 1')
  expect(await rulesIn(page, org)).toEqual({ content: { readable: ['One'] } })
  expect((await rulesNow(page.request, org)).draft!.version.writers.map(({ name }) => name)).toEqual(['Olivia Owner'])

  // An old sign-in: what somebody wrote is there after the new one
  await askForRules(page.request, org)
  await as(browser, ADMIN, rulesPath(org), async (his) => {
    await ready(his)
    await his.locator('[data-rules-review] textarea').fill('Read twice.')
    await his.route(/content-rules\/draft\/approve$/, (route) => route.fulfill({
      status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_rules', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }),
    }), { times: 1 })
    await his.locator('[data-rules-approve]').click()
    await expect(his.getByRole('alert').filter({ hasText: en('web.signIn.reauthRequired') })).toBeVisible()
    await his.reload()
    await expect(his.locator('[data-rules-review] textarea')).toHaveValue('Read twice.')
    // two presses at once approve once
    await his.locator('[data-rules-approve]').dblclick()
    await expect(said(his)).toContainText('Version 3 is signed')
  })

  // The switch goes off while the page is open: it says so, and the address and the link are gone
  await setGaps(page.request, org, 'saf', false)
  await expect(page.locator('[data-content-rules]')).toHaveCount(0, { timeout: 30_000 })
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('[data-studio-ready], main').first()).toBeVisible()
  await expect(page.getByRole('link', { name: en('studio.contentRules.pageTitle') })).toHaveCount(0)
  await setGaps(page.request, org, 'saf', true)
})

test('long lists, names of any kind, every state of a Runtime, a phone and 200 %', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const LONG = 'n'.repeat(80)
  const words = Array.from({ length: 500 }, (_, i) => `word-${i + 1}`)
  const rules: OrganizationRules = {
    content: {
      own: [{ name: 'Many', words }, { name: LONG, words: ['w'.repeat(200)] }, { name: 'القاهرة', words: ['مشروع سري', '🚢 container'] }, ...Array.from({ length: 47 }, (_, i) => ({ name: `List ${i + 1}`, words: [`entry ${i + 1}`] }))],
      topics: Array.from({ length: 20 }, (_, i) => ({ name: `Topic ${i + 1}`, about: 'Something that nobody should write about.' })), readable: words,
    },
  }
  await signedRules(page, org, { content: { readable: ['Example Corp'] } })
  const [old, silent, refusing, undecided] = [await RulesRuntime.connect(page.request, org, 'Bilbao'), await RulesRuntime.connect(page.request, org, 'الإسكندرية'), await RulesRuntime.connect(page.request, org, 'Dover'), await RulesRuntime.connect(page.request, org, '<b>Essen</b>')]
  for (const runtime of [old, silent, refusing]) await runtime.takesIt()
  undecided.takes = null
  await undecided.asks()
  await signedRules(page, org, rules)
  const many = await RulesRuntime.connect(page.request, org, 'x'.repeat(100), Array.from({ length: 50 }, (_, i) => `area-${i + 1}`))
  many.notHeld = [{ what: 'content.topics', why: 'no_judge', area: 'area-48' }, { what: 'content.sources', why: 'no_part', area: 'area-49' }]
  await many.takesIt()
  await refusing.refuses('unknown_key')

  await page.setViewportSize({ width: 1440, height: 900 })
  const started = Date.now()
  await page.goto(rulesPath(org))
  await ready(page)
  await expect(card(page, 'own')).toContainText('List 47')
  test.info().annotations.push({ type: 'ms', description: `the page with 50 lists and 1,000 words: ${Date.now() - started} ms` })
  expect(Date.now() - started).toBeLessThan(6_000)
  await expect(page.locator('[data-rules-badge="attention"]')).toHaveText('Version 2 works in 0 of 5 Runtimes')
  await expect(page.locator('[data-reach="refused"]')).toContainText('1 · refused: it does not know the key')
  await expect(page.locator('[data-reach="undecided"]')).toContainText('<b>Essen</b>, finance')
  await expect(page.locator('[data-rules-area="area-48"]')).toContainText('no model that looks for them')
  await page.locator('[data-rules-more-areas]').click()
  await expect(page.locator('[data-rules-area^="area-"]')).toHaveCount(50)
  await expect(page.locator('[data-rules-area="area-49"]')).toContainText('This part is switched off in the area.')
  await page.locator('[data-rules-entry="Many"] [data-rules-all-words]').click()
  await expect(page.locator('[data-rules-entry="Many"]')).toContainText('word-500')
  // no more than 50 lists and 20 topics fit
  await expect(page.locator('[data-rules-add="own"], [data-rules-add="topic"]')).toHaveCount(0)
  for (const [name, size] of [['1440', { width: 1440, height: 900 }], ['1280', { width: 1280, height: 800 }], ['zoomed', { width: 640, height: 400 }], ['phone', { width: 320, height: 640 }]] as const) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, name)
    await shot(page, name)
  }
  await expectAccessible(page)
  // the dialog of a list with 500 words on a phone, and one word more than fit
  await page.locator('[data-rules-change="Many"]').click()
  await dialog(page).locator('[data-rules-lines="words"]').fill([...words, 'one more'].join('\n'))
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-problem]')).toContainText('These are 501 entries. At most 500 fit.')
  await dialog(page).locator('[data-rules-lines="words"]').fill([...words.slice(1), 'one more'].join('\n'))
  await saveDialog(page)
  await expect(page.locator('[data-rules-said="changed"]')).toContainText('one list of words changed')
  expect((await rulesIn(page, org)).content!.own![0]!.words!.at(-1)).toBe('one more')
})

test('@speed a thousand entries, 20 versions and 20 Runtimes: the page is open within a second', async ({ page, org, addMember }, testInfo) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const rules = (version: number): OrganizationRules => ({ content: { own: Array.from({ length: 50 }, (_, list) => ({ name: `List ${list + 1}`, words: Array.from({ length: 20 }, (_, word) => `entry ${version}-${list}-${word}`) })) } })
  await signedRules(page, org, ...Array.from({ length: 20 }, (_, version) => rules(version)))
  for (let n = 1; n <= 20; n++) await (await RulesRuntime.connect(page.request, org, `Runtime ${n}`, ['finance', 'sales'])).takesIt()
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(`/o/${org.slug}/studio`)
    const link = page.locator('a[href$="/studio/content-rules"]')
    await link.waitFor()
    took.push(await link.evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelector('[data-content-rules][data-ready]')?.textContent.includes('List 50') ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  await expect(page.locator('[data-rules-badge]')).toHaveText('Version 20 works everywhere')
  const p95 = percentile(took, 0.95)
  console.log(`content rules with 1,000 words: from the press to the page p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
  testInfo.annotations.push({ type: 'measured', description: `open with 1,000 words p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('a key that stays with the customer, and the file for a Runtime without a connection', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, ADMIN, 'admin')
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  await client(page).call('studio.signing.setKey', { params: { orgId: org.id }, body: { heldBy: 'customer', name: 'Card in the safe', publicKey, instead: null } })
  await withRequest(ADMIN, async (admin) => {
    await writeRules(admin, org, { content: { readable: ['Example Corp'] } })
    await askForRules(admin, org)
  })
  await open(page, org)
  await page.locator('[data-rules-review] textarea').fill('Read.')
  await page.locator('[data-rules-approve]').click()
  await expect(said(page)).toContainText('It waits for its signature now')
  await expect(page.locator('[data-rules-sign="customer"]')).toBeVisible()
  await expect(page.locator('[data-rules-sign-now]')).toBeDisabled()
  await expectAccessible(page)
  await shot(page, 'sign')
  const [bytes] = await Promise.all([page.waitForEvent('download'), page.locator('[data-load-to-sign]').click()])
  await expect(page.locator('[data-rules-sign="customer"]')).toContainText(bytes.suggestedFilename())
  await page.locator('[data-signature]').fill(sign(null, Buffer.from('other bytes'), keys.privateKey).toString('base64'))
  await page.locator('[data-rules-sign-now]').click()
  await expect(page.locator('[data-rules-refused]')).toContainText('This signature doesn’t fit')
  await page.locator('[data-signature]').fill(` ${sign(null, await readFile(await savedAt(bytes)), keys.privateKey).toString('base64')} `)
  await page.locator('[data-rules-sign-now]').click()
  await expect(said(page)).toContainText('Version 1 is signed')
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-rules-file="1"]').click()])
  const read = await verifyRules(new Uint8Array(await readFile(await savedAt(file))), { keys: [{ name: 'Acme', public_key: publicKey, state: 'active' }], now: new Date(), has: null })
  expect(read).toMatchObject({ ok: true, version: { number: 1 } })
})

test('a personal space says that nobody could approve a version', async ({ browser, signInNew }) => {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInNew(page, `saf1-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`, '/welcome')
    const { org } = await platformClient(page.request).call('me.personalSpace.create', {})
    await openStudio(page.request, org)
    await setGaps(page.request, org, 'saf', true)
    await page.goto(`/o/${org.slug}/studio`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: en('studio.contentRules.pageTitle') })).toHaveCount(0)
    await open(page, org)
    await expect(page.locator('[data-rules-note="personal"]')).toBeVisible()
    await expect(page.locator('[data-rules-choice], [data-rules-change], [data-rules-add]')).toHaveCount(0)
    await expectAccessible(page)
    await page.goto('about:blank')
    await setGaps(page.request, org, 'saf', false)
    await leaveStudio(page, org)
  } finally {
    await context.close()
  }
})
