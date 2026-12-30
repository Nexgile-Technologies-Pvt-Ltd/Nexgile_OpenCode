import type { Locator, Page } from '@playwright/test'

/** The one thing that a page scrolls in: the part below the bar of a project's page (`specs/components/ProjectFrame.tsx`), and on any other the shell's `main`. */
export const PAGE_SCROLLER = '[data-page-scroll], main:not(:has([data-page-scroll]))'
export const pageScroller = (page: Page): Locator => page.locator(PAGE_SCROLLER)
