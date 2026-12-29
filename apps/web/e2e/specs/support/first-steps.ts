/**
 * The way of somebody who follows **Get started** (HLP-3) and lets the agent write: from step to step, what the box of the agent already
 * says, and everything that it wrote accepted at once.
 */
import type { Locator, Page } from '@playwright/test'
import type { ProjectFirstStep } from '@nexgile/platform-client'
import { expect } from './specs-fixtures.ts'

export const firstSteps = (page: Page): Locator => page.locator('aside[data-first-steps]')
export const firstStep = (page: Page, id: ProjectFirstStep): Locator => firstSteps(page).locator(`[data-first-step="${id}"]`)
const nextStep = (page: Page): Locator => firstSteps(page).locator('[aria-current="step"]')
/** The box in which a person asks the agent. */
export const agentQuestion = (page: Page): Locator => page.locator('[data-chat-question]').filter({ visible: true })
export const reviewDock = (page: Page): Locator => page.locator('[data-review-dock]')

/** Opens the steps where they are folded away. */
export async function showFirstSteps(page: Page): Promise<void> {
  if (!(await firstSteps(page).isVisible())) await page.locator('nav[data-project-menu] [data-place="getStarted"]').click()
  await expect(nextStep(page)).toBeVisible({ timeout: 30_000 })
}

/** What **Go on** of the first steps leads to, once `id` is the next one. */
export async function goOn(page: Page, id: ProjectFirstStep): Promise<void> {
  await showFirstSteps(page)
  await expect(nextStep(page)).toHaveAttribute('data-first-step', id, { timeout: 30_000 })
  await nextStep(page).locator('[data-first-step-go]').click()
}

/** Sends what stands in the agent's box, or these words. */
export async function askAgent(page: Page, words?: string): Promise<void> {
  if (words) await agentQuestion(page).fill(words)
  await page.locator('[data-chat-send]').filter({ visible: true }).click()
}

/** **Accept all** of the page that is open; nothing waits on it afterwards. */
export async function acceptAllChanges(page: Page): Promise<void> {
  await reviewDock(page).locator('[data-dock-accept-all]').click()
  await expect(page.locator('[data-change-decision="accept"]').filter({ visible: true })).toHaveCount(0, { timeout: 20_000 })
}
