/**
 * What a list says aloud when somebody looks for something in it (QAL-4, #1865): how much is left, that nothing matches, and how much there
 * is when the search is empty again. When a page opens it says nothing of it. A screen reader reads the line that the test reads.
 */
import { randomUUID } from 'node:crypto'
import { clientOf, createProject, createSpec, expect, isInDepth, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'ALOUD'

test('a search in a list says how much is left, that nothing matches, and how much there is without it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const project = await createProject(team, { name: 'Web shop', key: KEY })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const cases: string[] = []
  for (const title of ['Pay with a card', 'Pay with an invoice', 'Find a lamp']) {
    const once = () => ({ idempotencyKey: randomUUID() })
    await client.call('specs.workItems.create', { params, body: { title } }, once())
    await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title } })
    await createSpec(team, project.id, { name: title, type: 'feature' })
    const { testCase } = await client.call('specs.testCases.create', { params, body: { title, status: 'active', steps: [{ action: 'Do it', expected: 'It works' }] } }, once())
    cases.push(testCase.id)
  }
  const runs: string[] = []
  for (const name of ['Pay, before the release', 'Pay, after it', 'Lamps']) runs.push((await client.call('specs.testRuns.create', { params, body: { name, caseIds: cases } }, { idempotencyKey: randomUUID() })).run.id)

  const none = 'Nothing here has the words “zzqqx”.'
  const lists = [
    { path: '/items', left: '2 items', none, all: '3 items' },
    { path: '/features', left: '2 features found', none: (await isInDepth(team)) ? 'No feature is like that.' : 'No feature title holds “zzqqx”.', all: '3 features found' },
    { path: '/contents', left: '2 lines found', none, all: '3 lines found' },
    { path: '/tests', left: '2 test cases', none, all: '3 test cases' },
    { path: '/tests/runs', left: '2 test runs', none: 'No test run matches these filters.', all: '3 test runs' },
    { path: `/tests/runs/${runs[0]}`, left: '2 executions', none: 'No execution matches these filters.', all: '3 executions' },
  ]
  for (const { path, left, none, all } of lists) {
    await test.step(path, async () => {
      const said = page.locator('[data-found-said]')
      const field = page.locator('#main').getByRole('searchbox').first()
      await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}${path}`, field)
      await expect(said).toHaveAttribute('role', 'status')
      await expect(said, 'it says nothing when the page opens').toHaveText('')
      await field.fill('pay')
      await expect(said).toHaveText(left)
      await field.fill('zzqqx')
      await expect(page.getByRole('status').filter({ hasText: none })).toHaveCount(1)
      await field.fill('')
      await expect(said).toHaveText(all)
    })
  }
})
