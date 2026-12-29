/**
 * RPO-16 in the web app on the local stack (a fresh organisation, SPC-16's `specsTeam`; two repositories of the fake
 * GitHub): the same capability in several systems.
 *
 * - From the Specs home by keyboard: two systems, the look of the worker, and pairs with what speaks for them. "Orders" and
 *   "Order of steps" are none. Not the same: gone, also after another look; taken back it is offered again. The same twice
 *   is one comparison. A third system joins it by a pair that a person chooses. A reload and the address keep the choice.
 * - A project that a person may not open is not offered, its comparison is not in their list, and its address says that it
 *   is not there. A Viewer reads and has no button.
 * - The table: every cell with a link to the lines, "not found" where a system has no rule, the rows that differ, the file.
 *   With agent machines (`NEXGILE_DEV_RUNNERS=provider`) a scripted model compares; without them the test ends before.
 * - A rule that changed since; a feature taken out; deleting; the switch off; axe; 320 px.
 *
 * The look finds the pairs with the language model of the search and without it (the stack may have none): these systems
 * share names of tables.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.compareSystems.${key}`, values)

interface Made {
  title: string
  overview: string
  rules: string[]
  /** Its one file: the lines that its first rule rests on. */
  code: string
}
const SHOP: Made[] = [
  {
    title: 'Orders',
    overview: 'A customer puts articles into the cart and places an order. The shop keeps the order with its lines and says when it is accepted.',
    rules: ['An order without an article is refused.', 'An order above 500 euros needs a second person.', 'A customer can cancel an order until it is packed.'],
    code: "insert into customer_orders (id, customer, total)\ninsert into order_lines (order_id, article, amount)\n",
  },
  { title: 'Pricing', overview: 'What a customer pays: the list price of each article, a discount for large quantities, and the shipping fee.', rules: ['More than 20 pieces cost 5 percent less.', 'Shipping is free from 50 euros.'], code: 'select amount from price_list where article = $1\n' },
  { title: 'Reviews', overview: 'Customers rate articles they bought with one to five stars and a text that others can read.', rules: ['Only somebody who bought the article can rate it.'], code: 'insert into article_reviews (stars, body)\n' },
]
const DEPOT: Made[] = [
  {
    title: 'Sales orders',
    overview: 'A clerk enters what a retailer wants to buy. The order with its lines is checked and then accepted.',
    rules: ['An order without an article is refused.', 'An order above 200 euros needs a second person.'],
    code: 'INSERT INTO CUSTOMER_ORDERS (ID, RETAILER)\nINSERT INTO ORDER_LINES (ORDER_ID, ARTICLE)\n',
  },
  { title: 'Conditions', overview: 'Which price a retailer gets: the list price of each article, the agreed discount and what is added for shipping.', rules: ['More than 100 pieces cost 5 percent less.'], code: 'SELECT AMOUNT FROM PRICE_LIST WHERE RETAILER_GROUP = $1\n' },
  { title: 'Order of steps', overview: 'The steps to make a product stand in a fixed order: a machine starts a step only when the one before it is done.', rules: ['A step that is late stops the line after 10 minutes.'], code: 'select next_step from production_steps\n' },
]

