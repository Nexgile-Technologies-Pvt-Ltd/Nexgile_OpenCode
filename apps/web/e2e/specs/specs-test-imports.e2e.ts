/**
 * DBR-7 (#1018) in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): test cases from
 * another tool, and the rules that they check.
 *
 * - An Editor imports a made-up export of Zephyr by keyboard: a file that is no table is refused, a row that cannot be read is
 *   named with its number and the others come in, a double click imports once. The cases are drafts with their old key, which
 *   the search finds. The same file again changes nothing; a file and a person who both changed a title are asked about; a case
 *   that was deleted stays so. 1,000 cases with their steps in rows of their own come in whole, and again by their key.
 *   A Viewer has no button. While the switch is off there is none for anyone.
 * - The agent proposes which rules imported cases check. An Editor accepts all of a rule, declines a ticked one, and is told what
 *   somebody else decided meanwhile; on the case's page a rule is found by its words, linked and unlinked. The feature's page
 *   lists the case. A Viewer reads, somebody without a role finds no page, and the switch takes the tab away.
 *
 * The agent's calls are made with the turn's own token (`support/turn-tools.ts`), so no runner is needed.
 */
import type { Page } from '@playwright/test'
import { bytesOf, csv } from '../../../platform-api/src/specs/config-tables/__tests__/made-up-tables.ts'
import { manyCases, ZEPHYR_ROWS } from '../../../platform-api/src/testing/imports/__tests__/made-up-exports.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { askedChat, callTool, turnClient, turnToken } from './support/turn-tools.ts'
import { openPanel } from './support/side-panel.ts'
import { hasTool, pressTool, tool } from './support/own-bar.ts'

const OPEN = '[data-import-cases-open]'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@acme.test'
const KEY = 'SHO'

type Values = Record<string, string | number>
const c = (key: string, values?: Values) => en(`specs.tests.import.${key}`, values)
const r = (key: string, values?: Values) => en(`specs.tests.rules.${key}`, values)
const tests = (team: SpecsTeam, rest = '') => `${specsPaths.project(team.orgSlug, KEY)}/tests${rest}`
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="import-test-cases"]')
const count = (page: Page, name: string) => dialog(page).locator(`[data-cases-count="${name}"]`)
const cases = (page: Page) => page.locator('[data-case-row]')
const submit = (page: Page) => dialog(page).locator('[data-cases-import-submit]')
const zephyr = (rows: ReadonlyArray<readonly unknown[]>, name = 'cases.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(bytesOf(csv(rows, ','))) })
const choose = (page: Page, file: { name: string; mimeType: string; buffer: Buffer }) => dialog(page).locator('[data-cases-file]').setInputFiles(file)

async function expectFits320(page: Page, name: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath(`${name}-320.png`) })
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** Whether a part of the pages is gone within the time in which a browser asks for the switches again. */
async function whileOff(team: SpecsTeam, flag: string, check: () => Promise<void>): Promise<void> {
  await setFlag(flag, '--deny-org', team.orgSlug)
  try {
    await expect(check).toPass({ timeout: 60_000 })
  } finally {
    await setFlag(flag, '--remove-deny-org', team.orgSlug)
  }
}

/** The shop's cases with one that begins without its key, and a title of the person's choice for the first. */
const withTitle = (title: string) => ZEPHYR_ROWS.map((row, i) => (i === 1 ? [row[0], title, ...row.slice(2)] : row))
const BROKEN = ['', 'A case without a key', 'Draft', '', '', '/Vouchers', 'Low', '', 'Do it', '', 'It is done']

