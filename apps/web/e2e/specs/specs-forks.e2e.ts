/**
 * RPO-15 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`; three copies of the fake
 * GitHub's `shop-demo`, which have its history in common): one product and what each customer's fork of it does differently.
 *
 * - From **Features** by keyboard. An Admin says which repository is the product and which are its forks; a name that is missing
 *   is named and has the focus. An Editor compares, which costs nothing. The table: as the product, different (one value, in a
 *   file that a formatter wrote anew), missing (the fork deleted it), not there yet (the product got it since), only in a fork.
 *   Code that is only formatted differently is the same.
 * - A cell opens the lines in both repositories. The cost stands at each fork before the start, and for those that are chosen.
 *   Without an AI connection the start is refused in words. A Viewer reads all of it live and has no button.
 * - SCP-10: a feature that a fork does not have, suggested as "not for this customer" once the project has them as a variant.
 * - The switch off; axe; 320 px; a reload.
 * - With agent machines (`NEXGILE_DEV_RUNNERS=provider`) a scripted model reads what is different: its words with the lines of
 *   both sides, a value suggested for one customer, and after a person accepts, the text of each.
 */
import type { Page } from '@playwright/test'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'FORK'
const NORDWIND = 'Nordwind'
const HAFEN = 'Südhafen GmbH'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.forks.${key}`, values)

const CART = 'src/checkout/cart.ts'
const PAYMENTS = 'src/checkout/payments.ts'
const GIFTS = "/** A gift card is worth 5 to 200 euros. */\nexport const giftCard = (euros: number) => {\n  if (euros < 5 || euros > 200) throw new Error('not_a_gift_card')\n  return { euros }\n}\n"
const INVOICE = "/** Business customers pay within 30 days. */\nexport const payByInvoice = (orderId: string) => ({ orderId, dueInDays: 30 })\n"
const RULE = 'A cart holds at most 10 of one product.'
const FEATURES = [
  { name: 'cart', title: 'Cart', link: `#[[file:${CART}]]`, rules: [`REQ-CAR-001: ${RULE}`, 'REQ-CAR-002: The total is at the prices of today.'] },
  { name: 'card-payments', title: 'Card payments', link: `#[[file:${PAYMENTS}]]`, rules: ['REQ-PAY-001: An order is charged to a card once.'] },
  { name: 'accounts', title: 'Accounts', link: '#[[folder:src/accounts]]', rules: ['REQ-ACC-001: A customer signs in with an email address.'] },
  { name: 'gift-cards', title: 'Gift cards', link: '#[[folder:src/gifts]]', rules: ['REQ-GIF-001: A gift card is worth 5 to 200 euros.'] },
] as const

