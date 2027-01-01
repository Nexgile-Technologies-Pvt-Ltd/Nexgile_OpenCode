import type { Locator, Page } from '@playwright/test'

/**
 * The toasts of the page, without those that name another organisation (`alerts.ts` names it only where it is not the one in front). The test
 * people are members of every worker's organisation, so what happens in the test of another worker tells them here too.
 */
export const toastsHere = (page: Page): Locator => page.locator('[data-sonner-toast]').filter({ hasNotText: / · E2E \d+ / })
