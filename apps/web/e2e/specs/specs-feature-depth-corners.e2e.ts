/**
 * DPH-1, the corners of a requirement in full depth on the page of a feature, on the local stack:
 *
 * - A criterion is found by its number on the page of a test case and linked there; the Rules section and the map of that criterion alone
 *   show the test. The whole way with the keyboard; Escape closes what was opened last and the keyboard is back in the text.
 * - One page with everything that can stand on it: both forms, a list with no requirement above it, a requirement without a story, criteria
 *   with a table, a picture and a list inside, German and French. A title of 200 characters with umlauts, emoji, letters from right to left
 *   and `<b>`. At 1440 and 1280 pixels, twice as large, on a phone (390 and 320), light and dark: nothing goes beyond the window.
 * - The page has other letters in its numbers since somebody replaced them all: the criteria stay the same ones, and what is new goes on with them.
 * - A guest who was given one feature sees its numbers and changes nothing; another organisation finds nothing.
 * - The rules come late, and not at all: a waiting state, one sentence and **Try again**. Bring this page to the new form, pressed while the
 *   line is gone: one sentence, and what was typed stays.
 * - Two tabs, a reload in the middle and a double press on Insert requirement.
 * - The sign-in ends while a requirement is written: after the next one the words are there, once, and the requirement gets its number.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { signInAs } from '../support/people.ts'
import { stack } from '../support/stack.ts'
import { connectModel } from './support/connect-model.ts'
import { anotherFeature, deep, deepFeature, EDITOR, margin, openFeature, rulesOf, VIEWER } from './support/deep-features.ts'
import { inDocumentMenu, isInDocumentMenu, runDocumentAction } from './support/document-actions.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { closeGuests, letIn } from './support/specs-guests.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
/** How far the page goes beyond the window, in pixels. */
const beyond = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const shot = async (page: Page, name: string) => {
  if (process.env.NEXGILE_SHOTS) await page.screenshot({ path: `${process.env.NEXGILE_SHOTS}/${name}.png` })
}

test('a criterion is linked to a test case by its number, with the keyboard, and its own map shows the test', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const at = await deepFeature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-CO-001', 'Cancel in time', 'WHEN the order is open THEN THE shop SHALL cancel it.', 'WHEN the order is sent THEN THE shop SHALL refuse.')}\n${deep('REQ-CO-002', 'Pay back', 'THE shop SHALL pay back within 14 days.')}`)
  const page = team.people[EDITOR]!.page
  const { testCase } = await clientOf(team, page).call('specs.testCases.create', { params: { orgId: team.orgId, projectId: at.projectId }, body: { title: 'A parcel on its way', status: 'active', steps: [{ action: 'Cancel it', expected: 'It is refused' }] } })
  await expect.poll(async () => (await rulesOf(at)).length).toBe(5)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, at.key)}/tests/cases/${testCase.number}`, page.locator('[data-case-rules]'))
  const find = async (words: string, found: string[]) => {
    await page.locator('[data-case-rule-search]').fill(words)
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('[data-case-rule-result]').evaluateAll((all) => all.map((one) => one.getAttribute('data-case-rule-result')))).toEqual(found)
  }
  // a title whose criteria say what holds is not tested itself: its number finds its criteria
  await find('REQ-CO-001', ['AC-CO-001.1', 'AC-CO-001.2'])
  await find('AC-CO-001.2', ['AC-CO-001.2'])
  await page.locator('[data-case-rule-result="AC-CO-001.2"] [data-case-rule-link]').press('Enter')
  await expect(page.locator('[data-case-rule="AC-CO-001.2"]')).toContainText('THE shop SHALL refuse.')
  await expectNoSeriousViolations(page)

  // the Rules section: the test is the criterion's, the others have none
  await openFeature(page, at)
  await openPanel(page, 'feature-rules')
  await expect(page.locator('[data-rule-ref="AC-CO-001.2"] [data-rule-tests="1"]').first()).toBeVisible()
  await expect(page.locator('[data-rule-ref="AC-CO-001.1"] [data-rule-tests="0"]').first()).toBeVisible()

  // from the number in the margin, with the keyboard, to what is connected to this criterion, and back
  const number = page.getByRole('button', { name: 'Connections of criterion 2 of CO-001' })
  await number.focus()
  await page.keyboard.press('Enter')
  const map = page.locator('[data-connections-map]')
  await expect(map.locator(`[data-map-box="test:${testCase.id}"]`)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-side-sheet]')).toContainText('001.2')
  await expectNoSeriousViolations(page, { include: '[data-side-sheet]' })
  await shot(page, 'map-of-criterion')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-side-sheet]')).toHaveCount(0)
  await expect(number).toBeFocused()
  // the criterion beside it is not tested
  await page.getByRole('button', { name: 'Connections of criterion 1 of CO-001' }).press('Enter')
  await expect(map).toBeVisible({ timeout: 30_000 })
  await expect(map.locator('[data-map-box^="criterion:"]').first()).toBeVisible()
  await expect(map.locator(`[data-map-box="test:${testCase.id}"]`)).toHaveCount(0)
  await page.keyboard.press('Escape')

  // a Viewer sees the same and has no way to change it
  const viewer = team.people[VIEWER]!.page
  await openFeature(viewer, at)
  await viewer.getByRole('button', { name: 'Connections of criterion 2 of CO-001' }).click()
  await expect(viewer.locator(`[data-map-box="test:${testCase.id}"]`)).toBeVisible({ timeout: 30_000 })
  await expect(viewer.locator('[data-map-gap]').getByRole('button')).toHaveCount(0)
})

const LONG = `${`Übergabe 🧾 <b>nicht fett</b> שלום ${'an der Kasse mit Beleg und Unterschrift '.repeat(4)}`.trimEnd().padEnd(199, '!')}.`
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const EVERYTHING = `# Everything

