/**
 * TIM-4: the line for a free workspace in the browser tests: how many workspaces an organisation may run at once, and the parts of the card and of the list
 * "Who is busy?". Rows go in with the stack's own database login (`chat-turns.ts`).
 */
import type { Page } from '@playwright/test'
import { literal, systemSql } from './chat-turns.ts'

/** The plan of this organisation allows so many workspaces at once from now on. */
export async function allowRunning(orgId: string, max: number): Promise<void> {
  await systemSql([
    `insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${literal(orgId)}, 'default', ${literal(JSON.stringify({ 'runners.running.max': max }))}::jsonb, 'web-e2e')
     on conflict (org_id) do update set overrides = org_plans.overrides || excluded.overrides`,
  ])
}

export const lineCard = (page: Page, of: 'request' | 'other' | 'work' | 'workspace' = 'request') => page.locator(`[data-line-card="${of}"]`)
export const whoDialog = (page: Page) => page.locator('[data-settings-dialog="who-is-busy"]')
/** What a screen reader was told of the place, last. */
export const saidOfLine = (page: Page) => page.locator('[data-line-live]').first()
