/**
 * The open card of the agent's questions, as a person answers it. Where Specs is in full depth it shows one question after the other, each
 * with **Take it** (EAS-2, `OneQuestion.tsx`); before, all of them at once with one **Submit** (`QuestionsCard.tsx`). A test that is about
 * what comes after the answer asks here, and goes through either.
 *
 * - `answerQuestions(card, { q1: 'a' }, { q2: 'Ben' })`: the option of each question of choice, the words of each of the others.
 * - `{ q3: SKIP }`: no answer. One question at a time has a button for it; before, it was left as it was. Name every question of the card.
 * - `{ byKey: true }` as the last one: with Space and Enter instead of the mouse.
 */
import type { Locator } from '@playwright/test'
import { expect } from '../../support/fixtures.ts'
import { holds } from '../../support/waits.ts'

/** Two presses within 350 ms are one: the second is not for the question that has just come. */
const NOT_THE_SAME_PRESS_MS = 400

/** A question of the open card with its words: the one that is asked now, or its place among all of them before. */
export const questionOf = (card: Locator, q: string): Locator => card.locator(`[data-one-question="${q}"], [data-question="${q}"]`)

/** In place of an option: this question gets no answer. */
export const SKIP = 'skip'

export async function answerQuestions(card: Locator, choices: Record<string, string>, words: Record<string, string> = {}, { byKey = false } = {}): Promise<void> {
  const choose = async (option: Locator) => {
    if (!byKey) return option.check()
    await option.focus()
    await option.press('Space')
    await expect(option).toBeChecked()
  }
  const press = (button: Locator) => (byKey ? button.press('Enter') : button.click())
  await expect(card).toHaveAttribute('data-questions-state', 'open')
  const questions = [...new Set([...Object.keys(choices), ...Object.keys(words)])].sort()
  const isSkipped = (q: string) => choices[q] === SKIP
  const option = (q: string) => card.locator(`[data-question-option="${q}:${choices[q]}"] input`)
  if ((await card.locator('[data-one-question]').count()) === 0) {
    for (const q of questions.filter((one) => !isSkipped(one))) await (q in words ? card.locator(`[data-question-text="${q}"]`).fill(words[q]!) : choose(option(q)))
    return press(card.locator('[data-questions-submit]'))
  }
  for (const [at, q] of questions.entries()) {
    const one = card.locator(`[data-one-question="${q}"]`)
    await expect(one).toBeVisible()
    if (at > 0) await holds(() => one.isVisible(), true, NOT_THE_SAME_PRESS_MS, `question ${q} on the screen`)
    if (isSkipped(q)) {
      await press(one.locator('[data-course-skip]'))
      continue
    }
    await (q in words ? one.locator('[data-course-own]').fill(words[q]!) : choose(option(q)))
    await press(one.locator('[data-course-take]'))
  }
}