## Requirements

- REQ-EV-001 A rule of one line of before.
- One without a number.

1. A line of a list with no requirement above it.
2. And one more.

### REQ-EV-002: ${LONG}

**User Story:** As a clerk, I want ${'a very long story that goes on and on '.repeat(8)}, so that nothing is cut.

#### Acceptance Criteria

1. WHEN the parcel is weighed THEN THE shop SHALL take the price of this table:

   | Weight | Price |
   | --- | --- |
   | up to 2 kg | 4.99 EUR |
   | up to 10 kg | 9.99 EUR |

2. THE label SHALL look like this:

   ![The label](${PIXEL})

3. THE shop SHALL refuse:

   - parcels above 31.5 kg
   - liquids

4. ${'Averyveryverylongwordthatnobodycanbreak'.repeat(6)}

### REQ-EV-003: No story here

#### Acceptance Criteria

1. THE shop SHALL work without a story.

### REQ-EV-004: Rechtzeitig stornieren

**Nutzergeschichte:** Als Kunde möchte ich stornieren, damit ich nichts zahle.

#### Akzeptanzkriterien

1. WENN die Bestellung offen ist, DANN MUSS der Shop sie stornieren.
2. WENN sie verschickt ist, DANN MUSS der Shop ablehnen.

### REQ-EV-005: Annuler à temps

**Récit utilisateur :** En tant que client, je veux annuler, afin de ne rien payer.

#### Critères d’acceptation

1. QUAND la commande est ouverte, LE magasin DOIT l’annuler.

## Behaviour and rules

