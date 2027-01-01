/**
 * DGN-3 (#2258) in the web app on the local stack: what nobody has decided about a feature stands first in its design, and once somebody decides it on
 * the page of the feature, the design gets a suggestion at that place.
 *
 * - The answer is given by keyboard. The design changes by nobody's hand but a person's: the suggestion waits, on every open page of it.
 * - A reference to code reads as its file and its lines, in the text and in the card.
 * - A Viewer reads and has nothing to press, also not by the route; somebody of another organisation finds nothing.
 * - The server is away while somebody accepts: it says so, and nothing is lost. Pressed twice it is accepted once.
 * - Once nothing is open any more, the heading says so.
 * - A name of 200 signs, with umlauts, emoji, right-to-left letters and `<b>`; 390 and 320 px, dark, 200 % text.
 *
 * The agent that writes such a design is in `specs-design-pages-run.e2e.ts`; the marks, the words and the ways back are tested on PostgreSQL
 * (`specs/recovery/__tests__/feature-designs.integration.ts`).
 */
import type { Page } from '@playwright/test'
import { unsettledMarkdown } from '@nexgile/spec-model/unsettled'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { gate } from '../support/scripted.ts'
import { sideways } from '../support/sideways.ts'
import { shareConnection } from './support/chat-turns.ts'
import { flaggedPage, flagsShop, handbookFlag, KEY, PAGE, REASON_FLAG } from './support/flags.ts'
import { openPanel } from './support/side-panel.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@globex.test'
const SHOTS = process.env.SHOTS

const START = 'Bestellung zurücknehmen <b>nicht fett</b> 🧾 إلغاء الطلب &amp; Großkunden '
const TITLE = `${START}${'sehr lang '.repeat(20)}`.slice(0, 199).trimEnd().padEnd(200, 'x')
const CODE = '#[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]]'
const [CLASH, REASON] = [handbookFlag('').question, REASON_FLAG.question]

const card = (page: Page, words: string) => page.locator('[data-finding-card]').filter({ hasText: words })
const waiting = (page: Page) => page.locator('[data-suggestions-pending] [data-suggestion-id]')
/** What somebody reads of the page: a reference has parts that no eye sees. */
const seen = (page: Page) =>
  editorContent(page).evaluate((root) => {
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let out = ''
    while (words.nextNode()) if (getComputedStyle(words.currentNode.parentElement!).fontSize !== '0px') out += words.currentNode.textContent
    return out
  })

