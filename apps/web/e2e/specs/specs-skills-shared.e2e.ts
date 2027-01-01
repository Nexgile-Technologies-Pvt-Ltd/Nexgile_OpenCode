/**
 * SSK-4's project skills shared through the organisation Skills Library, on the local stack (a fresh organisation per
 * test, SPC-16's `specsTeam`).
 *
 * - Criterion 1: an Editor publishes a skill from project A's Skills tab (it waits for review); the Owner finds it under
 *   **Skills for: The Specs agent** in the Skills Library (not under Coding agents), whose page has no installs and no
 *   For everyone, and approves it. An Editor of project B opens **Add from library** by keyboard, adds it, and B's copy
 *   shows the Library badge and its source. A coding agent skill of the library is never offered to a project.
 * - Criterion 2: A publishes version 2 and the Owner approves it. B's copy (edited by its team) says so with **Update
 *   from source**, **Merge with mine** and **Keep mine**; at 320 px nothing runs off the page. **Merge with mine** gives
 *   the agent's suggestions for the differences and a comment on the passage both changed; the notice goes. In project
 *   C, **Update from source** makes the text version 2 under C's name; in project D, **Keep mine** hides the notice.
 * - Criterion 3: a Specs agent skill is not in the desktop app's list (`skills.library.mine`) and the API refuses to
 *   install it or make it For everyone (409 `conflict`, `specs_agent_skill`).
 * - Rights: a Viewer of B sees the notice without the buttons and has no Publish or Add from library; the API answers
 *   them 403. axe on the Skills tab with the notice, and on each dialog.
 * - Corner cases: a skill whose name a coding agent skill holds, and one whose text holds a key, are refused with their
 *   sentence and nothing is published; a skill in other scripts with emoji reaches a copy unchanged; two tabs add one
 *   copy (the second says the project has it); a skill deprecated while the dialog is open says so; the library's kill
 *   switch for the organisation takes away Publish, Add from library and the notice (the API answers 403
 *   `feature_disabled`), and Keep mine still works.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { LIBRARY_BUNDLE_CONTENT_TYPE, type PlatformClient, type SkillSummary } from '@nexgile/platform-client'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { readSkillFrontMatter } from '@nexgile/spec-model/skills'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { canAdd, doWithSkill, openAdd, openSkillOf, skillDeeds, skillRow } from './support/skills-page.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { caretAtEndOf, seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const NAME = 'review-checklist'
const enc = new TextEncoder()
/**
 * A coding agent skill's name, unique to the run: a fixed one may be the name of a built-in skill every project has
 * (Release notes shipped with KB-4), which a test cannot then create in a project.
 */
const CODING = `pr-digest-${Date.now().toString(36)}`
/** A made-up AWS key, built at run time so the repository's own secret scan does not stop at it. */
const AWS_KEY = ['AKIA', 'Q4WE7RTY', 'ZXCV2BNM'].join('')

const skillsPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/skills`
const libraryPage = (team: SpecsTeam) => `${specsPaths.home(team.orgSlug)}/skills-library`

/** A skill's text: front matter, title and paragraphs. */
const skillText = (name: string, paragraphs: readonly string[]) =>
  ['---', `name: ${name}`, 'description: Use when reviewing requirements before they are approved.', 'category: requirements', '---', '', '# Review checklist', '', ...paragraphs.flatMap((p) => [p, ''])].join('\n')

const V1 = ['Check that every requirement has an acceptance criterion.', 'Check that each criterion can be tested.', 'Keep each requirement to one need.', 'Name the person who asked for it.']
// version 2 changes the second and the last paragraph (apart, so they are two suggestions)
const V2 = [V1[0]!, 'Check that each criterion can be tested by someone who did not write it.', V1[2]!, 'Name the person who asked for it, and when.']
// project B's team changes the second paragraph its own way before version 2 comes
const B_EDIT = [V1[0]!, 'Check that each criterion has a test case linked to it.', V1[2]!, V1[3]!]

async function skillsOf(client: PlatformClient, team: SpecsTeam, projectId: string): Promise<SkillSummary[]> {
  return (await client.call('specs.skills.list', { params: { orgId: team.orgId, projectId } })).items
}

async function skillNamed(team: SpecsTeam, projectId: string, name: string): Promise<SkillSummary> {
  const found = (await skillsOf(clientOf(team), team, projectId)).find((s) => s.name === name)
  if (!found) throw new Error(`no skill ${name} in the project`)
  return found
}

async function attachScreenshot(page: Page, name: string): Promise<void> {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/**
 * The team writes its next version on the skill's own page: publishing wrote a version of the text, and from then on the text is the one that the
 * editor holds, which no seed replaces. `changes`: what stood there, and what stands there after.
 */
async function writeNextVersion(context: BrowserContext, team: SpecsTeam, skill: { id: string; key: string; name: string }, changes: ReadonlyArray<readonly [was: string, now: string]>): Promise<void> {
  const writing = await context.newPage()
  await writing.goto(`${skillsPage(team, skill.key)}/${skill.name}`)
  await expect(writing.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  for (const [was, now] of changes) {
    await selectText(writing, was)
    await writing.keyboard.type(now)
  }
  await untilStored(team, skill.id, (markdown) => changes.every(([was, now]) => markdown.includes(now) && !markdown.replaceAll(now, '').includes(was)), 'the next version')
  await writing.close()
}

test('SSK-4: publish from A, approve, add in B with its source; version 2: Merge with mine as suggestions, Update from source, Keep mine; Specs agent skills never load in desktop apps; a Viewer reads only', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const editor = team.people[EDITOR]!
  const viewer = team.people[VIEWER]!
  const owner = clientOf(team)
  const asEditor = clientOf(team, editor)
  const asViewer = clientOf(team, viewer)
  const projects = Object.fromEntries(
    await Promise.all(
      (['ALP', 'BET', 'GAM', 'DEL'] as const).map(async (key) => {
        const project = await createProject(team, { name: `Project ${key}`, key })
        await addProjectMember(team, project.id, EDITOR, 'editor')
        await addProjectMember(team, project.id, VIEWER, 'viewer')
        return [key, project] as const
      }),
    ),
  )
  const a = projects.ALP!
  const b = projects.BET!

  // A's skill, written by its team
  const own = await asEditor.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: a.id }, body: { kind: 'skill', name: NAME, title: 'Review checklist', category: 'requirements', description: 'Use when reviewing requirements before they are approved.' } })
  await seedDocument(team, own.id, skillText(NAME, V1))

  // ---- criterion 1: an Editor publishes it from A's Skills tab; it waits for review ----
  await editor.page.goto(skillsPage(team, 'ALP'))
  const row = skillRow(editor.page, NAME)
  await expect(row).toBeVisible()
  await doWithSkill(row, 'publish')
  const publishDialog = editor.page.locator('[data-settings-dialog="publish-skill"]')
  await expect(publishDialog).toContainText(en('specs.skills.page.publishTitle', { title: 'Review checklist' }))
  await expectNoSeriousViolations(editor.page)
  await publishDialog.locator('[data-publish-skill-confirm]').click()
  await expect(publishDialog.locator('[data-publish-skill-done="pending"]')).toContainText(en('specs.skills.page.publishedPending', { version: 1, name: NAME }))
  const librarySkillId = (await skillNamed(team, a.id, NAME)).library?.skillId
  expect(librarySkillId).toBeTruthy()
  await expect(publishDialog.locator('[data-publish-skill-library]')).toHaveAttribute('href', `${libraryPage(team)}/${librarySkillId}`)
  await publishDialog.locator('[data-publish-skill-close]').click()
  // a second press of Publish with nothing changed is a new version, so the dialog is closed first: nothing ran twice
  expect((await owner.call('skills.library.get', { params: { orgId: team.orgId, skillId: librarySkillId! } })).versions.map((v) => [v.version, v.review])).toEqual([[1, 'pending']])

  // a coding agent skill of the library, approved: never offered to a project
  const coding = await owner.call(
    'skills.library.publish',
    { params: { orgId: team.orgId }, query: { source: 'workspace' } },
    { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes: packLibraryBundle(CODING, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${CODING}\ndescription: Sums up a pull request\n---\n# Pull request digest\n\nList what the pull request changes.\n`) }]) } },
  )
  // the Owner is the organisation's only Admin or Owner, so they may approve their own version
  await owner.call('skills.library.approve', { params: { orgId: team.orgId, skillId: coding.skill.id, version: 1 } })

  // the Owner: the Specs agent filter lists it, Coding agents does not; its page has no installs; Approve
  await page.goto(libraryPage(team))
  await expect(page.locator(`[data-library-skill="${CODING}"]`)).toBeVisible()
  await expect(page.locator(`[data-library-skill="${NAME}"]`)).toHaveCount(0)
  await page.locator('[data-library-target]').selectOption('specs_agent')
  await expect(page).toHaveURL(/[?&]for=specs/)
  await expect(page.locator('[data-library-target-note]')).toHaveText(en('specs.skillsLibrary.target.specsAgentNote'))
  const libRow = page.locator(`[data-library-skill="${NAME}"]`)
  await expect(libRow).toBeVisible()
  await expect(page.locator(`[data-library-skill="${CODING}"]`)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await libRow.locator('[data-library-skill-link]').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME)
  await expect(page.locator('[data-library-specs-agent-note]')).toHaveText(en('specs.skillsLibrary.target.specsAgentSkillNote'))
  await expect(page.locator('[data-library-installs]')).toHaveCount(0)
  await expect(page.locator('[data-library-for-everyone]')).toHaveCount(0)
  await expect(page.locator('[data-library-from]').first()).toContainText(en('specs.skillsLibrary.from.specsProject'))
  const v1 = page.locator('[data-library-version="1"]')
  await v1.locator('[data-library-approve]').click()
  await expect(v1.locator('[data-library-review-badge]')).toHaveAttribute('data-library-review-badge', 'approved')
  await expectNoSeriousViolations(page)

  // criterion 3: never installed or loaded by desktop apps and workspaces
  await expect(owner.call('skills.library.update', { params: { orgId: team.orgId, skillId: librarySkillId! }, body: { forEveryone: true } })).rejects.toMatchObject({ status: 409, code: 'conflict' })
  await expect(asEditor.call('skills.library.meInstall', { params: { orgId: team.orgId, skillId: librarySkillId! } })).rejects.toMatchObject({ status: 409, code: 'conflict' })
  expect((await asEditor.call('skills.library.mine', { params: { orgId: team.orgId } })).skills.map((s) => s.name)).not.toContain(NAME)

  // ---- an Editor of B adds it from the library, by keyboard ----
  const offers = await asEditor.call('specs.skills.libraryList', { params: { orgId: team.orgId, projectId: b.id } })
  expect(offers.items.map((o) => [o.name, o.version])).toEqual([[NAME, 1]])
  await editor.page.goto(skillsPage(team, 'BET'))
  const from = await openAdd(editor.page, 'library')
  const addDialog = editor.page.locator('[data-settings-dialog="add-library-skill"]')
  const offer = addDialog.locator(`[data-library-offer="${NAME}"]`)
  await expect(offer).toContainText(en('specs.skills.page.addLibraryVersion', { version: 1 }))
  await expect(addDialog.locator(`[data-library-offer="${CODING}"]`)).toHaveCount(0)
  await expectNoSeriousViolations(editor.page)
  await offer.locator('[data-library-offer-add]').focus()
  await editor.page.keyboard.press('Enter')
  await expect(addDialog.locator('[data-library-added]')).toHaveText(en('specs.skills.page.addLibraryAdded', { name: NAME }))
  await expect(addDialog.locator('[data-library-offers-none]')).toBeVisible()
  await editor.page.keyboard.press('Escape')
  await expect(addDialog).toHaveCount(0)
  await expect(from).toBeFocused()
  const bRow = skillRow(editor.page, NAME)
  await expect(bRow).toBeVisible()
  await expect(bRow.locator('[data-skill-newer]')).toHaveCount(0)
  const bCopy = await skillNamed(team, b.id, NAME)
  expect(bCopy).toMatchObject({ source: `library/${librarySkillId}`, sourceVersion: 1, newerVersion: null })
  expect(readSkillFrontMatter(await storedMarkdown(team, bCopy.id)).name).toBe(NAME)
  // C and D add it too (by the API), before version 2
  const cCopy = await owner.call('specs.skills.addFromLibrary', { params: { orgId: team.orgId, projectId: projects.GAM!.id }, body: { skillId: librarySkillId! } })
  const dCopy = await owner.call('specs.skills.addFromLibrary', { params: { orgId: team.orgId, projectId: projects.DEL!.id }, body: { skillId: librarySkillId! } })

  // B's team edits its copy; A's team writes version 2 and publishes it; the Owner approves it
  await seedDocument(team, bCopy.id, skillText(NAME, B_EDIT))
  await writeNextVersion(editor.context, team, { id: own.id, key: 'ALP', name: NAME }, [[V1[1]!, V2[1]!], [V1[3]!, V2[3]!]])
  const second = await asEditor.call('specs.skills.publish', { params: { orgId: team.orgId, projectId: a.id, documentId: own.id } })
  expect(second.version).toMatchObject({ version: 2, review: 'pending' })
  await owner.call('skills.library.approve', { params: { orgId: team.orgId, skillId: librarySkillId!, version: 2 } })

  // ---- criterion 2: B's copy says version 2 is there; at 320 px nothing runs off the page ----
  await editor.page.reload()
  const notice = bRow.locator('[data-skill-newer="2"]')
  await expect(notice).toBeVisible()
  expect(await skillDeeds(bRow)).toEqual(['update', 'merge', 'keep', 'publish', 'rename', 'delete'])
  await expectNoSeriousViolations(editor.page)
  await editor.page.setViewportSize({ width: 320, height: 900 })
  await bRow.scrollIntoViewIfNeeded()
  expect(await skillDeeds(bRow)).toContain('merge')
  expect(await editor.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await attachScreenshot(editor.page, 'library-copy-newer-version-320px')
  await editor.page.setViewportSize({ width: 1280, height: 900 })

  // a Viewer of B: the notice without the buttons, no Publish and no Add from library; the API refuses them
  await viewer.page.goto(skillsPage(team, 'BET'))
  const vRow = skillRow(viewer.page, NAME)
  await expect(vRow.locator('[data-skill-newer="2"]')).toBeVisible()
  expect(await skillDeeds(vRow)).toEqual([])
  expect(await canAdd(viewer.page, 'library')).toBe(false)
  const onB = { orgId: team.orgId, projectId: b.id, documentId: bCopy.id }
  await expect(asViewer.call('specs.skills.mergeLibrary', { params: onB, body: { version: 2 } })).rejects.toMatchObject({ status: 403 })
  await expect(asViewer.call('specs.skills.publish', { params: onB })).rejects.toMatchObject({ status: 403 })
  await expect(asViewer.call('specs.skills.addFromLibrary', { params: { orgId: team.orgId, projectId: b.id }, body: { skillId: librarySkillId! } })).rejects.toMatchObject({ status: 403 })

  // Merge with mine on B's edited copy: the differences as the agent's suggestions, a comment on the passage both changed
  await doWithSkill(bRow, 'merge')
  const mergeDialog = editor.page.locator('[data-settings-dialog="merge-library-skill"]')
  await expect(mergeDialog).toContainText(en('specs.skills.page.mergeTitle', { title: 'Review checklist', version: 2 }))
  await expectNoSeriousViolations(editor.page)
  await mergeDialog.locator('[data-merge-skill-confirm]').click()
  await expect(mergeDialog.locator('[data-merge-skill-done="2"]')).toContainText(en('specs.skills.page.merged', { version: 2, suggestions: 2, conflicts: 1 }))
  await expect(mergeDialog.locator('[data-merge-skill-review]')).toHaveAttribute('href', `${skillsPage(team, 'BET')}/${NAME}`)
  await mergeDialog.locator('[data-merge-skill-close]').click()
  await expect(bRow.locator('[data-skill-newer]')).toHaveCount(0)
  const suggestions = (await asEditor.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: bCopy.id }, query: { status: 'pending' } })).items
  expect(suggestions.map((s) => s.source)).toEqual(['agent', 'agent'])
  expect(suggestions.filter((s) => s.note?.includes('changed this passage while this project changed it too')).length).toBe(1)
  const threads = (await asEditor.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: bCopy.id }, query: {} })).items
  expect(threads.length).toBe(1)
  // the copy's text is the team's until someone accepts a suggestion
  expect(await storedMarkdown(team, bCopy.id)).toContain(B_EDIT[1]!)
  expect(await skillNamed(team, b.id, NAME)).toMatchObject({ sourceVersion: 2, newerVersion: null })
  // the skill page shows the agent's suggestions to review
  await openSkillOf(bRow)
  await expect(editor.page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(editor.page.locator('[data-suggestion-id]').first()).toBeVisible({ timeout: 30_000 })

  // ---- project C: Update from source makes the text version 2, with C's own name ----
  await editor.page.goto(skillsPage(team, 'GAM'))
  const cRow = skillRow(editor.page, cCopy.name)
  await expect(cRow.locator('[data-skill-newer="2"]')).toBeVisible()
  await doWithSkill(cRow, 'update')
  const updateDialog = editor.page.locator('[data-settings-dialog="update-library-skill"]')
  await expect(updateDialog).toContainText(en('specs.skills.page.updateLibraryTitle', { title: 'Review checklist', version: 2 }))
  await updateDialog.locator('[data-update-builtin-confirm]').click()
  await expect(updateDialog).toHaveCount(0)
  await expect(cRow.locator('[data-skill-newer]')).toHaveCount(0)
  await expect.poll(async () => storedMarkdown(team, cCopy.id)).toContain(V2[1]!)
  expect(readSkillFrontMatter(await storedMarkdown(team, cCopy.id)).name).toBe(cCopy.name)

  // ---- project D: Keep mine hides the notice until a higher version ----
  await editor.page.goto(skillsPage(team, 'DEL'))
  const dRow = skillRow(editor.page, dCopy.name)
  await expect(dRow.locator('[data-skill-newer="2"]')).toBeVisible()
  await doWithSkill(dRow, 'keep')
  await expect(dRow.locator('[data-skill-newer]')).toHaveCount(0)
  await editor.page.reload()
  await expect(dRow).toBeVisible()
  await expect(dRow.locator('[data-skill-newer]')).toHaveCount(0)
  expect(await skillNamed(team, projects.DEL!.id, dCopy.name)).toMatchObject({ sourceVersion: 1, newerVersion: null })
  expect(await storedMarkdown(team, dCopy.id)).toContain(V1[1]!)
})

