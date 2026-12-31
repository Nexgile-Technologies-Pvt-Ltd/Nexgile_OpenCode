/**
 * SOU-4 on the local stack: a rule that a meeting decided anew is changed on the other pages too, where they tell the old one in words of
 * their own (docs/specs/value-changes.md#a-rule-that-a-meeting-decided-anew). The shop and its meeting are made up (`support/meeting.ts`);
 * the test plays the agent that reads the sentences, in a runner container.
 *
 * - The decisions are taken over and accepted: the list comes by itself with the rule before and now, each sentence with its new words, and
 *   one that goes out. One press makes a suggestion on each page, and one takes all of it back.
 * - Light and dark, 390 and 320 pixels, a finger, 200 %, and what a Viewer sees.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { shareConnection } from './support/chat-turns.ts'
import { act, placeCalled, places, ticked, valueChip, valuePanel, valueTab } from './support/invoice-pages.ts'
import { DESK } from './support/knowledge-shop.ts'
import { meetingShop, panelOf, putFound, RETURNS_MEETING, uploadMeeting } from './support/meeting.ts'
import { showTab } from './support/side-panel.ts'
import { seedDocuments, storedMarkdown } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const POST = 'WHEN a return is registered THE SYSTEM SHALL send a label by post'
const EMAIL = 'WHEN a return is registered THE SYSTEM SHALL send a label by email at once'
/** Pages of the customer service, which tell the old rules in words of their own. */
const SERVICE = '# Customer service\n\nThe letter with the label reaches the customer after about three days.\n\nWhoever returns something first says the reason for the return.\n\nA parcel is insured by the carrier.\n'
const [LETTER, REASON, INSURED] = ['The letter with the label reaches the customer after about three days.', 'Whoever returns something first says the reason for the return.', 'A parcel is insured by the carrier.'] as const
const NEW_LETTER = 'The email with the label reaches the customer at once.'
const soon = { timeout: 30_000 }

const title = (page: Page) => page.locator('#value-change-title')
/** The list of one of the rules that changed on this page. */
async function pick(page: Page, name: 'specs.valueChange.title.ruleOther' | 'specs.valueChange.title.rule'): Promise<void> {
  await expect(places(page).first()).toBeVisible(soon)
  if ((await title(page).textContent()) !== en(name)) await valuePanel(page).locator('nav button').filter({ hasText: en(name) }).click(soon)
  await expect(title(page)).toHaveText(en(name))
}
const suggestionsOn = async (team: SpecsTeam, documentId: string) => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId } })).items
const rule = (page: Page, which: 'was' | 'now') => valuePanel(page).locator(`[data-value-rule="${which}"] dd`)

/** The agent: it names the letter as the old label and the reason as the rule that is gone, and leaves the rest. */
function oldRules(body: { messages?: unknown[] } | null, asked: string[]): string | null {
  const text = (body?.messages ?? []).map((m) => JSON.stringify((m as { content?: unknown }).content).replaceAll('\\"', '"').replaceAll('\\n', '\n')).join('\n')
  if (!text.includes('# Specs agent job: what no longer fits?')) return null
  asked.push(text)
  const change = (words: string) => [...text.matchAll(/<untrusted_change change="(C\d+)"[^>]*>([^]*?)<\/untrusted_change>/g)].find((m) => m[2]!.includes(words))?.[1]
  const named = (words: string, rule: string | undefined, why: string, now: string) => {
    const place = [...text.matchAll(/<untrusted_place place="(P\d+)"[^>]*>([^<]*)</g)].find((m) => m[2]!.includes(words))?.[1]
    return place && rule ? [{ place, change: rule, why, now }] : []
  }
  return `\`\`\`old-rule\n${JSON.stringify({ looked: 'The label and the reason.', places: [...named(LETTER, change('send a label by post'), 'still a letter', NEW_LETTER), ...named(REASON, change('ask for a reason'), 'still asks for the reason', '')] })}\n\`\`\``
}