const pathOf = (team: SpecsTeam, path = '/forks') => `${specsPaths.project(team.orgSlug, KEY)}${path}`
const fork = (page: Page, name: string) => page.locator(`[data-fork="${name}"]`)
const cell = (page: Page, row: string, name: string) => page.locator(`[data-fork-row="${row}"] [data-fork-cell="${name}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const sideways = (page: Page) => page.evaluate(() => [document.documentElement, document.querySelector('dialog[open]')].map((el) => (el ? el.scrollWidth - el.clientWidth : 0)).filter((n) => n > 1))
/** What stands in the table, a line for each row. */
const table = (page: Page) => page.locator('[data-fork-row]').evaluateAll((rows) => rows.map((r) => [r.getAttribute('data-fork-row'), ...[...r.querySelectorAll('[data-fork-cell]')].map((c) => c.getAttribute('data-fork-verdict'))].join(' ')))

/** The product and two forks of it, their features described, and three people of the project. */
async function product(team: SpecsTeam, github: FakeGithubHelpers): Promise<{ projectId: string; names: { base: string; nordwind: string; hafen: string }; documents: Record<string, string> }> {
  const owner = clientOf(team)
  const { orgId } = team
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  for (const [email, role] of [[ADMIN, 'admin'], [EDITOR, 'editor'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  const copies = [await github.installApp(team.org, { repositories: ['shop-demo'] }), await github.installApp(team.org, { repositories: ['shop-demo'] }), await github.installApp(team.org, { repositories: ['shop-demo'] })].map((a) => a.repositories[0]!)
  const [base, nordwind, hafen] = copies.map((r) => r.fullName) as [string, string, string]
  for (const { id } of copies) await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: id } })

  const file = async (path: string) => (await github.readFile(base, path, 'main'))!
  const spaced = (text: string) => text.replaceAll('  ', '    ')
  await github.pushCommit(nordwind, { [CART]: spaced((await file(CART)).replace('MAX_PER_LINE = 10', 'MAX_PER_LINE = 25').replace('at most 10', 'at most 25')), 'src/accounts/accounts.ts': spaced(await file('src/accounts/accounts.ts')), 'src/accounts/mail.ts': `// sends the mails\n${await file('src/accounts/mail.ts')}` }, 'For Nordwind')
  await github.pushCommit(hafen, { [PAYMENTS]: null, 'src/invoicing/invoice.ts': INVOICE }, 'Südhafen pays by invoice')
  await github.pushCommit(base, { 'src/gifts/gift-card.ts': GIFTS }, 'Gift cards')

  const documents: Record<string, string> = {}
  for (const f of FEATURES) {
    const doc = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: f.name, title: f.title } })
    await seedDocument(team, doc.id, [`# ${f.title}`, '', '## Overview', '', `Draft: ${f.link}`, '', '## Requirements', '', ...f.rules.map((r) => `- ${r}`), ''].join('\n'))
    // the service reads the links of a document after a change that it saw itself
    const { id: suggestionId } = await owner.call('specs.suggestions.create', { params: { orgId, documentId: doc.id }, body: { kind: 'replace', anchor: { quote: { exact: 'Draft:' } }, text: 'Its code:' } })
    await owner.call('specs.suggestions.accept', { params: { orgId, suggestionId } })
    await expect.poll(async () => (await owner.call('specs.designDocs.links', { params: { orgId, documentId: doc.id } })).items.length, { message: `the link of ${f.title}`, timeout: 30_000, intervals: [500] }).toBe(1)
    documents[f.name] = doc.id
  }
  return { projectId: project.id, names: { base, nordwind, hafen }, documents }
}

const people = [{ email: ADMIN, orgRole: 'editor' }, { email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }] as const
const VARIANTS = [{ name: 'Customer', variants: [{ code: 'NORD', name: NORDWIND }, { code: 'HAFEN', name: HAFEN }] }]