const pathOf = (team: SpecsTeam, rest = '') => `${specsPaths.home(team.orgSlug)}/compare${rest}`
const list = (page: Page, place: 1 | 2 | 3) => page.locator(`[data-compare-system="${place}"]`)
const pair = (page: Page, a: string, b: string) => page.locator(`[data-compare-pair="${a}|${b}"]`)
const refused = (page: Page, a: string, b: string) => page.locator(`[data-compare-refused="${a}|${b}"]`)
const said = (page: Page) => page.locator('[data-compare-said]')
const lookButton = (page: Page) => page.locator('[data-compare-look-button]')
const row = (page: Page, about: string) => page.locator(`[data-compare-row="${about}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const slug = (title: string) => title.toLowerCase().replaceAll(' ', '-')

/** A project with its features, each with a file that its first rule rests on. */
async function system(team: SpecsTeam, input: { name: string; key: string; features: Made[] }, code?: { github: { pushCommit(repo: string, files: Record<string, string>, message: string): Promise<string> }; repo: { id: string; fullName: string } }) {
  const { orgId } = team
  const project = await createProject(team, { name: input.name, key: input.key, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const file = (f: Made) => `src/${slug(f.title)}.sql`
  if (code) {
    await clientOf(team).call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: code.repo.id } })
    await code.github.pushCommit(code.repo.fullName, Object.fromEntries(input.features.map((f) => [file(f), f.code])), input.name)
  }
  const documents = new Map<string, string>()
  for (const f of input.features) {
    const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: slug(f.title), title: f.title } })
    await seedDocument(team, doc.id, [`# ${f.title}`, '', '## Overview', '', f.overview, '', '## Requirements', '', ...f.rules.map((r, i) => `- REQ-${input.key}-${String(i + 1).padStart(3, '0')}: ${r}`), ''].join('\n'))
    documents.set(f.title, doc.id)
    if (code) await clientOf(team, team.people[EDITOR]!.page).call('specs.sources.create', { params: { orgId, documentId: doc.id }, body: { anchor: `REQ-${input.key}-001`, target: { kind: 'code', path: file(f), lineFrom: 1, lineTo: f.code.trimEnd().split('\n').length } } }, { idempotencyKey: randomUUID() })
  }
  return { ...project, documents }
}

/** The rules in the prompt of the agent, by their number. */
function rulesAsked(body: unknown): Array<[number: string, text: string]> | null {
  const prompt = lastUserText(body)
  if (!prompt.includes('# Specs agent job: compare one capability in several systems')) return null
  return [...prompt.matchAll(/^([XYZ]\d+): (.*)$/gm)].map((m) => [m[1]!, m[2]!])
}

