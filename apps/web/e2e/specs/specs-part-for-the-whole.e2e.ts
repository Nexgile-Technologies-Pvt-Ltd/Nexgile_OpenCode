/**
 * #2520 in the browser: a page that shows a part says how much more there is, and what is older than the list is still found.
 *
 * What the service takes first when there is more than it reads: apps/platform-api/src/specs/__tests__/part-for-the-whole.integration.ts.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { changesOf, invoicePages, suggestLimit, untilFound, valuePanel } from './support/invoice-pages.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { clientOf, createProject, createSpec, expect, openShown, openSpec, specsPaths, test } from './support/specs-fixtures.ts'

const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}
/** So many rows like the one with this id. `own`: what each has of its own, as SQL; `n` counts them. */
const copies = (table: string, id: string, count: number, own: Record<string, string>): string =>
  `insert into ${table} select (jsonb_populate_record(t, jsonb_build_object('id', gen_random_uuid(), ${Object.entries(own).map(([name, value]) => `'${name}', ${value}`).join(', ')}))).* from ${table} t cross join generate_series(1, ${count}) n where t.id = ${literal(id)}`

test('the themes of Feedback: 1,000 are listed, the others are counted, and the oldest one still has its page', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'MANY' })
  const { theme } = await clientOf(team).call('specs.themes.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Paying by invoice', description: 'Companies want a bill.' } })
  await systemSql([copies('feedback_themes', theme.id, 1_040, { number: '100 + n', title: "'Theme ' || n" })])
  const { page } = team.owner
  const path = `${specsPaths.project(team.orgSlug, 'MANY')}/feedback/themes`
  const more = page.locator('[data-themes-more]')
  await openShown(page, team, path, more)
  await expect(more).toHaveText(en('specs.feedback.themes.more_other', { number: '41' }))
  await more.scrollIntoViewIfNeeded()
  await shot(page, 'themes-more')
  // it is not on the page, and a link to it goes there all the same
  await expect(page.getByRole('link', { name: 'Paying by invoice' })).toHaveCount(0)
  await openShown(page, team, `${path}/${theme.key}`, page.getByRole('heading', { name: 'Paying by invoice' }))
  await expect(page.getByText('Companies want a bill.').first()).toBeVisible()
  await shot(page, 'theme-by-key')
})

test('values that changed: with more than 20 that wait, the panel says how many come up later', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const s = await invoicePages(team, { 'editor@acme.test': 'editor' })
  const { id } = await suggestLimit(s)
  await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: id } })
  await expect.poll(async () => (await changesOf(s))[0]?.places.length ?? 0, { timeout: 30_000 }).toBe(9)
  const [change] = await changesOf(s)
  await systemSql([
    copies('value_changes', change!.id, 24, { change_key: "'copy ' || n", was: "n || ' euros'", created_at: "t.created_at - n * interval '1 second'" }),
    `insert into value_change_places select (jsonb_populate_record(p, jsonb_build_object('id', gen_random_uuid(), 'change_id', c.id))).* from value_change_places p join value_changes c on c.org_id = p.org_id and c.project_id = p.project_id and c.id <> p.change_id where p.change_id = ${literal(change!.id)}`,
  ])
  const { page } = team.people['editor@acme.test']!
  await openShown(page, team, s.url(), page.locator('[data-editor-ready="true"]'))
  await showTab(page, 'value')
  await untilFound(page, 9)
  const more = valuePanel(page).locator('[data-value-changes-more]')
  await expect(more).toHaveText(en('specs.valueChange.othersMore_other', { number: '5' }))
  await more.scrollIntoViewIfNeeded()
  await shot(page, 'value-changes-more')
})

test('the history of approvals says where the older ones are, once it has as many as it lists', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Web shop', key: 'APPR' })
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  await systemSql([
    `insert into spec_phase_reopens (id, org_id, project_id, spec_id, phase, reopened_by, source, cause, reason, phases, created_at)
     select gen_random_uuid(), ${literal(team.orgId)}, ${literal(project.id)}, ${literal(spec.id)}, 'requirements', null, 'person', 'person', 'New limits ' || n, '{requirements}', now() - n * interval '1 hour' from generate_series(1, 199) n`,
  ])
  const { page } = team.owner
  const part = page.locator('[data-approvals-part]')
  await openSpec(page, team, 'APPR', spec.slug)
  await openPanel(page, 'approvals')
  await expect(page.getByText('New limits 1', { exact: false }).first()).toBeVisible()
  await expect(part).toHaveCount(0)
  await systemSql([
    `insert into spec_phase_reopens (id, org_id, project_id, spec_id, phase, reopened_by, source, cause, reason, phases, created_at)
     select gen_random_uuid(), ${literal(team.orgId)}, ${literal(project.id)}, ${literal(spec.id)}, 'requirements', null, 'person', 'person', 'Long ago ' || n, '{requirements}', now() - interval '90 days' from generate_series(1, 3) n`,
  ])
  await page.reload()
  await openPanel(page, 'approvals')
  await expect(part).toHaveText(en('specs.approvals.panel.newest', { number: '200' }))
  await part.scrollIntoViewIfNeeded()
  await shot(page, 'approvals-newest')
})
