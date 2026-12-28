/**
 * Epic PGE (#1851): the walk over its parts in one go, on the new screens (`setNewScreens`). The whole life of a small spec, without a guide:
 * a person makes it, writes a rule, reads a comment and answers it, lets the agent suggest, accepts, asks for approval, and somebody
 * else approves. Once with the mouse at 1440 pixels, once with a finger at 390, once with the keyboard alone.
 *
 * - Nothing needs a reload: the comment, the suggestion and the approval come by themselves, and the bar says the state.
 * - What the person wrote and accepted is what is stored.
 * - A Viewer follows the same life: reads the rule, the comment and the suggestion, and is offered nothing that is refused.
 * - axe finds nothing serious where the walk stops, and on the phone nothing is wider than the screen.
 *
 * That a feature, a design and a product page have the same page is in `specs-one-page`.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { asAgentInPanel } from './support/agent-acts.ts'
import { shareConnection } from './support/chat-turns.ts'
import { modesOffered, stepsOffered } from './support/document-actions.ts'
import { showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, storedMarkdown, untilStored } from './support/spec-editor.ts'

const OLIVIA = 'owner@acme.test'
const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: ADAM, orgRole: 'admin' as const }, { email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const DESK = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

const NAME = 'Keep the basket'
const RULE = 'The shop keeps a basket for 90 days.'
const BETTER = 'The shop keeps a basket for 90 days after the last visit.'
const COMMENT = '90 days from which day?'
const QUESTION = 'Say in the rule from which day we count.'

type Way = 'mouse' | 'finger' | 'keyboard'

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const state = (page: Page) => page.locator('.frame-page-bar [data-bar-part="state"]')
const dots = (page: Page) => page.locator('[data-page-bar-menu]')
const entry = (page: Page, marker: string) => page.locator('[data-page-bar-entries]').locator(marker)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const thread = (page: Page) => page.locator('[data-comment-thread-view]')
const accept = (page: Page) => page.locator('[data-change-card] [data-change-decision="accept"]')
const card = (page: Page, id: string) => page.locator(`[data-document-alert="${id}"]`)

/** With the keyboard alone: Tab, or Shift+Tab, until the control has the focus. In the text both move a line of a list, so F6 leaves it first. */
async function tabTo(page: Page, control: Locator, max = 120): Promise<void> {
  await expect(control).toBeVisible()
  const isThere = () => control.evaluate((el) => el === document.activeElement)
  const isBefore = () => control.evaluate((el) => document.activeElement !== null && document.activeElement !== document.body && (document.activeElement.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
  const isInText = () => page.evaluate(() => document.activeElement?.closest('[data-spec-editor-content]') !== null && document.activeElement !== document.body)
  let isBack = await isBefore()
  for (let presses = 0; presses < max && !(await isThere()); presses++) {
    if (await isInText()) {
      await page.keyboard.press(isBack ? 'Shift+F6' : 'F6')
      await expect.poll(isInText).toBe(false)
      isBack = await isBefore()
    } else {
      await page.keyboard.press(isBack ? 'Shift+Tab' : 'Tab')
    }
  }
  expect(await isThere(), `the keyboard reaches ${String(control)}`).toBe(true)
}

/** What a person does with a control, each in their own way. */
function hands(page: Page, way: Way) {
  const press = async (control: Locator, key = 'Enter') => {
    if (way === 'mouse') return await control.click()
    if (way === 'finger') return await control.tap()
    await tabTo(page, control)
    await page.keyboard.press(key)
  }
  return {
    press,
    async write(control: Locator, text: string) {
      if (way === 'keyboard') await tabTo(page, control)
      else await press(control)
      await page.keyboard.type(text)
    },
    /** An entry of the document's menu: with the keyboard by its words, in the field that has the focus when the menu opens. */
    async choose(marker: string) {
      if (way === 'keyboard') {
        await page.keyboard.press('Escape')
        await tabTo(page, dots(page))
        await page.keyboard.press('Enter')
        await expect(entry(page, marker)).toBeVisible()
        const words = await entry(page, marker).evaluate((el) => el.querySelector('span')?.firstChild?.textContent ?? el.textContent ?? '')
        await page.locator('[data-page-bar-search]').focus()
        await page.keyboard.type(words)
        for (let presses = 0; presses < 5 && !(await entry(page, marker).evaluate((el) => el === document.activeElement)); presses++) await page.keyboard.press('ArrowDown')
        await expect(entry(page, marker)).toBeFocused()
        return await page.keyboard.press('Enter')
      }
      await press(dots(page))
      await press(entry(page, marker))
    },
    showTab: (tab: Parameters<typeof showTab>[1]) => showTab(page, tab, { byKey: way === 'keyboard' }),
    /** On a phone the panel lies over the text. */
    async backToText() {
      const close = page.locator('[data-frame-close-panel]')
      if (way === 'finger' && (await close.isVisible())) await close.tap()
    },
  }
}

/** The agent suggests the better rule for the question that Olivia sent. It reads the writing rules of the team first, as it is told to. */
const agentSuggests = (team: SpecsTeam, projectId: string, documentId: string) =>
  asAgentInPanel(team, OLIVIA, team.owner.userId, projectId, 'I suggested it in the text.', async (tool) => {
    const suggest = () => tool('suggest_spec_change', { document: documentId, kind: 'replace', quote: { exact: RULE }, text: BETTER, note: 'As the comment asks.' })
    let answer = await suggest()
    if (answer.isError && answer.structuredContent.code === 'rules_not_read') {
      for (const { name } of answer.structuredContent.details.skills as Array<{ name: string }>) {
        let cursor: string | undefined
        do cursor = ((await tool('read_skill', { skill: name, project: projectId, ...(cursor ? { cursor } : {}) })).structuredContent.next as string | null) ?? undefined
        while (cursor)
      }
      answer = await suggest()
    }
    expect(answer.isError ? answer.structuredContent : null).toBeNull()
  })

for (const way of ['mouse', 'finger', 'keyboard'] as const) {
  test(`the whole life of a small spec, with the ${way}`, async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, TEAM)
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
    await addProjectMember(team, project.id, EDDIE, 'editor')
    await addProjectMember(team, project.id, VICTOR, 'viewer')
    await setNewScreens(team, true)
    const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: way === 'finger' ? PHONE : DESK, ...(way === 'finger' ? { hasTouch: true, isMobile: true } : {}) })
    try {
      const page = await context.newPage()
      const hand = hands(page, way)
      const looksRight = async () => {
        expect(await sideways(page)).toEqual([])
        await expectNoSeriousViolations(page)
      }

      // a new spec, and its first rule
      await openShown(page, {}, `${specsPaths.project(team.orgSlug, 'SHOP')}/requirements`, page.locator('[data-new-spec]').filter({ visible: true }).first())
      await hand.press(page.locator('[data-new-spec]').filter({ visible: true }).first())
      await hand.write(dialog(page, 'new-spec').getByLabel(en('specs.project.newSpec.name'), { exact: true }), NAME)
      await hand.press(dialog(page, 'new-spec').locator('[data-create-spec]'))
      await expect(ready(page)).toBeVisible({ timeout: 30_000 })
      await expect(state(page)).toHaveText(en('specs.frame.state.draft'))
      const { items } = await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
      const spec = await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId: items[0]!.id } })
      const documentId = spec.documents.find(({ kind }) => kind === 'requirements')!.id
      if (way === 'keyboard') await tabTo(page, editorContent(page))
      else await hand.press(editorContent(page).locator(':scope > *').last())
      await page.keyboard.press('Control+End')
      await page.keyboard.press('Enter')
      await page.keyboard.type(RULE)
      await untilStored(team, documentId, (md) => md.includes(RULE), 'the rule that was written')
      await looksRight()

      // Eddie comments; it is there without a reload, and one press opens it: on its mark, or with the keyboard in the list of the tab
      const at = specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, 'requirements')
      const asked = await clientOf(team, team.people[EDDIE]).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact: RULE } }, body: COMMENT } })
      const mark = page.locator(`[data-comment-marker="${asked.id}"]`).first()
      await expect(mark).toBeVisible({ timeout: 20_000 })
      if (way === 'keyboard') {
        await hand.showTab('comments')
        await hand.press(page.locator(`[data-comment-thread-item="${asked.id}"] button`).first())
      } else await hand.press(mark)
      await expect(thread(page)).toContainText(COMMENT)
      await hand.write(thread(page).locator('[data-comment-input]'), 'From the last visit.')
      await hand.press(thread(page).locator('[data-comment-send]'))
      await expect(thread(page).locator('[data-comment-list] > li')).toHaveCount(2)
      await looksRight()

      // the agent is asked beside the text, and its change waits in the text
      await hand.showTab('agent')
      await hand.write(drawer(page).locator('[data-chat-question]'), QUESTION)
      if (way === 'keyboard') await page.keyboard.press('Control+Enter')
      else await hand.press(drawer(page).locator('[data-chat-send]'))
      await agentSuggests(team, project.id, documentId)
      await expect(drawer(page)).toContainText('I suggested it in the text.', { timeout: 20_000 })
      await hand.backToText()
      await expect(accept(page)).toBeVisible({ timeout: 20_000 })

      // Victor reads all of it, and nothing is offered that would be refused
      const victor = team.people[VICTOR]!.page
      await victor.setViewportSize(way === 'finger' ? PHONE : DESK)
      await openShown(victor, team, at, ready(victor))
      await expect(editorContent(victor)).toContainText('after the last visit')
      await expect(editorContent(victor)).toHaveAttribute('contenteditable', 'false')
      expect(await modesOffered(victor)).toEqual(['viewing'])
      expect(await stepsOffered(victor, 'requirements')).toEqual([])
      await dots(victor).click()
      await expect(entry(victor, '[data-item-rename], [data-item-delete], [data-approval-policy-open], [data-add-contract], [data-document-action^="agent.draft"]')).toHaveCount(0)
      await victor.keyboard.press('Escape')
      await victor.locator(`[data-comment-marker="${asked.id}"]`).first().click()
      await expect(thread(victor)).toContainText('From the last visit.')
      await expect(thread(victor).locator('[data-comment-input]')).toHaveCount(0)
      await expect(victor.locator('[data-change-decision], [data-suggestion-accept], [data-dock-accept-all]')).toHaveCount(0)
      expect(await sideways(victor)).toEqual([])
      await expectNoSeriousViolations(victor)

      // accepted: it is the text now
      await hand.press(accept(page))
      await untilStored(team, documentId, (md) => md.includes(BETTER), 'the accepted rule')
      await expect(accept(page)).toHaveCount(0)
      await looksRight()

      // Olivia asks Adam, whose page says so by itself, and Adam approves
      const adam = await browser.newContext({ storageState: await team.people[ADAM]!.page.context().storageState(), viewport: way === 'finger' ? PHONE : DESK, ...(way === 'finger' ? { hasTouch: true, isMobile: true } : {}) })
      try {
        const his = await adam.newPage()
        const adamsHand = hands(his, way)
        await openShown(his, {}, at, ready(his))
        await hand.choose('[data-step-action="requestReview"][data-step-phase="requirements"]')
        const person = dialog(page, 'request-review').locator(`[data-review-person="${team.people[ADAM]!.userId}"]`)
        await hand.press(person, 'Space')
        await expect(person).toBeChecked()
        await hand.press(dialog(page, 'request-review').locator('[data-request-review-confirm]'))
        await expect(dialog(page, 'request-review')).toHaveCount(0)
        await expect(state(page)).toHaveText(en('specs.frame.state.inReview'))

        await adamsHand.showTab('agent')
        await expect(card(his, 'approve-requirements')).toBeVisible({ timeout: 20_000 })
        await adamsHand.press(card(his, 'approve-requirements').getByRole('button').first())
        await adamsHand.press(dialog(his, 'approve-phase').locator('[data-approve-confirm]'))
        await expect(dialog(his, 'approve-phase')).toHaveCount(0)
        for (const one of [page, his, victor]) await expect(state(one)).toHaveText(en('specs.frame.state.approved'), { timeout: 20_000 })
      } finally {
        await adam.close()
      }
      // approved: the text is closed, and the line of the phases says that the first one is done
      await expect(page.locator('[data-phase="requirements"]')).toHaveAttribute('data-done', '')
      await expect(editorContent(page)).toContainText(BETTER)
      expect(await storedMarkdown(team, documentId)).toContain(BETTER)
      await looksRight()
    } finally {
      await context.close()
    }
  })
}
