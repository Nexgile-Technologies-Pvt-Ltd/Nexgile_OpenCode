/**
 * Whoever listens to a page goes through it by its headings, and through a table by the heads of its rows. So each page of Studio has one heading of
 * the first level, comes down to the next level and not to the one after it, and says with each number which row it belongs to.
 */
import type { Page, Request } from '@playwright/test'
import { PROJECT_VIEWS } from '../../src/studio/paths.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { makeJudge } from './support/judges.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio } from './support/studio.ts'
import { approvers, ROWS } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/**
 * Goes to a page and waits until nothing is on its way any more: a page shows its heading long before what it has asked for. Returns what the page
 * asked the platform for more than once meanwhile: each of them is work of the server for nothing. Who the person is and what waits for them is
 * asked again with reason: other tests make organisations and notices for the same person meanwhile.
 */
function goer(page: Page): (path: string) => Promise<string[]> {
  const open = new Set<Request>()
  const asked: string[] = []
  let last = Date.now()
  const note = (change: () => void) => { change(); last = Date.now() }
  const over = (request: Request) => note(() => open.delete(request))
  page.on('request', (request) => request.resourceType() !== 'eventsource' && note(() => open.add(request))).on('requestfinished', over).on('requestfailed', over)
  page.on('request', (request) => request.method() === 'GET' && request.url().includes('/api/') && asked.push(request.url().split('/api/')[1]!))
  // an answer that stays open for what comes later
  page.on('response', (response) => /event-stream/.test(response.headers()['content-type'] ?? '') && over(response.request()))
  return async (path) => {
    // what the page before still asks for never gets an answer
    await page.goto('about:blank')
    open.clear()
    asked.length = 0
    await page.goto(path)
    await expect(page.locator('main h1').first()).toBeVisible()
    await expect.poll(() => (open.size === 0 && Date.now() - last < 300 ? ['the last answer has just come'] : [...open].map((one) => one.url())), { message: `what ${path} still waits for`, timeout: 30_000, intervals: [100] }).toEqual([])
    await expect(page.locator('main [aria-busy="true"], main .animate-pulse')).toHaveCount(0)
    return asked.filter((one, at) => asked.indexOf(one) !== at && !/^v1\/me(\/notifications\/|$)/.test(one))
  }
}

/** What somebody who listens would miss on the page. */
const unheard = (page: Page): Promise<string[]> => page.locator('main').first().evaluate((main) => {
  const isSeen = (one: Element) => one.checkVisibility() && !one.closest('[aria-hidden="true"], [inert]')
  const heads = [...main.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(isSeen)
  const level = (one: Element) => Number(one.tagName.slice(1))
  const first = heads.filter((one) => level(one) === 1).length
  /** The head of a row can stand in a row above it, over several of them. */
  const isHeadedAbove = (row: Element): boolean => {
    for (let above = row.previousElementSibling, far = 1; above; above = above.previousElementSibling, far++) if ([...above.querySelectorAll('th')].some(({ rowSpan }) => rowSpan > far)) return true
    return false
  }
  const rows = [...main.querySelectorAll('tbody tr')].filter((row) => isSeen(row) && row.querySelectorAll('td').length > 1 && !row.querySelector('th') && !isHeadedAbove(row))
  return [
    ...(first === 1 ? [] : [`${first} headings of the first level`]),
    ...heads.flatMap((one, at) => (at > 0 && level(one) > level(heads[at - 1]!) + 1 ? [`${heads[at - 1]!.tagName} and then ${one.tagName} ${one.textContent!.trim().slice(0, 60)}`] : [])),
    ...rows.slice(0, 1).map((row) => `a row without a head: ${row.textContent!.trim().slice(0, 60)}`),
  ]
})

test('each page of Studio can be gone through by its headings, and each row of a table has a head; no page asks twice for the same', async ({ page, org }) => {
  test.slow()
  const { judge } = await makeJudge(page.request, org)
  const project = await makeProject(page.request, org, 'Refunds', [...example('refund'), approvers(ROWS)])
  const studio = `/o/${org.slug}/studio`
  const pages = [
    ...['', '/start', '/store', '/store/ready/help-answers', '/store/giving', '/agents', '/agents/outside/new', '/skills', '/skills/new', '/skills/ready', '/skills/address', '/decision-tables', '/texts', '/texts/new'],
    ...['/content-rules', '/content-rules?set=eu-ai-act', '/content-rules?view=models', '/content-rules?view=sets', '/content-rules/try', '/findings', '/findings/all', '/findings/report', '/findings/messages', '/findings/audit'],
    ...['/runtimes', '/runtimes/trial', '/runtimes/hosted', '/all-runtimes', '/all-runtimes/use', '/builders', '/programs', '/ways', '/access', '/units'],
  ].map((rest) => `${studio}${rest}`)
  const ofProject = [
    ...PROJECT_VIEWS.map((view) => (view === 'picture' ? '' : `/${view}`)),
    ...['?workflow=refund&step=book', '?workflow=refund&show=list', '/versions?from=1&to=1', '/releases?page=key'],
    ...['new', 'judges', 'judges&judge=new', `judges&judge=${judge.id}`, 'proposed', 'simulate', 'scores', 'improve'].map((name) => `/tests?page=${name}`),
  ].map((rest) => `${projectPath(org, project)}${rest}`)
  const go = goer(page)
  for (const path of [...pages, ...ofProject])
    await test.step(path, async () => {
      const twice = await go(path)
      expect.soft(await unheard(page), path).toEqual([])
      expect.soft(twice, `what ${path} asked for twice`).toEqual([])
    })
})
