/**
 * SRC-19: **Delete for legal reasons** and the list of **Removed files** in a browser, on the real stack. What goes in the
 * database, and the rule of a source, is tested by `knowledge/removal/__tests__/*.integration.ts`; the rule on the page by
 * `specs-knowledge-sources.e2e.ts`.
 *
 * - An Admin of the organisation opens the deletion from a file's Delete question by the keyboard, reads what goes, gives it
 *   up once (nothing is sent, the focus is back), and deletes: the row leaves the list, the message with the way to the
 *   report has the focus, and the page reads out nothing of the file afterwards.
 * - The report names the document that still quotes the file, with a link that opens it, says how much of it stands there,
 *   and holds no name of the file.
 * - An Editor and a Viewer have no such offer and no report; for them the same request answers 403.
 * - The report of the organisation's page, from a project's page through its link. A note that was written in the editor is
 *   not offered to be deleted this way.
 * Axe on each state, at 320 px too.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expectStatus, GONE_FILE, idOf, listed, openFile, panel, pressAction, row } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, HAS_NEW_SCREENS, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const QUOTE = 'A parcel that is refused twice goes back to the depot in Lund within four working days.'
const FILE = 'Depot agreement 2026.md'
const TEXT = `# Depot agreement\n\n## Returns\n\n${QUOTE}\n\nThe depot keeps it for thirty days.\n`

/** Asks to delete the file, and shows what is offered then. */
async function askDelete(page: Page, name: string): Promise<void> {
  await pressAction(page, name, 'delete')
  await expect(page.locator('[data-knowledge-delete-confirm]')).toBeVisible()
}

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}

