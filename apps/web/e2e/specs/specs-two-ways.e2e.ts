/**
 * A day and an amount that two people read as two (#2547) on the local stack, a fresh organisation per test:
 *
 * - "03/04/2027" and "1.500" are underlined and named in **Checks**, each with a button for each thing that it can be, by pointer and by
 *   keyboard. A press suggests that one: the document changes when somebody accepts it, and the finding goes. A refused request is said, and the
 *   other button still works. A Viewer reads the finding and has no button.
 * - What settles a value takes the finding away while somebody types: another day that can be one only, in the same document.
 * - A requirement that says "3 April 2027" while the letter that it names says "03/04/2027" asks which one is meant, in **Checks** and in **Sources**: a
 *   person says it, by pointer or by keyboard, and both pages of two people know it at once. Said otherwise, the requirement is wrong, and **Replace**
 *   suggests the other day. Two people who answer differently; a refused request; who may not say it; dark, 320 px, axe.
 * - One answer is enough: it counts for the other days of the same letter, with the reason beside them, and can be another one for one of them. Who
 *   chooses on the page, where it has the day as its letter writes it, has said it of the letter too; who may only comment has not.
 * - Corner cases: a table, a number in bold, a range of days, a German and an Arabic document, the kill switch, dark, 320 px, axe.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, editorSpec, openDocument, seedDocument, untilStored } from './support/spec-editor.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'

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

  await test.step('a number in bold stays bold, and a range has both of its days', async () => {
    const fresh = await openNew('TWB', '# Requirements\n\nThe price list of the shop holds from 03/04/2027-05/06/2027, and an order above **1.500** EUR waits for the head of purchasing.\n')
    await expect(findings(page)).toHaveCount(3)
    await expect(editorContent(page).locator('[data-check-code~="SPEC_TWO_WAYS"]')).toHaveText(['03/04/2027', '05/06/2027', '1.500'])
    await choice(page, '1,500').click()
    const documentId = fresh.documents.requirements!
    const client = clientOf(team)
    await expect.poll(async () => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items.length).toBe(1)
    const [suggestion] = (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion!.id }, body: {} })
    await untilStored(team, documentId, (text) => text.includes('above **1,500** EUR'), 'the amount, still in bold')
    await expect(findings(page)).toHaveCount(2)
  })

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

const EDITOR = 'editor@acme.test'
const LETTER = 'Letter of the supplier.md'
const DAY = 'The new prices hold from 03/04/2027 for every shop that buys from us.'
const AMOUNT = 'An order above 1.500 EUR goes to the head of purchasing first.'
const TAKEN = [
  '# Requirements Document', '', '## Introduction', '', 'The prices of the shop.', '',
  '### Requirement 1: New prices', '', '**User Story:** As a buyer, I want the right price, so that I pay what I agreed.', '', '#### Acceptance Criteria', '',
  '1. WHEN an order is placed after 3 April 2027 THE SYSTEM SHALL take the new price list.',
  '2. IF an order is above 1,500 EUR THEN THE SYSTEM SHALL ask the head of purchasing.',
  '3. WHEN an order is placed after 4 March 2027 THE SYSTEM SHALL show its price.', '',
].join('\n')

/** The letter as a knowledge file of the project, Ready. */
async function upload(team: SpecsTeam, projectId: string, text: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(text)
  const body = { files: [{ name: LETTER, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const made = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(made.url, { method: 'PUT', headers: made.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: made.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: made.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return made.fileId
}

const taken = (page: Page, criterion = '') => page.locator('[data-checks-panel] [data-check-code="SPEC_SOURCE_TWO_WAYS"]').filter({ hasText: criterion })
const meant = (page: Page, value: string) => page.locator(`[data-source-two-ways] [data-source-means="${value}"]`)

test('a requirement that took one of two readings from its source asks a person which one is meant', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'TWL')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, TAKEN)
  const fileId = await upload(team, target.project.id, `# Our new prices\n\n${DAY}\n\n${AMOUNT}\n`)
  const client = clientOf(team)
  for (const [anchor, quote] of [['1.1', DAY], ['1.2', AMOUNT], ['1.3', DAY]] as const)
    await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })

  await openDocument(page, team, target, 'requirements')
  await openChecks(page)
  await expect(taken(page)).toHaveCount(3)
  await expect(taken(page).first()).toContainText(en('specs.productDocs.checks.twoWays.source', { name: LETTER, passage: '03/04/2027', says: '3 April 2027', other: '4 March 2027' }))
  await expect(editorContent(page).locator('[data-check-code~="SPEC_SOURCE_TWO_WAYS"]')).toHaveText(['3 April 2027', '1,500', '4 March 2027'])
  await expect(taken(page).first().getByRole('group', { name: en('specs.sources.twoWays.choose', { written: '03/04/2027' }) }).getByRole('button')).toHaveText(['3 April 2027 is meant', '4 March 2027 is meant'])
  await expect(page.locator('[data-check-replace]')).toHaveCount(0)
  await expectNoSeriousViolations(page, { include: SIDE_PANEL })

  await test.step('a Viewer reads it in both places and has nothing to press', async () => {
    const viewer = team.people[VIEWER]!.page
    await openDocument(viewer, team, target, 'requirements')
    await openChecks(viewer)
    await expect(taken(viewer)).toHaveCount(3)
    await expect(viewer.locator('[data-source-means]')).toHaveCount(0)
    await openPanel(viewer, 'sources')
    await expect(viewer.locator('[data-source-two-ways]').first()).toContainText(en('specs.sources.twoWays.both', { written: '03/04/2027', first: '3 April 2027', second: '4 March 2027' }))
    await expect(viewer.locator('[data-source-means]')).toHaveCount(0)
  })

  const editor = team.people[EDITOR]!
  await test.step('by keyboard, after a request that was refused; the place that says the other day is wrong then', async () => {
    const mine = editor.page
    editor.consoleGuard.allow(/503/)
    await openDocument(mine, team, target, 'requirements')
    await openChecks(mine)
    let isRefused = true
    await mine.route('**/sources/*/confirm', (route) => (isRefused ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'r' } }) }) : route.continue()))
    const button = taken(mine).first().locator('[data-source-means="2027-04-03"]')
    await button.focus()
    await mine.keyboard.press('Enter')
    await expect(taken(mine).first().getByRole('alert')).toBeVisible()
    await expect(button).toBeFocused()
    isRefused = false
    await mine.keyboard.press('Enter')
    await expect(mine.locator('[data-check-meant]')).toHaveText(en('specs.sources.twoWays.meant', { written: '03/04/2027', reading: '3 April 2027' }))
    await expect(mine.locator('[data-check-meant]')).toBeFocused()
    for (const shown of [mine, page]) {
      await expect(taken(shown)).toHaveCount(2)
      await expect(taken(shown, '4 March 2027')).toContainText(en('specs.productDocs.checks.twoWays.sourceOther', { passage: '03/04/2027', name: LETTER, other: '3 April 2027', says: '4 March 2027' }))
    }
  })

  await test.step('Replace suggests the day that is meant', async () => {
    await choice(page, '3 April 2027').click()
    await expect(taken(page, '4 March 2027').locator('[data-check-replaced]')).toBeVisible()
    const pending = (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
    expect(pending).toHaveLength(1)
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: pending[0]!.id }, body: {} })
    await untilStored(team, documentId, (text) => !text.includes('4 March 2027'), 'the day that the letter means')
    await expect(taken(page)).toHaveCount(1)
  })

  await test.step('in Sources: who said it; the amount, in the dark and on a phone; and somebody who knows better', async () => {
    await openPanel(page, 'sources')
    const first = page.locator('[data-source-group="1.1"]').locator('xpath=ancestor::li[1]').locator('[data-source-two-ways]')
    await expect(first).toContainText(en('specs.sources.twoWays.meant', { written: '03/04/2027', reading: '3 April 2027' }))
    await expect(first.locator('[data-source-means-said]')).toContainText('said so on')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 320, height: 800 })
    if (!(await meant(page, '1500 EUR').isVisible())) await openPanel(page, 'sources')
    await expect(meant(page, '1500 EUR')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({ colorScheme: 'light' })
    if (!(await meant(page, '1500 EUR').isVisible())) await openPanel(page, 'sources')
    await test.step('somebody else answered otherwise a moment before: this person is told, and can still say it', async () => {
      const list = '**/documents/*/sources?*'
      const source = (await client.call('specs.sources.list', { params: { orgId: team.orgId, documentId }, query: {} })).items.find((one) => one.anchor === '1.2')!
      team.owner.consoleGuard.allow(/409|ERR_FAILED|access control|NetworkError/)
      await page.route(list, (route) => route.abort())
      const isStale = page.waitForEvent('requestfailed', (request) => request.url().includes(`/documents/${documentId}/sources?`))
      await clientOf(team, team.people[EDITOR]!).call('specs.sources.confirm', { params: { orgId: team.orgId, documentId, sourceId: source.id }, body: { reading: { written: '1.500', value: '1.5 EUR' } } })
      await isStale
      await page.unroute(list)
      await meant(page, '1500 EUR').click()
      await expect(page.locator('[data-source-confirm-problem]')).toContainText(en('specs.sources.errors.saidOtherwise'))
      await expect(meant(page, '1.5 EUR')).toHaveCount(0)
    })
    await meant(page, '1500 EUR').click()
    await expect(page.getByText(en('specs.sources.twoWays.meant', { written: '1.500', reading: '1,500' })).first()).toBeVisible()
    await expect(meant(page, '1500 EUR')).toHaveCount(0)

    // the day is the other one after all: the requirement is wrong now, and nobody had to read the letter again
    await first.locator('[data-source-means="2027-03-04"]').click()
    await expect(first).toContainText(en('specs.sources.twoWays.meant', { written: '03/04/2027', reading: '4 March 2027' }))
    await openChecks(page)
    await expect(taken(page)).toHaveCount(2)
    await expect(taken(page).first()).toContainText(en('specs.productDocs.checks.twoWays.sourceOther', { passage: '03/04/2027', name: LETTER, other: '4 March 2027', says: '3 April 2027' }))
  })
})

