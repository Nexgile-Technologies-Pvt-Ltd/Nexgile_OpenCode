/**
 * QAL (#1865): **Bring skills up to date** on the page Skills (docs/specs/skills.md, "Built-in skills"). A project as it was made weeks ago: some
 * copies have an older text, one of them was changed here, one was kept, one is open in somebody's editor, two skills did not exist yet, and one
 * was deleted. An Editor reads the notice, looks at the list, leaves one out and brings the rest up to date with one press, with the
 * keyboard; the history has one line for it. **Not now** puts the notice away. A Viewer sees nothing of it. Axe, a phone.
 */
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { systemSql } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent } from './support/spec-editor.ts'
import { doWithSkill, skillRow } from './support/skills-page.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const DIALOG = '[data-settings-dialog="bring-skills-up-to-date"]'

/** Built-in skills whose text Nexgile changed since the first version: a copy of an older one is possible. */
const NEWER = BUILTIN_SKILLS.filter((s) => s.version > 1 && !s.protected).slice(0, 5).map((s) => s.source)
/** Skills that this project never had, and one that is deleted in it. */
const [FIRST, SECOND, GONE] = BUILTIN_SKILLS.filter((s) => !s.protected && !NEWER.includes(s.source)).map((s) => s.source) as [string, string, string]
const nameOf = (source: string) => BUILTIN_SKILLS.find((s) => s.source === source)!.name
const inList = (sources: readonly string[]) => sources.map((s) => `'${s}'`).join(', ')

const skillsPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/skills`

/** Makes the project one of weeks ago: `NEWER` have the text of a first version, `FIRST` and `SECOND` were never there. */
async function makeItOld(projectId: string): Promise<void> {
  const older = `markdown || E'\\nThe text of weeks ago.\\n'`
  const set = `markdown = ${older}, markdown_sha256 = encode(sha256(convert_to(${older}, 'UTF8')), 'hex')`
  const copies = `select id from spec_documents where project_id = '${projectId}' and skill_source in (${inList(NEWER)})`
  await systemSql([
    `update spec_document_versions set ${set} where document_id in (${copies})`,
    `update spec_documents set ${set}, skill_source_version = 1 where id in (${copies})`,
    `delete from spec_documents where project_id = '${projectId}' and skill_source in (${inList([FIRST, SECOND])})`,
  ])
}

test('a project of weeks ago: the notice, the list, one press for all of them, one line in the history; changed, kept and deleted skills stay', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Weeks ago', key: 'WA' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await makeItOld(project.id)
  const params = { orgId: team.orgId, projectId: project.id }
  const owner = clientOf(team)
  const read = async () => new Map((await owner.call('specs.skills.list', { params })).items.map((s) => [s.source, s]))
  const [opened, left, changed, kept, plain] = NEWER as [string, string, string, string, string]
  const before = await read()
  for (const source of NEWER) expect(before.get(source)).toMatchObject({ sourceVersion: 1, changedHere: false })
  await systemSql([`update spec_documents set markdown = markdown || E'\\nA line of the team.\\n', markdown_sha256 = encode(sha256(convert_to(markdown || E'\\nA line of the team.\\n', 'UTF8')), 'hex') where id = '${before.get(changed)!.id}'`])
  await owner.call('specs.skills.keepBuiltin', { params: { ...params, documentId: before.get(kept)!.id }, body: { version: before.get(kept)!.newerVersion! } })
  await owner.call('specs.skills.delete', { params: { ...params, documentId: before.get(GONE)!.id } })

  // somebody has one of them open meanwhile
  const other = team.owner.page
  await other.goto(`${skillsPage(team, 'WA')}/${nameOf(opened)}`)
  await expect(editorContent(other)).toContainText('The text of weeks ago.')

  // a Viewer sees the list and nothing of this
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(skillsPage(team, 'WA'))
  await expect(skillRow(viewer, nameOf(plain))).toBeVisible()
  await expect(viewer.locator('[data-skills-behind]')).toHaveCount(0)
  await expect(clientOf(team, team.people[VIEWER]!).call('specs.skills.updateBuiltins', { params, body: { update: [], add: [FIRST] } })).rejects.toMatchObject({ status: 403 })

  // an Editor: three that nobody changed, two that are new
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'WA'))
  const notice = editor.locator('[data-skills-behind]')
  await expect(notice).toHaveAttribute('data-skills-behind', '3/2')
  await expect(notice).toContainText(en('specs.skills.behind.updates_other', { shown: '3' }))
  await expect(notice).toContainText(en('specs.skills.behind.fresh_other', { shown: '2' }))
  await notice.locator('[data-skills-behind-look]').focus()
  await editor.keyboard.press('Enter')
  const dialog = editor.locator(DIALOG)
  await expect(dialog.locator('input[type="checkbox"]')).toHaveCount(6)
  await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(5)
  await expect(dialog.locator(`[data-skills-tick="${GONE}"]`)).not.toBeChecked()
  await expect(dialog.locator('[data-skills-behind-changed]')).toHaveText(en('specs.skills.behind.changed_one', { shown: '1' }))
  await expectNoSeriousViolations(editor)
  // everything off is nothing to do; one stays out
  await dialog.locator('[data-skills-tick-all="off"]').first().click()
  await dialog.locator('[data-skills-tick-all="off"]').click()
  await expect(dialog.locator('[data-skills-bring]')).toBeDisabled()
  await dialog.locator('[data-skills-tick-all="on"]').first().click()
  await dialog.locator('[data-skills-tick-all="on"]').first().click()
  await dialog.locator(`[data-skills-tick="${before.get(left)!.id}"]`).uncheck()
  await expect(dialog.locator('[data-skills-bring]')).toHaveText(en('specs.skills.behind.confirm_other', { shown: '4' }))
  await dialog.locator('[data-skills-bring]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(editor.locator('[data-skills-brought]')).toHaveText(`${en('specs.skills.behind.doneUpdated_other', { shown: '2' })} ${en('specs.skills.behind.doneAdded_other', { shown: '2' })}`)
  await expect(notice).toHaveAttribute('data-skills-behind', '1/0')

  const after = await read()
  const shipped = new Map(BUILTIN_SKILLS.map((s) => [s.source, s.version]))
  for (const source of [opened, plain, FIRST, SECOND]) expect(after.get(source), source).toMatchObject({ sourceVersion: shipped.get(source), newerVersion: null, changedHere: false })
  for (const source of [left, changed, kept]) expect(after.get(source)!.sourceVersion, source).toBe(1)
  expect(after.has(GONE)).toBe(false)
  // whoever has it open sees the new text, and has nothing to do for it
  await expect(editorContent(other)).not.toContainText('The text of weeks ago.')

  // the history: one line, which leads to the page
  await editor.goto(`${specsPaths.project(team.orgSlug, 'WA')}/history`)
  await expect(editor.getByText('updated the project\'s built-in skills (2) and added new ones (2)')).toHaveCount(1)

  // the one that was changed here has its own Update in its row
  await editor.goto(skillsPage(team, 'WA'))
  await doWithSkill(skillRow(editor, nameOf(changed)), 'update')
  await expect(editor.locator('[data-settings-dialog]')).toContainText('Your changes to it are replaced')
  await editor.keyboard.press('Escape')

  // Not now: gone, and it stays away
  await notice.locator('[data-skills-behind-close]').focus()
  await editor.keyboard.press('Enter')
  await expect(notice).toHaveCount(0)
  await expect(editor.locator('#main :is(h1, h2):focus')).toHaveCount(1)
  await editor.reload()
  await expect(skillRow(editor, nameOf(left))).toBeVisible()
  await expect(notice).toHaveCount(0)
})

test('on a phone, and when it is refused: the list fits, a skill changed meanwhile stays and is said, no room says so', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Weeks ago', key: 'WP' })
  await makeItOld(project.id)
  const params = { orgId: team.orgId, projectId: project.id }
  const { page, consoleGuard } = team.owner
  consoleGuard.allow(/status of 422/)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(skillsPage(team, 'WP'))
  await expect(page.locator('[data-skills-behind]')).toHaveAttribute('data-skills-behind', '5/2')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.locator('[data-skills-behind-look]').click()
  const dialog = page.locator(DIALOG)
  await expect(dialog.locator('[data-skills-bring]')).toBeInViewport()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

  // the service refuses it once: said in the dialog, and nothing is lost
  await page.route('**/skills/builtin/update', (route) => route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'limit_reached', message: 'x', requestId: 'r', details: { limit: 'skills_per_project', max: 200 } } }) }), { times: 1 })
  await dialog.locator('[data-skills-bring]').click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(7)

  // one is deleted by somebody else while the list is open
  const gone = (await clientOf(team).call('specs.skills.list', { params })).items.find((s) => s.source === NEWER[0])!
  await clientOf(team).call('specs.skills.delete', { params: { ...params, documentId: gone.id } })
  await dialog.locator('[data-skills-bring]').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-skills-brought]')).toContainText(en('specs.skills.behind.doneLeft_one', { shown: '1' }))
  await expect(page.locator('[data-skills-behind]')).toHaveCount(0)
  // it is said where the notice stood, not under the long list, and the keyboard goes on at the heading
  await expect(page.locator('[data-skills-brought]')).toBeInViewport()
  await expect(page.locator('#main :is(h1, h2):focus')).toHaveCount(1)
})
