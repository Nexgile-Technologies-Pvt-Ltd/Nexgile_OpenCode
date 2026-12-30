/**
 * A card of the agent waits for its person while the project goes on (#1865): what it is about gets another name, changes, leaves the
 * spec or is worded anew before somebody presses the button. The button then changes nothing and says why beside itself, or makes the
 * thing and names the requirement that says something else by now. The tools that make the cards are tested with the platform's tests.
 */
import { createHash, randomUUID } from 'node:crypto'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { systemSql } from './support/shared-chats.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const WITHIN = 'WHEN a customer sends an article back within 30 days THEN the system SHALL pay the money back'
const CARD = 'WHEN the money is paid back THEN the system SHALL use the card that paid'
const requirements = (criteria: string[]) => ['# Requirements Document: Returns', '', '## Requirements', '', '### Requirement 1: Money back', '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')
const wordsKey = (text: string) => createHash('sha256').update(ruleKey(text)).digest('hex')

test('while a card waits, a colleague renames, changes or rewords what it is about: the button says so, and nothing is replaced, deleted or joined to other words unseen', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  const spec = await createSpec(team, project.id, { name: 'Returns', type: 'feature' })
  const documentId = spec.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, documentId, requirements([WITHIN, CARD]))
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  const make = (title: string) => client.call('specs.workItems.create', { params: at, body: { title } })
  const [refund, label] = [await make('Refund'), await make('Print a label')]
  const change = async (key: string, body: Record<string, unknown>) => client.call('specs.workItems.update', { params: { orgId: team.orgId, key }, body: { version: (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key } })).version, ...body } })
  const titles = async () => (await client.call('specs.workItems.list', { params: at, query: { limit: 50 } })).items.map((i) => i.title).sort()

  const target = (item: { id: string; key: string; title: string }) => ({ type: 'work_item', id: item.id, label: `${item.key} ${item.title}` })
  const criteriaKeys = { '1.1': wordsKey(WITHIN), '1.2': wordsKey(CARD) }
  const steps = [{ action: 'Send an article back', expected: 'The money is on the card' }]
  const proposals = [
    { id: 'p1', kind: 'rename', summary: 'Say what is paid back', target: target(refund), title: 'Pay the money back', applied: null },
    { id: 'p2', kind: 'delete', summary: 'Nobody prints labels', target: target(label), version: label.version, applied: null },
    { id: 'p3', kind: 'work_items', summary: 'One item for each criterion', specId: spec.id, items: [{ title: 'Count the 30 days', criteria: ['1.1'] }, { title: 'Pay to the card', criteria: ['1.2'] }], criteriaKeys, applied: null },
    { id: 'p4', kind: 'test_cases', summary: 'Both criteria', specId: spec.id, specTitle: 'Returns', cases: [{ title: 'Back in time', steps, criteria: ['1.1'] }, { title: 'To the card', steps, criteria: ['1.2'] }], criteriaKeys, applied: null },
  ]
  const chatId = randomUUID()
  await systemSql([
    `insert into spec_agent_chats (id, org_id, project_id, user_id, title) values ('${chatId}', '${team.orgId}', '${project.id}', '${team.owner.userId}', 'Returns')`,
    `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, proposals, finished_at) values ('${randomUUID()}', '${team.orgId}', '${chatId}', 'agent', 'Four things.', 'done', 1, '${JSON.stringify(proposals)}'::jsonb, now())`,
  ])
  const { page } = team.owner
  team.owner.consoleGuard.allow(/\/agent-chats\/[^/]+\/messages\/[^/]+\/apply$/) // the refusals
  await page.setViewportSize({ width: 1440, height: 900 })
  const card = (id: string) => page.locator(`[data-chat-proposal="${id}"]`)
  const press = async (id: string) => {
    await card(id).locator('[data-proposal-apply]').click()
    if (id === 'p2') await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: en('specs.agent.chat.confirm.delete') }).click()
  }
  const problem = (id: string) => card(id).locator('[data-chat-problem]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/ask?chat=${chatId}`, card('p4'))

  // meanwhile, on somebody else's screen
  await change(refund.key, { title: 'Refund within 14 days' })
  await change(label.key, { description: { purpose: 'The parcel service asks for one.' } })
  await seedDocument(team, documentId, requirements([WITHIN]))

  await press('p1')
  await expect(problem('p1')).toHaveText(en('specs.agent.chat.errors.renamed', { name: 'Refund within 14 days' }))
  await press('p2')
  await expect(problem('p2')).toHaveText(en('specs.agent.chat.errors.itemChanged', { key: label.key }))
  for (const id of ['p3', 'p4']) {
    await press(id)
    await expect(problem(id)).toHaveText(en('specs.agent.chat.errors.criterionGone', { id: '1.2' }))
    await expect(card(id).locator('[data-proposal-apply]')).toBeEnabled()
  }
  expect(await titles()).toEqual(['Print a label', 'Refund within 14 days'])
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('cards-refused.png') })

  // the criterion is back, in other words: both are made, and say for which requirement somebody should look
  await seedDocument(team, documentId, requirements([WITHIN, CARD.replace('the card that paid', 'the card that paid, or a voucher')]))
  for (const id of ['p3', 'p4']) {
    await press(id)
    await expect(card(id).locator('[data-proposal-applied]')).toContainText(en('specs.agent.chat.proposal.reworded_one', { ids: '1.2' }))
    await expect(problem(id)).toHaveCount(0)
  }
  expect(await titles()).toEqual(['Count the 30 days', 'Pay to the card', 'Print a label', 'Refund within 14 days'])
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width} px`).toBeLessThanOrEqual(0)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: test.info().outputPath('cards-made.png') })
  const cases = (await client.call('specs.testCases.list', { params: at, query: { limit: 50, groupBy: 'none' } })).items
  const about = async (title: string) => (await client.call('specs.testCases.get', { params: { orgId: team.orgId, caseId: cases.find((c) => c.title === title)!.id } })).testCase.criteria.map((c) => [c.criterionId, c.changed])
  expect([await about('Back in time'), await about('To the card')]).toEqual([[['1.1', false]], [['1.2', true]]])
  const marked = cases.find((c) => c.title === 'To the card')!
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/tests/cases/${marked.number}`, page.getByText(en('specs.tests.page.criterionChanged')))
})
