import { expect, type Locator, type Page } from '@playwright/test'

/**
 * The toasts of the page, without those that name another organisation (`alerts.ts` names it only where it is not the one in front). The test
 * people are members of every worker's organisation, so what happens in the test of another worker tells them here too.
 */
export const toastsHere = (page: Page): Locator => page.locator('[data-sonner-toast]').filter({ hasNotText: /E2E \d+ [\da-f]{8}/ })

/** Presses a button of `toast` as a person does when newer ones lie in front of it: the pointer on the pile opens it. */
export async function pressIn(toast: Locator, name: string): Promise<void> {
  await expect(toast).toBeVisible()
  await toast.page().locator('[data-sonner-toast][data-front="true"]').hover()
  await toast.getByRole('button', { name }).click()
}
