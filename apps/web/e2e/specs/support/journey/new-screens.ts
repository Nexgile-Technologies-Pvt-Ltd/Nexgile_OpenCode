/**
 * The way from an idea to work items on the new screens of plan #1848, for `idea-to-code.nightly.e2e.ts`: what a person new to
 * them presses. The first steps beside the page say what comes next, **New change** takes the idea in one field, and the agent
 * writes in the chat beside the page. The bar at the bottom of the page takes everything it wrote, and approves the page.
 *
 * As on the screens of before the person writes the idea and nothing else: questions get the answers the agent recommends, or none.
 */
import type { Locator, Page } from '@playwright/test'
import type { ProjectFirstStep } from '@nexgile/platform-client'
import { en } from '../../../support/session-checks.ts'
import { expect } from '../specs-fixtures.ts'
import type { ScreenBook } from './screens.ts'

export type Phase = 'requirements' | 'design' | 'tasks'

/** The agent that asks more often than this does not get to the page. */
const MAX_CARDS = 5

export const steps = (page: Page): Locator => page.locator('aside[data-first-steps]')
const step = (page: Page, id: ProjectFirstStep): Locator => steps(page).locator(`[data-first-step="${id}"]`)
const dock = (page: Page): Locator => page.locator('[data-review-dock]')
const answer = (page: Page): Locator => page.locator('[data-chat-message="agent"]').last()

export interface NewScreensJourney {
  page: Page
  book: ScreenBook
  detour(what: string): void
  /** What the agent asked on its cards, which is where it says what the idea leaves open. */
  asked: string[]
  /** One draft, its questions included. */
  draftMs: number
}

async function openSteps(page: Page): Promise<void> {
  if (!(await steps(page).isVisible())) await page.locator('nav[data-project-menu] [data-place="getStarted"]').click()
}

/** The button of one of the first steps, and its words for the pictures. */
export async function stepButton(page: Page, id: ProjectFirstStep): Promise<{ button: Locator; words: string[] }> {
  await openSteps(page)
  const button = step(page, id).locator('[data-first-step-go]')
  await expect(button).toBeVisible({ timeout: 45_000 })
  return { button, words: [(await button.innerText()).trim(), (await button.getAttribute('aria-label'))!] }
}

/** Presses it. The steps are closed after it, as on a phone, where they lie over the page: the pictures show the page at both sizes. */
export async function goOn(page: Page, button: Locator): Promise<void> {
  await button.click()
  const close = steps(page).locator('[data-first-steps-close]')
  if (await close.isVisible()) await close.click()
  await expect(steps(page)).toHaveCount(0)
}

export async function stepDone(page: Page, id: ProjectFirstStep): Promise<void> {
  await openSteps(page)
  await expect(step(page, id)).toHaveAttribute('data-done', 'true', { timeout: 45_000 })
}

/** The idea in the one field, the page that the agent proposes, and yes. The new page is open after it, and the agent writes on. */
export async function newChange({ page, book, detour, draftMs }: NewScreensJourney, idea: string): Promise<void> {
  const field = page.locator('[data-change-form] textarea')
  await expect(field).toBeVisible({ timeout: 45_000 })
  await book.capture(page, 'new-change', 'Say what my shop should do from now on, and get help to write it down.', en('specs.newChange.go'))
  await field.fill(idea)
  await book.capture(page, 'new-change-filled', 'I wrote my idea. Have the agent write it down properly.', en('specs.newChange.go'))
  await page.locator('[data-change-go="draft"]').click()
  await expect(page.locator('[data-change-reading]')).toBeVisible({ timeout: 30_000 })
  await book.capture(page, 'new-change-reading', 'Know whether the agent is working and whether I have to wait here.', null)
  const card = page.locator('[data-change-card]')
  await expect(card.or(page.locator('[data-change-said], [data-new-change="failed"]')).first()).toBeVisible({ timeout: draftMs })
  if (!(await card.isVisible())) {
    detour(`New change did not come to a page at once: ${(await page.locator('[data-new-change]').innerText()).replace(/\s+/g, ' ').slice(0, 300)}`)
    await book.capture(page, 'new-change-no-card', 'Understand why there is no page yet, and what to do now.', null)
    throw new Error('the agent proposed no page for the idea')
  }
  const agree = card.locator('[data-piece-action="main"]')
  await book.capture(page, 'new-change-card', 'The agent says what page it would make. I agree.', (await agree.innerText()).trim(), agree)
  await agree.click()
  await expect(page.locator('[data-spec-page]')).toBeVisible({ timeout: 45_000 })
}

