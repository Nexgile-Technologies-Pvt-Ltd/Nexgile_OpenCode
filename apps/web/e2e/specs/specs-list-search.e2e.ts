/**
 * QAL: the search of the lists that grow long in a big project, on the local stack (a fresh organisation per test):
 * open points, change requests, the Scope board, a team's automations and the members of a project.
 *
 * - What is typed is found among all entries, also those the page has not loaded; it stands in the address, so that Back
 *   from a row, and a reload, show the same list.
 * - Nothing in the chosen state: the page says how many are in others, and shows them.
 * - A person on a later page of the members is found, their role changes, and nobody offers to add them again.
 * - A short list has no field; 320 px and axe.
 * - The forms and filters that somebody chooses a spec or a person from give them by name, over all pages.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { systemSql } from './support/chat-turns.ts'
import { caretAtEndOf, editorSpec, openDocument, seedDocument, selectText } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const key = () => ({ idempotencyKey: randomUUID() })
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const search = (page: Page) => new URL(page.url()).search
const paramsOf = (team: SpecsTeam, projectId: string) => ({ orgId: team.orgId, projectId })

test('open points: found by words and key among all of them, kept by Back and a reload, and offered from other states', async ({ page, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(page.context().browser()!, [])
  const { page: owner } = team.owner
  const project = await createProject(team, { name: 'Refunds', key: 'PTS' })
  const [params, client] = [paramsOf(team, project.id), clientOf(team)]
  const add = async (title: string) => (await client.call('specs.openPoints.create', { params, body: { kind: 'assumption', title, assumed: 'Yes, as today' } }, key())).point
  const path = `${specsPaths.project(team.orgSlug, project.key)}/open-points`
  const list = owner.locator('[data-open-points]')
  const field = owner.locator('[data-point-search]')
  const rows = owner.locator('[data-point-row]')

  for (const i of range(3)) await add(`Does the short list hold for branch ${i}?`)
  await openShown(owner, team, path, list)
  await expect(rows).toHaveCount(3)
  await expect(field, 'three are seen at a glance').toHaveCount(0)
  // more than one page, and the two that are looked for are the oldest: behind "Show more"
  const settled = await add('Who pays the courier of a late refund?')
  await add('Is a refund to a gift card a refund?')
  for (const i of range(27)) await add(`Does the price list hold for branch ${i}?`)
  await client.call('specs.openPoints.decide', { params: { ...params, number: settled.number }, body: { outcome: 'confirmed', reason: 'The shop said so.', updatedAt: settled.updatedAt } })
  await reloadShown(owner, team, list)
  await expect(rows).toHaveCount(25)
  await expect(owner.getByText('gift card')).toHaveCount(0)

  await field.fill('CARD  refund')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Is a refund to a gift card a refund?')
  await expect(owner.locator('[data-list-found="1"]')).toHaveText('1 found')
  expect(search(owner)).toBe('?q=CARD++refund')
  await expect(field).toBeFocused()

  await rows.getByRole('link').first().click()
  await expect(owner.locator('[data-open-point]')).toBeVisible()
  await owner.goBack()
  await expect(field).toHaveValue('CARD  refund')
  await expect(rows).toHaveCount(1)
  await reloadShown(owner, team, list)
  await expect(rows).toHaveCount(1)

  // settled long ago: not "none", but where it is
  await field.fill('courier')
  const elsewhere = owner.locator('[data-points-empty="elsewhere"]')
  await expect(elsewhere).toContainText('1 in another state does.')
  await expectNoSeriousViolations(owner)
  await elsewhere.getByRole('button', { name: en('specs.search.inList.showAll') }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveAttribute('data-point-state', 'confirmed')
  expect(search(owner)).toBe('?state=all&q=courier')

  await field.fill(`#${settled.number}`)
  await expect(rows.first()).toHaveAttribute('data-point-row', settled.key)
  await field.fill('nobody wrote this')
  await expect(owner.locator('[data-points-empty="filter"]')).toBeVisible()
  await expect(owner.locator('[data-list-found="0"]')).toHaveText('0 found')
  await field.fill('')
  await expect(rows).toHaveCount(25)
  await expect(owner.locator('[data-list-found]')).toHaveText('')

  await owner.setViewportSize({ width: 320, height: 700 })
  await expect(field).toBeVisible()
  await noSideScroll(owner)
})

test('change requests: found beyond the first page, page by page, and in another state', async ({ page, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(page.context().browser()!, [])
  const { page: owner } = team.owner
  const project = await createProject(team, { name: 'Requests', key: 'CRS' })
  const [params, client] = [paramsOf(team, project.id), clientOf(team)]
  const add = (title: string, askedBy: string) => client.call('specs.changeRequests.create', { params, body: { title, askedBy, why: 'The branches ask for it.' } }, key())
  await add('Pay the courier in cash', 'Northern branch')
  for (const i of range(28)) await add(`Print label ${i + 1} twice`, i % 14 ? 'Harbour branch' : 'Northern branch')
  const rows = owner.locator('[data-change-row]')
  const field = owner.locator('[data-change-search]')
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, project.key)}/changes`, owner.locator('[data-change-requests]'))
  await expect(rows).toHaveCount(25)

  await field.fill('northern branch')
  await expect(rows).toHaveCount(3)
  await expect(rows.last()).toContainText('Pay the courier in cash')
  await field.fill('print label')
  await expect(owner.locator('[data-list-found="28"]')).toHaveText('28 found')
  await expect(rows).toHaveCount(25)
  await owner.locator('[data-changes-more]').click()
  await expect(rows).toHaveCount(28)
  await expect(rows.filter({ hasText: 'courier' })).toHaveCount(0)

  await field.fill('CR-1')
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveAttribute('data-change-row', 'CR-1')
  await reloadShown(owner, team, rows.first())
  await expect(field).toHaveValue('CR-1')

  // an address with a state none of them is in
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, project.key)}/changes?state=decided&q=courier`, owner.locator('[data-changes-empty="search"]'))
  await owner.getByRole('button', { name: en('specs.search.inList.showAll') }).click()
  await expect(rows).toHaveCount(1)
  await field.fill('nobody asked for this')
  await expect(owner.locator('[data-changes-empty="search"]')).toHaveText(en('specs.search.inList.none'))
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 700 })
  await noSideScroll(owner)
})

test('the Scope board: a requirement is found in every column, moved, and still in sight', async ({ page, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(page.context().browser()!, [])
  const { page: owner } = team.owner
  const target = await editorSpec(team, {}, 'SCO')
  const titles = range(60).map((i) => (i === 57 ? 'Pay the courier' : i === 3 ? 'Call the courier' : `Print label ${i + 1}`))
  await seedDocument(team, target.documents.requirements!, `# Requirements Document\n\n## Introduction\n\nA till.\n\n## Requirements\n\n${titles.map((title, i) => `### Requirement ${i + 1}: ${title}\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL do it.\n`).join('\n')}`)
  const path = `${specsPaths.project(team.orgSlug, target.project.key)}/scope?spec=${target.spec.id}`
  const field = owner.locator('[data-scope-search]')
  const column = (id: string) => owner.locator(`[data-scope-column="${id}"]`)
  const cards = (id: string) => column(id).locator('[data-scope-card]')
  await openShown(owner, team, path, owner.locator('[data-scope-board]'))
  await expect(cards('unsorted')).toHaveCount(50)
  await expect(owner.locator('[data-scope-card="58"]'), 'behind "Show 10 more"').toHaveCount(0)

  await field.fill('courier')
  await expect(cards('unsorted')).toHaveCount(2)
  await expect(column('unsorted')).toContainText('2 of 60')
  await expect(column('must')).toContainText(en('specs.scope.column.empty'))
  await expect(column('must')).not.toContainText(' of ')
  await expect(owner.locator('[data-list-found="2"]')).toHaveText('2 found')
  expect(new URL(owner.url()).searchParams.get('q')).toBe('courier')
  expect(new URL(owner.url()).searchParams.get('spec')).toBe(target.spec.id)

  await owner.locator('[data-scope-card="58"] [data-scope-move]').click()
  const move = owner.locator('[data-settings-dialog="scope-move"]')
  await move.locator('[data-scope-to="must"]').check()
  await move.locator('[data-scope-save="move"]').click()
  await expect(cards('must')).toHaveCount(1)
  await expect(cards('unsorted')).toHaveCount(1)
  await expect(column('must')).toContainText('1 of 1')
  await expectNoSeriousViolations(owner)

  await reloadShown(owner, team, owner.locator('[data-scope-board]'))
  await expect(field).toHaveValue('courier')
  await expect(cards('must')).toHaveCount(1)
  await field.fill('Requirement 58')
  await expect(cards('must')).toHaveCount(1)
  await expect(cards('unsorted')).toHaveCount(0)
  await expect(column('unsorted')).toContainText(en('specs.search.inList.none'))
  await field.fill('')
  await expect(cards('unsorted')).toHaveCount(50)
  await expect(column('unsorted')).not.toContainText(' of ')
  await owner.setViewportSize({ width: 320, height: 700 })
  await noSideScroll(owner)

  // on a phone one button of the line opens the field: the board begins high up until somebody looks for something
  await owner.setViewportSize({ width: 390, height: 844 })
  await reloadShown(owner, team, owner.locator('[data-scope-board]'))
  const opens = owner.getByRole('button', { name: en('specs.scope.search') })
  await expect(field).toBeHidden()
  await opens.press('Enter')
  await expect(field).toBeFocused()
  await expect(opens).toHaveCount(0)
  await owner.keyboard.type('courier')
  await expect(cards('must')).toHaveCount(1)
  await field.fill('')
  await expect(field, 'who deletes the words goes on in it').toBeFocused()
  await field.fill('courier')
  await expect.poll(() => new URL(owner.url()).searchParams.get('q')).toBe('courier')
  await reloadShown(owner, team, owner.locator('[data-scope-board]'))
  await expect(field, 'a search of the address is open').toHaveValue('courier')
  await expect(field).toBeVisible()
  await noSideScroll(owner)
  await expectNoSeriousViolations(owner)
})

test('automations of a team: found by name and by when they start, and kept by Back', async ({ page, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(page.context().browser()!, [])
  const { page: owner } = team.owner
  const project = await createProject(team, { name: 'Robots', key: 'AUT' })
  const [params, client] = [paramsOf(team, project.id), clientOf(team)]
  const add = (name: string, cron: string) => client.call('specs.automations.create', { params, body: { name, enabled: false, trigger: { type: 'schedule', cron, timezone: 'Europe/London' }, action: { type: 'agent_prompt', instructions: 'Say what is new.' } } }, key())
  for (const i of range(6)) await add(`Tell branch ${i + 1}`, '0 9 * * 1')
  const path = `${specsPaths.project(team.orgSlug, project.key)}/automations`
  const others = owner.locator('[data-automation-others]')
  const field = owner.locator('[data-automation-search]')
  const rows = others.getByRole('listitem')
  await openShown(owner, team, path, others)
  await expect(rows).toHaveCount(6)
  await expect(field).toHaveCount(0)
  await add('Count the parcels', '0 7 * * 5')
  await add('Greet the courier', '0 9 * * 1')
  await reloadShown(owner, team, others)
  await expect(rows).toHaveCount(8)

  await field.fill('parcels')
  await expect(rows).toHaveCount(1)
  await field.fill('07:00 fri')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Count the parcels')
  await expect(owner.locator('[data-list-found="1"]')).toHaveText('1 found')
  await rows.getByRole('link').first().click()
  await expect(owner.locator('[data-automation-others]')).toHaveCount(0)
  await owner.goBack()
  await expect(field).toHaveValue('07:00 fri')
  await expect(rows).toHaveCount(1)
  await field.fill('nobody made this')
  await expect(owner.locator('[data-automations-none]')).toHaveText(en('specs.search.inList.none'))
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 700 })
  await noSideScroll(owner)
})

test('members of a project: 130 of them are all there, found by name, and nobody is added twice', async ({ page, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(page.context().browser()!, [])
  const { page: owner } = team.owner
  const project = await createProject(team, { name: 'Crowd', key: 'CRO' })
  const stamp = randomUUID().slice(0, 8)
  const people = range(130).map((i) => ({ id: randomUUID(), i, name: i === 129 ? 'Zoë Zimmer' : `Clerk ${i + 1}` }))
  await systemSql([
    `insert into users (id, primary_email, email_verified, display_name) values ${people.map(({ id, i, name }) => `('${id}', 'clerk${i}-${stamp}@crowd.test', true, '${name}')`).join(',')}`,
    `insert into memberships (org_id, user_id, role) values ${people.map(({ id }) => `('${team.orgId}', '${id}', 'editor')`).join(',')}`,
    `insert into spec_project_members (org_id, project_id, user_id, role) values ${people.map(({ id }) => `('${team.orgId}', '${project.id}', '${id}', 'viewer')`).join(',')}`,
  ])
  const table = owner.locator('[data-settings-table="project-members"]')
  const rows = table.locator('tbody tr')
  await openShown(owner, team, specsPaths.settings(team.orgSlug, project.key, 'members'), table)
  await expect(rows, 'both pages, without a press').toHaveCount(131)
  await expect(table.getByRole('button', { name: en('web.settings.table.loadMore') })).toHaveCount(0)

  const field = table.getByLabel(en('specs.members.search'))
  await field.fill('zoe')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Zoë Zimmer')
  await field.fill(`clerk130-${stamp}`)
  await expect(rows).toHaveCount(0)
  await field.fill(`clerk129-${stamp}`)
  await expect(rows, 'by the address').toHaveCount(1)
  await rows.getByRole('combobox').selectOption('editor')
  await expect(owner.getByText('Zoë Zimmer', { exact: false }).first()).toBeVisible()
  await expect(rows, 'still in sight with their new role').toHaveCount(1)
  await expect(rows.getByRole('combobox')).toHaveValue('editor')

  // who stands on the second page is here already, so nobody offers to add them
  const add = owner.locator('[data-add-member]')
  await add.locator('[data-person-input]').fill('zoë')
  await expect(add.locator('[data-person-matches]')).toContainText('Zoë Zimmer')
  await holds(() => add.locator('[data-person-option]').count(), 0, 500, 'people to add')
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 700 })
  await noSideScroll(owner)
})

test('specs and people to choose from stand by name, in every form and filter, also those of the second page', async ({ page, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(page.context().browser()!, [])
  const { page: owner } = team.owner
  const project = await createProject(team, { name: 'Choices', key: 'CHO' })
  const [params, client] = [paramsOf(team, project.id), clientOf(team)]
  // the last changed comes first from the server, and people come as they were added: neither is by name
  const first = await createSpec(team, project.id, { name: 'Branch 1', type: 'feature' })
  const people = range(103).map((i) => ({ id: randomUUID(), i, name: `Clerk ${((i * 41) % 103) + 1}` }))
  const stamp = randomUUID().slice(0, 8)
  await systemSql([
    `insert into specs (id, org_id, project_id, slug, title, type, workflow, updated_at) select gen_random_uuid(), org_id, project_id, 'shop-' || n, 'Branch ' || ((n * 37) % 103) + 1, type, workflow, now() - n * interval '1 minute' from specs, generate_series(1, 102) n where id = '${first.id}'`,
    `insert into users (id, primary_email, email_verified, display_name) values ${people.map(({ id, i, name }) => `('${id}', 'choice${i}-${stamp}@crowd.test', true, '${name}')`).join(',')}`,
    `insert into memberships (org_id, user_id, role) values ${people.map(({ id }) => `('${team.orgId}', '${id}', 'editor')`).join(',')}`,
    `insert into spec_project_members (org_id, project_id, user_id, role) values ${people.map(({ id }) => `('${team.orgId}', '${project.id}', '${id}', 'editor')`).join(',')}`,
  ])
  const { testCase: made } = await client.call('specs.testCases.create', { params, body: { title: 'A refund is paid', steps: [{ action: 'Pay it', expected: 'It is paid' }] } }, key())
  await client.call('specs.openPoints.create', { params, body: { kind: 'assumption', title: 'Is the shop open?', assumed: 'Yes' } }, key())
  const [specs, clerks] = [range(103).map((i) => `Branch ${i + 1}`), range(103).map((i) => `Clerk ${i + 1}`)]
  const base = specsPaths.project(team.orgSlug, project.key)
  /** The names of a list to choose from, without what stands above them ("Every spec", "Me"). */
  const chosenFrom = async (select: Locator, names: string[], what: string) => {
    await expect(select, what).toBeAttached()
    const word = names[0]!.split(' ')[0]!
    await expect.poll(async () => (await select.locator('option').allTextContents()).filter((x) => x.startsWith(word)), { message: what }).toEqual(names)
  }

  await openShown(owner, team, `${base}/open-points`, owner.locator('[data-open-points]'))
  await chosenFrom(owner.locator('[data-point-filter-spec]'), specs, 'the specs of the open points')
  await chosenFrom(owner.locator('[data-point-filter-owner]'), clerks, 'the owners of the open points')

  await openShown(owner, team, `${base}/scope`, owner.locator('[data-scope-of]'))
  await chosenFrom(owner.locator('[data-scope-of]'), specs, 'the specs of the scope')
  expect(new URL(owner.url()).pathname, 'the first board is still that of the spec that changed last').toContain('/scope')
  await expect(owner.locator('[data-scope-of] option:checked')).toHaveText('Branch 1')

  await openShown(owner, team, `${base}/history?show=versions`, owner.locator('[data-filters-open]'))
  await chosenFrom(owner.locator('[data-history-filter="spec"]'), specs, 'the specs of the history')
  await chosenFrom(owner.locator('[data-history-filter="person"]'), clerks, 'the people of the history')

  await openShown(owner, team, `${base}/items`, owner.locator('[data-new-item-open]').first())
  await owner.locator('[data-new-item-open]').first().click()
  await chosenFrom(owner.locator('[data-new-item-feature]'), specs, 'the specs of a new work item')
  await chosenFrom(owner.locator('[data-new-item-assignee]'), clerks, 'the people of a new work item')

  await openShown(owner, team, `${base}/tests/cases/${made.number}`, owner.locator('[data-case-spec-pick]'))
  await chosenFrom(owner.locator('[data-case-spec-pick]'), specs, 'the specs of a test case')

  // a mention in the text and in a comment: eight of the many, and a word that there are more
  const document = first.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, document, '# Requirements\n\nThe shop pays a refund.\n\nSee:\n')
  for (const i of range(9)) await client.call('specs.workItems.create', { params, body: { title: `Refund step ${i + 1}` } }, key())
  await openDocument(owner, team, { project, spec: first }, 'requirements')
  await caretAtEndOf(owner, 'See:')
  await owner.keyboard.type(' @')
  const status = owner.locator('[data-mention-status]')
  await owner.locator('[data-mention-query]').fill('refund step')
  await expect(owner.locator('[data-mention-choice="work_item"]')).toHaveCount(8)
  await expect(status).toHaveText(en('specs.mentions.picker.more'))
  await owner.locator('[data-mention-query]').fill('refund step 4')
  await expect(owner.locator('[data-mention-choice="work_item"]')).toHaveCount(1)
  await expect(status).toHaveText('')
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Escape')

  await selectText(owner, 'pays a refund')
  await owner.keyboard.press('Control+Alt+KeyM')
  const comment = owner.locator('[data-new-comment]')
  await comment.locator('[data-comment-input]').pressSequentially('Is it so, @clerk')
  await expect(comment.locator('[data-mention-option]')).toHaveText(clerks.slice(0, 8))
  await expect(comment.locator('[data-mention-more]')).toHaveText(en('specs.comments.mentions.more'))
  await comment.locator('[data-comment-input]').pressSequentially(' 99')
  await expect(comment.locator('[data-mention-option]')).toHaveText(['Clerk 99'])
  await expect(comment.locator('[data-mention-more]')).toHaveCount(0)
  await expectNoSeriousViolations(owner)
})