test('SSK-4 corner cases: a coding agent\'s name and a key are refused; other scripts and emoji; two tabs add once; deprecated meanwhile; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const editor = team.people[EDITOR]!
  // the two refused publishes are answered 409 and 422, which the browser logs
  editor.consoleGuard.allow(/\/skills\/[0-9a-f-]{36}\/publish$/)
  const owner = clientOf(team)
  const asEditor = clientOf(team, editor)
  const [a, b] = await Promise.all(
    (['ONE', 'TWO'] as const).map(async (key) => {
      const project = await createProject(team, { name: `Project ${key}`, key })
      await addProjectMember(team, project.id, EDITOR, 'editor')
      return project
    }),
  )
  const create = async (projectId: string, name: string, title: string, text: string) => {
    const doc = await asEditor.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'skill', name, title, category: 'requirements', description: 'Use when reviewing requirements before they are approved.' } })
    await seedDocument(team, doc.id, text)
    return doc
  }
  const libraryNames = async () => (await owner.call('skills.library.list', { params: { orgId: team.orgId }, query: { target: 'specs_agent' } })).skills.map((s) => s.name)

  // a coding agent skill holds the name: refused with its sentence, nothing published
  await owner.call(
    'skills.library.publish',
    { params: { orgId: team.orgId }, query: { source: 'workspace' } },
    { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes: packLibraryBundle(CODING, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${CODING}\ndescription: Sums up a pull request\n---\n# Pull request digest\n\nList what the pull request changes.\n`) }]) } },
  )
  await create(a!.id, CODING, 'Pull request digest', skillText(CODING, V1))
  const withKey = 'cloud-keys'
  await create(a!.id, withKey, 'Cloud keys', skillText(withKey, [...V1, `Use the key ${AWS_KEY} for the reads.`]))
  const intl = 'intl-review'
  const intlText = skillText(intl, ['要件を確認する — vérifier chaque critère ✅', 'Ελέγξτε τα κριτήρια 🚀 and say who asked.'])
  const intlDoc = await create(a!.id, intl, 'Revue des exigences 🚀', intlText)
  await editor.page.goto(skillsPage(team, 'ONE'))
  const publishDialog = editor.page.locator('[data-settings-dialog="publish-skill"]')
  await doWithSkill(skillRow(editor.page, CODING), 'publish')
  await publishDialog.locator('[data-publish-skill-confirm]').click()
  await expect(publishDialog).toContainText(en('specs.skills.errors.publishNameTakenCoding', { name: CODING }))
  await expect(publishDialog.locator('[data-publish-skill-done]')).toHaveCount(0)
  await editor.page.keyboard.press('Escape')
  // a key in the text: refused, and the key is not in the answer
  await doWithSkill(skillRow(editor.page, withKey), 'publish')
  await publishDialog.locator('[data-publish-skill-confirm]').click()
  await expect(publishDialog).toContainText(en('specs.skills.errors.publishSecretLine', { line: 17 }))
  await expect(publishDialog).not.toContainText(AWS_KEY)
  await editor.page.keyboard.press('Escape')
  expect(await libraryNames()).toEqual([])

  // other scripts and emoji: published (a double press of Publish makes one version), approved
  await doWithSkill(skillRow(editor.page, intl), 'publish')
  await publishDialog.locator('[data-publish-skill-confirm]').dblclick()
  await expect(publishDialog.locator('[data-publish-skill-done="pending"]')).toBeVisible()
  await editor.page.keyboard.press('Escape')
  const intlSkill = (await owner.call('skills.library.list', { params: { orgId: team.orgId }, query: { target: 'specs_agent' } })).skills.find((s) => s.name === intl)!
  expect((await owner.call('skills.library.get', { params: { orgId: team.orgId, skillId: intlSkill.id } })).versions.map((v) => v.version)).toEqual([1])
  await owner.call('skills.library.approve', { params: { orgId: team.orgId, skillId: intlSkill.id, version: 1 } })
  // a second skill, to be deprecated while the dialog is open
  const oldDoc = await create(a!.id, 'old-rules', 'Old rules', skillText('old-rules', V1))
  const old = await asEditor.call('specs.skills.publish', { params: { orgId: team.orgId, projectId: a!.id, documentId: oldDoc.id } })
  await owner.call('skills.library.approve', { params: { orgId: team.orgId, skillId: old.librarySkill.id, version: 1 } })

  // two tabs of B open Add from library; the first adds, the second is told the project has it
  const second = await editor.context.newPage()
  for (const tab of [editor.page, second]) {
    await tab.goto(skillsPage(team, 'TWO'))
    await openAdd(tab, 'library')
    await expect(tab.locator(`[data-settings-dialog="add-library-skill"] [data-library-offer="${intl}"]`)).toBeVisible()
  }
  await editor.page.locator(`[data-library-offer="${intl}"] [data-library-offer-add]`).click()
  await expect(editor.page.locator('[data-library-added]')).toBeVisible()
  await second.locator(`[data-library-offer="${intl}"] [data-library-offer-add]`).click()
  await expect(second.locator('[data-settings-dialog="add-library-skill"]')).toContainText(en('specs.skills.errors.presentLibrary'))
  await expect(second.locator(`[data-library-offer="${intl}"]`)).toHaveCount(0)
  // deprecated while the dialog is open: said, and no longer offered
  await owner.call('skills.library.deprecate', { params: { orgId: team.orgId, skillId: old.librarySkill.id } })
  await second.locator('[data-library-offer="old-rules"] [data-library-offer-add]').click()
  await expect(second.locator('[data-settings-dialog="add-library-skill"]')).toContainText(en('specs.skills.errors.libraryGone'))
  await expect(second.locator('[data-library-offer="old-rules"]')).toHaveCount(0)
  await second.close()
  const copies = (await skillsOf(owner, team, b!.id)).filter((s) => s.library !== null)
  expect(copies.map((s) => s.name)).toEqual([intl])
  expect(await storedMarkdown(team, copies[0]!.id)).toBe(await storedMarkdown(team, intlDoc.id))

  // version 2, approved: B's copy says so; then the library's kill switch for this organisation
  await writeNextVersion(editor.context, team, { id: intlDoc.id, key: 'ONE', name: intl }, [['vérifier chaque critère ✅', 'vérifier chaque critère ✅✅']])
  await asEditor.call('specs.skills.publish', { params: { orgId: team.orgId, projectId: a!.id, documentId: intlDoc.id } })
  await owner.call('skills.library.approve', { params: { orgId: team.orgId, skillId: intlSkill.id, version: 2 } })
  await editor.page.reload()
  const row = skillRow(editor.page, intl)
  await expect(row.locator('[data-skill-newer="2"]')).toBeVisible()
  const params = { orgId: team.orgId, projectId: b!.id }
  await setFlag('specs.skills_library', '--deny-org', team.orgSlug)
  try {
    await expect
      .poll(async () => asEditor.call('specs.skills.libraryList', { params }).then(() => 'listed', (e: { code?: string }) => e.code), { timeout: 30_000 })
      .toBe('feature_disabled')
    await editor.page.reload()
    await expect(row).toBeVisible()
    await expect(row.locator('[data-skill-newer]')).toHaveCount(0)
    expect(await skillDeeds(row)).not.toContain('publish')
    expect(await canAdd(editor.page, 'library')).toBe(false)
    const onCopy = { ...params, documentId: copies[0]!.id }
    await expect(asEditor.call('specs.skills.publish', { params: onCopy })).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
    await expect(asEditor.call('specs.skills.mergeLibrary', { params: onCopy, body: { version: 2 } })).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
    await expect(asEditor.call('specs.skills.updateFromLibrary', { params: onCopy, body: { revision: copies[0]!.revision } })).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
    // Keep mine still works, and the copy stays as it was
    await asEditor.call('specs.skills.keepLibrary', { params: onCopy, body: { version: 2 } })
    expect(await storedMarkdown(team, copies[0]!.id)).toBe(intlText)
  } finally {
    await setFlag('specs.skills_library', '--remove-deny-org', team.orgSlug)
  }
  // back on: the kept version is not offered again
  await expect.poll(async () => asEditor.call('specs.skills.libraryList', { params }).then(() => 'listed', (e: { code?: string }) => e.code), { timeout: 30_000 }).toBe('listed')
  await editor.page.reload()
  await expect(row).toBeVisible()
  await expect(row.locator('[data-skill-newer]')).toHaveCount(0)
})

