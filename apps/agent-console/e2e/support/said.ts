import type { Locator, Page } from '@playwright/test'

/**
 * The places whose sentences are read out when they come (`src/ui/Voice.tsx`), as somebody sees them. What is read out is in `heard.ts`. For ten seconds a sentence stands
 * twice in the document, there and in the box of the voice, so a test looks for it in its place or in `main`, and not on the whole page.
 */
export const saidIn = (scope: Page | Locator): Locator => scope.locator('[data-said]:visible')

/** What the frame says above a page: the Runtime is away, there is a new version. */
export const saidByFrame = (page: Page): Locator => page.locator('[data-said]:not(main *):visible')