test('an Editor imports test cases of another tool, and again: what changed there comes, what changed here stays, 1,000 at once', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // the refusals below
  consoleGuard.allow(/status of (400|403|404)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (400|403|404)/)
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[EDITOR]!
  const reader = team.people[VIEWER]!.page
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }

  await test.step('a Viewer has no button; a file that is no table is refused, and nothing is stored', async () => {
    await openShown(reader, team, tests(team), reader.locator('[data-tests-empty], [data-place-empty]'))
    expect(await hasTool(reader, OPEN)).toBe(false)
    await openShown(page, team, tests(team), page.locator('[data-tests-empty], [data-place-empty]'))
    await (await tool(page, OPEN)).press('Enter')
    await expect(submit(page)).toBeDisabled()
    await expectNoSeriousViolations(page)
    await choose(page, { name: 'picture.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex') })
    await expect(dialog(page).locator('[data-tests-problem]')).toBeVisible()
    await expect(submit(page)).toBeDisabled()
  })

  await test.step('the columns are proposed, a row that cannot be read is named, and what will come is shown', async () => {
    await choose(page, zephyr([...ZEPHYR_ROWS, BROKEN]))
    await expect(dialog(page).locator('[data-cases-preview="current"]')).toBeVisible()
    await expect(dialog(page).locator('[data-cases-tool]')).toHaveValue('Zephyr')
    await expect(dialog(page).locator('[data-cases-column="data"]')).toHaveValue('Test Script (Step-by-Step) - Test Data')
    await expect(count(page, 'created')).toHaveAttribute('data-count', '2')
    await expect(dialog(page).locator('[data-cases-problem="key_missing"]')).toHaveAttribute('data-row', '5')
    await expect(dialog(page).locator('[data-cases-first="SHOP-T1"]')).toContainText('Voucher of a new customer')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('import.png') })
    await expectFits320(page, 'import')
    expect((await client.call('specs.testCases.list', { params, query: {} })).total).toBe(0)
  })

  await test.step('without the column of the key nothing is asked, and the first fault has the focus', async () => {
    const key = dialog(page).locator('[data-cases-column="key"]')
    await key.selectOption('')
    await submit(page).press('Enter')
    await expect(key).toBeFocused()
    await expect(dialog(page).locator('[data-cases-fault="key"]')).toHaveText(c('keyMissing'))
    await key.selectOption('Key')
    await expect(dialog(page).locator('[data-cases-preview="current"]')).toBeVisible()
    await dialog(page).locator('[data-cases-link-pattern]').fill('https://zephyr.example.test/case/{key}')
    await expect(dialog(page).locator('[data-cases-preview="current"]')).toBeVisible()
  })

  await test.step('a double click imports once; the cases are drafts with their old key', async () => {
    await submit(page).dblclick()
    await expect(dialog(page).locator('[data-cases-imported="2"]')).toBeVisible()
    await expect(dialog(page)).toContainText(c('asDrafts'))
    await dialog(page).locator('[data-cases-import-close]').click()
    await expect(cases(page)).toHaveCount(2)
    await expect(page.locator('[data-case-status="draft"]')).toHaveCount(2)
    await expect(page.locator('[data-origin-link]').first()).toHaveAttribute('href', 'https://zephyr.example.test/case/SHOP-T1')
    await page.screenshot({ path: test.info().outputPath('list.png') })
    await page.locator('[data-tests-search]').fill('SHOP-T2')
    await expect(cases(page)).toHaveCount(1)
    await expect(cases(page)).toContainText('Voucher of an old customer')
    await openShown(page, team, tests(team, '/cases/1'), page.locator('[data-test-case="TC-1"]'))
    await expect(page.locator('[data-case-imported-refs]')).toContainText('SHOP-12, SHOP-13')
    await expect(page.locator('[data-case-step="1"]')).toContainText('WELCOME10')
    await expect(page.locator('[data-case-step]')).toHaveCount(2)
    await expectNoSeriousViolations(page)
  })

  await test.step('the same file has nothing to import; a title changed here and there stays, until the person takes the one of the file', async () => {
    const title = page.locator('[data-case-field="title"]')
    await title.fill('Voucher of somebody new')
    await title.press('Enter')
    await expect(page.locator('h1')).toContainText('Voucher of somebody new')
    await openShown(page, team, tests(team), cases(page).first())
    await pressTool(page, OPEN)
    await choose(page, zephyr(ZEPHYR_ROWS))
    await expect(dialog(page).locator('[data-cases-nothing]')).toBeVisible()
    await expect(submit(page)).toBeDisabled()
    await expect(dialog(page).locator('[data-cases-link-pattern]')).toHaveValue('https://zephyr.example.test/case/{key}')
    await choose(page, zephyr(withTitle('Voucher of a first order')))
    await expect(dialog(page).locator('[data-cases-kept-case="TC-1"]')).toContainText('SHOP-T1')
    await dialog(page).locator('[data-cases-overwrite]').check()
    await expect(count(page, 'updated')).toHaveAttribute('data-count', '1')
    await submit(page).click()
    await expect(dialog(page).locator('[data-cases-imported="1"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(cases(page).first()).toContainText('Voucher of a first order')
    expect((await client.call('specs.testCases.list', { params, query: {} })).total).toBe(2)
  })

  await test.step('1,000 cases with steps in rows of their own, and again', async () => {
    await pressTool(page, OPEN)
    await choose(page, { name: 'many.csv', mimeType: 'text/csv', buffer: Buffer.from(manyCases(1000)) })
    // two of them have the keys of the two that are here
    await expect(count(page, 'created')).toHaveAttribute('data-count', '998')
    await expect(count(page, 'updated')).toHaveAttribute('data-count', '2')
    await submit(page).click()
    await expect(dialog(page).locator('[data-cases-imported="1000"]')).toBeVisible({ timeout: 30_000 })
    await dialog(page).locator('[data-cases-import-close]').click()
    await expect(page.locator('[data-tests-total]')).toHaveAttribute('data-tests-total', '1000')
    const found = await client.call('specs.testCases.list', { params, query: { q: 'SHOP-T777' } })
    expect(found.items.map((i) => [i.title, i.stepCount])).toEqual([['Order number 777', 3]])
    await pressTool(page, OPEN)
    await choose(page, { name: 'many.csv', mimeType: 'text/csv', buffer: Buffer.from(manyCases(1000, { 777: 'Order with a new name' })) })
    await expect(count(page, 'unchanged')).toHaveAttribute('data-count', '999')
    await submit(page).click()
    await expect(dialog(page).locator('[data-cases-imported="1"]')).toBeVisible()
    await page.keyboard.press('Escape')
    expect((await client.call('specs.testCases.list', { params, query: { q: 'new name' } })).items.map((i) => i.id)).toEqual([found.items[0]!.id])
  })

  await test.step('while the switch is off nobody has the button', async () => {
    await whileOff(team, 'specs.test_case_import', async () => {
      await reloadShown(page, team, cases(page).first())
      expect(await hasTool(page, OPEN)).toBe(false)
    })
  })
})