/** What stands in the agent's box when a step has led to a page, sent as it is. */
export async function sendRequest({ page, book }: NewScreensJourney, phase: Phase): Promise<void> {
  const box = page.locator('[data-chat-question]').filter({ visible: true })
  await expect(box).toHaveValue(/\S/, { timeout: 60_000 })
  const send = page.locator('[data-chat-send]').filter({ visible: true })
  await expect(send).toBeEnabled({ timeout: 30_000 })
  await book.capture(page, `${phase}-ask`, 'The words are there already. Have the agent do it.', (await send.innerText()).trim(), send)
  await send.click()
}

/**
 * Waits until the agent has written the page: each of its cards gets the answers that it recommends, or is skipped where it
 * recommends none. Everything that it wrote waits in the bar at the bottom after it.
 */
export async function drafted({ page, book, detour, asked, draftMs }: NewScreensJourney, phase: Phase): Promise<void> {
  const until = Date.now() + draftMs
  await expect(answer(page)).toBeVisible({ timeout: 120_000 })
  await book.capture(page, `${phase}-drafting`, 'Know whether the agent is working and whether I have to wait here.', null)
  for (let cards = 0; ; cards++) {
    await expect(answer(page)).toHaveAttribute('data-answer-status', /^(done|failed|canceled)$/, { timeout: Math.max(5_000, until - Date.now()) })
    const status = await answer(page).getAttribute('data-answer-status')
    const said = (await answer(page).innerText()).replace(/\s+/g, ' ')
    if (status !== 'done') {
      await book.capture(page, `${phase}-draft-failed`, 'Understand why the draft failed and try again.', null)
      throw new Error(`the draft of ${phase} ${status}: ${said.slice(0, 300)}`)
    }
    const card = page.locator('[data-chat-questions][data-questions-state="open"]').last()
    if (!(await card.isVisible())) break
    if (cards === MAX_CARDS) throw new Error(`the agent asked more than ${MAX_CARDS} times before it wrote ${phase}`)
    const words = (await card.innerText()).trim()
    asked.push(words)
    console.log(`[journey] ${phase}: the agent asks: ${words.replace(/\s+/g, ' ').slice(0, 400)}`)
    if (cards === 0) await book.capture(page, `${phase}-questions`, 'The agent asks me something. I have no opinion of my own: let it go on with what it thinks is best.', [en('specs.agent.chat.questions.submit'), en('specs.agent.chat.questions.skip'), en('specs.agent.chat.questions.recommended')], card)
    for (const recommended of await card.locator('[data-question-option]').filter({ has: page.locator('[data-question-recommended]') }).all()) await recommended.locator('input').check()
    const submit = card.locator('[data-questions-submit]')
    const press = (await submit.isEnabled()) ? submit : card.locator('[data-questions-skip]')
    const before = await page.locator('[data-chat-message="agent"]').count()
    await press.click()
    await expect.poll(() => page.locator('[data-chat-message="agent"]').count(), { timeout: 60_000, message: 'the agent goes on after the answers' }).toBeGreaterThan(before)
  }
  const all = dock(page).locator('[data-dock-accept-all]')
  if (!(await all.isVisible({ timeout: 1_000 }).catch(() => false))) {
    const shown = await expect(all).toBeVisible({ timeout: 30_000 }).then(() => true, () => false)
    if (!shown) {
      const said = (await answer(page).innerText()).replace(/\s+/g, ' ').slice(0, 400)
      detour(`the agent ended without a word on the page for ${phase}: ${said}`)
      await book.capture(page, `${phase}-nothing-written`, 'The agent stopped, and my page is empty. Get it to write.', null)
      throw new Error(`the agent wrote nothing for ${phase}: ${said}`)
    }
  }
  await book.capture(page, `${phase}-drafted`, 'The agent is done. Take everything it wrote into my document.', en('specs.suggestions.dock.acceptAll'), all)
}

/** Takes everything that waits on the page. */
export async function acceptAll({ page }: NewScreensJourney): Promise<void> {
  await dock(page).locator('[data-dock-accept-all]').click()
  await expect(dock(page).locator('[data-dock-all-decided]')).toBeVisible({ timeout: 60_000 })
}

/** The page approved from the bar on which its last change was accepted. */
export async function approve({ page, book }: NewScreensJourney, phase: Phase): Promise<void> {
  const button = dock(page).locator('[data-dock-approve]')
  await expect(button).toBeVisible({ timeout: 30_000 })
  await book.capture(page, `${phase}-accepted`, `I am happy with ${en(`specs.approvals.document.${phase}`)}. Say so, so the work can go on.`, (await button.innerText()).trim(), button)
  await button.click()
  const dialog = page.locator('dialog[open]')
  const confirm = dialog.locator('[data-approve-confirm]')
  await expect(confirm).toBeEnabled({ timeout: 30_000 })
  if (phase === 'requirements') await book.capture(page, `${phase}-approve`, 'Confirm that I approve it.', (await confirm.innerText()).trim())
  await confirm.click()
  await expect(dialog).toHaveCount(0, { timeout: 60_000 })
}