- REQ-EV-006 A rule of behaviour.
`

test('everything that can stand on a page, at every width, twice as large, light and dark', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await deepFeature(team, { key: 'EV', title: 'Everything', name: 'everything' })
  await seedDocument(team, at.id, EVERYTHING)
  const page = team.people[EDITOR]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFeature(page, at)
  const numbered = ['002.1', '002.2', '002.3', '002.4', '003.1', '004.1', '004.2', '005.1']
  const criteria = async () => (await margin(page)).filter((n) => n?.includes('.'))
  await expect.poll(criteria).toEqual(numbered)
  expect(LONG).toHaveLength(200)
  await expect(editorContent(page).locator('h3').first()).toHaveText(`REQ-EV-002: ${LONG}`)
  await expect(editorContent(page).locator('h3 b')).toHaveCount(0)
  const rows = await rulesOf(at)
  expect(rows.map((r) => `${r.kind ?? 'rule'} ${r.ref ?? '–'}`)).toEqual([
    'rule REQ-EV-001', 'rule –', 'rule –', 'rule –',
    'requirement REQ-EV-002', 'criterion AC-EV-002.1', 'criterion AC-EV-002.2', 'criterion AC-EV-002.3', 'criterion AC-EV-002.4',
    'requirement REQ-EV-003', 'criterion AC-EV-003.1',
    'requirement REQ-EV-004', 'criterion AC-EV-004.1', 'criterion AC-EV-004.2',
    'requirement REQ-EV-005', 'criterion AC-EV-005.1',
    'rule REQ-EV-006',
  ])
  expect(rows.find((r) => r.ref === 'REQ-EV-002')!.text).toBe(LONG)

  // a number lies on no word: it stands before its line
  const overlaps = () => editorContent(page).locator('[data-place-number]').evaluateAll((all) => all.flatMap((one) => {
    const box = one.getBoundingClientRect()
    const words = [...(one.closest('li') ?? one.parentElement!).querySelectorAll('p')].find((p) => p.contains(one) || p.textContent!.trim() !== '')!
    const range = document.createRange()
    const text = document.createTreeWalker(words, NodeFilter.SHOW_TEXT)
    let node = text.nextNode()
    while (node && node.textContent!.trim() === '') node = text.nextNode()
    if (!node || box.width === 0) return []
    range.selectNodeContents(node)
    const first = range.getClientRects()[0]!
    return box.right <= first.left + 1 || box.bottom <= first.top + 1 ? [] : [`${one.getAttribute('data-number')} ${Math.round(box.right)} > ${Math.round(first.left)}`]
  }))
  await openPanel(page, 'feature-rules')
  await expect(page.locator('[data-rule-ref="REQ-EV-002"]')).toContainText('<b>nicht fett</b>')
  // twice as large is half the window for the page
  for (const [name, width, height] of [['1440', 1440, 900], ['1280', 1280, 800], ['twice', 720, 450], ['390', 390, 844], ['320', 320, 640]] as const) {
    await page.setViewportSize({ width, height })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect(editorContent(page).locator('h3').first()).toBeVisible()
      await expect.poll(() => beyond(page), `at ${name}, ${scheme}`).toBeLessThanOrEqual(0)
      expect(await overlaps(), `numbers over words at ${name}`).toEqual([])
      await editorContent(page).locator('h3').first().scrollIntoViewIfNeeded()
      await shot(page, `everything-${name}-${scheme}`)
      await expectNoSeriousViolations(page)
    }
  }
  expect(await criteria()).toEqual(numbered)
  // reading and looking changed nothing
  expect(await storedMarkdown(team, at.id)).toBe(EVERYTHING)
})

test('when all numbers of a page have other letters, the criteria stay and what is new goes on with them', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await deepFeature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-OLD-001', 'First', 'One is one.', 'Two is two.')}\n${deep('REQ-OLD-007', 'Second', 'Three is three.')}`)
  const before = await rulesOf(at)
  const page = team.people[EDITOR]!.page
  await openFeature(page, at)
  await expect.poll(() => margin(page)).toEqual(['001.1', '001.2', '007.1'])
  for (const n of ['001', '007']) {
    await editorContent(page).locator('h3').filter({ hasText: `REQ-OLD-${n}` }).click()
    await page.keyboard.press('Home')
    for (let i = 0; i < 'REQ-'.length; i++) await page.keyboard.press('ArrowRight')
    for (let i = 0; i < 'OLD'.length; i++) await page.keyboard.press('Delete')
    await page.keyboard.type('NEW')
  }
  await untilStored(team, at.id, (markdown) => markdown.includes('### REQ-NEW-001: First') && markdown.includes('### REQ-NEW-007: Second'), 'both have the other letters')
  await caretAtEndOf(page, 'Three is three.')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Third')
  const text = await untilStored(team, at.id, (markdown) => /^### REQ-[A-Z]+-\d+: Third$/m.test(markdown), 'the new one has a number')
  expect(text).toContain('### REQ-NEW-008: Third')
  const after = await rulesOf(at)
  expect(after.filter((r) => r.inText).map((r) => r.ref).slice(0, before.length)).toEqual(['REQ-NEW-001', 'AC-NEW-001.1', 'AC-NEW-001.2', 'REQ-NEW-007', 'AC-NEW-007.1'])
  // the criteria are the ones of before, with what hangs on them. Another number makes another title, and nobody gets the old ones again
  const criteria = (rules: typeof after) => rules.filter((r) => r.kind === 'criterion' && r.inText).map((r) => [r.id, r.text])
  expect(criteria(after).slice(0, 3)).toEqual(criteria(before))
})

