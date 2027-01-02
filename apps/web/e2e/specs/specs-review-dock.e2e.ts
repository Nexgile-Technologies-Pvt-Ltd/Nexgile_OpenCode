/**
 * LIV-5 (#1897): the documents that the agent changes, live, and the one bar that leads through them, in the browser on the local
 * stack. The agent's changes are made with the tools of a chat's turn and its steps are
 * played (`support/changed-documents.ts`, `support/answer-progress.ts`), so no runner is needed and the test knows when each came.
 *
 * - Nine changes in three documents are decided with eleven presses, without the mouse, some accepted and some rejected; at the end the
 *   bar says how many, and Undo brings back the last decision, also Accept all, also in the document before.
 * - The box fills within a second of the agent's write, says which document is being written, and a change that the agent takes back
 *   goes with a note, while the person decides elsewhere in the same document.
 * - Thirty decisions of two people at once: the numbers in the box, the bar and the text are the same in every frame.
 * - Who may not decide sees the changes and who can. The server refuses, takes three seconds, or the document is approved meanwhile:
 *   the bar stays at the change, and a second press does nothing.
 * - Two people decide the same change at the same moment, one with Accept and one with Reject: whoever is second hears what was decided, never
 *   "Rejected", and a flag that the change answers is not counted any more.
 * - A change that somebody wrote into waits for a person of its own, also after Accept all.
 * - In a document that is approved already the bar stays after the last change, with Undo; a button that goes with its press leaves the
 *   focus to the bar, and to the text once the bar is closed.
 * - A click in another change shows it, and a double click there chooses the word under the mouse: the text waits for the second press.
 * - One change, 120 changes, one over two criteria, two on the same word, a text edited under a change, a reload, a second tab.
 * - 320, 390, 1280 and 1440 pixels, the zoom of 200 %, light and dark, a finger; axe; the bar never lies over the change.
 */
import type { Locator, Page, Request, Route } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { answerPlayer, type AnswerPlayer } from './support/answer-progress.ts'
import { agentAtWork, aShop, nineChanges, waitingIn, type AgentAtWork, type Shop } from './support/changed-documents.ts'
import { openPanel } from './support/side-panel.ts'
import { comment } from './support/findings.ts'
import { chooseMode } from './support/document-actions.ts'
import { collabStatus, editorMarkdown, p95, seedDocuments, selectText, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, documentCalled, expect, openShown, reloadShown, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const BEN = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const dock = (page: Page) => page.locator('[data-review-dock]')
const counter = (page: Page) => dock(page).locator('[data-dock-counter]')
const card = (page: Page) => page.locator('[data-change-card]')
const accept = (page: Page) => card(page).locator('[data-change-decision="accept"]')
const reject = (page: Page) => card(page).locator('[data-change-decision="reject"]')
const nextDocument = (page: Page) => dock(page).locator('[data-dock-next-document]')
const undo = (page: Page) => dock(page).locator('[data-dock-undo]')
const said = (page: Page) => dock(page).locator('[data-dock-announcement]')
const box = (page: Page) => page.locator('[data-changed]')
const line = (page: Page, documentId: string) => box(page).locator(`[data-changed-document="${documentId}"]`)
const words = (page: Page) => page.locator('[data-spec-editor-content]')
/** The words of the change that is shown, as they stand in the text. */
const showPanel = (page: Page) => openPanel(page, 'suggestions')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** What of the bar, the card or the box is wider than the place it has. */
const cut = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-review-dock], [data-change-card], [data-changed]')].flatMap((part) => {
      const room = part.getBoundingClientRect()
      if (room.width === 0) return []
      return [...part.querySelectorAll<HTMLElement>('*')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().width > 1 && (el.getBoundingClientRect().right > room.right + 1 || el.getBoundingClientRect().left < room.left - 1)).map((el) => el.outerHTML.slice(0, 120))
    }),
  )
const shownWords = (page: Page) => words(page).locator('.spec-review-current').allTextContents().then((all) => all.join(''))

const at = (team: SpecsTeam, shop: Shop, of: keyof Shop['specs'], query = '') => `/o/${team.orgSlug}/specs/${shop.project.key}/s/${shop.specs[of].slug}/${of === 'checkout' ? 'design' : 'requirements'}${query}`
const open = async (page: Page, team: SpecsTeam, shop: Shop, of: keyof Shop['specs'], query = '') => {
  await openShown(page, team, at(team, shop, of, query), page.locator('[data-editor-ready="true"]'))
}
/** The chat of the answer, in the agent's part beside the text. */
const openChat = async (page: Page, chatId: string) => {
  const item = page.locator(`[data-chat-item="${chatId}"]`)
  await expect(item.or(box(page)).first()).toBeVisible({ timeout: 20_000 })
  if (!(await box(page).isVisible())) await item.click()
  await expect(box(page)).toBeVisible({ timeout: 20_000 })
}

interface Numbers {
  text: number
  bar: number | null
  box: number | null
}

/** How many changes wait in the open document, by its text, its bar and the box. */
const numbers = (page: Page, documentId: string): Promise<Numbers> =>
  page.evaluate((id) => {
    const ids = new Set([...document.querySelectorAll<HTMLElement>('[data-spec-editor-content] [data-suggestion-id]')].map((el) => el.dataset.suggestionId))
    const bar = document.querySelector<HTMLElement>('[data-review-dock]')
    const counts = document.querySelector<HTMLElement>(`[data-changed-document="${id}"]`)?.dataset.changedCounts
    return {
      text: ids.size,
      bar: bar ? Number(bar.querySelector<HTMLElement>('[data-dock-counter]')?.dataset.dockCounter?.split('/')[1] ?? 0) : null,
      box: counts ? counts.split('/').reduce((sum, n) => sum + Number(n), 0) : null,
    }
  }, documentId)
const same = (n: number): Numbers => ({ text: n, bar: n, box: n })

/** Selects from the beginning of `from` to the end of `to` (the same words without it), also over several paragraphs. */
const select = (page: Page, from: string, to = from) =>
  words(page).evaluate((el, [first, last]) => {
    const { editor } = el as unknown as { editor: { state: { doc: { descendants(f: (node: { isTextblock: boolean; textContent: string }, pos: number) => void): void } }; chain(): { setTextSelection(s: { from: number; to: number }): { focus(): { run(): void } } } } }
    const at = { from: -1, to: -1 }
    editor.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return
      const [i, j] = [node.textContent.indexOf(first!), node.textContent.indexOf(last!)]
      if (i >= 0 && at.from < 0) at.from = pos + 1 + i
      if (j >= 0 && at.to < 0) at.to = pos + 1 + j + last!.length
    })
    if (at.from < 0 || at.to < 0) throw new Error(`not in the text: ${first} … ${last}`)
    editor.chain().setTextSelection(at).focus().run()
  }, [from, to])