test('what somebody else writes while the question stands open is not published by the first press; the second one publishes the text of now', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const editor = team.people[EDITOR]!
  // the first press is answered 409, which the browser logs
  editor.consoleGuard.allow(/\/skills\/[0-9a-f-]{36}\/publish$/)
  const project = await createProject(team, { name: 'Read first', key: 'RDF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const skill = await clientOf(team, editor).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'skill', name: 'read-first', title: 'Read first', category: 'requirements', description: 'Use when reviewing requirements.' } })
  await seedDocument(team, skill.id, skillText('read-first', V1))
  const inLibrary = async () => (await clientOf(team).call('skills.library.list', { params: { orgId: team.orgId }, query: { target: 'specs_agent' } })).skills.map((s) => s.name)

  // the Editor has the skill open and is asked; meanwhile the Owner changes its text
  for (const one of [page, editor.page]) {
    await one.goto(`${skillsPage(team, 'RDF')}/read-first`)
    await expect(one.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  }
  const write = async (one: Page, after: string, words: string) => {
    await caretAtEndOf(one, after)
    await one.keyboard.type(words)
    await untilStored(team, skill.id, (markdown) => markdown.includes(words.trim()), `"${words.trim()}"`)
  }
  const publish = await inDocumentMenu(editor.page, '[data-skill-publish]')
  // which text stands there is asked as the dialog opens
  const read = editor.page.waitForResponse((response) => response.url().endsWith(`/documents/${skill.id}`) && response.ok())
  await publish.click()
  const dialog = editor.page.locator('[data-settings-dialog="publish-skill"]')
  await expect(dialog).toBeVisible()
  await read
  await write(page, V1[3]!, ' Written by somebody else.')

  // a double click, as of somebody in a hurry: its other half comes after the refusal and is no second answer
  await dialog.locator('[data-publish-skill-confirm]').dblclick({ delay: 150 })
  await expect(dialog).toContainText(en('specs.skills.errors.publishChanged'))
  await expect(dialog.locator('[data-publish-skill-done]')).toHaveCount(0)
  expect(await inLibrary()).toEqual([])
  await expectNoSeriousViolations(editor.page)
  await attachScreenshot(editor.page, 'changed-meanwhile')

  // whoever read it presses once more
  await dialog.locator('[data-publish-skill-confirm]').click()
  await expect(dialog.locator('[data-publish-skill-done="pending"]')).toBeVisible()
  await dialog.locator('[data-publish-skill-close]').click()

  // what the Editor typed a moment before is no such change: one press
  await caretAtEndOf(editor.page, 'Written by somebody else.')
  await editor.page.keyboard.type(' And this by me.')
  await (await inDocumentMenu(editor.page, '[data-skill-publish]')).click()
  await dialog.locator('[data-publish-skill-confirm]').click()
  await expect(dialog.locator('[data-publish-skill-done="pending"]')).toContainText(en('specs.skills.page.publishedPending', { version: 2, name: 'read-first' }))
})