test('a guest sees the numbers of the feature that is shared, and nothing else; somebody of another organisation finds nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const at = await deepFeature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n- REQ-CO-009 A rule of before.\n\n${deep('REQ-CO-001', 'First', 'One is one.', 'Two is two.')}`)
  const other = await anotherFeature(at, 'Vouchers', 'vouchers')
  await seedDocument(team, other.id, `# Vouchers\n\n## Requirements\n\n${deep('REQ-VOU-001', 'Kept secret', 'Nobody outside reads this.')}`)
  const grace = await browser.newContext()
  try {
    const { page } = await letIn(browser, team.owner.page, { id: team.orgId, slug: team.orgSlug }, at.projectId, at.id, { role: 'viewer' })
    await expect(editorContent(page)).toContainText('Two is two.')
    expect(await isInDocumentMenu(page, '[data-new-form]').catch(() => false)).toBe(false)
    await expect(page.locator('body')).not.toContainText('Vouchers')
    const api = `${stack.web}/api/v1/orgs/${team.orgId}`
    const hidden = await page.request.get(`${api}/documents/${other.id}/rules`)
    expect(hidden.status()).toBe(404)
    expect(await hidden.text()).not.toContain('secret')
    const asked = await page.request.post(`${api}/spec-projects/${at.projectId}/agent-jobs`, { data: { kind: 'requirement_form', documentId: at.id } })
    expect([403, 404]).toContain(asked.status())
    // nobody who is signed in
    const nobody = await grace.request.get(`${api}/documents/${at.id}/rules`)
    expect(nobody.status()).toBe(401)
    expect(await nobody.text()).not.toContain('One is one')
  } finally {
    await closeGuests()
    await grace.close()
  }
})

test('the rules come late or not at all: a waiting state, one sentence and Try again; the line goes while the new form is asked for', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await deepFeature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-CO-001', 'First', 'One is one.', 'Two is two.')}\n## Behaviour and rules\n\n- REQ-CO-005 A rule of before.\n`)
  const page = team.people[EDITOR]!.page
  const guard = team.people[EDITOR]!
  let answer: 'late' | 'broken' | 'well' = 'late'
  await page.route(/\/documents\/[^/]+\/rules(\?|$)/, async (route) => {
    if (answer === 'broken') return await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'broken' } }) })
    if (answer === 'late') await new Promise((next) => setTimeout(next, 5_000))
    return await route.continue()
  })
  await openFeature(page, at)
  await openPanel(page, 'feature-rules')
  await expect(page.getByText(en('specs.rules.loading'))).toBeVisible()
  await expect(page.locator('[data-rules]')).toHaveAttribute('data-rules', '3', { timeout: 20_000 })
  answer = 'broken'
  guard.consoleGuard.allow(/500|ERR_CONNECTION_FAILED/)
  await reloadShown(page, team, ready(page))
  await openPanel(page, 'feature-rules')
  const again = page.locator(SIDE_PANEL).getByRole('button', { name: en('specs.rules.retry') })
  await expect(again).toBeVisible({ timeout: 30_000 })
  await shot(page, 'rules-broken')
  answer = 'well'
  await again.click()
  await expect(page.locator('[data-rules]')).toHaveAttribute('data-rules', '3')

  // the new form is asked for while the server does not answer: one sentence, and what was typed stays
  await connectModel(team)
  await page.route(/\/agent-jobs$/, (route) => (route.request().method() === 'POST' ? route.abort('connectionfailed') : route.continue()))
  await caretAtEndOf(page, 'Two is two.')
  await page.keyboard.type(' Typed before.')
  await (await inDocumentMenu(page, '[data-new-form]')).click()
  await expect(page.locator('[role="alert"], [data-toast], [data-document-alert]').first()).toBeVisible({ timeout: 15_000 })
  await shot(page, 'new-form-no-line')
  await expect(editorContent(page)).toContainText('Two is two. Typed before.')
  await untilStored(team, at.id, (markdown) => markdown.includes('Typed before.'), 'what was typed is stored')
})