test('DGN-3: what is decided about a feature is suggested in its design: by keyboard, on two open pages, for four people; phone, dark, large text', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(360_000)
  const held = gate()
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: held.promise }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await shareConnection(team, model)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const shop = await flagsShop(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  const viewer = team.people[VIEWER]!.page
  consoleGuard.allow(/accept|500|ERR_FAILED|Failed to load/)
  const client = clientOf(team, team.people[EDITOR])
  const feature = await flaggedPage(shop, EDITOR, TITLE, PAGE, [handbookFlag(shop.handbook), REASON_FLAG])
  const design = await client.call('specs.projectDocs.create', { params: shop.params, body: { kind: 'system_design', scope: 'feature', name: 'cancel-inside', title: TITLE, featureId: feature.documentId } })
  const link = { title: TITLE, address: `../features/${feature.name}.md` }
  const TEXT = [
    unsettledMarkdown([
      { question: CLASH, page: link, number: 'REQ-CAN-002', today: `A paid order is refused ${CODE}`, otherwise: 'The money has to go back' },
      { question: REASON, page: link, number: 'REQ-CAN-004', today: `The reason is kept for good ${CODE}`, otherwise: 'A job has to delete it' },
    ], 'en'),
    `## How it works\n\nThe order decides by itself ${CODE}.\n`,
  ].join('\n\n')
  await seedDocument(team, design.id, TEXT)
  const stored = () => storedMarkdown(team, design.id)
  const suggested = async () => (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: design.id }, query: { status: 'pending' } })).items
  const designPath = `${specsPaths.project(team.orgSlug, KEY)}/design/${design.name}`
  const featurePath = shop.pageOf(feature.name)
  const before = await stored()

  try {
    // the same page is open for two people, and for the Viewer
    const owner = team.owner.page
    for (const page of [owner, viewer]) {
      await openShown(page, team, designPath, page.getByRole('heading', { name: 'Not settled yet' }))
      await openPanel(page, 'suggestions')
    }
    expect(await seen(owner)).toContain('A paid order is refused cancel-order.ts714')
    expect(await seen(owner)).not.toContain('#[[')
    await expect(owner.getByRole('heading', { level: 1 }).filter({ hasText: '<b>nicht fett</b> 🧾 إلغاء الطلب' }).first()).toBeVisible()

    await test.step('answered by keyboard on the page of the feature: the design gets its suggestion within a minute, and its text stays', async () => {
      await openShown(editor, team, featurePath, editorContent(editor))
      await openPanel(editor, 'comments')
      const reason = card(editor, 'Nobody says for how long.')
      await reason.locator('[data-flag-answer]').last().focus()
      await editor.keyboard.press('Enter')
      const accept = reason.locator('[data-offer-accept]')
      await expect(accept).toBeVisible()
      expect(await suggested()).toEqual([])
      await accept.focus()
      const began = Date.now()
      await editor.keyboard.press('Enter')
      await editor.keyboard.press('Enter')
      await expect.poll(async () => (await suggested()).length, { timeout: 60_000 }).toBe(1)
      test.info().annotations.push({ type: 'seconds until the design had its suggestion', description: String((Date.now() - began) / 1000) })
      const [one] = await suggested()
      expect(one!.afterText).toMatch(/^Decided on .+: As long as the order\. When this design was written, the code did this: The reason is kept for good #\[\[file:acme/)
      expect(one).toMatchObject({ source: 'agent', authorName: 'Eddie Editor' })
      expect(await stored()).toBe(before)
    })

    await test.step('it stands on both open pages; the Viewer has nothing to press, and the route refuses', async () => {
      for (const page of [owner, viewer]) {
        await expect(waiting(page)).toHaveCount(1, { timeout: 15_000 })
        await expect(waiting(page).locator('[data-suggestion-after]')).toContainText('The reason is kept for good cancel-order.ts:7-14')
        await expect(waiting(page).locator('[data-suggestion-answer]')).toContainText(REASON)
      }
      await expect(waiting(owner).locator('[data-suggestion-accept]')).toHaveCount(1)
      await expect(viewer.locator('[data-suggestion-accept], [data-suggestions-bulk-accept], [data-review-dock] button:has-text("Accept")')).toHaveCount(0)
      const [one] = await suggested()
      const params = { orgId: team.orgId, suggestionId: one!.id }
      await expect(clientOf(team, team.people[VIEWER]).call('specs.suggestions.accept', { params, body: {} })).rejects.toMatchObject({ status: 403 })
      if (SHOTS) await owner.screenshot({ path: `${SHOTS}/dgn3-suggested.png` })
      await expectNoSeriousViolations(owner, { include: '#main' })
    })

    await test.step('somebody of another organisation finds no design, no suggestion and no question', async () => {
      const context = await browser.newContext()
      const outside = await context.newPage()
      await signInAs(outside, OUTSIDER)
      const base = `/api/v1/orgs/${team.orgId}`
      const [one] = await suggested()
      for (const path of [`/documents/${design.id}`, `/documents/${design.id}/suggestions`, `/documents/${feature.documentId}/comment-threads`, `/suggestions/${one!.id}`, `/spec-projects/${shop.projectId}/feature-designs`]) {
        // the address is right: whoever is in the project gets it
        expect([path, (await owner.request.get(`${base}${path}`)).status()]).toEqual([path, 200])
        const answer = await outside.request.get(`${base}${path}`)
        expect([path, answer.status()]).toEqual([path, 404])
        expect(await answer.text()).not.toMatch(/zurücknehmen|acme-dev|cancel-order/)
      }
      await context.close()
    })

    await test.step('the server is away while somebody accepts; then pressed twice it is accepted once, on both pages', async () => {
      await openShown(editor, team, designPath, editor.getByRole('heading', { name: 'Not settled yet' }))
      await openPanel(editor, 'suggestions')
      const button = waiting(editor).locator('[data-suggestion-accept]')
      await editor.route('**/suggestions/**', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
      await button.click()
      await expect(editor.locator('[data-suggestions-error], [role="alert"]').first()).toBeVisible()
      expect(await stored()).toBe(before)
      await editor.unroute('**/suggestions/**')
      await expect(button).toBeEnabled()
      await button.dblclick()
      await expect.poll(stored, { timeout: 30_000 }).toContain('As long as the order. When this design was written')
      const text = await stored()
      expect(text.split('As long as the order.')).toHaveLength(2)
      // the other point and the rest of the page stay as they were
      expect(text).toContain(`A paid order is refused ${CODE}`)
      expect(text).toContain('## Not settled yet')
      await expect(editorContent(owner)).toContainText('As long as the order. When this design was written')
      await expect(waiting(owner)).toHaveCount(0)
    })

    await test.step('the last one is decided for the code: the design says so, and nothing is open any more', async () => {
      await openShown(editor, team, featurePath, editorContent(editor))
      await openPanel(editor, 'comments')
      await card(editor, 'The handbook allows').locator('[data-flag-answer="keep"]').click()
      await expect.poll(async () => (await suggested()).map((s) => s.afterText).toSorted(), { timeout: 60_000 }).toEqual([expect.stringMatching(/The code is right\. When this design/), 'Settled since this was written'])
      await expect(waiting(owner)).toHaveCount(2, { timeout: 15_000 })
      await owner.locator('[data-suggestions-bulk-accept]').click()
      const yes = owner.locator('[data-suggestions-confirm-yes]')
      await expect(yes.or(owner.getByRole('heading', { name: 'Settled since this was written' })).first()).toBeVisible()
      if (await yes.isVisible()) await yes.click()
      await expect.poll(stored, { timeout: 30_000 }).toContain('## Settled since this was written')
      expect(await stored()).not.toContain('Not settled yet')
    })

    await test.step('390 and 320 px, dark, 200 % text', async () => {
      const settled = (page: Page) => openShown(page, team, designPath, page.getByRole('heading', { name: 'Settled since this was written' }))
      const phone = await browser.newContext({ storageState: await team.people[EDITOR]!.context.storageState(), isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
      const hand = await phone.newPage()
      for (const [width, height, scheme] of [[390, 844, 'light'], [320, 640, 'dark']] as const) {
        await hand.setViewportSize({ width, height })
        await hand.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
        await settled(hand)
        await expect.poll(() => sideways(hand), String(width)).toEqual([])
        expect(await missedByThumb(hand), String(width)).toEqual([])
        await expectNoSeriousViolations(hand, { include: '#main' })
        if (SHOTS) await hand.screenshot({ path: `${SHOTS}/dgn3-${width}-${scheme}.png` })
      }
      await phone.close()
      await editor.emulateMedia({ colorScheme: 'dark' })
      await settled(editor)
      await editor.addStyleTag({ content: 'html { font-size: 200% !important }' })
      await expect.poll(() => sideways(editor)).toEqual([])
      await expectNoSeriousViolations(editor, { include: '#main' })
      if (SHOTS) await editor.screenshot({ path: `${SHOTS}/dgn3-large-dark.png` })
    })
  } finally {
    held.open()
  }
})