test('RPO-16: from the home by keyboard, a look, the same and not the same, a third system, who may read what, the table with its evidence, the file, taken out, deleted, the switch off, axe, 320 px', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(600_000)
  const held = gate()
  const model = await scriptedModel((body) => {
    const rules = rulesAsked(body)
    if (!rules) return undefined
    const of = (words: RegExp) => rules.filter(([, text]) => words.test(text)).map(([number]) => number)
    const rows = [
      { about: 'A second person', rules: of(/second person/), result: 'different', difference: 'X asks from 500 euros, Y from 200 euros.' },
      { about: 'An empty order', rules: of(/without an article/), result: 'same', difference: '' },
      { about: 'Cancelling an order', rules: of(/cancel/), result: 'different', difference: 'Depot does not allow it.' },
    ]
    return { content: `\`\`\`feature-comparison\n${JSON.stringify({ rows })}\n\`\`\`\n`, holdUntil: held.promise }
  }, { reply: 'ok' })

  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const owner = clientOf(team)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo', 'specs-demo'] })
  const shop = await system(team, { name: 'Webshop', key: 'SHOP', features: SHOP }, { github: fakeGithub, repo: repositories[0]! })
  const depot = await system(team, { name: 'Depot', key: 'DEPOT', features: DEPOT }, { github: fakeGithub, repo: repositories[1]! })
  const till = await system(team, { name: 'Till', key: 'TILL', features: [{ title: 'Checkout', overview: 'What the cashier does.', rules: ['A sale without an article is refused.'], code: '' }] })
  for (const p of [shop, depot]) await addProjectMember(team, p.id, VIEWER, 'viewer')
  await createProject(team, { name: 'Board only', key: 'BOARD', visibility: 'private' })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page

  // from the home, by keyboard: only what the person may open is offered, and no list offers what another one has
  await openShown(editor, team, specsPaths.home(team.orgSlug), editor.locator('[data-compare-systems-link]'))
  await editor.locator('[data-compare-systems-link]').focus()
  await editor.keyboard.press('Enter')
  await expect(editor.getByRole('heading', { level: 1, name: w('title') })).toBeVisible()
  await expect(list(editor, 1).locator('option')).toHaveText([w('choose.none'), 'Depot (DEPOT)', 'Till (TILL)', 'Webshop (SHOP)'])
  await list(editor, 1).selectOption({ label: 'Webshop (SHOP)' })
  await expect(list(editor, 2).locator('option')).toHaveText([w('choose.none'), 'Depot (DEPOT)', 'Till (TILL)'])
  await list(editor, 2).selectOption({ label: 'Depot (DEPOT)' })
  await expect(editor).toHaveURL(/\/compare\?projects=SHOP,DEPOT$/)
  await expect(editor.locator('[data-compare-look="none"]')).toContainText(w('look.none'))

  // the look: both shared capabilities, and no pair of two names that share a word
  await lookButton(editor).focus()
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-compare-look="done"]')).toBeVisible({ timeout: 90_000 })
  await expect(pair(editor, 'Orders', 'Sales orders')).toContainText(w('why.code'))
  await expect(pair(editor, 'Orders', 'Sales orders')).toContainText(w('pairs.shared', { names: 'customer_orders, order_lines' }))
  await expect(pair(editor, 'Pricing', 'Conditions')).toBeVisible()
  await expect(editor.locator('[data-compare-pairs]')).not.toContainText('Order of steps')
  await expectNoSeriousViolations(editor, { include: '[data-compare-systems]' })

  // not the same: it goes for everybody, also after another look, until somebody takes it back
  await pair(editor, 'Pricing', 'Conditions').locator('[data-compare-not-same]').focus()
  await editor.keyboard.press('Enter')
  await expect(said(editor)).toHaveText(w('pairs.saidDifferent', { first: 'Pricing', second: 'Conditions' }))
  await expect(pair(editor, 'Pricing', 'Conditions')).toHaveCount(0)
  await expect(editor.locator('#compare-pairs')).toBeFocused()
  await lookButton(editor).click()
  await expect(editor.locator('[data-compare-look="looking"], [data-compare-look="done"]')).toBeVisible()
  await expect.poll(async () => (await owner.call('specs.comparisons.candidates', { params: { orgId }, query: { projects: `${shop.id},${depot.id}` as never } })).look?.state, { timeout: 90_000 }).toBe('done')
  await reloadShown(editor, team, editor.locator('[data-compare-refusals="1"]'))
  await expect(list(editor, 1)).toHaveValue(shop.id)
  await expect(pair(editor, 'Orders', 'Sales orders')).toBeVisible()
  await expect(pair(editor, 'Pricing', 'Conditions')).toHaveCount(0)
  await editor.locator('[data-compare-refusals] summary').click()
  await refused(editor, 'Pricing', 'Conditions').locator('[data-compare-back]').click()
  await expect(pair(editor, 'Pricing', 'Conditions')).toBeVisible()
  await expect(editor.locator('[data-compare-refusals]')).toHaveCount(0)

  // the same, pressed twice, is one comparison
  await pair(editor, 'Orders', 'Sales orders').locator('[data-compare-same]').dblclick()
  await expect(said(editor)).toContainText(w('pairs.saidSame', { first: 'Orders', second: 'Sales orders' }))
  await expect(pair(editor, 'Orders', 'Sales orders')).toHaveCount(0)
  await expect(editor.locator('[data-comparisons="1"]')).toContainText(w('list.notCompared'))

  // a Viewer reads the same page without a button, and sees what was said
  await openShown(viewer, team, pathOf(team, '?projects=SHOP,DEPOT'), pair(viewer, 'Pricing', 'Conditions'))
  await expect(viewer.locator('[data-compare-systems] button')).toHaveCount(0)
  // the third project is not theirs to open, and is not offered
  await expect(list(viewer, 3).locator('option')).toHaveText([w('choose.none')])
  await expect(viewer.locator('[data-comparisons="1"]')).toBeVisible()

  // a third system: nothing looks alike, so the person names the two features; it joins the comparison of the first two
  await list(editor, 2).selectOption({ label: 'Till (TILL)' })
  const own = (which: 'first' | 'second') => editor.locator(`[data-compare-own="${which}"]`)
  await expect(own('first')).toBeVisible()
  await editor.locator('[data-compare-own-save]').click()
  await expect(own('first')).toBeFocused()
  await expect(own('first')).toHaveAttribute('aria-invalid', 'true')
  await own('first').selectOption({ label: 'Orders' })
  await expect(own('second').locator('optgroup')).toHaveCount(1)
  await own('second').selectOption({ label: 'Checkout' })
  await editor.locator('[data-compare-own-save]').click()
  await expect(said(editor)).toContainText(w('pairs.saidSame', { first: 'Orders', second: 'Checkout' }))
  await expect(editor.locator('[data-comparisons="1"]')).toContainText('Webshop · Depot · Till')
  await said(editor).locator('[data-compare-open]').click()
  await expect(editor.locator('[data-compared-feature]')).toHaveCount(3)
  const address = new URL(editor.url()).pathname

  // the Viewer may not open the third project: the comparison is not in their list any more, nor at its address
  await reloadShown(viewer, team, viewer.locator('[data-comparisons-none]'))
  team.people[VIEWER]!.consoleGuard.allow(/\/feature-comparisons\/[0-9a-f-]+$/)
  await openShown(viewer, team, address, viewer.locator('[data-comparison-gone]'))
  await expect(viewer.locator('body')).not.toContainText('Checkout')
  // out again: they read it, and nothing can be taken out of two systems
  await editor.getByRole('button', { name: w('one.takeOutOf', { feature: 'Checkout', project: 'Till' }) }).click()
  await expect(said(editor)).toHaveText(w('one.takenOut', { feature: 'Checkout' }))
  await expect(editor.locator('#compared-features')).toBeFocused()
  await expect(editor.locator('[data-compare-take-out]')).toHaveCount(0)
  await reloadShown(viewer, team, viewer.locator('[data-comparison]'))
  await expect(viewer.locator('[data-comparison-page] button')).toHaveCount(0)
  await expect(viewer.locator('[data-comparison-page]')).toContainText(w('one.compareReader'))

  // without an AI connection the page says what to do
  team.people[EDITOR]!.consoleGuard.allow(/409/)
  await editor.locator('[data-compare-start]').click()
  await expect(editor.getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()

  if (runnerContainers()) {
    await owner.call('ai.connections.create', {
      params: { orgId },
      body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
    })
    const { policy } = await owner.call('ai.policy.get', { params: { orgId } })
    const { version: expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
    await owner.call('ai.policy.put', { params: { orgId }, body: { expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })

    await editor.locator('[data-compare-start]').dblclick()
    await expect(editor.locator('[data-compare-stop]')).toBeVisible()
    await expect(editor.locator('[data-compare-start]')).toHaveCount(0)
    held.open()
    await expect(editor.locator('[data-compare-table="3"]')).toBeVisible({ timeout: 240_000 })
    await expect(row(editor, 'A second person')).toHaveAttribute('data-compare-result', 'different')
    await expect(row(editor, 'A second person')).toContainText('Webshop asks from 500 euros, Depot from 200 euros.')
    await expect(row(editor, 'An empty order')).toHaveAttribute('data-compare-result', 'same')
    // the evidence of both, as links to the lines at the host
    const links = row(editor, 'An empty order').locator('[data-compare-evidence="link"]')
    await expect(links).toHaveText(['src/orders.sql:1-2', 'src/sales-orders.sql:1-2'])
    await expect(links.first()).toHaveAttribute('href', new RegExp(`${repositories[0]!.fullName}/blob/[0-9a-f]{40}/src/orders\\.sql#L1-L2$`))
    // what no rule of the depot says is not found, whatever the agent wrote of it
    await expect(row(editor, 'Cancelling an order').locator('[data-compare-cell="not_found"]')).toHaveText(w('notFound'))
    await expect(row(editor, 'Cancelling an order')).toContainText(w('result.one'))
    await expect(editor.locator('[data-comparison-page]')).not.toContainText('does not allow')
    await expect(editor.locator('[data-compare-not-found-means]')).toHaveText(w('notFoundMeans'))
    await expectNoSeriousViolations(editor, { include: '[data-comparison-page]' })
    await editor.locator('[data-compare-show]').selectOption('different')
    await expect(editor.locator('[data-compare-row]')).toHaveCount(1)
    await reloadShown(editor, team, editor.locator('[data-compare-row]').first())
    await expect(editor.locator('[data-compare-show]')).toHaveValue('different')
    await expect(editor.locator('[data-compare-row]')).toHaveCount(1)
    await editor.locator('[data-compare-show]').selectOption('all')

    // the file
    const download = editor.waitForEvent('download')
    await editor.locator('[data-compare-export]').click()
    const file = await download
    expect(file.suggestedFilename()).toBe('orders-comparison.md')
    const text = await (await file.createReadStream()).toArray().then((parts) => Buffer.concat(parts as Buffer[]).toString('utf8'))
    expect(text).toContain('| Cancelling an order | **REQ-SHOP-003** A customer can cancel an order until it is packed.<br>no evidence in the code | not found | Found in one system only |')

    // a rule that changed since says so, to the Viewer as well
    const documentId = depot.documents.get('Sales orders')!
    const { id: suggestionId } = await owner.call('specs.suggestions.create', { params: { orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'above 200 euros' } }, text: 'above 300 euros' } })
    await owner.call('specs.suggestions.accept', { params: { orgId, suggestionId } })
    await untilStored(team, documentId, (markdown) => markdown.includes('above 300 euros'), 'the other limit')
    await reloadShown(viewer, team, viewer.locator('[data-compare-table="3"]'))
    await expect(row(viewer, 'A second person')).toContainText('above 300 euros')
    await expect(row(viewer, 'A second person').locator('[data-compare-since="reworded"]')).toBeVisible()
    await expect(viewer.locator('[data-compare-export]')).toBeVisible()
    await viewer.setViewportSize({ width: 320, height: 700 })
    await expect.poll(() => sideways(viewer)).toBeLessThanOrEqual(0)
  }

  // the switch off: everything can be read, and nothing changes
  await setFlag('specs.compare_systems', '--deny-org', team.orgSlug)
  try {
    await openShown(editor, team, pathOf(team, '?projects=SHOP,DEPOT'), editor.locator('[data-compare-off]'))
    await expect(pair(editor, 'Pricing', 'Conditions')).toBeVisible()
    await expect(editor.locator('[data-comparisons="1"]')).toBeVisible()
    await expect(editor.locator('[data-compare-systems] button')).toHaveCount(0)
    await openShown(editor, team, address, editor.locator('[data-comparison]'))
    await expect(editor.locator('[data-comparison-page] button')).toHaveCount(0)
    await openShown(editor, team, specsPaths.home(team.orgSlug), editor.locator('[data-org-topics-link]'))
    await expect(editor.locator('[data-compare-systems-link]')).toHaveCount(0)
  } finally {
    await setFlag('specs.compare_systems', '--remove-deny-org', team.orgSlug)
  }

  // 320 px, and deleting: a question first; the features stay
  await editor.setViewportSize({ width: 320, height: 700 })
  await openShown(editor, team, pathOf(team, '?projects=SHOP,DEPOT'), pair(editor, 'Pricing', 'Conditions'))
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await openShown(editor, team, address, editor.locator('[data-compare-delete]'))
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.locator('[data-compare-delete]').click()
  const dialog = editor.getByRole('dialog')
  await expect(dialog).toContainText(w('one.deleteText'))
  await expectNoSeriousViolations(editor, { include: 'dialog[open]' })
  await dialog.getByRole('button', { name: w('one.delete') }).click()
  await expect(editor.locator('[data-comparisons-none]')).toBeVisible()
  // the two can be offered again
  await expect(pair(editor, 'Orders', 'Sales orders')).toBeVisible()
  expect((await owner.call('specs.features.tree', { params: { orgId, projectId: shop.id } })).items).toHaveLength(3)
  expect(till.documents.size).toBe(1)
})
