import type { Locator, Page } from '@playwright/test'

/** A row of the Steering list: the file, whose it is, and how it is included, as the row shows them. */
export const steeringRow = (window: Page, name: string, inclusion: string, scope: 'workspace' | 'global' | 'team' = 'workspace'): Locator =>
  window.locator(`[data-steering-scope="${scope}"][data-steering-name="${name}"]`).getByRole('button').filter({ hasText: name }).filter({ hasText: inclusion })