test.describe('A rule that a meeting decided anew, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('the pages that tell the old rule in other words stand beside the text with their new words, change with one press, and go back', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
    const shop = await meetingShop(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
    const service = (await clientOf(team).call('specs.projectDocs.create', { params: shop.params, body: { kind: 'product', name: 'customer-service', title: 'Customer service' } })).id
    await seedDocuments(team, [{ document: service, markdown: SERVICE }])
    const file = await uploadMeeting(shop, RETURNS_MEETING)
    await putFound(shop, file, RETURNS_MEETING)
    const asked: string[] = []
    await shareConnection(team, await scriptedModel((body) => {
      const content = oldRules(body, asked)
      return content === null ? undefined : { content }
    }, { reply: 'ok' }))
    const page = team.people[EDITOR]!.page
    page.setDefaultTimeout(20_000)
    await page.setViewportSize(DESK)
    const returns = shop.pages['Return an order']!
    const before = await storedMarkdown(team, service)

    await test.step('what the meeting decided is taken over and accepted', async () => {
      await openShown(page, team, `${shop.filePath(file)}?panel=meeting`, panelOf(page))
      await panelOf(page).locator('[data-meeting-suggest]').click()
      await expect(panelOf(page).locator('[data-meeting-taken]')).toBeVisible(soon)
      await openShown(page, team, returns.path, page.locator('[data-editor-ready="true"]'))
      await showTab(page, 'comments')
      await page.locator('[data-dock-accept-all]').click()
      await expect.poll(() => storedMarkdown(team, returns.documentId), soon).toContain('a label by email at once')
    })

    await test.step('the rule before and now, and the sentence of another page with its new words', async () => {
      // the limit of 30 days is a value: its list needs no agent and is there first
      await expect(valueTab(page)).toBeVisible(soon)
      await showTab(page, 'value')
      await expect.poll(() => asked.length, { message: 'the agent was asked', timeout: 180_000 }).toBe(1)
      expect(asked[0]).toContain(LETTER)
      expect(asked[0]).not.toContain('THE SYSTEM SHALL show each price')
      await pick(page, 'specs.valueChange.title.ruleOther')
      await expect(title(page)).toHaveText(en('specs.valueChange.title.ruleOther'))
      await expect(rule(page, 'was')).toHaveText(POST)
      await expect(rule(page, 'now')).toHaveText(EMAIL)
      await expect(places(page)).toHaveCount(1)
      await expect(placeCalled(page, 'Customer service')).toContainText(LETTER)
      await expect(placeCalled(page, 'Customer service')).toContainText(NEW_LETTER)
      await expect(ticked(page)).toHaveCount(1)
      await expectNoSeriousViolations(page, { include: '[data-value-change]' })
    })

    await test.step('one press makes a suggestion there with the new words, and the page itself stays until somebody accepts it', async () => {
      await act(page, 'change').click()
      await expect(placeCalled(page, 'Customer service')).toContainText(en('specs.valueChange.state.suggested'), soon)
      expect(await storedMarkdown(team, service)).toBe(before)
      expect((await suggestionsOn(team, service)).map((s) => ({ was: s.beforeText, now: s.afterText }))).toEqual([{ was: LETTER.slice(4), now: NEW_LETTER.slice(4) }])
    })

    await test.step('a sentence that only told a rule that is gone is taken out, and taken back again with one press', async () => {
      await reloadShown(page, team, page.locator('[data-editor-ready="true"]'))
      await showTab(page, 'value')
      await pick(page, 'specs.valueChange.title.rule')
      await expect(placeCalled(page, 'Customer service')).toContainText(REASON)
      await expect(placeCalled(page, 'Customer service')).toContainText(en('specs.valueChange.goesOut'))
      await act(page, 'change').click()
      await expect(placeCalled(page, 'Customer service')).toContainText(en('specs.valueChange.state.suggested'), soon)
      expect(await suggestionsOn(team, service)).toHaveLength(2)
      await act(page, 'back').click()
      await expect.poll(async () => (await suggestionsOn(team, service)).map((s) => s.afterText), soon).toEqual([NEW_LETTER.slice(4)])
      expect(await storedMarkdown(team, service)).toBe(before)
    })

    await test.step('dark, twice the letters, on a phone and for a Viewer it reads the same', async () => {
      await pick(page, 'specs.valueChange.title.ruleOther')
      await page.emulateMedia({ colorScheme: 'dark' })
      await expectNoSeriousViolations(page, { include: '[data-value-change]' })
      await page.setViewportSize({ width: 720, height: 800 })
      expect(await sideways(page)).toEqual([])
      const url = page.url()
      const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
      const phone = await context.newPage()
      for (const width of [390, 320]) {
        await phone.setViewportSize({ width, height: 780 })
        await openShown(phone, team, url, phone.locator('[data-editor-ready="true"]'))
        await showTab(phone, 'value')
        await pick(phone, 'specs.valueChange.title.ruleOther')
        await expect(rule(phone, 'now')).toHaveText(EMAIL)
        expect(await sideways(phone), String(width)).toEqual([])
        expect(await missedByThumb(phone, '[data-value-change]'), String(width)).toEqual([])
      }
      await context.close()
      const victor = team.people[VIEWER]!.page
      await victor.setViewportSize(DESK)
      await openShown(victor, team, returns.path, valueTab(victor))
      await expect(valueChip(victor)).toHaveCount(0)
      await valueTab(victor).click()
      await pick(victor, 'specs.valueChange.title.ruleOther')
      await expect(rule(victor, 'was')).toHaveText(POST)
      await expect(valuePanel(victor).locator('[data-value-act], input')).toHaveCount(0)
    })
  })
})