test('an Admin deletes a file for legal reasons and sees which document still quotes it; an Editor and a Viewer cannot', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: ADMIN, orgRole: 'admin' },
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  for (const { consoleGuard } of Object.values(team.people)) consoleGuard.allow(GONE_FILE)
  const project = await createProject(team, { name: 'Parcels', key: 'PCL' })
  await addProjectMember(team, project.id, ADMIN, 'admin')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Refused parcels', type: 'feature' })
  await seedDocument(team, spec.documents.find((d) => d.kind === 'requirements')!.id, `# Refused parcels\n\n## Rules\n\n${QUOTE}\n`)

  const admin = team.people[ADMIN]!.page
  const knowledge = `${specsPaths.project(team.orgSlug, project.key)}/knowledge`
  const settings = `/o/${team.orgSlug}/settings/knowledge`
  await openShown(admin, team, knowledge, panel(admin))
  await admin.locator('[data-knowledge-file-input]').setInputFiles({ name: FILE, mimeType: 'text/markdown', buffer: Buffer.from(TEXT) })
  await expectStatus(admin, FILE, 'ready')
  const fileId = await idOf(admin, FILE)
  await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Our note.md', markdown: '# Our note\n' } })

  await test.step('an Editor may delete a file, but not for legal reasons; a Viewer neither', async () => {
    const editor = team.people[EDITOR]!.page
    await openShown(editor, team, knowledge, panel(editor))
    await askDelete(editor, FILE)
    await expect(editor.locator('[data-knowledge-erase]')).toHaveCount(0)
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, knowledge, panel(viewer))
    const read = await openFile(viewer, FILE)
    if (HAS_NEW_SCREENS) {
      await read.locator('[data-bar-part="menu"]').click()
      await expect(viewer.getByRole('menuitem').first()).toBeVisible()
      await expect(viewer.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0)
      await viewer.keyboard.press('Escape')
    } else await expect(read.getByRole('button', { name: `Delete ${FILE}` })).toHaveCount(0)
    for (const email of [EDITOR, VIEWER]) {
      const refused = await clientOf(team, team.people[email]).call('specs.knowledgeRemovals.create', { params: { orgId: team.orgId, fileId } }, { idempotencyKey: crypto.randomUUID() }).then(() => 'done', (e: { code?: string }) => e.code)
      expect(refused).toBe('forbidden')
    }
  })

  await test.step('what goes is shown first; Cancel leaves the file as it is', async () => {
    await admin.reload()
    await askDelete(admin, 'Our note.md')
    await expect(admin.locator('[data-knowledge-erase]')).toHaveCount(0)
    // on the new screens the question is a window, which names the file
    if (HAS_NEW_SCREENS) await admin.keyboard.press('Escape')
    await askDelete(admin, FILE)
    const open = admin.locator('[data-knowledge-erase]')
    await expect(open).toHaveAccessibleName(HAS_NEW_SCREENS ? 'Delete for legal reasons…' : `Delete for legal reasons… ${FILE}`)
    await fits320(admin)
    await open.focus()
    await admin.keyboard.press('Enter')
    const dialog = admin.getByRole('dialog', { name: `Delete ${FILE} for legal reasons?` })
    await expect(dialog.locator('[data-legal-versions="1"]')).toContainText('1 stored version')
    await expect(dialog.locator('[data-legal-original]')).toHaveCount(0)
    await fits320(admin)
    await admin.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(HAS_NEW_SCREENS ? admin.locator('[data-bar-part="menu"]') : open).toBeFocused()
    await expect(row(admin, FILE)).toBeVisible()
  })

  await test.step('it is gone at once, and the message leads to the report', async () => {
    if (HAS_NEW_SCREENS) await askDelete(admin, FILE)
    await admin.locator('[data-knowledge-erase]').click()
    await admin.locator('[data-legal-deletion]').click()
    await expect(admin.locator('[data-knowledge-erased]')).toBeFocused()
    await expect(admin.locator('[data-knowledge-erased]')).toContainText(`${FILE} was deleted for legal reasons.`)
    await expect(listed(admin, 'Our note.md')).toBeVisible()
    await expect(listed(admin, FILE)).toHaveCount(0)
    await fits320(admin)
    await admin.keyboard.press('Tab')
    await admin.keyboard.press('Enter')
    await expect(admin).toHaveURL(new RegExp(`/o/${team.orgSlug}/settings/knowledge#removed$`))
    await expect(admin.getByRole('heading', { name: 'Removed files' })).toBeFocused()
  })

  await test.step('the report names the document that still quotes it, and never the file', async () => {
    const removed = admin.locator(`[data-removed-file="${fileId}"]`)
    await expect(removed).toHaveAttribute('data-removed-state', 'removed', { timeout: 60_000 })
    await expect(removed).toContainText('Deleted for legal reasons')
    await expect(removed).toContainText('Parcels')
    await expect(removed).toContainText('Its words still stand in 1 place.')
    const show = removed.getByRole('button', { name: 'Show them' })
    await show.focus()
    await admin.keyboard.press('Enter')
    const place = removed.locator('[data-removed-place="document"]')
    await expect(place.getByRole('link')).toHaveText('Refused parcels: Requirements')
    await expect(place).toContainText('Parcels')
    await expect(place).toContainText(`${QUOTE.length} characters of it`)
    await expect(removed.getByRole('button', { name: 'Hide them' })).toBeFocused()
    expect(await admin.locator('main').innerText()).not.toContain('Depot agreement')
    await fits320(admin)
    await place.getByRole('link').click()
    await expect(admin.locator(`[data-spec-page="${spec.slug}"]`)).toBeVisible({ timeout: 30_000 })
    await expect(admin.getByText(QUOTE)).toBeVisible({ timeout: 30_000 })
  })

  await test.step("a file of the organisation's own list: the report on the same page shows it at once", async () => {
    await openShown(admin, team, settings, admin.locator(`[data-removed-file="${fileId}"]`))
    await admin.locator('[data-knowledge-file-input]').setInputFiles({ name: FILE, mimeType: 'text/markdown', buffer: Buffer.from(TEXT) })
    await expectStatus(admin, FILE, 'ready')
    await askDelete(admin, FILE)
    await admin.locator('[data-knowledge-erase]').click()
    await admin.locator('[data-legal-deletion]').click()
    await expect(admin.locator('[data-knowledge-erased]')).toBeFocused()
    await expect(admin.locator('[data-removed-file]')).toHaveCount(2)
    await admin.locator('[data-knowledge-erased-show]').click()
    await expect(admin.getByRole('heading', { name: 'Removed files' })).toBeFocused()
    await expect(admin.locator('[data-removed-file]').first()).toHaveAttribute('data-removed-state', 'removed', { timeout: 60_000 })
    await fits320(admin)
  })

  await test.step('the report is not for an Editor of the organisation', async () => {
    const editor = team.people[EDITOR]!.page
    await openShown(editor, team, settings, editor.locator('#settings-knowledge-secret-files'))
    await expect(editor.getByRole('heading', { name: 'Removed files' })).toHaveCount(0)
  })
})