test('one answer is enough: for the other days of the letter, and for the day that the page copied from it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const client = clientOf(team)
  const quotes = ['The new prices hold from 03/04/2027 for every shop.', 'The old prices end on 02/04/2027 at midnight.', 'A shop tells us by 05/06/2027 whether it goes on.']
  const seeded = async (key: string, days: readonly string[]) => {
    const target = await editorSpec(team, { [COMMENTER]: 'commenter' }, key)
    const documentId = target.documents.requirements!
    await seedDocument(team, documentId, `# Requirements Document\n\n## Introduction\n\nThe prices of the shop.\n\n### Requirement 1: New prices\n\n**User Story:** As a buyer, I want the right price, so that I pay what I agreed.\n\n#### Acceptance Criteria\n\n${days.map((day, i) => `${i + 1}. WHEN an order is placed after ${day} THE SYSTEM SHALL take step ${i + 1}.`).join('\n')}\n`)
    const fileId = await upload(team, target.project.id, `# Our new prices\n\n${quotes.join('\n\n')}\n`)
    for (const [i, quote] of quotes.entries())
      await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: `1.${i + 1}`, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })
    const pending = async () => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
    return { target, documentId, pending }
  }

  await test.step('in Checks, the first answer for the letter is one for its other days', async () => {
    const { target } = await seeded('TWM', ['3 April 2027', '2 April 2027', '6 May 2027'])
    await openDocument(page, team, target, 'requirements')
    await openChecks(page)
    await expect(taken(page)).toHaveCount(3)
    await taken(page).first().locator('[data-source-means="2027-04-03"]').click()
    await expect(page.locator('[data-check-meant]')).toHaveText(en('specs.sources.twoWays.meantAll', { written: '03/04/2027', reading: '3 April 2027' }))
    // the second says the same day as the letter; the third took the other reading
    await expect(taken(page)).toHaveCount(1)
    await expect(taken(page)).toContainText(en('specs.productDocs.checks.twoWays.sourceOtherLike', { passage: '05/06/2027', name: LETTER, other: '5 June 2027', like: '03/04/2027', says: '6 May 2027' }))
    await expect(choice(page, '5 June 2027')).toBeVisible()
    await openPanel(page, 'sources')
    const third = page.locator('[data-source-two-ways]').filter({ hasText: '05/06/2027' })
    await expect(third).toContainText(en('specs.sources.twoWays.meantLike', { written: '05/06/2027', reading: '5 June 2027', like: '03/04/2027' }))
    await expect(third.locator('[data-source-means-said]')).toContainText('said so on')
    await expectNoSeriousViolations(page, { include: SIDE_PANEL })
    // this one day is written otherwise: said for it alone
    await third.locator('[data-source-means="2027-05-06"]').click()
    await expect(third).toContainText(en('specs.sources.twoWays.meant', { written: '05/06/2027', reading: '6 May 2027' }))
    await openChecks(page)
    await expect(taken(page, '05/06/2027')).toHaveCount(0)
  })

  await test.step('who chooses on the page is not asked again what the letter means, once the page says it', async () => {
    const { target, documentId, pending } = await seeded('TWN', ['03/04/2027', '2 April 2027', '5 June 2027'])
    const commenter = team.people[COMMENTER]!.page
    await openDocument(commenter, team, target, 'requirements')
    await openChecks(commenter)
    await openDocument(page, team, target, 'requirements')
    await openChecks(page)
    for (const shown of [commenter, page]) {
      await expect(findings(shown)).toHaveCount(1)
      await expect(taken(shown)).toHaveCount(2)
    }
    await choice(page, '3 April 2027').click()
    await expect(findings(page).locator('[data-check-replaced]')).toBeVisible()
    for (const shown of [commenter, page]) await expect(taken(shown)).toHaveCount(0)
    const [suggestion, ...more] = await pending()
    expect(more).toEqual([])
    await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion!.id }, body: {} })
    await untilStored(team, documentId, (text) => text.includes('after 3 April 2027'), 'the day that somebody chose')
    await expect(findings(page)).toHaveCount(0)
    await expect(taken(page)).toHaveCount(0)
  })

  await test.step('who may only comment suggests it, and says nothing of the letter', async () => {
    const { target, pending } = await seeded('TWP', ['03/04/2027', '2 April 2027', '5 June 2027'])
    const commenter = team.people[COMMENTER]!.page
    await openDocument(commenter, team, target, 'requirements')
    await openChecks(commenter)
    await expect(taken(commenter)).toHaveCount(2)
    await choice(commenter, '4 March 2027').click()
    await expect(findings(commenter).locator('[data-check-replaced]')).toBeVisible()
    expect(await pending()).toHaveLength(1)
    await expect(taken(commenter)).toHaveCount(2)
  })
})
