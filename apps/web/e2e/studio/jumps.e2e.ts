/**
 * What somebody reads on a page of Studio stays where it is, also when the answers of the page come one after the other, as over a slow line (END-5, #2215). A part
 * whose answer comes late stands above what has its own, so what is below it is not seen before (`@nexgile/ui/from-above`). Chromium measures what moves.
 */
import { expect, test } from '../support/fixtures.ts'
import { moves } from '../support/moves.ts'
import { STAGING_DIR } from '../support/people.ts'
import { makeJudge } from './support/judges.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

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