test('two tabs, a reload in the middle, and Insert requirement pressed twice', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await deepFeature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-CO-001', 'First', 'One is one.')}`)
  const page = team.people[EDITOR]!.page
  const second = await page.context().newPage()
  await openFeature(page, at)
  await openShown(second, team, at.path, ready(second))
  await caretAtEndOf(page, 'One is one.')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Second')
  // the page is loaded again as soon as the words are stored, most often before their number came
  await untilStored(team, at.id, (markdown) => markdown.includes('Second'), 'the words are stored')
  await reloadShown(page, team, ready(page))
  await untilStored(team, at.id, (markdown) => /^### REQ-CO-002: Second$/m.test(markdown), 'the second one has its number')
  await caretAtEndOf(second, 'One is one.')
  await runDocumentAction(second, 'insert-requirement')
  await second.keyboard.type('Third')
  const text = await untilStored(team, at.id, (markdown) => /^### REQ-CO-003: Third$/m.test(markdown), 'the third one too')
  expect([...text.matchAll(/^### (.*)$/gm)].map((m) => m[1])).toEqual(['REQ-CO-001: First', 'REQ-CO-002: Second', 'REQ-CO-003: Third'])
  await expect.poll(() => margin(page)).toEqual(await margin(second))
  await second.close()
})

test('the sign-in ends while a requirement is written: after the next one its words are there once, and it has its number', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const at = await deepFeature(team)
  await seedDocument(team, at.id, `# Cancel an order\n\n## Requirements\n\n${deep('REQ-CO-001', 'First', 'One is one.')}`)
  const { page, context, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(/Failed to load resource|WebSocket connection|ERR_INTERNET_DISCONNECTED|status of 401/)
  await openFeature(page, at)
  // the sign-in is gone, and the line for a moment: the next connection is refused
  await context.clearCookies()
  await context.setOffline(true)
  await caretAtEndOf(page, 'One is one.')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Written without a sign-in')
  await expect(editorContent(page)).toContainText('Written without a sign-in')
  await expect(page.locator('[data-collab-status]').first()).toHaveAttribute('data-collab-status', 'offline')
  await context.setOffline(false)
  await expect.poll(async () => new URL(page.url()).pathname === '/sign-in' || (await page.locator('[data-collab-status="signedOut"]').count()) > 0, { timeout: 45_000, message: 'the page says that the sign-in is over' }).toBe(true)
  expect(await storedMarkdown(team, at.id)).not.toContain('Written without a sign-in')
  await signInAs(page, EDITOR, at.path)
  await expect(ready(page)).toBeVisible({ timeout: 30_000 })
  const text = await untilStored(team, at.id, (markdown) => /^### REQ-CO-002: Written without a sign-in$/m.test(markdown), 'the words are stored, with a number')
  expect(text.split('Written without a sign-in')).toHaveLength(2)
  expect(await margin(page)).toContain('001.1')
})
