/**
 * The pages of a run with NEXGILE_E2E_LATE_ANSWERS (../late-answers.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { lateAnswers, withLateAnswers } from '../late-answers'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[late-answers.browser.test] skipped: Chromium is not installed (${browser})`)

interface Asked {
  path: string
  method?: string
  accept?: string
  /** After so many milliseconds the page does not want the answer any more. */
  givesUp?: number
}

/** How many milliseconds the page waited for each answer, and what it got. */
const waited = async (ms: number, questions: readonly Asked[]): Promise<Array<{ took: number; got: string }>> => {
  const context = await withLateAnswers(browser as Browser, ms).newContext()
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: request => new Response(new URL(request.url).pathname, { headers: { 'content-type': 'text/html' } }) })
  try {
    const page = await context.newPage()
    await page.goto(`http://127.0.0.1:${server.port}/`)
    return await page.evaluate(
      all =>
        Promise.all(
          all.map(async ({ path, method, accept, givesUp }) => {
            const from = performance.now()
            const got = await fetch(path, { method, headers: accept ? { accept } : {}, signal: givesUp ? AbortSignal.timeout(givesUp) : undefined })
              .then(answer => answer.text())
              .catch((error: Error) => error.name)
            return { took: performance.now() - from, got }
          })
        ),
      questions
    )
  } finally {
    await context.close()
    await server.stop(true)
  }
}

test('a number of milliseconds, or none', () => {
  expect([undefined, '', '0', '900'].map(value => lateAnswers(value))).toEqual([0, 0, 0, 900])
  for (const wrong of ['yes', '-1', '1.5', '60000']) expect(() => lateAnswers(wrong)).toThrow('NEXGILE_E2E_LATE_ANSWERS')
})

describe.skipIf(typeof browser === 'string')('the answers of a page', () => {
  afterAll(async () => {
    if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
  }, 30_000)

  const questions = Array.from({ length: 8 }, (_, at) => ({ path: `/api/v1/things/${at}` }))

  test('come at once without the switch. With it each comes at another time, and at the same one in the next run', async () => {
    for (const { took } of await waited(0, questions)) expect(took).toBeLessThan(700)
    const [first, second] = [await waited(2_000, questions), await waited(2_000, questions)]
    expect(first.map(({ got }) => got)).toEqual(questions.map(({ path }) => path))
    const order = (all: typeof first) => all.map(({ took }, at) => ({ took, at })).sort((a, b) => a.took - b.took).map(({ at }) => at)
    expect(order(first)).toEqual(order(second))
    expect(order(first)).not.toEqual(questions.map((_, at) => at))
    expect(Math.max(...first.map(({ took }) => took)) - Math.min(...first.map(({ took }) => took))).toBeGreaterThan(300)
  }, 60_000)

  test('what changes something, a stream and a file of the page come as ever, and whoever gives up waits no longer', async () => {
    const late = (await waited(5_000, questions)).reduce((most, one, at) => (one.took > most.took ? { took: one.took, at } : most), { took: 0, at: 0 })
    expect(late.took).toBeGreaterThan(2_000)
    const { path } = questions[late.at]!
    const answers = await waited(5_000, [{ path, method: 'POST' }, { path, accept: 'text/event-stream' }, { path: '/assets/page.js' }, { path, givesUp: 100 }])
    expect(answers.map(({ got }) => got)).toEqual([path, path, '/assets/page.js', 'TimeoutError'])
    for (const { took } of answers) expect(took).toBeLessThan(1_500)
  }, 60_000)
})
