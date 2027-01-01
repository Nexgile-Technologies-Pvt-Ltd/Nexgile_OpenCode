/**
 * What somebody reads on a page of Studio stays where it is, also when the answers of the page come one after the other, as over a slow line (END-5, #2215). A part
 * whose answer comes late stands above what has its own, so what is below it is not seen before (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import type { Page } from '@playwright/test'
import { type Jump, noteJumps } from '@nexgile/ui/jumps'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { makeJudge } from './support/judges.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio } from './support/studio.ts'

const MARK = '[moved] '

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** Each answer comes this much later: the same for one address in each run, and another one with another `order`. */
const late = (address: string, order: number): number =>
  150 + [...address.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '#')].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 9973, order) % 900

/** What moved on a page that somebody opened, until nothing comes any more. */
async function moves(page: Page, path: string, order: number): Promise<string[]> {
  const moved: Jump[] = []
  const open = new Set<unknown>()
  let last = Date.now()
  const other = await page.context().newPage()
  try {
    await other.addInitScript(noteJumps, MARK)
    other.on('console', (message) => { if (message.text().startsWith(MARK)) moved.push(JSON.parse(message.text().slice(MARK.length)) as Jump) })
    await other.route((url) => url.pathname.includes('/api/'), async (route) => {
      open.add(route)
      await new Promise((done) => setTimeout(done, late(new URL(route.request().url()).pathname, order)))
      // the page is closed while the last ones are on their way
      await route.continue().catch(() => undefined)
      open.delete(route)
      last = Date.now()
    })
    await other.goto(path)
    await expect(other.locator('main h1').first()).toBeVisible()
    await expect(other.locator('main [data-answer-waits]')).toHaveCount(0)
    await expect.poll(() => open.size === 0 && Date.now() - last > 700, { message: `what ${path} still waits for`, timeout: 30_000 }).toBe(true)
  } finally {
    await other.close()
  }
  return moved.map(({ what, from, to, came }) => `${path}: ${what} from ${from} to ${to ?? 'outside'}, after ${came}`)
}

test('the button that somebody is about to press stays in its place while the answers of the page come one after the other', async ({ page, org, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium measures what moves')
  test.slow()
  const { judge } = await makeJudge(page.request, org)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const studio = `/o/${org.slug}/studio`
  const inProject = projectPath(org, project)
  const found: string[] = []
  for (const path of [`${studio}/access`, `${studio}/store/ready/help-answers`, `${studio}/runtimes`, `${inProject}/git`, `${inProject}/members`, `${inProject}/try`, `${inProject}/tests`, `${inProject}/tests?page=judges&judge=${judge.id}`])
    for (const order of [7, 8]) await test.step(`${path}, order ${order}`, async () => found.push(...(await moves(page, path, order))))
  expect(found).toEqual([])
})