/** Compares the numbers in every frame that the page draws; the answer: the frames, and those in which they differed. */
async function watchNumbers(page: Page, documentId: string): Promise<() => Promise<{ frames: number; different: string[] }>> {
  await page.evaluate((id) => {
    const seen = { frames: 0, different: [] as string[], stop: false }
    ;(window as unknown as { __numbers: typeof seen }).__numbers = seen
    const look = () => {
      if (seen.stop) return
      const ids = new Set([...document.querySelectorAll<HTMLElement>('[data-spec-editor-content] [data-suggestion-id]')].map((el) => el.dataset.suggestionId))
      const bar = Number(document.querySelector<HTMLElement>('[data-dock-counter]')?.dataset.dockCounter?.split('/')[1] ?? 0)
      const counts = document.querySelector<HTMLElement>(`[data-changed-document="${id}"]`)?.dataset.changedCounts
      const box = counts?.split('/').reduce((sum, n) => sum + Number(n), 0)
      seen.frames++
      if (bar !== ids.size || (box !== undefined && box !== ids.size)) seen.different.push(`text ${ids.size}, bar ${bar}, box ${box}`)
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }, documentId)
  return () =>
    page.evaluate(() => {
      const seen = (window as unknown as { __numbers: { frames: number; different: string[]; stop: boolean } }).__numbers
      seen.stop = true
      return { frames: seen.frames, different: seen.different }
    })
}

/** When the box shows these numbers of a document, by the page's own clock (Playwright looks only every half a second). */
const boxSays = (page: Page, documentId: string, counts: string): Promise<number> =>
  page.evaluate(
    ([id, wanted]) =>
      new Promise<number>((resolve, reject) => {
        const isThere = () => document.querySelector(`[data-changed-document="${id}"][data-changed-counts="${wanted}"]`) !== null
        const told = () => resolve(performance.timeOrigin + performance.now())
        if (isThere()) return told()
        const watch = new MutationObserver(() => {
          if (!isThere()) return
          watch.disconnect()
          told()
        })
        watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-changed-counts'] })
        setTimeout(() => reject(new Error(`the box did not say ${wanted}`)), 10_000)
      }),
    [documentId, counts],
  )

async function setUp(browser: Parameters<Parameters<typeof test>[2]>[0]['browser'], specsTeam: Parameters<Parameters<typeof test>[2]>[0]['specsTeam'], scriptedModel: StartScriptedModel, ownerGuard: ConsoleGuard, key: string): Promise<{ team: SpecsTeam; shop: Shop; ana: Page; ben: Page; viewer: Page }> {
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  // Docker's networks come and go beside the test (support/workspace.ts)
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  // where the stack has runners, a real turn must not write into the answer that is played: its model never answers
  const model = await scriptedModel(() => ({ content: '', holdUntil: new Promise<void>(() => undefined) }), { reply: 'ok' })
  const shop = await aShop(team, model, { [ANA]: 'editor', [BEN]: 'editor', [VIEWER]: 'viewer' }, key)
  return { team, shop, ana: team.people[ANA]!.page, ben: team.people[BEN]!.page, viewer: team.people[VIEWER]!.page }
}

test('LIV-5: nine changes in three documents with eleven presses and no mouse; the numbers agree after each; Undo brings back the last decision, Accept all and one in the document before', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DA')
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(nineChanges(shop))
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'checkout')
  await openChat(ana, agent.chatId)
  await expect(box(ana).locator('h3')).toHaveText('3 documents changed')
  await expect(box(ana).locator('[data-changed-sum]')).toHaveText('9 changes')
  await expect(box(ana).locator('[data-changed-document]')).toHaveCount(3)
  await expect(line(ana, shop.documents.merge)).toHaveAttribute('data-changed-counts', '3/1')
  await expect(line(ana, shop.documents.saved)).toHaveAttribute('data-changed-counts', '2/0')
  await expect(line(ana, shop.documents.checkout)).toContainText('Checkout service (design)')

  // a document of the box: it opens beside the box with its first change in view, and the keyboard is at that change
  await line(ana, shop.documents.merge).getByRole('link').focus()
  await ana.keyboard.press('Enter')
  await expect(ana).toHaveURL(new RegExp(`/requirements\\?chat=${agent.chatId}$`))
  await expect(counter(ana)).toHaveText('1 of 4 changes', { timeout: 30_000 })
  await expect(accept(ana)).toBeFocused()
  await expect(card(ana)).toBeInViewport()
  await expect(box(ana), 'the agent stays in sight').toBeVisible()
  await expect(card(ana)).toContainText('Agent, for Eddie Editor.')
  await expect(dock(ana).locator('[data-dock-place]')).toHaveText('Document 1 of 3')
  await expect(nextDocument(ana)).toHaveText('Next: Saved basket')
  await expect.poll(() => numbers(ana, shop.documents.merge)).toEqual(same(4))

  let presses = 0
  const press = async (key: string) => {
    presses++
    await ana.keyboard.press(key)
  }
  // the first document: accept, reject, accept, accept; each time the same button of the next change has the focus
  for (const [i, key] of ['Enter', 'Alt+Backspace', 'Alt+Enter', 'Enter'].entries()) {
    await press(key)
    if (i < 3) {
      await expect(counter(ana)).toHaveText(3 - i === 1 ? '1 of 1 change' : `1 of ${3 - i} changes`)
      await expect(i === 1 ? reject(ana) : accept(ana)).toBeFocused()
    }
    await expect.poll(() => numbers(ana, shop.documents.merge)).toEqual(same(3 - i))
  }
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes here are decided.')
  await expect(nextDocument(ana)).toBeFocused()
  await expect(line(ana, shop.documents.merge)).toHaveAttribute('data-changed-state', 'decided')

  // the second one
  await press('Enter')
  await expect(ana).toHaveURL(new RegExp(`/${shop.specs.saved.slug}/requirements\\?chat=${agent.chatId}$`))
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  await expect(dock(ana).locator('[data-dock-place]')).toHaveText('Document 2 of 3')
  await expect(accept(ana)).toBeFocused()
  await expect.poll(() => numbers(ana, shop.documents.saved)).toEqual(same(2))
  await press('Enter')
  await expect(counter(ana)).toHaveText('1 of 1 change')
  await press('Enter')
  await expect(nextDocument(ana)).toBeFocused()

  // the third one, a design
  await press('Enter')
  await expect(ana).toHaveURL(new RegExp(`/design\\?chat=${agent.chatId}$`))
  await expect(counter(ana)).toHaveText('1 of 3 changes', { timeout: 30_000 })
  await expect(dock(ana).locator('[data-dock-place]')).toHaveText('Document 3 of 3')
  await expect(nextDocument(ana)).toHaveCount(0)
  let lastWords = ''
  for (const left of [2, 1, 0]) {
    lastWords = await shownWords(ana)
    await press('Enter')
    await expect.poll(() => numbers(ana, shop.documents.checkout)).toEqual(same(left))
  }
  expect(presses).toBe(11)
  console.log(`[liv-5] ${presses} presses decided nine changes in three documents`)

  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes are decided. 8 accepted, 1 rejected')
  await expect(dock(ana)).toBeFocused()
  await expect(box(ana).locator('[data-changed-sum]')).toHaveText('All changes decided')
  await expect(said(ana)).toContainText('All changes are decided.')
  for (const id of Object.values(shop.documents)) await expect.poll(() => waitingIn(team, id)).toEqual([])
  if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/all-decided.png` })

  // Undo: the last decision waits again and is shown, with the keyboard at it
  await undo(ana).click()
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 10_000 })
  await expect(dock(ana).locator('[data-dock-note]')).toContainText('1 change in Checkout service (design) waits again.')
  await expect(accept(ana)).toBeFocused()
  expect(lastWords).not.toBe('')
  expect(await shownWords(ana)).toBe(lastWords)
  await expect.poll(() => numbers(ana, shop.documents.checkout)).toEqual(same(1))
  // once more, and once more: the two before it
  await undo(ana).click()
  await expect(counter(ana)).toHaveText(/ of 2 changes$/, { timeout: 10_000 })
  await undo(ana).click()
  await expect(counter(ana)).toHaveText(/ of 3 changes$/, { timeout: 10_000 })
  // Accept all, and Undo of all three
  await dock(ana).locator('[data-dock-accept-all]').click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toBeVisible({ timeout: 10_000 })
  await expect.poll(() => waitingIn(team, shop.documents.checkout)).toEqual([])
  await expect(words(ana)).toContainText('It never writes to it.')
  // a reload in between: the session still knows it
  await reloadShown(ana, team, ana.locator('[data-editor-ready="true"]'))
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('8 accepted, 1 rejected', { timeout: 20_000 })
  await undo(ana).click()
  await expect(counter(ana)).toHaveText('1 of 3 changes', { timeout: 10_000 })
  await expect(dock(ana).locator('[data-dock-note]')).toContainText('3 changes in Checkout service (design) wait again.')
  await expect.poll(async () => (await waitingIn(team, shop.documents.checkout)).length).toBe(3)

  // the decision before those was in Saved basket: Undo here says so and leads there
  await undo(ana).click()
  await expect(dock(ana).locator('[data-dock-note]')).toContainText('1 change in Saved basket waits again.', { timeout: 10_000 })
  await dock(ana).locator('[data-dock-note] a').click()
  await expect(ana).toHaveURL(new RegExp(`/${shop.specs.saved.slug}/requirements\\?chat=${agent.chatId}$`))
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 30_000 })
  await expect(accept(ana)).toBeFocused()
  await agent.close()
})

/** Lines of rules, each with a word of its own that a change can name. */
const RULES = 42
const rule = (n: number) => `value${String(n).padStart(3, '0')}`
const rulesOf = (count: number) => ['# Basket merge', '', '## Requirements', '', '### Requirement 1: The rules', '', '#### Acceptance Criteria', '', ...Array.from({ length: count }, (_, i) => `${i + 1}. WHEN case ${i + 1} comes THEN the system SHALL keep ${rule(i + 1)} until the customer pays`), ''].join('\n')

/** Every line of the change that is shown can be read and pressed: in the view, and nothing of the bar over it. */
const hidden = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const bar = document.querySelector('[data-review-dock]')?.getBoundingClientRect()
    const card = document.querySelector<HTMLElement>('[data-change-card]')
    const change = document.querySelector<HTMLElement>('.spec-review-current')
    if (!bar || !card || !change) return 'no change is shown'
    const parts = { change: change.getClientRects()[0]!, author: card.querySelector('[data-change-author]')!.getBoundingClientRect(), ...Object.fromEntries([...card.querySelectorAll('[data-change-decision]')].map((b, i) => [`button ${i}`, b.getBoundingClientRect()])) }
    for (const [name, r] of Object.entries(parts)) {
      if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth + 1) return `${name} is out of the window: ${JSON.stringify(r)}`
      if (r.bottom > bar.top + 1 && r.top < bar.bottom - 1) return `the bar covers ${name}`
      const top = document.elementFromPoint(r.left + Math.min(4, r.width / 2), r.top + r.height / 2)
      if (top?.closest('[data-sonner-toast]')) return `${name} lies under a message: ${top.textContent}`
      if (!top || !(card.contains(top) || change.contains(top) || top.contains(change))) return `${name} lies under ${top?.outerHTML.slice(0, 120)}`
    }
    return null
  })
/** A message about something else lies over a small page until it goes by itself: other tests share these people. */
const isSeen = async (page: Page, what: string) => {
  await expect.poll(async () => String(await hidden(page)), { message: what, timeout: 30_000 }).not.toContain('lies under a message')
  await expect.poll(() => hidden(page), { message: what, timeout: 5_000 }).toBeNull()
}

test('LIV-5: the box fills while the agent works, within a second of each write; the person decides meanwhile, and a change that the agent takes back goes with a note', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DB')
  const { merge, checkout } = shop.documents
  const nine = nineChanges(shop)
  let agent!: AgentAtWork
  let player!: AnswerPlayer
  let lost = ''
  try {
    const took: Array<{ all: number; after: number }> = []
    // times are measured, so no other test has the machine meanwhile; from the question on, because an answer ends when it waits for too long
    const { busy, othersRunning } = await alone(async () => {
      agent = await agentAtWork(team, ANA, shop.project.id)
      player = await answerPlayer(team.orgId, agent.chatId)
      await ana.setViewportSize({ width: 1440, height: 900 })
      await open(ana, team, shop, 'merge', `?chat=${agent.chatId}`)
      const chatItem = ana.locator(`[data-chat-item="${agent.chatId}"]`)
      // at work, or still waiting for its runner to start
      const answer = ana.locator('[data-chat-message="agent"][data-answer-status="streaming"]')
      await expect(chatItem.or(answer).first()).toBeVisible({ timeout: 20_000 })
      if (!(await answer.first().isVisible())) await chatItem.click()
      await expect(answer.first()).toBeVisible()
      await expect(box(ana), 'nothing is changed yet').toHaveCount(0)

      // it begins to write: the document stands there before its first change does
      await player.play({ steps: [{ id: 'w1', state: 'running', tool: 'suggest_spec_change', target: { kind: 'document', ref: merge } }] })
      await expect(line(ana, merge)).toHaveAttribute('data-changed-state', 'writing', { timeout: 1_000 })
      await expect(line(ana, merge)).toContainText('being written')
      await expect(box(ana).locator('h3')).toHaveText('1 document changed')
      await expect(line(ana, merge).getByRole('link'), 'there is nothing to go to yet').toHaveCount(0)

      // each write, from the call of the tool to the box
      const writes = async (i: number, documentId: string, counts: string) => {
        const seen = boxSays(ana, documentId, counts)
        const [id] = await agent.change([nine[i]!])
        const at = await seen
        took.push({ all: at - agent.last().asked, after: Math.max(0, at - agent.last().written) })
        return id!
      }
      await writes(0, merge, '0/1')
      await writes(1, merge, '1/1')
      lost = await writes(2, merge, '2/1')
      await expect(line(ana, merge)).toHaveAttribute('data-changed-state', 'writing')
      await expect(counter(ana)).toHaveText(/ of 3 changes$/)
      await expect.poll(() => numbers(ana, merge)).toEqual(same(3))

      // it goes on in the design; the first document waits for the person, who decides there while the agent writes elsewhere
      await player.play({ steps: [{ id: 'w1', state: 'done' }, { id: 'w2', state: 'running', tool: 'suggest_spec_change', target: { kind: 'document', ref: checkout } }] })
      await expect(line(ana, merge)).toHaveAttribute('data-changed-state', 'waits', { timeout: 1_000 })
      await expect(line(ana, checkout)).toHaveAttribute('data-changed-state', 'writing')
      await expect(box(ana).locator('h3')).toHaveText('2 documents changed')
      await writes(6, checkout, '1/0')
      await writes(7, checkout, '2/0')
    })
    console.log(`[liv-5] from the agent's write to the box: ${took.map((ms) => Math.round(ms.all)).join(', ')} ms with the write itself, ${took.map((ms) => Math.round(ms.after)).join(', ')} ms after it; ${othersRunning} other tests ran, ${busy === null ? '?' : Math.round(busy * 100)} % of the machine was busy before`)
    expect(Math.max(...took.map((ms) => ms.all)), 'from the write to the box').toBeLessThan(1_000)
    if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/at-work.png` })

    // the agent writes in the same document while the person accepts there: neither stops the other
    await card(ana).locator('[data-change-decision="accept"]').focus()
    const [more] = await Promise.all([agent.change([nine[3]!]), ana.keyboard.press('Enter')])
    await expect.poll(() => numbers(ana, merge)).toEqual(same(3))
    expect(more).toHaveLength(1)
    await expect(dock(ana).locator('[data-dock-problem]')).toHaveCount(0)

    // the agent takes one back while the person is at another change: a note, one less, and the focus stays
    await accept(ana).focus()
    const at = await card(ana).getAttribute('data-change-card')
    await clientOf(team, team.people[ANA]!).call('specs.suggestions.withdraw', { params: { orgId: team.orgId, suggestionId: lost } })
    await expect(dock(ana).locator('[data-dock-note]')).toContainText('The agent took back its change “Merging wish lists.”.', { timeout: 5_000 })
    await expect(said(ana)).toContainText('The agent took back its change')
    await expect.poll(() => numbers(ana, merge)).toEqual(same(2))
    expect(await card(ana).getAttribute('data-change-card')).toBe(at)
    await expect(accept(ana)).toBeFocused()
    await dock(ana).locator('[data-dock-close-note]').click()
    await expect(dock(ana).locator('[data-dock-note]')).toHaveCount(0)
    // and the very one that the person is about to accept: the next one is shown, and the press that was on its way does not take it
    await accept(ana).focus()
    await ana.evaluate(() => {
      const shown = () => document.querySelector<HTMLElement>('[data-change-card]')?.dataset.changeCard
      const was = shown()
      new MutationObserver((_, watch) => {
        if (shown() === was) return
        watch.disconnect()
        document.querySelector<HTMLElement>('[data-change-card] [data-change-decision="accept"]')?.click()
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-change-card'] })
    })
    await clientOf(team, team.people[ANA]!).call('specs.suggestions.withdraw', { params: { orgId: team.orgId, suggestionId: at! } })
    await expect(dock(ana).locator('[data-dock-note]')).toContainText('The agent took back its change', { timeout: 5_000 })
    await holds(() => numbers(ana, merge), same(1), 1_000, 'the change that came under the hand')
    await expect(card(ana)).toBeFocused()

    // it ends: nothing is being written any more, and what was changed still waits
    await player.play({ steps: [{ id: 'w2', state: 'done' }], text: 'I changed two documents.', end: { status: 'done' } })
    await expect(box(ana).locator('[data-changed-state="writing"]')).toHaveCount(0)
    await expect(line(ana, checkout)).toHaveAttribute('data-changed-counts', '2/0')
    // a reload and a second tab show the same
    await reloadShown(ana, team, ana.locator('[data-editor-ready="true"]'))
    await openChat(ana, agent.chatId)
    const second = await ana.context().newPage()
    await open(second, team, shop, 'merge', `?chat=${agent.chatId}`)
    await openChat(second, agent.chatId)
    for (const page of [ana, second]) {
      await expect.poll(() => numbers(page, merge), { timeout: 15_000 }).toEqual(same(1))
      await expect(line(page, checkout)).toHaveAttribute('data-changed-counts', '2/0')
      await expect(dock(page).locator('[data-dock-place]')).toHaveText('Document 1 of 2')
    }
    await second.close()
  } finally {
    await player?.close()
    await agent?.close()
  }
})

test('LIV-5: two people decide thirty changes at random at the same time; box, bar and text say the same in every frame', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(360_000)
  const { team, shop, ana, ben } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DC')
  const { merge } = shop.documents
  await seedDocuments(team, [{ document: merge, markdown: rulesOf(RULES) }])
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(Array.from({ length: RULES }, (_, i) => (i % 3 === 0 ? { document: merge, kind: 'insert' as const, exact: rule(i + 1), text: ' and its price' } : i % 3 === 1 ? { document: merge, kind: 'replace' as const, exact: rule(i + 1), text: `amount${i + 1}` } : { document: merge, kind: 'delete' as const, exact: ` ${rule(i + 1)} until the customer pays` })))
  for (const page of [ana, ben]) await page.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'merge', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await open(ben, team, shop, 'merge')
  await expect.poll(() => numbers(ana, merge), { timeout: 30_000 }).toEqual(same(RULES))
  await expect(counter(ben)).toHaveText(new RegExp(` of ${RULES} changes$`), { timeout: 30_000 })

  // both may press at the same change: the server takes one
  for (const guard of [team.people[ANA]!.consoleGuard, team.people[BEN]!.consoleGuard]) guard.allow(/status of 409/)
  // the same run each time: a small generator with a start of its own for each person
  const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const stops = await Promise.all([ana, ben].map((page) => watchNumbers(page, merge)))
  let decided = 0
  let atServer = 0
  const isDecision = (request: Request) => /\/(accept|reject)$/.test(new URL(request.url()).pathname)
  for (const page of [ana, ben]) {
    page.on('request', (r) => void (isDecision(r) && atServer++))
    page.on('requestfailed', (r) => void (isDecision(r) && atServer--))
    page.on('response', (r) => {
      if (!isDecision(r.request())) return
      atServer--
      if (r.status() === 200) decided++
    })
  }
  const decide = async (page: Page, next: () => number) => {
    while (decided < 30) {
      for (let steps = Math.floor(next() * 4); steps > 0; steps--) await dock(page).locator(next() < 0.5 ? '[data-dock-next]' : '[data-dock-previous]').dispatchEvent('click')
      const before = await card(page).getAttribute('data-change-card')
      const button = next() < 0.6 ? accept(page) : reject(page)
      // through once another change is shown, or the bar says why not (the other one was faster). A press right after the other one's
      // decision brought this change under the hand is not taken: it is pressed again
      await expect(async () => {
        await button.dispatchEvent('click')
        await expect.poll(async () => (await card(page).getAttribute('data-change-card')) !== before || (await dock(page).locator('[data-dock-problem]').count()) > 0, { timeout: 1_500 }).toBe(true)
      }).toPass({ timeout: 10_000 })
    }
  }
  await Promise.all([decide(ana, random(11)), decide(ben, random(23))])
  // the screen goes on before the server has answered, so the last decisions may still be on their way
  await expect.poll(() => atServer).toBe(0)
  await expect.poll(async () => (await waitingIn(team, merge)).length).toBe(RULES - decided)
  const left = RULES - decided
  expect(decided).toBeGreaterThanOrEqual(30)
  await expect.poll(() => numbers(ana, merge)).toEqual(same(left))
  await expect.poll(async () => (await numbers(ben, merge)).bar).toBe(left)
  // every frame is looked at, and a slow machine draws few: at least one for each decision, and the last numbers stay the same in what follows
  const drawn = (page: Page) => page.evaluate(() => (window as unknown as { __numbers: { frames: number } }).__numbers.frames)
  for (const page of [ana, ben]) {
    expect(await drawn(page)).toBeGreaterThan(decided)
    await expect.poll(() => drawn(page)).toBeGreaterThan(100)
  }
  const [hers, theirs] = await Promise.all(stops.map((stop) => stop()))
  console.log(`[liv-5] ${decided} decisions of two people: ${hers!.different.length} of ${hers!.frames} and ${theirs!.different.length} of ${theirs!.frames} frames with different numbers`)
  expect(hers!.frames).toBeGreaterThan(100)
  expect([hers!.different, theirs!.different]).toEqual([[], []])

  // both press at the same change at the same moment: one result, and the other one hears of it, without an error 500
  const [target] = await Promise.all([ana, ben].map(async (page) => {
    await page.keyboard.press('Escape')
    while ((await dock(page).locator('[data-dock-previous]').getAttribute('aria-disabled')) !== 'true') await dock(page).locator('[data-dock-previous]').click()
    return card(page).getAttribute('data-change-card')
  }))
  const statuses: number[] = []
  for (const page of [ana, ben]) page.on('response', (r) => void (/\/(accept|reject)$/.test(new URL(r.url()).pathname) && statuses.push(r.status())))
  // neither request leaves before both people pressed: else the screen of the slower one may already show the next change
  const pressed = new Set<Page>()
  let letGo: () => void
  const both = new Promise<void>((resolve) => (letGo = resolve))
  for (const page of [ana, ben]) {
    await page.route(/\/(accept|reject)$/, async (route) => {
      if (pressed.add(page).size === 2) letGo()
      await both
      await route.continue()
    })
  }
  // the last of the thirty decisions may have brought this change under the hand just now: then the press is not taken, and is made again
  const press = (page: Page, button: Locator) =>
    expect(async () => {
      await button.click()
      await expect.poll(() => pressed.has(page), { timeout: 1_000 }).toBe(true)
    }).toPass({ timeout: 10_000 })
  await Promise.all([press(ana, accept(ana)), press(ben, reject(ben))])
  await expect.poll(() => waitingIn(team, merge).then((ids) => ids.includes(target!))).toBe(false)
  await expect.poll(() => numbers(ana, merge)).toEqual(same(left - 1))
  await expect.poll(() => statuses.length).toBe(2)
  expect(statuses.every((s) => s === 200 || s === 409), statuses.join()).toBe(true)
  await agent.close()
})

test('LIV-5: who may not decide sees the changes and who can; a server that refuses, is slow, or approves the document meanwhile leaves the bar at the change', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, shop, ana, viewer } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DD')
  const { merge } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(nineChanges(shop))

  // a viewer: each change with who it is from, no button that decides, and who can; the keys that decide do nothing
  await viewer.setViewportSize({ width: 1280, height: 800 })
  await open(viewer, team, shop, 'merge')
  await expect(counter(viewer)).toHaveText(/^1 of 4 changes$/, { timeout: 30_000 })
  await expect(dock(viewer).locator('[data-dock-who-decides]')).toHaveText('Editors of this project accept or reject them.')
  await expect(dock(viewer).locator('[data-dock-accept-all], [data-dock-reject-all], [data-dock-undo], [data-dock-menu]')).toHaveCount(0)
  await viewer.keyboard.press('Alt+BracketRight')
  await expect(counter(viewer)).toHaveText('2 of 4 changes')
  await expect(card(viewer)).toContainText('Agent, for Eddie Editor.')
  await expect(viewer.locator('[data-change-decision]')).toHaveCount(0)
  await viewer.keyboard.press('Alt+Enter')
  await viewer.keyboard.press('Alt+Backspace')
  await holds(async () => (await waitingIn(team, merge)).length, 4, 1_000, 'the changes that wait')
  await expectNoSeriousViolations(viewer)

  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'merge', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect(counter(ana)).toHaveText('1 of 4 changes', { timeout: 30_000 })
  const first = (await card(ana).getAttribute('data-change-card'))!

  // the server fails: the change stays, the bar stays at it, and Retry goes through
  team.people[ANA]!.consoleGuard.allow(/status of 503/)
  const decisions = /\/api\/v1\/orgs\/[^/]+\/suggestions\/[^/]+\/(accept|reject)$/
  // one route for all that follows, and only what it does changes: a route that is set just before a press can miss that request on a busy machine
  let server = (route: Route): Promise<void> => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'r' } }) })
  await ana.route(decisions, (route) => server(route))
  await accept(ana).focus()
  await ana.keyboard.press('Enter')
  await expect(dock(ana).locator('[data-dock-problem]')).toBeVisible()
  await expect(dock(ana).locator('[data-dock-problem]')).toHaveAttribute('role', 'alert')
  await expect(accept(ana)).toBeFocused()
  expect(await card(ana).getAttribute('data-change-card')).toBe(first)
  expect(await numbers(ana, merge)).toEqual(same(4))
  await expect(undo(ana)).toHaveCount(0)
  await expectNoSeriousViolations(ana)
  if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/failed.png` })
  server = (route) => route.continue()
  await dock(ana).locator('[data-dock-retry]').click()
  await expect(dock(ana).locator('[data-dock-problem]')).toHaveCount(0)
  await expect.poll(() => numbers(ana, merge)).toEqual(same(3))
  // the change leaves the text a moment before the list of the server says that it was accepted
  await expect.poll(async () => (await waitingIn(team, merge)).length).toBe(3)
  await expect(accept(ana)).toBeFocused()

  // a while before the server has it: the button says so, and a second press does nothing. It is held until all was pressed and not for
  // some seconds: a busy machine can take longer for these lines, and then "Accept all" does accept
  await expect(accept(ana)).not.toHaveAttribute('aria-busy', 'true')
  let asked = 0
  let goOn!: () => void
  const held = new Promise<void>((done) => (goOn = done))
  server = async (route) => {
    asked++
    await held
    await route.continue()
  }
  await ana.keyboard.press('Enter')
  await ana.keyboard.press('Enter')
  await expect(accept(ana)).toHaveAttribute('aria-busy', 'true')
  await expect(dock(ana).locator('[data-dock-accept-all]')).toHaveAttribute('aria-disabled', 'true')
  await dock(ana).locator('[data-dock-accept-all]').dispatchEvent('click')
  await holds(async () => (await waitingIn(team, merge)).length, 3, 1_000, 'the changes that wait')
  goOn()
  await expect.poll(() => numbers(ana, merge), { timeout: 10_000 }).toEqual(same(2))
  expect(asked, 'one request for two presses').toBe(1)

  // the server has it at once and answers later: the person goes on, and Undo waits until it is known what was decided
  let answers!: () => void
  const answer = new Promise<void>((done) => (answers = done))
  server = async (route) => {
    const response = await route.fetch()
    await answer
    await route.fulfill({ response })
  }
  await expect(accept(ana)).toBeFocused()
  await expect(accept(ana)).not.toHaveAttribute('aria-busy', 'true')
  await ana.keyboard.press('Enter')
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 2_000 })
  await expect(undo(ana)).toHaveAttribute('aria-disabled', 'true')
  answers()
  await expect(undo(ana)).not.toHaveAttribute('aria-disabled', 'true', { timeout: 10_000 })
  server = (route) => route.continue()
  await undo(ana).click()
  await expect.poll(() => numbers(ana, merge)).toEqual(same(2))

  // the rest is accepted and the owner approves the document: Undo says why it does not bring the decision back
  await dock(ana).locator('[data-dock-accept-all]').click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toBeVisible({ timeout: 10_000 })
  await expect.poll(() => waitingIn(team, merge)).toEqual([])
  const phaseOf = { orgId: team.orgId, specId: shop.specs.merge.id }
  await expect(async () => {
    const { phases } = await clientOf(team).call('specs.approvals.get', { params: phaseOf })
    await clientOf(team).call('specs.phases.approve', { params: { ...phaseOf, phase: 'requirements' }, body: { revision: phases.find((p) => p.phase === 'requirements')!.revision! } })
  }).toPass({ timeout: 20_000 })
  await expect(ana.getByText('Approved').first()).toBeVisible({ timeout: 15_000 })
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  await undo(ana).click()
  await expect(dock(ana).locator('[data-dock-problem="specs.suggestions.errors.documentLocked"]')).toBeVisible()
  await expect(undo(ana), 'it can be undone once the document is open again').toBeVisible()
  // the agent suggests in the approved text: an editor sees that somebody has to open it again first, and nothing is lost
  await agent.change([{ document: merge, kind: 'insert', exact: 'Merging wish lists.', text: ' Merging gift lists.' }, { document: merge, kind: 'replace', exact: 'one basket with everything in it', text: 'one basket' }])
  await expect(counter(ana)).toHaveText(/ of 2 changes$/, { timeout: 15_000 })
  await expect(dock(ana).locator('[data-dock-who-decides]')).toBeVisible({ timeout: 15_000 })
  await expect(ana.locator('[data-change-decision]')).toHaveCount(0)
  await expectNoSeriousViolations(ana)
  if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/approved.png` })
  // the owner may, and is asked first; Cancel changes nothing and gives the button the focus back
  const owner = team.owner.page
  await owner.setViewportSize({ width: 1280, height: 800 })
  await open(owner, team, shop, 'merge')
  await expect(counter(owner)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  await accept(owner).click()
  const dialog = owner.getByRole('dialog', { name: en('specs.suggestions.dock.reopenTitle', { file: documentCalled('requirements') }) })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(accept(owner)).toBeFocused()
  expect((await waitingIn(team, merge)).length).toBe(2)
  await accept(owner).click()
  await dialog.getByRole('button', { name: 'Reopen and accept' }).click()
  await expect(counter(owner)).toHaveText('1 of 1 change', { timeout: 10_000 })
  await expect.poll(() => numbers(ana, merge), { timeout: 15_000 }).toEqual(same(1))
  await expect(accept(ana), 'open again: the editor decides').toBeVisible({ timeout: 15_000 })
  await agent.close()
})

test('QAL: the last change of an approved document rejected with the keyboard: the bar stays with Undo and the focus; closed, the focus is at the text', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DL')
  const { merge } = shop.documents
  const phaseOf = { orgId: team.orgId, specId: shop.specs.merge.id }
  const { phases } = await clientOf(team).call('specs.approvals.get', { params: phaseOf })
  await clientOf(team).call('specs.phases.approve', { params: { ...phaseOf, phase: 'requirements' }, body: { revision: phases.find((p) => p.phase === 'requirements')!.revision! } })
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change([{ document: merge, kind: 'insert', exact: 'Merging baskets of two customers.', text: ' Merging gift lists.' }])
  await agent.close()
  const owner = team.owner.page
  await open(owner, team, shop, 'merge')
  await expect(counter(owner)).toHaveText('1 of 1 change', { timeout: 30_000 })
  const allDecided = dock(owner).locator('[data-dock-all-decided]')
  const reject = card(owner).locator('[data-change-decision="reject"]')

  await reject.focus()
  await owner.keyboard.press('Enter')
  await expect(allDecided).toContainText('1 rejected', { timeout: 10_000 })
  await expect(dock(owner)).toBeFocused()
  await expect.poll(() => waitingIn(team, merge)).toEqual([])

  // a decision by mistake is taken back from here, and the text stays approved
  await undo(owner).focus()
  await owner.keyboard.press('Enter')
  await expect(counter(owner)).toHaveText('1 of 1 change', { timeout: 10_000 })
  await expect(accept(owner)).toBeFocused()
  await expect(owner.getByText('Approved').first()).toBeVisible()
  await expect(dock(owner).locator('[data-dock-note]')).toBeVisible()
  await dock(owner).locator('[data-dock-close-note]').focus()
  await owner.keyboard.press('Enter')
  await expect(dock(owner).locator('[data-dock-note]')).toHaveCount(0)
  await expect(dock(owner), 'the note is gone, the focus is not').toBeFocused()

  await reject.focus()
  await owner.keyboard.press('Enter')
  await expect(allDecided).toContainText('1 rejected', { timeout: 10_000 })
  await dock(owner).locator('[data-dock-close]').focus()
  await owner.keyboard.press('Enter')
  await expect(dock(owner)).toHaveCount(0)
  await expect(owner.locator('[data-frame-scroll]')).toBeFocused()
  // it does not come back on its own, and a document that is opened again begins without it
  await reloadShown(owner, team, owner.locator('[data-editor-ready="true"]'))
  await expect(dock(owner)).toHaveCount(0)
})

test('LIV-5: one change, two on the same word, one over two criteria, a text that is edited and taken away under a change', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, shop, ana, ben } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DE')
  const { merge, saved } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  for (const page of [ana, ben]) await page.setViewportSize({ width: 1280, height: 800 })

  // one change in one document: no other document is named, and after it all is decided
  await agent.change([{ document: saved, kind: 'insert', exact: 'the basket of the last visit', text: ' within one second' }])
  await open(ana, team, shop, 'saved', `?chat=${agent.chatId}`)
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 30_000 })
  await isSeen(ana, 'the first change of an address with a chat')
  await expect(dock(ana).locator('[data-dock-place]')).toHaveCount(0)
  await expect(nextDocument(ana)).toHaveCount(0)
  // the keys in the text of the change: accept there, and the caret stays in the text
  await selectText(ana, 'within one second')
  await ana.keyboard.press('Alt+Enter')
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes are decided. 1 accepted', { timeout: 10_000 })
  await expect(words(ana)).toBeFocused()
  // Alt+\ leads to the bar from anywhere
  await ana.keyboard.press('Alt+Backslash')
  await expect(dock(ana)).toBeFocused()
  await dock(ana).locator('[data-dock-close]').click()
  await expect(dock(ana)).toHaveCount(0)

  // two people offer other words for the same word: each is one change; taking one leaves nothing for the other to change, which is said, and Undo
  // brings both back
  for (const [email, text] of [[ANA, 'chose'], [BEN, 'put in']] as const) {
    await clientOf(team, team.people[email]!).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: merge }, body: { kind: 'replace', anchor: { quote: { exact: 'picked' } }, text } })
  }
  await open(ana, team, shop, 'merge')
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  await isSeen(ana, 'the first of two on the same word')
  await accept(ana).click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('1 accepted', { timeout: 10_000 })
  await expect(dock(ana).locator('[data-dock-note]')).toContainText(/The text that “(chose|put in)” was to change is gone, and the change with it\./, { timeout: 10_000 })
  await expect.poll(() => waitingIn(team, merge)).toEqual([])
  expect(await editorMarkdown(ana, 'requirements')).toMatch(/nothing I (chose|put in) is lost/)
  await undo(ana).click()
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 10_000 })
  await expect.poll(async () => (await waitingIn(team, merge)).length).toBe(2)
  await dock(ana).locator('[data-dock-reject-all]').click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('2 rejected', { timeout: 10_000 })
  await expect.poll(() => waitingIn(team, merge)).toEqual([])
  expect(await editorMarkdown(ana, 'requirements')).toContain('nothing I picked is lost')

  // one over two criteria: one change, its card after the second one, decided as one and brought back as one
  await open(ben, team, shop, 'merge')
  await select(ben, 'both baskets in the merged one', 'IF an item is in ')
  await ben.keyboard.press('Control+Alt+KeyS')
  await expect(ben.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await ben.keyboard.press('Delete')
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 15_000 })
  // somebody else has made it, so the text has not moved; in a low window its card is below the edge, and the keys lead to it although it is the only one
  await ana.setViewportSize({ width: 1280, height: 500 })
  await ana.keyboard.press('Alt+BracketRight')
  await isSeen(ana, 'one over two criteria')
  await ana.setViewportSize({ width: 1280, height: 800 })
  const below = await card(ana).evaluate((el) => [...document.querySelectorAll('[data-spec-editor-content] .spec-review-current')].every((m) => m.getBoundingClientRect().bottom <= el.getBoundingClientRect().top + 1))
  expect(below, 'the card is after both').toBe(true)
  await accept(ana).click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toBeVisible({ timeout: 10_000 })
  expect(await editorMarkdown(ana, 'requirements')).not.toContain('IF an item is in')
  await undo(ana).click()
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 10_000 })
  await expect(ben.locator('[data-review-dock] [data-dock-counter]')).toHaveText('1 of 1 change', { timeout: 10_000 })
  await reject(ana).click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toBeVisible({ timeout: 10_000 })
  expect(await editorMarkdown(ana, 'requirements')).toContain('IF an item is in both baskets')

  // somebody edits the sentence around a change: it stays one change at its words, and accepting keeps what was typed
  await agent.change([{ document: merge, kind: 'replace', exact: 'the numbers are added', text: 'the higher number is kept' }, { document: merge, kind: 'insert', exact: 'Merging baskets of two customers.', text: ' Merging wish lists.' }])
  await expect(counter(ana)).toHaveText(/ of 2 changes$/, { timeout: 15_000 })
  await ben.keyboard.press('Control+Alt+KeyE')
  await expect(ben.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  await select(ben, 'IF an item is in both baskets')
  await ben.keyboard.press('ArrowRight')
  await ben.keyboard.type(' of one shop')
  await expect(words(ana)).toContainText('IF an item is in both baskets of one shop', { timeout: 10_000 })
  await expect(counter(ana)).toHaveText(/ of 2 changes$/)
  while (!(await shownWords(ana)).includes('the higher number is kept')) await dock(ana).locator('[data-dock-previous]').click()
  await isSeen(ana, 'a change whose sentence was edited')
  await accept(ana).click()
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 10_000 })
  expect(await editorMarkdown(ana, 'requirements')).toContain('IF an item is in both baskets of one shop THEN the higher number is kept')
  // and takes the text of the other one away, with the change in it
  await select(ben, 'Merging baskets of two customers. Merging wish lists.')
  await ben.keyboard.press('Delete')
  await expect(dock(ana).locator('[data-dock-note]')).toContainText('The text that “Merging wish lists.” was to change is gone, and the change with it.', { timeout: 15_000 })
  await expect(dock(ana).locator('[data-dock-all-decided]')).toBeVisible()
  await expect.poll(() => waitingIn(team, merge), { timeout: 15_000 }).toEqual([])
  await agent.close()
})

test('#2288: a change that stands in the text before the list of changes has it: the bar reads, and does not say that all is decided', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'LATE')
  const { saved } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await open(ana, team, shop, 'saved')
  await expect(dock(ana)).toHaveCount(0)
  // the server is slow: the text has the change over its own connection, the list of changes comes late
  const held: Route[] = []
  let isHeld = true
  await ana.route(new RegExp(`/documents/${saved}/suggestions\\?`), (route) => (isHeld ? void held.push(route) : route.continue()))
  await agent.change([{ document: saved, kind: 'insert', exact: 'the basket of the last visit', text: ' within one second' }])
  await expect(words(ana).locator('[data-suggestion-id]').first()).toBeVisible({ timeout: 30_000 })
  await expect(dock(ana).locator('[data-dock-reading]')).toHaveText(en('specs.suggestions.dock.reading'))
  await expect(dock(ana).locator('[data-dock-all-decided]')).toHaveCount(0)
  await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0)
  await expect(dock(ana).locator('[data-dock-reading]')).toBeVisible()
  isHeld = false
  for (const route of held) await route.continue()
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 15_000 })
  await accept(ana).click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes are decided. 1 accepted', { timeout: 10_000 })
})

test('the list of changes cannot be read: the bar and the panel say so, not that nothing waits or that it is still being read, and Retry brings it', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'LOST')
  const { saved } = shop.documents
  team.people[ANA]!.consoleGuard.allow(/status of 503/)
  const agent = await agentAtWork(team, ANA, shop.project.id)
  let isAway = true
  await ana.route(new RegExp(`/documents/${saved}/suggestions\\?`), (route) => (isAway ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Away.' } }) }) : route.continue()))
  await open(ana, team, shop, 'saved')
  await agent.change([{ document: saved, kind: 'insert', exact: 'the basket of the last visit', text: ' within one second' }])
  await expect(words(ana).locator('[data-suggestion-id]').first()).toBeVisible({ timeout: 30_000 })
  const lost = dock(ana).locator('[data-dock-not-read]')
  await expect(lost).toContainText(en('specs.suggestions.dock.notRead'), { timeout: 20_000 })
  await expect(dock(ana).locator('[data-dock-reading], [data-dock-all-decided]')).toHaveCount(0)
  await showPanel(ana)
  const panel = ana.locator('[data-suggestions-panel]')
  await expect(panel.locator('[data-suggestions-not-read]')).toContainText(en('specs.suggestions.panel.notRead'), { timeout: 20_000 })
  await expect(panel).not.toContainText(en('specs.suggestions.panel.empty'))
  // pressed while the server is still away: it stays, with the keyboard on it
  const again = lost.locator('[data-dock-read-again]')
  await again.focus()
  await ana.keyboard.press('Enter')
  await expect(again).not.toHaveAttribute('aria-busy', 'true')
  await expect(again).toBeFocused()
  isAway = false
  await ana.keyboard.press('Enter')
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 15_000 })
  await expect.poll(() => dock(ana).evaluate((bar) => bar.contains(document.activeElement))).toBe(true)
  await expect(panel.locator('[data-suggestions-not-read]')).toHaveCount(0)
  await expect(panel.locator('[data-suggestions-pending] [data-suggestion-id]')).toHaveCount(1)
})

test('two people decide the same change at once: whoever is second hears that it was decided, not that it was rejected', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop, ana, ben } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'SEC')
  const { saved } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await comment(team, saved, { exact: 'on every device', kind: 'unclear', body: 'Which devices?\n\nA till is one too.' })
  await agent.change([{ document: saved, kind: 'insert', exact: 'the basket of the last visit', text: ' within one second' }])
  for (const person of [ana, ben]) {
    await open(person, team, shop, 'saved')
    await expect(counter(person)).toHaveText('1 of 1 change', { timeout: 30_000 })
  }
  team.people[ANA]!.consoleGuard.allow(/409/)
  // Ana's No is on its way while Ben's Yes is in the text already
  const held: Route[] = []
  await ana.route(/\/suggestions\/[^/]+\/reject$/, (route) => void held.push(route))
  await ana.evaluate(() => {
    const heard: string[] = []
    Object.assign(window, { heard })
    new MutationObserver(() => {
      const words = document.querySelector('[data-dock-announcement]')?.textContent ?? ''
      if (words !== '' && heard.at(-1) !== words) heard.push(words)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await reject(ana).click()
  await expect.poll(() => held.length).toBe(1)
  await accept(ben).click()
  await expect(said(ben)).toHaveText('Accepted. All changes are decided. 1 flag still open.', { timeout: 15_000 })
  await expect(words(ana).locator('[data-suggestion-id]')).toHaveCount(0, { timeout: 15_000 })
  await held[0]!.continue()
  await expect(dock(ana)).toContainText(en('specs.suggestions.errors.alreadyDecided'))
  await expect(said(ana)).toHaveText('All changes are decided. 1 flag still open.', { timeout: 15_000 })
  expect(await ana.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual(['All changes are decided. 1 flag still open.'])
  await expect(dock(ana).locator('[data-dock-all-decided]')).toHaveText('All changes are decided. 1 flag still open')
})

test('QAL-1: with open flags the bar leads through them in place of the approval, and offers the approval once they are answered', async ({ page, browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'FL')
  const { saved, merge } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  const flag = await comment(team, saved, { exact: 'the basket of the last visit', kind: 'unclear', body: 'Which visit?\n\nA visit on another device can be the later one.' })
  await comment(team, saved, { exact: 'on every device', body: 'I like this.' })
  await agent.change([{ document: saved, kind: 'insert', exact: 'the basket of the last visit', text: ' within one second' }])
  const flags = dock(page).locator('[data-dock-flags]')
  const approve = dock(page).locator('[data-dock-approve]')
  const all = dock(page).locator('[data-dock-all-decided]')

  // one flag, and a comment that is none: while a change waits, nothing of it stands in the bar
  await page.setViewportSize({ width: 1280, height: 800 })
  await open(page, team, shop, 'saved')
  await expect(counter(page)).toHaveText('1 of 1 change', { timeout: 30_000 })
  await expect(flags).toHaveCount(0)
  await accept(page).click()
  await expect(all).toHaveText('All changes are decided. 1 accepted, 1 flag still open', { timeout: 10_000 })
  await expect(said(page)).toContainText('All changes are decided. 1 flag still open.')
  await expect(flags).toHaveText('Go through it with me')
  await expect(approve).toHaveCount(0)
  await expectNoSeriousViolations(page)

  // it leads to the question about the flag, and the bar does not ask for the same twice
  await flags.click()
  await expect(page.locator('[data-walk]')).toBeVisible({ timeout: 20_000 })
  await expect(flags).toHaveCount(0)
  await expect(all).toContainText('1 flag still open')
  await expect(approve).toHaveCount(0)

  // answered by somebody else meanwhile: the approval is next, and its dialog opens
  await clientOf(team).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: flag.id } })
  await expect(all).toHaveText('All changes are decided. 1 accepted', { timeout: 20_000 })
  await expect(flags).toHaveCount(0)
  await expect(approve).toHaveText('Approve Requirements')
  await approve.click()
  await expect(page.getByRole('dialog', { name: 'Approve Requirements' })).toBeVisible()
  await page.keyboard.press('Escape')

  // the bar goes with a look at another page; whoever comes back finds the approval as a card, once, also after a reload
  const card = page.locator('[data-document-alert="approve-requirements"]')
  const isBack = async () => {
    await expect(card).toContainText('Requirements: all changes are decided', { timeout: 20_000 })
    await expect(dock(page)).toHaveCount(0)
  }
  await expect(card).toHaveCount(0)
  await page.locator('a[href*="/design"]').first().click()
  await expect(page).toHaveURL(/\/design/)
  await expect(card).toHaveCount(0)
  await page.goBack()
  await isBack()
  await expectNoSeriousViolations(page)
  await page.reload()
  await isBack()
  await card.getByRole('button', { name: 'Approve', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Approve Requirements' })).toBeVisible()
  await page.keyboard.press('Escape')
  // an open point opens in a new tab from the window of the approval: whoever goes on there finds it too (QAL-1)
  const other = await page.context().newPage()
  await other.setViewportSize({ width: 1280, height: 800 })
  await other.goto(page.url())
  const inOther = other.locator('[data-document-alert="approve-requirements"]')
  await expect(inOther).toContainText('Requirements: all changes are decided', { timeout: 30_000 })
  // "Not now" is an answer, in every tab
  await card.getByRole('button', { name: 'Not now' }).click()
  await expect(card).toHaveCount(0)
  await expect(inOther).toHaveCount(0)
  await other.close()
  await page.reload()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(card).toHaveCount(0)

  // with another document next, the way on stays the main one: its flags are asked about when it is the last
  await comment(team, saved, { exact: 'on every device', kind: 'missing', body: 'For how long?' })
  await agent.change([
    { document: saved, kind: 'insert', exact: 'A customer finds the basket again on every device.', text: ' It is kept for 90 days.' },
    { document: merge, kind: 'insert', exact: 'Merging baskets of two customers.', text: ' Merging wish lists.' },
  ])
  await open(ana, team, shop, 'saved', `?chat=${agent.chatId}`)
  await accept(ana).click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes here are decided.', { timeout: 10_000 })
  await expect(nextDocument(ana)).toBeFocused()
  await expect(dock(ana).locator('[data-dock-flags]')).toHaveCount(0)
})

test('QAL-1: who goes on while the answer is on its way keeps the menu that is open and the field that they write in', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DM')
  const { saved } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(nineChanges(shop))
  await agent.close()
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'saved', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  // each answer takes a moment, in which a person does something else
  const slowly = /\/api\/v1\/orgs\/[^/]+\/(documents\/[^/]+\/suggestions|suggestions\/[^/]+)\/[a-z-]+$/
  await ana.route(slowly, async (route) => {
    await new Promise((done) => setTimeout(done, 1_500))
    await route.continue()
  })
  const acceptAll = dock(ana).locator('[data-dock-accept-all]')
  const allDecided = dock(ana).locator('[data-dock-all-decided]')

  // the menu of the page
  await acceptAll.click()
  await ana.locator('.frame-page-bar [data-page-bar-menu]').click()
  const menu = ana.locator('[data-page-bar-entries]').or(ana.getByRole('menu')).first()
  await expect(menu).toBeVisible()
  await expect(allDecided).toContainText('2 accepted', { timeout: 20_000 })
  await expect.poll(() => numbers(ana, saved)).toEqual({ text: 0, bar: 0, box: 0 })
  await expect(menu, 'the menu stays open').toBeVisible()
  await ana.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // what is written to the agent
  const question = ana.locator('[data-chat-question]').filter({ visible: true })
  const words = 'Does this count for a guest, too?'
  await undo(ana).click()
  await question.click()
  await question.pressSequentially(words, { delay: 90 })
  await expect.poll(() => numbers(ana, saved), { timeout: 20_000 }).toEqual(same(2))
  await expect(question, 'every word stays in the question').toHaveValue(words)
  await expect(question).toBeFocused()

  // and who stays there is led on: from the bar to the bar
  await acceptAll.focus()
  await ana.keyboard.press('Enter')
  await expect(allDecided).toContainText('2 accepted', { timeout: 20_000 })
  await expect.poll(() => ana.evaluate(() => document.activeElement?.closest('[data-review-dock]') !== null)).toBe(true)
})

test('LIV-5: a double click on a word of another change chooses that word, and what is typed stands in its place', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DW')
  const { merge } = shop.documents
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change([{ document: merge, kind: 'insert', exact: 'What happens when a customer signs in with items in two baskets.', text: ' On every device.' }, { document: merge, kind: 'replace', exact: 'the numbers are added', text: 'the higher number is kept' }])
  await ana.setViewportSize({ width: 1280, height: 800 })
  await open(ana, team, shop, 'merge')
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  await isSeen(ana, 'the first of two')
  const middleOf = (word: string) =>
    words(ana).evaluate((content, looked) => {
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node as Text).data.indexOf(looked)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + looked.length)
        const box = range.getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      throw new Error(`"${looked}" is not in the text`)
    }, word)
  const chosen = () => ana.evaluate(() => window.getSelection()?.toString().trim())

  // the card of the first change stands above: it goes, and the words below it move up
  const before = await middleOf('higher')
  await ana.mouse.dblclick(before.x, before.y, { delay: 60 })
  await expect(counter(ana)).toHaveText('2 of 2 changes')
  expect((await middleOf('higher')).y).toBeLessThan(before.y - 20)
  expect(await chosen()).toBe('higher')
  await ana.keyboard.type('larger')
  await expect(words(ana)).toContainText('the larger number is kept')
  await expect(counter(ana)).toHaveText('2 of 2 changes')

  // one press is enough to show a change
  const device = await middleOf('device')
  await ana.mouse.click(device.x, device.y)
  await expect(counter(ana)).toHaveText('1 of 2 changes')
  // a caret that the keys bring there shows it at once
  await select(ana, 'larger')
  await expect(counter(ana)).toHaveText('2 of 2 changes')
  await accept(ana).click()
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 10_000 })
  expect(await editorMarkdown(ana, 'requirements')).toContain('the larger number is kept')
  await agent.close()
})

test('LIV-5: 120 changes: the bar leads through them, Accept all takes them at once and Undo brings them all back', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DF')
  const { merge } = shop.documents
  await seedDocuments(team, [{ document: merge, markdown: rulesOf(120) }])
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(Array.from({ length: 120 }, (_, i) => ({ document: merge, kind: 'replace' as const, exact: rule(i + 1), text: `amount${i + 1}` })))
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'merge', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect.poll(() => numbers(ana, merge), { timeout: 30_000 }).toEqual(same(120))
  // through all of them with the key, each in sight
  await accept(ana).focus()
  const took: number[] = []
  for (let i = 2; i <= 120; i++) {
    const pressed = Date.now()
    await ana.keyboard.press('Alt+BracketRight')
    await expect(counter(ana)).toHaveText(`${i} of 120 changes`)
    took.push(Date.now() - pressed)
    if (i % 17 === 0) await isSeen(ana, `change ${i}`)
  }
  await isSeen(ana, 'the last change')
  await ana.keyboard.press('Alt+BracketRight')
  await expect(said(ana)).toHaveText('This is the last change in this document.')
  console.log(`[liv-5] a step among 120 changes: ${p95(took)} ms at the 95th percentile`)
  // in the middle, one is decided
  await accept(ana).click()
  await expect.poll(() => numbers(ana, merge)).toEqual(same(119))

  const stop = await watchNumbers(ana, merge)
  const pressed = Date.now()
  await dock(ana).locator('[data-dock-accept-all]').click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes are decided. 120 accepted', { timeout: 30_000 })
  console.log(`[liv-5] Accept all of 119 changes: ${Date.now() - pressed} ms`)
  await expect.poll(() => waitingIn(team, merge)).toEqual([])
  await undo(ana).click()
  await expect(dock(ana).locator('[data-dock-note]')).toContainText('119 changes in Basket merge wait again.', { timeout: 30_000 })
  await expect.poll(() => numbers(ana, merge), { timeout: 15_000 }).toEqual(same(119))
  expect((await stop()).different).toEqual([])
  await isSeen(ana, 'the first one that waits again')
  await agent.close()
})

test('LIV-5: Accept all and Reject all in every document: from the bar and from the box, asked once with the numbers, brought back as one', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DG')
  const { documents } = shop
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(nineChanges(shop))
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'saved', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  const waiting = async () => (await Promise.all(Object.values(documents).map((id) => waitingIn(team, id)))).map((ids) => ids.length)

  // from the bar's menu; Cancel first
  await dock(ana).locator('[data-dock-menu]').click()
  await ana.getByRole('menuitem', { name: 'Accept all: 9 suggestions in 3 documents' }).click()
  const dialog = ana.getByRole('dialog')
  await expect(dialog).toContainText('9 suggestions')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect(await waiting()).toEqual([4, 2, 3])
  await dock(ana).locator('[data-dock-menu]').click()
  await ana.getByRole('menuitem', { name: /^Accept all: / }).click()
  await dialog.getByRole('button', { name: /^Accept/ }).click()
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('All changes are decided. 9 accepted', { timeout: 20_000 })
  await expect.poll(waiting).toEqual([0, 0, 0])
  await expect(box(ana).locator('[data-changed-state="decided"]')).toHaveCount(3)
  // Undo brings all nine back, in all three
  await undo(ana).click()
  await expect.poll(waiting, { timeout: 20_000 }).toEqual([4, 2, 3])
  await expect.poll(() => numbers(ana, documents.saved)).toEqual(same(2))
  await expect(box(ana).locator('[data-changed-sum]')).toHaveText('9 changes')
  await expect(dock(ana).locator('[data-dock-note]')).toContainText('2 changes in Saved basket wait again.')

  // from the box, rejecting; its Undo has the focus's place
  await box(ana).locator('[data-changed-menu]').click()
  await ana.getByRole('menuitem', { name: 'Reject all: 9 suggestions in 3 documents' }).click()
  await dialog.getByRole('button', { name: /^Reject/ }).click()
  await expect(box(ana).locator('[data-changed-outcome]')).toBeFocused({ timeout: 20_000 })
  await expect(box(ana).locator('[data-changed-sum]')).toHaveText('All changes decided')
  await expect.poll(waiting).toEqual([0, 0, 0])
  await expectNoSeriousViolations(ana)
  await box(ana).locator('[data-changed-undo]').click()
  await expect.poll(waiting, { timeout: 20_000 }).toEqual([4, 2, 3])
  await expect(box(ana).locator('[data-changed-outcome]')).toContainText('wait again')
  await expect(box(ana).locator('[data-changed-undo]')).toHaveCount(0)

  // what is decided in the Suggestions panel is known to Undo too, and the bar does not say that somebody else did it
  await showPanel(ana)
  const panel = ana.locator('[data-suggestions-panel]')
  await panel.locator('[data-suggestion-accept]').first().click()
  await expect.poll(waiting).toEqual([4, 1, 3])
  await holds(() => dock(ana).locator('[data-dock-note]').filter({ hasText: 'accepted' }).count(), 0, 2_000, 'a note about the own decision')
  await undo(ana).click()
  await expect.poll(waiting, { timeout: 10_000 }).toEqual([4, 2, 3])
  await agent.close()
})

test('LIV-5: a change that somebody else wrote into is not taken with Accept all: the box names its document, and it is accepted alone with the words of both; who may only comment meanwhile changes nothing and reads where', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  const { team, shop, ana, ben } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DT')
  const { documents } = shop
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(nineChanges(shop))
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'saved', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  const waiting = async () => (await Promise.all(Object.values(documents).map((id) => waitingIn(team, id)))).map((ids) => ids.length)
  const outcome = box(ana).locator('[data-changed-outcome]')
  const acceptAll = async () => {
    await box(ana).locator('[data-changed-menu]').click()
    await ana.getByRole('menuitem', { name: 'Accept all: 9 suggestions in 3 documents' }).click()
    await ana.getByRole('dialog').getByRole('button', { name: /^Accept/ }).click()
  }

  // Ben writes into what the agent proposes, in Editing mode; what only the person who accepts wrote goes with the rest
  await open(ben, team, shop, 'saved')
  await chooseMode(ben, 'editing')
  await selectText(ben, 'kept for 90')
  await ben.keyboard.press('ArrowRight')
  await ben.keyboard.type(' full')
  // Ben's name stands at their caret, in the middle of the sentence
  await expect(words(ana)).toContainText(/It is kept for 90 full.*days\./)
  await expect(collabStatus(ben)).toHaveAttribute('data-collab-status', 'synced')
  await expect.poll(waiting).toEqual([4, 2, 3])

  // made a Commenter while the box still shows its menu
  team.people[ANA]!.consoleGuard.allow(/status of 403/)
  await addProjectMember(team, shop.project.id, ANA, 'commenter')
  await acceptAll()
  await expect(outcome).toContainText('No suggestion was accepted.', { timeout: 20_000 })
  for (const title of ['Basket merge › Requirements', 'Saved basket › Requirements', 'Checkout service › Design']) await expect(outcome).toContainText(`Your role cannot accept suggestions in ${title}.`)
  expect(await waiting()).toEqual([4, 2, 3])

  // an Editor again: eight are taken, and the one with Ben's words waits
  await addProjectMember(team, shop.project.id, ANA, 'editor')
  await reloadShown(ana, team, ana.locator('[data-editor-ready="true"]'))
  await openChat(ana, agent.chatId)
  await acceptAll()
  await expect(outcome).toContainText('Accepted 8 suggestions in 3 documents.', { timeout: 20_000 })
  await expect(outcome).toContainText(en('specs.agent.chat.changes.outcome.changed_one', { n: 1, title: 'Saved basket › Requirements' }))
  await expect.poll(waiting).toEqual([0, 1, 0])
  await expect.poll(() => numbers(ana, documents.saved)).toEqual(same(1))
  await expectNoSeriousViolations(ana)

  await accept(ana).click()
  await expect.poll(waiting, { timeout: 10_000 }).toEqual([0, 0, 0])
  expect(await untilStored(team, documents.saved, (markdown) => markdown.includes('90 full days'), 'the words of Ben')).toContain('It is kept for 90 full days.')
  await agent.close()
})

test('LIV-5: 320 to 1440 pixels, a zoom of 200 %, light and dark, a finger: nothing is cut, nothing lies over the change, each decision is said', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(420_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DH')
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change(nineChanges(shop))
  await agent.comment(shop.documents.merge, 'Who decides which number counts?')
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'merge', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect(counter(ana)).toHaveText('1 of 4 changes', { timeout: 30_000 })
  for (const [width, height, what] of [[1440, 900, 'wide'], [1280, 800, 'laptop'], [720, 450, '1440 at a zoom of 200 %'], [640, 400, '1280 at a zoom of 200 %'], [390, 844, 'a phone'], [320, 640, 'a small phone']] as const) {
    await ana.setViewportSize({ width, height })
    for (const colorScheme of ['light', 'dark'] as const) {
      await ana.emulateMedia({ colorScheme })
      while ((await dock(ana).locator('[data-dock-previous]').getAttribute('aria-disabled')) !== 'true') await dock(ana).locator('[data-dock-previous]').click()
      for (let i = 1; i <= 4; i++) {
        await expect(counter(ana)).toHaveText(`${i} of 4 changes`)
        await isSeen(ana, `${what}, ${colorScheme}, change ${i}`)
        if (i < 4) await dock(ana).locator('[data-dock-next]').click()
      }
      expect(await sideways(ana), `${what}: no sideways scroll`).toBeLessThanOrEqual(1)
      expect(await cut(ana), `${what}: nothing is cut`).toEqual([])
      await expectNoSeriousViolations(ana)
      if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/${width}-${colorScheme}.png` })
    }
  }

  // a finger: every button is large enough for a thumb, and a change that is pressed in the text is the one that is shown
  const phone = await browser.newContext({ storageState: await team.people[ANA]!.context.storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(ana.url()).origin })
  try {
    const page = await phone.newPage()
    await open(page, team, shop, 'merge', `?chat=${agent.chatId}`)
    await expect(counter(page)).toHaveText('1 of 4 changes', { timeout: 30_000 })
    const small = await page.locator('[data-review-dock] button, [data-change-card] button').evaluateAll((all) => all.map((b) => ({ words: b.getAttribute('aria-label') ?? b.textContent, box: b.getBoundingClientRect() })).filter(({ box: b }) => b.width < 44 || b.height < 44).map(({ words: w, box: b }) => `${w}: ${Math.round(b.width)} × ${Math.round(b.height)}`))
    expect(small).toEqual([])
    await isSeen(page, 'a finger')
    await accept(page).tap()
    await expect(counter(page)).toHaveText('1 of 3 changes', { timeout: 10_000 })
    await isSeen(page, 'a finger, the next change')
    expect(await sideways(page)).toBeLessThanOrEqual(1)
  } finally {
    await phone.close()
  }

  // each decision is said, with the change that comes next
  await ana.setViewportSize({ width: 1280, height: 800 })
  await expect(counter(ana)).toHaveText(/ of 3 changes$/, { timeout: 10_000 })
  await accept(ana).focus()
  await ana.keyboard.press('Alt+Enter')
  await expect(said(ana)).toHaveText(/^Accepted\. Change \d of 2\. Agent, for Eddie Editor: /)
  await ana.keyboard.press('Alt+Backspace')
  await expect(said(ana)).toHaveText(/^Rejected\. Change 1 of 1\. Agent, for Eddie Editor: /)
  await agent.close()
})

