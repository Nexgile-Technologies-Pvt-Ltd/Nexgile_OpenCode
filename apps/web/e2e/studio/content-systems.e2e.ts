/**
 * Systems for contents in Studio (APP-3, #2148) on the local stack: Contentful, Algolia, n8n, arXiv and Hacker News are taken into a project
 * as every other system of the catalogue, also the two that know no accounts, and what comes in leaves only what a person has to decide.
 */
import type { Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { stack } from '../support/stack.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeServices, openServices } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await openServices(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})

const openReady = async (page: Page): Promise<void> => {
  await page.locator('[data-parts-open]').click()
  await page.locator('[data-ready-open]').click()
  await expect(page.locator('[data-ready-find]')).toBeFocused()
}
/** What somebody looks for in their own words, the action that it is, the words of the file, and those that stand in the dialog. */
const FIVE = [
  ['new papers', 'arxiv', 'newest-papers', 'read', ['connection: arxiv', 'action: newest-papers']],
  ['hacker news', 'hacker-news', 'find-stories', 'read', ['connection: hacker-news', 'action: find-stories']],
  ['change an entry', 'contentful', 'change-entry', 'action', ['connection: contentful', 'action: change-entry']],
  ['algolia', 'algolia', 'change-records', 'action', ['connection: algolia', 'action: change-records']],
  ['start a workflow', 'n8n', 'start-workflow', 'action', ['connection: n8n', 'action: start-workflow']],
] as const

test('each of the five is found, taken in with its connection, and leaves only what a person has to decide', async ({ page, org }) => {
  test.setTimeout(180_000)
  const project = await makeProject(page.request, org, 'What is new about agents', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  for (const [words, app, action, kind, says] of FIVE) {
    await openReady(page)
    await page.keyboard.type(words)
    const row = page.locator(`button[data-ready="${app}/action/${action}"]`)
    if (!(await row.waitFor({ timeout: 3_000 }).then(() => true, () => false))) {
      await page.locator('[data-ready-find]').fill('')
      await page.locator(`button[data-ready="${app}"]`).click()
    }
    await row.click()
    await expect(page.locator('[data-ready-connection-name]')).toHaveValue(app)
    // nobody is asked who signs in where nobody can
    if (app === 'arxiv' || app === 'hacker-news') await expect(page.locator('[data-ready-access]')).toHaveCount(0)
    await expect(page.getByRole('dialog').getByText('was tried with a made-up service so far')).toHaveCount(app === 'arxiv' || app === 'hacker-news' ? 0 : 1)
    await page.locator('[data-ready-title]').fill(`Of ${app}`)
    await page.locator('[data-ready-add]').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator(`[data-thing="${kind}s/of-${app}"]`)).toBeVisible()
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
    const { files } = await filesOf(page, org, project)
    const made = files.get(`ontology/${kind}s/of-${app}.yaml`)!
    for (const line of [...says, 'version: "1"', ...(kind === 'action' ? ['state: draft'] : [])]) expect(made).toContain(line)
    expect(files.get('connections.yaml')).toContain(`app: ${app}`)
  }
  // what is left is for a person to decide, for each of the three that change something: no name, version, field or right of the five is wrong
  await page.goto(`${projectPath(org, project)}/code?file=connections.yaml`)
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-check-state', 'ready')
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-code-findings', '15 0')
  await page.locator('[data-toggle-findings]').click()
  const said = await page.locator('[data-findings-list] [data-finding]').allInnerTexts()
  for (const app of ['algolia', 'contentful', 'n8n']) expect(said.filter((one) => one.includes(`actions/of-${app}.yaml`)).map((one) => /"(approval|limit|check|key|object)"/.exec(one)?.[1]).sort(), app).toEqual(['approval', 'check', 'key', 'limit', 'object'])
})

test('who only looks is not offered them, and somebody of another organisation does not learn that the project is there', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'What is new about agents', example('refund'))
  await addMember(org, 'viewer@acme.test', 'viewer')
  const files = `/api/v1/orgs/${org.id}/studio/projects/${project.id}/versions/1/package`
  for (const [email, reads] of [['viewer@acme.test', 200], ['owner@globex.test', 404]] as const) {
    const context = await browser.newContext()
    const other = await context.newPage()
    await signInAs(other, email, '/unsubscribe')
    expect([email, (await other.request.get(`${stack.web}${files}`)).status()]).toEqual([email, reads])
    await other.goto(`${stack.web}${projectPath(org, project, { workflow: 'refund' })}`)
    await expect(other.locator('h1, [role="alert"]').first()).toBeVisible()
    await expect(other.locator('[data-parts-open], [data-ready-open]')).toHaveCount(0)
    await context.close()
  }
})

test('on a phone the system that needs no account says so, and nothing goes over the side', async ({ page, org }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const project = await makeProject(page.request, org, 'What is new about agents', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await openReady(page)
  await page.locator('button[data-ready="arxiv"]').click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'arXiv' })).toBeFocused()
  await expectNoSidewaysScroll(page, 'arXiv')
  await page.locator('button[data-ready="arxiv/action/read-paper"]').click()
  await expect(page.locator('[data-ready-title]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'taking in')
})