const RULES = `# Vouchers

What the shop does with a voucher.

## Requirements

- REQ-VCH-001 The system shall take one voucher for each order.
- REQ-VCH-002 The system shall refuse a voucher of a customer who ordered before.
- REQ-VCH-003 The system shall end a voucher after 30 days.
`

test('the agent proposes which rules imported cases check; an Editor decides in groups and on the case, others read, and the switch takes it away', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (403|404)/)
  // the answer stays streaming: should a runner take the question, the model holds it until the test ends
  const held = gate()
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: held.promise }), { reply: 'ok' })
  try {
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDER, orgRole: 'editor' }])
    // the refusals below, and the reads that the test keeps from the page
    for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (403|404)|ERR_FAILED/)
    await shareConnection(team, model)
    const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    await addProjectMember(team, project.id, VIEWER, 'viewer')
    const { page } = team.people[EDITOR]!
    const reader = team.people[VIEWER]!.page
    const outsider = team.people[OUTSIDER]!.page
    const client = clientOf(team)
    const params = { orgId: team.orgId, projectId: project.id }
    const document = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'vouchers', title: 'Vouchers' } })
    await seedDocument(team, document.id, RULES)
    await client.call('specs.testCases.import', { params, query: { tool: 'Zephyr' } }, { rawBody: { bytes: bytesOf(csv(ZEPHYR_ROWS, ',')), contentType: 'text/csv' } })
    for (const title of ['Two vouchers in one order', 'A voucher <script>alert(1)</script> 🎁']) await client.call('specs.testCases.create', { params, body: { title, steps: [{ action: 'Order', expected: 'It works' }] } }, { idempotencyKey: crypto.randomUUID() })
    const links = tests(team, '/links')
    const row = (name: string) => page.locator(`[data-rule-proposals="${name}"]`)
    const said = page.locator('[data-rules-said]')

    await test.step('nothing waits yet; the agent can be asked for the cases without a rule', async () => {
      await openShown(page, team, tests(team), cases(page).first())
      await page.locator('[data-tests-nav-link="rules"]').press('Enter')
      await expect(page.locator('[data-rules-empty]')).toHaveText(r('empty'))
      await expect(page.locator('[data-rules-coverage]')).toHaveAttribute('data-rules-coverage', '4/4')
      await expectNoSeriousViolations(page)
      await page.locator('[data-rules-ask]').click()
      await expect(page.locator('[data-agent-drawer] textarea')).toHaveValue(r('request'))
      await page.keyboard.press('Escape')
    })

    await test.step('what the agent proposes appears on the open page, by feature and rule', async () => {
      const turn = await askedChat(team, EDITOR, project.id, r('request'))
      const mcp = await turnClient(await turnToken({ userId: userIdOf(team, EDITOR), orgId: team.orgId, projectId: project.id, ...turn }))
      try {
        const listed = await callTool(mcp, 'list_test_cases', { project: KEY, noRule: true })
        expect(listed.structuredContent.cases.map((t: { key: string }) => t.key)).toEqual(['TC-1', 'TC-2', 'TC-3', 'TC-4'])
        const link = (key: string, rule: string, reason: string) => ({ case: key, document: document.id, rule, reason })
        const answer = await callTool(mcp, 'propose_test_links', {
          links: [
            link('TC-1', 'REQ-VCH-001', 'Step 2 uses the voucher up.'),
            link('TC-3', 'REQ-VCH-001', 'It orders with two.'),
            link('TC-2', 'REQ-VCH-002', 'Step 1 expects that it is refused.'),
            link('TC-4', 'REQ-VCH-003', 'A <b>guess</b>.'),
            link('TC-9', 'REQ-VCH-003', 'There is no such case.'),
          ],
        })
        expect(answer.structuredContent).toMatchObject({ proposed: 4, refused: [{ link: 5, why: 'case_not_found' }], waiting: 4 })
      } finally {
        await mcp.close()
      }
      await expect(page.locator('[data-rule-proposal]')).toHaveCount(4, { timeout: 15_000 })
      await expect(page.locator('[data-rules-coverage]')).toHaveText(r('allLinked'))
      await expect(row('REQ-VCH-001').locator('[data-rule-proposal="TC-1"]')).toContainText('SHOP-T1')
      await expect(page.locator('[data-rules-page]')).toContainText('A <b>guess</b>.')
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath('links.png'), fullPage: true })
      await expectFits320(page, 'links')
    })

    await test.step('a Viewer reads them without a control; somebody without a role finds no page', async () => {
      await openShown(reader, team, links, reader.locator('[data-rule-proposal]').first())
      await expect(reader.locator('[data-rules-page] input, [data-rules-page] button')).toHaveCount(0)
      await outsider.goto(links)
      await expect(outsider.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
    })

    await test.step('all of a rule are accepted at once, with a double click', async () => {
      await row('REQ-VCH-001').locator('[data-rule-decide="accept"]').dblclick()
      await expect(said).toHaveText(r('accepted_other', { count: 2 }))
      await expect(said).toBeFocused()
      await expect(row('REQ-VCH-001')).toHaveCount(0)
      await expect(reader.locator('[data-rule-proposal]')).toHaveCount(2, { timeout: 15_000 })
    })

    await test.step('ticked ones are declined; one that somebody else decided meanwhile is said, not done twice', async () => {
      await page.locator('[data-rules-tick-all]').check()
      await expect(page.locator('[data-rules-ticked]')).toHaveText(r('ticked_other', { count: 2 }))
      const other = (await client.call('specs.testCaseRules.list', { params, query: {} })).items.find((l) => l.case.number === 2)!
      // the page does not hear of it before it sends
      let isDeaf = true
      await page.route('**/rule-links', (route) => (isDeaf ? route.abort() : route.continue()))
      await page.route('**/rule-links/decisions', (route) => {
        isDeaf = false
        return route.continue()
      })
      await client.call('specs.testCaseRules.decide', { params, body: { decision: 'accept', linkIds: [other.id] } })
      await expect(page.locator('[data-rules-bar="2"]')).toBeVisible()
      await page.locator('[data-rules-decide="decline"]').click()
      await expect(said).toHaveText(`${r('declined_one', { count: 1 })} ${r('skipped_one', { count: 1 })}`)
      await expect(page.locator('[data-rules-empty]')).toBeVisible()
      // the declined one is without a rule again
      await page.locator('[data-rules-without]').click()
      await expect(cases(page)).toHaveCount(1)
      await expect(page.locator('[data-filter-chip="noRule"]')).toBeVisible()
      await expect(cases(page)).toContainText('<script>alert(1)</script> 🎁')
      await page.locator('[data-filter-chip="noRule"] button').click()
      await expect(cases(page)).toHaveCount(4)
    })

    const rules = page.locator('[data-case-rules]')
    await test.step('on the case a rule is found by its words, linked and unlinked; the history says it', async () => {
      await openShown(page, team, tests(team, '/cases/4'), page.locator('[data-case-rules="0"]'))
      await expect(rules).toContainText(r('noneOfCase'))
      const words = rules.locator('[data-case-rule-search]')
      await words.fill('no such words')
      await words.press('Enter')
      await expect(rules.locator('[data-case-rule-found]')).toHaveText(r('noneFound'))
      await words.fill('30 DAYS')
      await words.press('Enter')
      await rules.locator('[data-case-rule-result="REQ-VCH-003"] [data-case-rule-link]').dblclick()
      await expect(rules.locator('[data-case-rule="REQ-VCH-003"]')).toHaveAttribute('data-case-rule-status', 'accepted')
      await expect(rules.locator('[data-case-rule-result="REQ-VCH-003"]')).toContainText(r('linked'))
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath('case.png'), fullPage: true })
      await expectFits320(page, 'case')
      await rules.locator('[data-case-rule-unlink]').press('Enter')
      await expect(rules.locator('[data-case-rule]')).toHaveCount(0)
      await page.locator('[data-case-logs]').click()
      await expect(page.locator('[data-case-event="rules"]')).toHaveText([/linked the rule REQ-VCH-003/, /unlinked the rule REQ-VCH-003/])
      await openShown(reader, team, tests(team, '/cases/1'), reader.locator('[data-case-rules="1"]'))
      await expect(reader.locator('[data-case-rules] button, [data-case-rules] input')).toHaveCount(0)
    })

    await test.step("the feature's page lists the cases that check its rules", async () => {
      await openShown(reader, team, `${specsPaths.project(team.orgSlug, KEY)}/features/vouchers`, reader.locator('[data-editor-ready="true"]'))
      await openPanel(reader, 'feature-connected')
      await expect(reader.locator('[data-connected-test-case]')).toHaveCount(3)
      await expect(reader.locator('[data-connected-test-case="1"]')).toContainText(en('specs.features.connected.testCase.rules_one', { count: 1 }))
    })

    await test.step('while the switch is off the tab and the section are gone, and an open page says why', async () => {
      await whileOff(team, 'specs.test_case_rules', async () => {
        await reloadShown(page, team, page.locator('[data-test-case="TC-4"]'))
        await expect(rules).toHaveCount(0, { timeout: 3_000 })
        await openShown(page, team, links, page.locator('h1').first())
        await expect(page.locator('[data-rules-page] [data-tests-problem]')).toContainText(r('off'), { timeout: 3_000 })
        await expect(page.locator('[data-tests-nav-link="rules"]')).toHaveCount(0)
      })
    })
  } finally {
    held.open()
  }
})
