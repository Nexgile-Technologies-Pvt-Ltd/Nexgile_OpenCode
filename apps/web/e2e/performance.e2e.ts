/**
 * WEB-12 (#482) step 11: the web app's runtime budgets (`apps/web/quality/budgets.json`, `runtime`), in Chromium only.
 *
 * - Sign-in page, from navigation start to its Continue button on screen: `signInReadyMs` (3,000).
 * - The workspace page of a running workspace, from navigation start to a project chat box that takes text:
 *   `workspaceComposerReadyMs` (10,000, the desktop's `warmStartToComposerMs`).
 * - A chat composer, keystroke to paint at the 95th percentile: `keystrokeToPaintMs` (50).
 *
 * The first two are read in the page (`performance.now()` counts from navigation start) by a check that runs on every
 * animation frame from before the app's own scripts, so Playwright's polling adds nothing. Each is the median of three
 * loads after one that warms the development server's module cache (CI runs the stack's development server). The
 * measures are attached to the test (`performance.json`) and logged.
 */
import type { Page } from '@playwright/test'
import { allMessagesText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { keystrokeToPaintP95, runtimeBudgets } from './support/perf.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const budgets = runtimeBudgets()

/** From before the page's scripts: the time (ms since navigation start) the first element matching `ready` shows. */
async function recordReady(page: Page, ready: { selector: string; text?: string; enabled?: boolean }): Promise<void> {
  await page.addInitScript((want) => {
    const w = window as unknown as { __readyAt?: number }
    const check = () => {
      const found = [...document.querySelectorAll<HTMLElement>(want.selector)].find(el =>
        el.getClientRects().length > 0 &&
        (want.text === undefined || (el.textContent ?? '').trim() === want.text) &&
        (!want.enabled || !(el as HTMLTextAreaElement).disabled))
      if (found) {
        w.__readyAt = performance.now()
        return
      }
      requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
  }, ready)
}

/** Loads `path` and resolves with the time its ready element showed. */
async function timeToReady(page: Page, path: string): Promise<number> {
  await page.goto(path)
  const at = await page.waitForFunction(() => (window as unknown as { __readyAt?: number }).__readyAt ?? null, undefined, { timeout: 60_000 })
  return Math.round((await at.jsonValue()) as number)
}

/** One warm-up load, then the median of three. */
async function medianOfThree(page: Page, path: string): Promise<{ median: number; samples: number[] }> {
  await timeToReady(page, path)
  const samples: number[] = []
  for (let i = 0; i < 3; i++) samples.push(await timeToReady(page, path))
  return { median: [...samples].sort((a, b) => a - b)[1]!, samples }
}

test.describe('runtime budgets', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'the budgets are measured in Chromium')

  test('sign-in ready within signInReadyMs', async ({ page }, testInfo) => {
    await recordReady(page, { selector: 'button', text: en('web.signIn.continue') })
    const { median, samples } = await medianOfThree(page, '/sign-in')
    console.log(`[web-12] sign-in ready: ${median} ms (samples ${samples.join(', ')}; budget ${budgets.signInReadyMs})`)
    await testInfo.attach('performance.json', { body: JSON.stringify({ signInReadyMs: { median, samples, budget: budgets.signInReadyMs } }, null, 2), contentType: 'application/json' })
    expect(median).toBeLessThanOrEqual(budgets.signInReadyMs)
  })

  test.describe('on a running workspace', () => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

    test.afterEach(async ({ page, org }) => {
      await page.goto('about:blank')
      await deleteWorkspaces(org)
    })

    test('the composer ready within workspaceComposerReadyMs, and keystroke to paint within keystrokeToPaintMs at p95', async ({ page, org, fakeGithub, scriptedModel }, testInfo) => {
      test.setTimeout(600_000)
      const model = await scriptedModel(body => (allMessagesText(body).includes('timing') ? { content: 'OK.' } : undefined), { reply: 'OK.' })
      const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
      const address = `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`
      await recordReady(page, { selector: '[data-testid="project-chat-input"]', enabled: true })
      const composer = await medianOfThree(page, address)
      console.log(`[web-12] workspace composer ready: ${composer.median} ms (samples ${composer.samples.join(', ')}; budget ${budgets.workspaceComposerReadyMs})`)

      // A new chat's composer, typed into a key at a time
      await page.getByTestId('project-threads-button').click()
      await page.getByTestId('threads-panel-new-chat').click()
      const box = page.locator('[contenteditable="true"]').first()
      await expect(box).toBeVisible({ timeout: 30_000 })
      const p95 = await keystrokeToPaintP95(box, 'The quick brown fox jumps over the lazy dog while timing every key')
      console.log(`[web-12] keystroke to paint p95: ${p95} ms (budget ${budgets.keystrokeToPaintMs})`)

      await testInfo.attach('performance.json', {
        body: JSON.stringify({
          workspaceComposerReadyMs: { ...composer, budget: budgets.workspaceComposerReadyMs },
          keystrokeToPaintMs: { p95, budget: budgets.keystrokeToPaintMs },
        }, null, 2),
        contentType: 'application/json',
      })
      expect(composer.median).toBeLessThanOrEqual(budgets.workspaceComposerReadyMs)
      expect(p95).toBeLessThanOrEqual(budgets.keystrokeToPaintMs)
    })
  })
})
