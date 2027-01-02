/**
 * A day and an amount that two people read as two (#2547) on the local stack, a fresh organisation per test:
 *
 * - "03/04/2027" and "1.500" are underlined and named in **Checks**, each with a button for each thing that it can be, by pointer and by
 *   keyboard. A press suggests that one: the document changes when somebody accepts it, and the finding goes. A refused request is said, and the
 *   other button still works. A Viewer reads the finding and has no button.
 * - What settles a value takes the finding away while somebody types: another day that can be one only, in the same document.
 * - Corner cases: a table, a German and an Arabic document, the kill switch, dark, 320 px, axe.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, editorSpec, openDocument, seedDocument, untilStored } from './support/spec-editor.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { clientOf, expect, test } from './support/specs-fixtures.ts'

const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const PRICES = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'The new prices of the shop hold from 03/04/2027 on.',
  '',
  '| Order | Who decides |',
  '| --- | --- |',
  '| above 1.500 EUR | the head of purchasing |',
  '',
].join('\n')

const finding = (page: Page, written: string) => page.locator('[data-checks-panel] [data-check-code="SPEC_TWO_WAYS"]').filter({ hasText: `${written} can be read in two ways` })
const findings = (page: Page) => page.locator('[data-checks-panel] [data-check-code="SPEC_TWO_WAYS"]')
const choice = (page: Page, reading: string) => page.locator(`[data-check-replace="${reading}"]`)

async function openChecks(page: Page): Promise<void> {
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 15_000 })
}

test('both readings are in Checks, and the one that somebody presses is suggested', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, 'TWO')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, PRICES)
  await openDocument(page, team, target, 'requirements')
  await openChecks(page)
  await expect(findings(page)).toHaveCount(2)
  await expect(page.locator('[data-checks-group="values"] h3')).toContainText(en('specs.productDocs.checks.source.values'))
  await expect(finding(page, '03/04/2027')).toContainText('as 3 April 2027, or as 4 March 2027')
  await expect(finding(page, '1.500')).toContainText('as 1,500, or as 1.50')
  await expect(editorContent(page).locator('[data-check-code~="SPEC_TWO_WAYS"]')).toHaveText(['03/04/2027', '1.500'])
  await expectNoSeriousViolations(page, { include: SIDE_PANEL })

  await test.step('a Viewer reads it and has nothing to press', async () => {
    const viewer = team.people[VIEWER]!.page
    await openDocument(viewer, team, target, 'requirements')
    await openChecks(viewer)
    await expect(findings(viewer)).toHaveCount(2)
    await expect(viewer.locator('[data-check-replace]')).toHaveCount(0)
  })

  const commenter = team.people[COMMENTER]!
  const reader = commenter.page
  await test.step('by keyboard; a refused request is said, and a double press after it makes one suggestion', async () => {
    await openDocument(reader, team, target, 'requirements')
    await openChecks(reader)
    let isRefused = true
    commenter.consoleGuard.allow(/503/)
    await reader.route(`**/documents/${documentId}/suggestions`, (route) => {
      if (route.request().method() !== 'POST' || !isRefused) return route.continue()
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'r' } }) })
    })
    await expect(finding(reader, '03/04/2027').getByRole('group', { name: en('specs.productDocs.checks.twoWays.choose') }).getByRole('button')).toHaveText(['3 April 2027', '4 March 2027'])
    await expect(choice(reader, '4 March 2027')).toHaveAccessibleName('Replace 03/04/2027 with 4 March 2027')
    await choice(reader, '3 April 2027').focus()
    await reader.keyboard.press('Tab')
    await expect(choice(reader, '4 March 2027')).toBeFocused()
    await reader.keyboard.press('Enter')
    await expect(finding(reader, '03/04/2027').getByRole('alert')).toHaveText(en('specs.suggestions.errors.notApplied'))
    isRefused = false
    await choice(reader, '4 March 2027').dblclick()
    await expect(finding(reader, '03/04/2027').locator('[data-check-replaced]')).toHaveText(en('specs.terms.checks.replaced', { term: '4 March 2027' }))
    await expect(finding(reader, '03/04/2027').getByRole('button')).toHaveCount(1)
    // the other one waits for its own answer
    await expect(finding(reader, '1.500').getByRole('group').getByRole('button')).toHaveCount(2)
  })

  await test.step('the owner sees which one is proposed, and accepts it; then the amount', async () => {
    await expect(finding(page, '03/04/2027').locator('[data-check-replaced]')).toHaveText(en('specs.terms.checks.replaced', { term: '4 March 2027' }))
    const client = clientOf(team)
    const pending = async () => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
    const [day, ...more] = await pending()
    expect([day!.kind, more.length]).toEqual(['replace', 0])
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: day!.id }, body: {} })
    await untilStored(team, documentId, (text) => text.includes('hold from 4 March 2027 on.'), 'the day that was meant')
    await expect(findings(page)).toHaveCount(1)
    await choice(page, '1,500').click()
    await expect(finding(page, '1.500').locator('[data-check-replaced]')).toBeVisible()
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: (await pending())[0]!.id }, body: {} })
    await untilStored(team, documentId, (text) => text.includes('| above 1,500 EUR |'), 'the amount that was meant, in its table')
    await expect(findings(page)).toHaveCount(0)
  })
})

test('the document settles it itself while somebody types; other languages, dark, a phone, and the switch', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'TWS')
  await seedDocument(team, target.documents.requirements!, PRICES)
  await openDocument(page, team, target, 'requirements')
  await openChecks(page)
  await expect(findings(page)).toHaveCount(2)

  await test.step('dark, and as wide as a phone', async () => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page, { include: SIDE_PANEL })
    await page.setViewportSize({ width: 320, height: 800 })
    if (!(await findings(page).first().isVisible())) await openChecks(page)
    await expect(choice(page, '3 April 2027')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    for (const reading of ['3 April 2027', '4 March 2027']) {
      const box = (await choice(page, reading).boundingBox())!
      expect(box.x >= 0 && box.x + box.width <= 320).toBe(true)
    }
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await test.step('a day that can be one only settles the other', async () => {
    await openDocument(page, team, target, 'requirements')
    await openChecks(page)
    await editorContent(page).getByText('The new prices of the shop').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' They end on 28/03/2028.')
    await expect(findings(page)).toHaveCount(1)
    await expect(finding(page, '1.500')).toBeVisible()
  })

  /** A new document with this text: one that was open has its text in the editor's own form. */
  const openNew = async (key: string, text: string) => {
    const fresh = await editorSpec(team, {}, key)
    await seedDocument(team, fresh.documents.requirements!, text)
    await openDocument(page, team, fresh, 'requirements')
    await openChecks(page)
    return fresh
  }

  for (const [key, name, text, expected] of [
    ['TWG', 'a German page', '# Anforderungen\n\nDie neuen Preise für den Laden gelten ab 03/04/2027, und eine Bestellung über 1,500 EUR wartet auf den Einkauf.\n', ['1.500', '1,50']],
    ['TWA', 'an Arabic page', '# المتطلبات\n\nتسري الأسعار الجديدة للمتجر من 03/04/2027 والطلب فوق 1.500 EUR ينتظر قسم المشتريات.\n', []],
    ['TWE', 'an English page with a line in Arabic', '# Requirements\n\nThe new prices of the shop hold from 03/04/2027, and this is how the customer reads them.\n\nالأسعار 05/06/2027\n', ['3 April 2027', '4 March 2027', '5 June 2027', '6 May 2027']],
  ] as const) {
    await test.step(name, async () => {
      await openNew(key, text)
      await expect.poll(async () => page.locator('[data-check-replace]').evaluateAll((all) => all.map((one) => one.textContent))).toEqual([...expected])
    })
  }

  await test.step('with the switch off nobody hears of it', async () => {
    await setFlag('specs.two_ways', '--deny-org', team.orgSlug)
    try {
      const fresh = await openNew('TWO', PRICES)
      await expect(async () => {
        await openDocument(page, team, fresh, 'requirements')
        await openChecks(page)
        await expect(findings(page)).toHaveCount(0, { timeout: 2_000 })
      }).toPass({ timeout: 60_000 })
    } finally {
      await setFlag('specs.two_ways', '--remove-deny-org', team.orgSlug)
    }
  })
})