test('LIV-5: a requirement, a design and work items in one answer: the bar leads through the three parts of the spec, and the items are changed where they are planned', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, shop, ana } = await setUp(browser, specsTeam, scriptedModel, consoleGuard, 'DI')
  const part = (kind: 'design' | 'tasks') => shop.specs.merge.documents.find((d) => d.kind === kind)!.id
  const [requirements, design, tasks] = [shop.documents.merge, part('design'), part('tasks')]
  await seedDocuments(team, [
    { document: design, markdown: ['# Design', '', '## Overview', '', 'The merge runs when the customer signs in.', '', '| Part | What it does |', '| --- | --- |', '| Merger | Puts the items together |', ''].join('\n') },
    { document: tasks, markdown: ['# Implementation Plan', '', '- [ ] 1. Merge the baskets', '  - [ ] 1.1 Read both baskets', '  - _Requirements: 1.1_', '- [ ] 2. Show the merged basket', '  - _Requirements: 1.2_', ''].join('\n') },
  ])
  const agent = await agentAtWork(team, ANA, shop.project.id)
  await agent.change([
    { document: requirements, kind: 'replace', exact: 'the numbers are added', text: 'the higher number is kept' },
    { document: design, kind: 'insert', exact: 'Puts the items together', text: ', the higher number counts' },
    { document: tasks, kind: 'insert', exact: 'Read both baskets', text: ' in one go' },
    { document: tasks, kind: 'replace', exact: 'Show the merged basket', text: 'Show the merged basket with what was left out' },
  ])
  await ana.setViewportSize({ width: 1440, height: 900 })
  await open(ana, team, shop, 'merge', `?chat=${agent.chatId}`)
  await openChat(ana, agent.chatId)
  await expect(box(ana).locator('[data-changed-document]')).toHaveCount(3, { timeout: 20_000 })
  await expect(box(ana).locator('[data-changed-sum]')).toHaveText('4 changes')
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 30_000 })
  await accept(ana).focus()
  await ana.keyboard.press('Enter')

  // inside a table of the design
  await expect(dock(ana).locator('[data-dock-next-document]')).toBeFocused({ timeout: 10_000 })
  await ana.keyboard.press('Enter')
  await expect(ana).toHaveURL(new RegExp(`/${shop.specs.merge.slug}/design\\?chat=${agent.chatId}$`))
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 30_000 })
  await isSeen(ana, 'a change in a table')
  expect(await cut(ana)).toEqual([])
  await expect.poll(() => numbers(ana, design)).toEqual(same(1))
  await expect(accept(ana)).toBeFocused()
  await ana.keyboard.press('Enter')

  // the work items, one of them under another
  await expect(dock(ana).locator('[data-dock-next-document]')).toBeFocused({ timeout: 10_000 })
  await ana.keyboard.press('Enter')
  await expect(ana).toHaveURL(new RegExp(`/${shop.specs.merge.slug}/tasks\\?chat=${agent.chatId}$`))
  await expect(counter(ana)).toHaveText('1 of 2 changes', { timeout: 30_000 })
  await isSeen(ana, 'a change of an item under another')
  const [item, card] = [ana.locator('.spec-change-framed'), ana.locator('.spec-change-card')]
  await expect.poll(async () => Math.abs((await item.boundingBox())!.x - (await card.boundingBox())!.x), { message: 'one frame around the item and its card' }).toBeLessThan(1)
  if (process.env.LIV_PICTURES) await ana.screenshot({ path: `${process.env.LIV_PICTURES}/work-items.png` })
  expect(await cut(ana)).toEqual([])
  await expect(accept(ana)).toBeFocused()
  await ana.keyboard.press('Enter')
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 10_000 })
  await isSeen(ana, 'a change of an item')
  await expect.poll(async () => Math.abs((await item.boundingBox())!.x - (await card.boundingBox())!.x)).toBeLessThan(1)
  await ana.keyboard.press('Enter')
  await expect(dock(ana).locator('[data-dock-all-decided]')).toContainText('4 accepted', { timeout: 10_000 })
  expect(await editorMarkdown(ana, 'tasks')).toContain('- [ ] 1.1 Read both baskets in one go')
  expect(await editorMarkdown(ana, 'tasks')).toContain('- [ ] 2. Show the merged basket with what was left out')
  await expectNoSeriousViolations(ana)
  await undo(ana).click()
  await expect(counter(ana)).toHaveText('1 of 1 change', { timeout: 10_000 })
  await expect.poll(async () => (await waitingIn(team, tasks)).length).toBe(1)
  await agent.close()
})
