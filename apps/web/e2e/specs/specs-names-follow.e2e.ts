/**
 * What a colleague renames or records elsewhere, on a page that is open and shows it only beside something else: a test case with its runs and
 * the spec that it checks, and a note whose text is read out with its name. Each of them had its old words until a reload.
 */
import { randomUUID } from 'node:crypto'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KIM = 'editor@acme.test'
const key = () => ({ idempotencyKey: randomUUID() })

test('an open test case shows the result that a colleague records, and the new names of its run and of a spec', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Checkout', key: 'CO' })
  await addProjectMember(team, project.id, KIM, 'editor')
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const params = { ...org, projectId: project.id }
  const spec = await createSpec(team, project.id, { name: 'Pay with a voucher', type: 'feature' })
  const { testCase } = await client.call('specs.testCases.create', { params, body: { title: 'Pay with one voucher', status: 'active', steps: [{ action: 'Pay', expected: 'It is paid' }] } }, key())
  const { run } = await client.call('specs.testRuns.create', { params, body: { name: 'Before the release', caseIds: [testCase.id] } }, key())

  const { page } = team.people[KIM]!
  const runs = page.locator('[data-case-run]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/tests/cases/${testCase.number}`, runs)
  await expect(runs.locator('[data-result="untested"]')).toBeVisible()
  const specs = page.locator('[data-case-spec-pick] option')
  await expect(specs.filter({ hasText: 'Pay with a voucher' })).toHaveCount(1)

  const [execution] = (await client.call('specs.testRuns.executions', { params: { ...org, runId: run.id }, query: {} })).items
  await client.call('specs.testExecutions.update', { params: { ...org, executionId: execution!.id }, body: { version: execution!.version, result: 'fail', comment: 'It was paid twice.' } })
  await expect(runs.locator('[data-result="fail"]')).toBeVisible()

  const { run: now } = await client.call('specs.testRuns.get', { params: { ...org, runId: run.id } })
  await client.call('specs.testRuns.update', { params: { ...org, runId: run.id }, body: { version: now.version, name: 'Before the winter' } })
  await expect(runs).toContainText('Before the winter')
  await client.call('specs.specs.update', { params: { ...org, specId: spec.id }, body: { title: 'Pay with two vouchers' } })
  await expect(specs.filter({ hasText: 'Pay with two vouchers' })).toHaveCount(1)
  await expect(specs.filter({ hasText: 'Pay with a voucher' })).toHaveCount(0)
})

test('the text of an open note is read out with the name that a colleague just gave it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Checkout', key: 'CO' })
  await addProjectMember(team, project.id, KIM, 'editor')
  const client = clientOf(team)
  const { file } = await client.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Prices', markdown: 'A price is in euros.' } }, key())
  const { page } = team.people[KIM]!
  const text = (title: string) => page.getByRole('textbox', { name: en('specs.editor.editorLabel', { title }), exact: true })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge/${file.id}`, text('Prices'))
  await client.call('specs.knowledge.update', { params: { orgId: team.orgId, fileId: file.id }, body: { name: 'Prices of 2027' } })
  await expect(text('Prices of 2027')).toBeVisible()
})