test('RPO-15: naming the forks, the table, the evidence, the cost, a feature that is not for a customer, a reader without rights, the switch off, axe, 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, people)
  const { projectId, names, documents } = await product(team, fakeGithub)
  const [admin, editor, viewer] = [team.people[ADMIN]!.page, team.people[EDITOR]!.page, team.people[VIEWER]!.page]

  await test.step('from the features by keyboard; who may not manage repositories is told who can', async () => {
    await openShown(editor, team, pathOf(team, '/features'), editor.locator('[data-forks-link]'))
    await editor.locator('[data-forks-link]').focus()
    await editor.keyboard.press('Enter')
    await expect(editor.locator('[data-forks-none]')).toContainText(w('noneReader'))
    await expect(editor.locator('[data-forks-edit]')).toHaveCount(0)
    await openShown(viewer, team, pathOf(team), viewer.locator('[data-forks-none]'))
  })

  await test.step('an admin names the product and its forks by keyboard; a missing name says so and has the focus', async () => {
    await openShown(admin, team, pathOf(team), admin.locator('[data-forks-edit]'))
    await admin.locator('[data-forks-edit]').focus()
    await admin.keyboard.press('Enter')
    const form = dialog(admin, 'edit-forks')
    await form.locator('[data-forks-base]').selectOption({ label: names.base })
    await expect(form.locator('[data-fork-choice]')).toHaveCount(2)
    const choice = (name: string) => form.locator(`[data-fork-choice="${name}"]`)
    await form.locator('[data-forks-save]').click()
    await expect(form.locator('[data-forks-problem]')).toHaveText(w('edit.noForks'))
    for (const name of [names.nordwind, names.hafen]) {
      await choice(name).getByRole('checkbox').focus()
      await admin.keyboard.press('Space')
    }
    await choice(names.nordwind).locator('[data-fork-name]').fill(HAFEN.toUpperCase())
    await admin.keyboard.press('Enter')
    await expect(choice(names.hafen).locator('[data-fork-name]')).toBeFocused()
    await expect(choice(names.hafen).locator('[data-fork-name-problem]')).toHaveText(w('edit.nameMissing'))
    await admin.keyboard.type(HAFEN)
    await expect(form.locator('[data-fork-name-problem]')).toHaveText(w('edit.nameTwice'))
    await expectNoSeriousViolations(admin, { include: 'dialog[open]' })
    await admin.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(admin)).toEqual([])
    await admin.setViewportSize({ width: 1280, height: 800 })
    await choice(names.nordwind).locator('[data-fork-name]').fill(` ${NORDWIND} `)
    await admin.keyboard.press('Enter')
    await expect(form).toHaveCount(0)
    await expect(fork(admin, NORDWIND)).toContainText(names.nordwind)
    // the others see it without a reload
    await expect(fork(viewer, HAFEN)).toHaveAttribute('data-fork-state', 'never', { timeout: 20_000 })
    await expect(viewer.getByRole('button')).toHaveCount(await viewer.locator('header button, nav button').count())
  })

  await test.step('an editor compares them, which costs nothing: five things are different and what is only formatted is not', async () => {
    await expect(editor.locator('[data-forks-compare]')).toBeVisible({ timeout: 20_000 })
    await expect(editor.locator('[data-forks]')).toContainText(w('free'))
    await editor.locator('[data-forks-compare]').focus()
    await editor.keyboard.press('Enter')
    for (const name of [NORDWIND, HAFEN]) await expect(fork(editor, name)).toHaveAttribute('data-fork-state', 'ready', { timeout: 60_000 })
    expect((await table(editor)).sort()).toEqual(['/scripts same same', '/src same different', 'accounts same same', 'card-payments same missing', 'cart different same', 'gift-cards missing missing'])
    await expect(cell(editor, '/src', HAFEN)).toContainText(w('cause.differentFork'))
    // what came to the product since is not called removed
    await expect(cell(editor, 'gift-cards', NORDWIND)).toContainText(w('cause.missingBase'))
    await expect(cell(editor, 'card-payments', HAFEN)).toContainText(w('cause.missingFork'))
    await expect(fork(editor, NORDWIND).locator('[data-fork-behind="1"]')).toContainText('1 commit behind the product.')
    await editor.locator('[data-forks-show]').selectOption('different')
    await expect(editor.locator('[data-fork-row="accounts"]')).toHaveCount(0)
    await reloadShown(editor, team, cell(editor, 'cart', NORDWIND))
    await expect(editor.locator('[data-forks-show]')).toHaveValue('different')
    await expect(editor.locator('[data-fork-row="accounts"]')).toHaveCount(0)
    await editor.locator('[data-forks-show]').selectOption('all')
    await expect(cell(viewer, 'cart', NORDWIND)).toHaveAttribute('data-fork-verdict', 'different', { timeout: 20_000 })
    await expectNoSeriousViolations(editor, { include: '[data-forks]' })
  })

  await test.step('the evidence in both repositories, by keyboard, also for a reader', async () => {
    for (const page of [editor, viewer]) {
      const open = cell(page, 'cart', NORDWIND).locator('[data-fork-cell-open]')
      await open.focus()
      await page.keyboard.press('Enter')
      const links = dialog(page, 'fork-cell').locator('[data-fork-place="different"] a')
      await expect(links).toHaveCount(2)
      await expect(links.nth(0)).toHaveAttribute('href', new RegExp(`/${names.base}/blob/[0-9a-f]{40}/${CART}(#L\\d+(-L\\d+)?)?$`))
      await expect(links.nth(1)).toHaveAttribute('href', new RegExp(`/${names.nordwind}/blob/[0-9a-f]{40}/${CART}(#L\\d+(-L\\d+)?)?$`))
      await expectNoSeriousViolations(page, { include: 'dialog[open]' })
      await page.keyboard.press('Escape')
      await expect(open).toBeFocused()
    }
    // a file that is not there opens the folder it would be in, in the fork
    await cell(editor, 'card-payments', HAFEN).locator('[data-fork-cell-open]').click()
    await expect(dialog(editor, 'fork-cell').locator('[data-fork-side="folder"] a')).toHaveAttribute('href', new RegExp(`/${names.hafen}/tree/[0-9a-f]{40}/src/checkout$`))
    await editor.keyboard.press('Escape')
  })

  await test.step('the cost of each fork before the start; without an AI connection it is refused in words', async () => {
    await expect(fork(editor, NORDWIND).locator('[data-fork-estimate="1"]')).toContainText('$')
    await editor.locator('[data-forks-start]').click()
    const form = dialog(editor, 'start-forks')
    for (const name of [NORDWIND, HAFEN]) await expect(form.locator(`[data-fork-start="${name}"] [data-fork-start-cost]`)).toContainText('$')
    await expect(form.locator('[data-forks-start-sum="2"]')).toContainText('$')
    for (const name of [NORDWIND, HAFEN]) await form.locator(`[data-fork-start="${name}"]`).getByRole('checkbox').uncheck()
    await expect(form.locator('[data-forks-start-sum="0"]')).toHaveText(w('start.nothing'))
    await expect(form.locator('[data-forks-start-confirm]')).toBeDisabled()
    await form.locator(`[data-fork-start="${NORDWIND}"]`).getByRole('checkbox').check()
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
    team.people[EDITOR]!.consoleGuard.allow(/409/)
    await form.locator('[data-forks-start-confirm]').click()
    await expect(form.getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()
    await editor.keyboard.press('Escape')
    await expect(fork(editor, NORDWIND)).toHaveAttribute('data-fork-state', 'ready')
  })

  await test.step('SCP-10: a feature that a customer does not have, suggested as not for them', async () => {
    const open = () => cell(editor, 'card-payments', HAFEN).locator('[data-fork-cell-open]').click()
    const shown = dialog(editor, 'fork-cell')
    await open()
    await expect(shown.locator('[data-fork-suggest-help="no_variant"]')).toContainText(HAFEN)
    await expect(shown.locator('[data-fork-suggest]')).toHaveCount(0)
    await shown.getByRole('link', { name: w('suggest.variants') }).click()
    await expect(editor).toHaveURL(new RegExp(`${pathOf(team, '/settings/variants')}$`))
    await expect(editor.locator('[data-variants-settings="ready"]')).toBeVisible()
    await clientOf(team).call('specs.variants.put', { params: { orgId: team.orgId, projectId }, body: { dimensions: VARIANTS, version: 0 } })
    await editor.goBack()
    await open()
    await expect(shown).toContainText(w('suggest.help', { name: HAFEN }))
    // a double click is one suggestion, and what came of it takes the button's place
    await shown.locator('[data-fork-suggest="feature"]').dblclick()
    await expect(shown.locator('[data-fork-suggestion="pending"]')).toBeFocused()
    await expect(shown.locator('[data-fork-suggest]')).toHaveCount(0)
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
    await editor.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(editor)).toEqual([])
    await editor.setViewportSize({ width: 1280, height: 800 })
    const before = await storedMarkdown(team, documents['card-payments']!)
    expect(before).not.toContain('_Variants')
    const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: documents['card-payments']! }, query: { status: 'pending' } })
    expect(items.map((s) => s.note)).toEqual([HAFEN])
    // the reader sees that it waits, and has no button
    await cell(viewer, 'card-payments', HAFEN).locator('[data-fork-cell-open]').click()
    await expect(dialog(viewer, 'fork-cell').locator('[data-fork-suggestion="pending"]')).toBeVisible()
    await expect(dialog(viewer, 'fork-cell').locator('[data-fork-suggest], [data-fork-suggest-help]')).toHaveCount(0)
    await viewer.keyboard.press('Escape')
    // it is decided in the document
    await shown.getByRole('link', { name: en('specs.whatChanged.suggestion.pending') }).click()
    await expect(editor).toHaveURL(new RegExp(`${pathOf(team, '/features/card-payments')}\\?suggestion=${items[0]!.id}$`))
    // the document opens at it: the Suggestions tab beside its text, not the top of a document with many
    await expect(editor.locator('[data-side-panel-body="suggestions"]')).toBeVisible()
    await expect(editor.locator(`[data-suggestion-id="${items[0]!.id}"]`).first()).toBeInViewport()
    await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: items[0]!.id } })
    await untilStored(team, documents['card-payments']!, (md) => md.includes('_Variants: not HAFEN_'), 'the mark')
  })

  await test.step('a feature that is deleted while its evidence is open: the page says so, and the table no longer has it', async () => {
    await openShown(editor, team, pathOf(team), editor.locator('[data-forks-table]'))
    await cell(editor, 'gift-cards', NORDWIND).locator('[data-fork-cell-open]').click()
    const shown = dialog(editor, 'fork-cell')
    const suggest = shown.locator('[data-fork-suggest="feature"]')
    await expect(suggest).toBeVisible()
    await clientOf(team).call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: documents['gift-cards']! } })
    team.people[EDITOR]!.consoleGuard.allow(/404/)
    await suggest.click()
    await expect(shown.locator('[data-specs-problem]')).toHaveText(w('cell.gone'))
    await editor.keyboard.press('Escape')
    await expect(editor.locator('[data-fork-row="gift-cards"]')).toHaveCount(0)
  })

  await test.step('320 px, a reload, and the switch off', async () => {
    await openShown(editor, team, pathOf(team), editor.locator('[data-forks-table]'))
    await editor.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(editor)).toEqual([])
    // the table scrolls inside its own box, also from the keyboard
    const box = editor.getByRole('region', { name: w('table.label') })
    // In sight first, as when a person comes to it with Tab: WebKit leaves it below the window when it gets the focus here
    await box.scrollIntoViewIfNeeded()
    await box.focus()
    await editor.keyboard.press('ArrowRight')
    await expect.poll(() => box.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
    await editor.setViewportSize({ width: 1280, height: 800 })
    await setFlag('specs.product_forks', '--deny-org', team.orgSlug)
    try {
      await reloadShown(editor, team, editor.locator('[data-forks-off]'))
      await expect(cell(editor, 'cart', NORDWIND)).toBeVisible()
      for (const name of ['edit', 'compare', 'start']) await expect(editor.locator(`[data-forks-${name}]`)).toHaveCount(0)
      await openShown(editor, team, pathOf(team, '/features'), editor.locator('[data-features-list]'))
      await expect(editor.locator('[data-forks-link]')).toHaveCount(0)
    } finally {
      await setFlag('specs.product_forks', '--remove-deny-org', team.orgSlug)
    }
  })
})

