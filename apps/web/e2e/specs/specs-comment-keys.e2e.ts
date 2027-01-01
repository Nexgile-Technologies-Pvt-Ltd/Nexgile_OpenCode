/**
 * WLK-6: Ctrl+Enter (Cmd+Enter on macOS) sends a comment wherever one is written: at a work item, a test case, a bug and an open point as at a
 * document. Enter begins a line, the keys without a word send nothing, and pressed twice they send one.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'

test('a comment is sent with Ctrl+Enter at a work item, a test case, a bug and an open point', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.workItems.create', { params, body: { title: 'Sort the basket' } })
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'The basket is shown', steps: [{ action: 'Open the shop', expected: 'The basket is there' }] } })
  const { bug } = await client.call('specs.testBugs.create', { params, body: { title: 'The basket is empty', description: 'It was full.' } })
  const { point } = await client.call('specs.openPoints.create', { params, body: { kind: 'oddity', title: 'The night job counts sixty days' } }, { idempotencyKey: randomUUID() })

  const { page } = team.people[EDDIE]!
  const at = specsPaths.project(team.orgSlug, 'SHOP')
  const places: ReadonlyArray<[path: string, box: (page: Page) => Locator]> = [
    [`${at}/items/SHOP-1`, (on) => on.locator('[data-item-comment-input]')],
    [`${at}/tests/cases/${testCase.number}`, (on) => on.locator('[data-case-comment-input]')],
    [`${at}/tests/bugs/${bug.number}`, (on) => on.locator('[data-bug-comment-input]')],
    [`${at}/open-points/OP-${point.number}`, (on) => on.getByLabel(en('specs.openPoints.page.comment'))],
  ]
  for (const [path, box] of places) {
    await openShown(page, team, path, box(page))
    let asked = 0
    page.on('request', (request) => void (request.method() === 'POST' && /\/comments$/.test(new URL(request.url()).pathname) && asked++))
    await box(page).fill('  ')
    await page.keyboard.press('ControlOrMeta+Enter')
    await box(page).fill('It was sorted')
    await page.keyboard.press('Enter')
    await page.keyboard.type('before the change.')
    await expect(box(page)).toHaveValue('It was sorted\nbefore the change.')
    expect(asked, path).toBe(0)
    await page.keyboard.press('ControlOrMeta+Enter')
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(box(page), path).toHaveValue('')
    await expect(page.getByText('before the change.')).toHaveCount(1)
    expect(asked, path).toBe(1)
  }
})
