/** Memories for the tests of the look through their notes (WIS-7): written into the runner's files as the chats write them. */
import type { Browser, Page } from '@playwright/test'
import { asNotes, SHOP_REPOSITORY, type MadeNote } from '../../../../packages/shared/src/memory/__tests__/tidy/corpus.ts'
import { expect } from './fixtures.ts'
import { inRunner, withGoalWorkspace, type GoalWorkspace } from './goals.ts'
import { steady } from './waits.ts'

export const TIDY_FLAG = 'cloud.memory_tidy'
const DAY = 86_400_000

export interface WrittenNote { text: string; daysAgo?: number; chat?: string }

/** `MEMORY.md` with these notes; the newest stands last. */
export const memoryOf = (notes: readonly WrittenNote[], now = Date.now()): string =>
  notes.map(({ text, daysAgo = 20, chat = 'Fix the cart' }) => `## ${new Date(now - daysAgo * DAY).toISOString()} — ${chat} [decision]\n\n${text}`).join('\n\n') + '\n'

const folderOf = (workspaceId: string, slug: string): string => inRunner(workspaceId, `find /data -type d -path '*/projects/${slug}' -not -path '*/node_modules/*' | head -1`)
export const writeMemory = (workspaceId: string, slug: string, text: string): void => void inRunner(workspaceId, `cat > '${folderOf(workspaceId, slug)}/MEMORY.md'`, text)
export const readMemory = (workspaceId: string, slug: string): string => inRunner(workspaceId, `cat '${folderOf(workspaceId, slug)}/MEMORY.md'`)
/** What the look keeps, or changes it: since when it is written down what is used, so that a note can be old today. */
export const seenSince = (workspaceId: string, slug: string, daysAgo: number): void => {
  const since = new Date(Date.now() - daysAgo * DAY).toISOString()
  const state = { version: 1, since, settings: { isWeekly: false, removesDeadLines: false, asksModel: true }, findings: [], answers: [], kept: {}, changes: [], about: {} }
  inRunner(workspaceId, `mkdir -p '${folderOf(workspaceId, slug)}/threads'; cat > '${folderOf(workspaceId, slug)}/threads/memory-tidy.json'`, JSON.stringify(state))
}

/** The repository that the made-up memory of a shop speaks of. */
const SHOP_FILES = {
  'package.json': JSON.stringify({
    name: 'shop', scripts: { 'deploy:test': 'true', test: 'vitest', 'db:fill': 'true' }, devDependencies: Object.fromEntries(SHOP_REPOSITORY.packages.map(name => [name, '1.0.0'])),
  }, null, 2),
  ...Object.fromEntries(['bun.lock', 'openapi.yaml', 'docs/start.md', 'src/cart/expire.ts', 'db/migrations/0001.sql', 'e2e/cart.spec.ts', 'test/cart.test.ts'].map(path => [path, `${path}\n`])),
}

export const withTidyWorkspace = (browser: Browser, web: string, worker: number, use: (workspace: GoalWorkspace) => Promise<void>, isOn = true): Promise<void> =>
  withGoalWorkspace(browser, web, worker, [{ ...SHOP_FILES, 'scripts/seed.sh': 'true\n', 'src/legacy/checkout.ts': 'x\n' }, { 'scripts/seed.sh': null, 'src/legacy/checkout.ts': null }], use, isOn, TIDY_FLAG)

/** The notes of a made-up memory as they are written, with their days. */
export const writtenAs = (made: readonly MadeNote[]): WrittenNote[] => asNotes(made).map(({ text }, index) => ({ text, daysAgo: made[index]!.written ?? 20 }))

/** The page of the memory of the open workstream, also after the width of the window changed. */
export async function openMemory(page: Page): Promise<void> {
  // The wide page and a phone's are two: when the width changed, the settings are just going
  if (await steady(() => page.getByTestId('project-settings-dialog').count(), 500, { what: 'the settings' }) === 0) {
    await page.getByTestId('project-name-menu').click({ timeout: 90_000 })
    await page.getByTestId('project-menu-settings').click()
  }
  await page.getByTestId('project-settings-dialog').locator('[data-settings-section="memory"]').click()
  await expect(page.getByTestId('project-settings-page-memory')).toBeVisible()
}