test.describe('with agent machines', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('RPO-15: the agent reads what is different; its words with the lines of both sides; a value suggested for one customer, and the text of each', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    // a cold agent workspace starts its runner container first
    test.setTimeout(600_000)
    const prompts: string[] = []
    const model = await scriptedModel((body) => {
      const prompt = lastUserText(body)
      if (!prompt.includes('what does this fork of a product do differently?')) return undefined
      prompts.push(prompt)
      const line = (side: 'base' | 'fork', text: string) => Number(new RegExp(`^ *(\\d+)? +(\\d+)? +${side} \\| .*${text}`, 'm').exec(prompt)?.[side === 'base' ? 1 : 2] ?? 0)
      const differences = prompt.includes('MAX_PER_LINE = 25')
        ? [{ title: 'More of one product', rule: 1, rule_in_fork: RULE.replace('10', '25'), value_name: 'Most of one product', base: { says: 'A cart holds at most 10 of one product.', path: CART, from: line('base', 'MAX_PER_LINE = 10'), to: line('base', 'MAX_PER_LINE = 10') }, fork: { says: 'A cart holds at most 25 of one product.', path: CART, from: line('fork', 'MAX_PER_LINE = 25'), to: line('fork', 'MAX_PER_LINE = 25') } }]
        : [{ title: 'Paying by invoice', rule: null, base: null, fork: { says: 'Business customers pay within 30 days.', path: 'src/invoicing/invoice.ts', from: 2, to: 2 } }]
      return { content: `\`\`\`fork-differences\n${JSON.stringify({ differences })}\n\`\`\`\n` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, people)
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const owner = clientOf(team)
    const { orgId } = team
    // a connection key that the scripted model accepts; nothing secret about it
    await owner.call('ai.connections.create', { params: { orgId }, body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' } })
    const { policy } = await owner.call('ai.policy.get', { params: { orgId } })
    const { version: expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
    await owner.call('ai.policy.put', { params: { orgId }, body: { expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })

    const { projectId, names, documents } = await product(team, fakeGithub)
    const { items } = await owner.call('specs.repositories.list', { params: { orgId, projectId } })
    const idOf = (fullName: string) => items.find((r) => r.fullName === fullName)!.id
    await owner.call('specs.variants.put', { params: { orgId, projectId }, body: { dimensions: VARIANTS, version: 0 } })
    await owner.call('specs.forks.set', { params: { orgId, projectId }, body: { baseId: idOf(names.base), forks: [{ repositoryId: idOf(names.nordwind), name: NORDWIND }, { repositoryId: idOf(names.hafen), name: HAFEN }] } })
    const editor = team.people[EDITOR]!.page
    await openShown(editor, team, pathOf(team), editor.locator('[data-forks-compare]'))
    await editor.locator('[data-forks-compare]').click()
    for (const name of [NORDWIND, HAFEN]) await expect(fork(editor, name)).toHaveAttribute('data-fork-state', 'ready', { timeout: 60_000 })
    await editor.locator('[data-forks-start]').click()
    await dialog(editor, 'start-forks').locator('[data-forks-start-confirm]').click()
    await expect(fork(editor, NORDWIND)).toHaveAttribute('data-fork-state', 'reading')
    for (const name of [NORDWIND, HAFEN]) await expect(fork(editor, name)).toHaveAttribute('data-fork-state', 'done', { timeout: 450_000 })
    // one prompt for each, without what is only formatted differently
    expect(prompts.filter((p) => p.includes('MAX_PER_LINE = 25'))).toHaveLength(1)
    expect(prompts.join('\n')).not.toContain('sends the mails')
    await expect(cell(editor, 'cart', NORDWIND)).toContainText('More of one product')
    await expect(cell(editor, '/src', HAFEN)).toContainText('Paying by invoice')

    await cell(editor, 'cart', NORDWIND).locator('[data-fork-cell-open]').click()
    const shown = dialog(editor, 'fork-cell')
    const finding = shown.locator('[data-fork-finding="different"]')
    await expect(finding).toContainText('REQ-CAR-001 More of one product')
    for (const [side, fullName] of [['base', names.base], ['fork', names.nordwind]] as const) await expect(finding.locator(`[data-fork-said="${side}"] a`)).toHaveAttribute('href', new RegExp(`/${fullName}/blob/[0-9a-f]{40}/${CART}#L9$`))
    await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
    await finding.locator('[data-fork-suggest="0"]').focus()
    await editor.keyboard.press('Enter')
    await expect(finding.locator('[data-fork-suggestion="pending"]')).toBeFocused()
    await finding.getByRole('link', { name: en('specs.whatChanged.suggestion.pending') }).click()
    await expect(editor).toHaveURL(/\/features\/cart\?suggestion=/)
    const id = new URL(editor.url()).searchParams.get('suggestion')!
    await owner.call('specs.suggestions.accept', { params: { orgId, suggestionId: id } })
    await untilStored(team, documents.cart!, (md) => md.includes('_Value: Most of one product: 10; NORD: 25_'), 'the value')

    // the text of each customer, on the page of the feature
    const choose = editor.locator('[data-variant-bar] [data-variant-select="0"]')
    await openShown(editor, team, pathOf(team, '/features/cart'), choose)
    for (const [code, most] of [['NORD', 25], ['HAFEN', 10]] as const) {
      await choose.selectOption(code)
      await expect(editor.locator('[data-variant-text]')).toContainText(`A cart holds at most ${most} of one product.`)
    }
  })
})
