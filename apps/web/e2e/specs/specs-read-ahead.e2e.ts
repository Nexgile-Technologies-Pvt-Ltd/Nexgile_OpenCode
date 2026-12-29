/**
 * What the page of a spec needs first is asked for while its code is still on the way (`shell/read-ahead.ts`): the project,
 * the spec, the document and the ticket of the live connection that brings its text (`shell/collab-ticket.ts`), once each. What
 * goes wrong with it, or changes in between, is as if the page had asked by itself.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { approvedNotice, ownApproval } from './support/document-actions.ts'
import { editorContent, editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const TEXT = 'THE system SHALL keep the basket'
const REQUIREMENTS = `# Requirements Document: Basket\n\n## Requirements\n\n### Requirement 1: Keep\n\n**User Story:** As a shopper, I want to keep my basket, so that nothing is lost.\n\n#### Acceptance Criteria\n\n1. ${TEXT}\n`
/** The code of the page, built and in the development server. */
const PAGE_CODE = /\/SpecPage(?:-[^/]*\.js|\.tsx)/
const ASKED = { project: /\/spec-projects\/by-key\//, spec: /\/specs\/by-slug\//, document: /\/documents\/[0-9a-f-]{36}$/, ticket: /\/collab-ticket$/ } as const

/** Counts what the page asks for about the document `documentId` (it reads the spec's others too, for their marks), and answers the first question of each kind in `failing` with 503. */
async function asked(page: Page, documentId: string, failing: ReadonlyArray<keyof typeof ASKED> = []) {
  const seen = { project: 0, spec: 0, document: 0, ticket: 0 }
  for (const [kind, url] of Object.entries(ASKED) as Array<[keyof typeof ASKED, RegExp]>) {
    await page.route((at) => url.test(at.pathname), async (route) => {
      if (route.request().method() !== (kind === 'ticket' ? 'POST' : 'GET') || (kind === 'document' && !route.request().url().endsWith(documentId))) return await route.fallback()
      seen[kind]++
      if (seen[kind] === 1 && failing.includes(kind)) return await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' })
      await route.continue()
    })
  }
  return seen
}

/** Holds the code of the page until `let go`. */
async function holdCode(page: Page): Promise<() => void> {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(PAGE_CODE, async (route) => {
    await held
    await route.continue()
  })
  return release
}

test('project, spec, document and the ticket for its text are there before the code of the page, asked for once; what changed since is on the page a moment later', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const editor = team.people[EDITOR]!.page
  const path = specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')

  const seen = await asked(editor, target.documents.requirements!)
  const letGo = await holdCode(editor)
  const answered = (url: RegExp) => editor.waitForResponse((answer) => url.test(new URL(answer.url()).pathname))
  await Promise.all([answered(ASKED.document), answered(ASKED.ticket), editor.goto(path)])
  expect(seen).toEqual({ project: 1, spec: 1, document: 1, ticket: 1 })

  // the owner is quicker than the code: another name, and the requirements are approved
  const at = { orgId: team.orgId, specId: target.spec.id }
  await clientOf(team).call('specs.specs.update', { params: at, body: { title: 'Basket on every device' } })
  const view = await clientOf(team).call('specs.approvals.get', { params: at })
  await clientOf(team).call('specs.phases.approve', { params: { ...at, phase: 'requirements' }, body: { revision: view.phases.find((one) => one.phase === 'requirements')!.revision! } })
  letGo()

  await expect(editorContent(editor)).toContainText(TEXT, { timeout: 30_000 })
  await expect(editor.locator('[data-specs-page]').getByText('Basket on every device').filter({ visible: true }).first()).toBeVisible()
  await expect(approvedNotice(editor).first()).toBeVisible()
  // an approved text takes suggestions only
  await expect(editor.locator('[data-editor-mode]').first()).toHaveAttribute('data-editor-mode', 'suggesting')
  // the ticket is from before the approval. The connection it opens knows better, and the page reads once more what the person may do
  expect(seen.ticket, 'the text came with the ticket from before').toBe(1)
  expect(seen.project, 'the project is asked for again once at most').toBeLessThanOrEqual(2)

  // a page that is opened from here asks by itself, and is right too; with nothing new, nothing is asked for twice
  const later = await asked(page, target.documents.requirements!)
  await openDocument(page, team, target, 'requirements')
  await expect(ownApproval(page).first()).toBeVisible()
  expect({ project: later.project, document: later.document, ticket: later.ticket }).toEqual({ project: 1, document: 1, ticket: 1 })
})

test('an answer that failed ahead is asked for again, and nobody sees it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const { page: editor, consoleGuard } = team.people[EDITOR]!
  consoleGuard.allow(/status of 503/)
  const path = specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')
  for (const failing of ['project', 'spec', 'document', 'ticket'] as const) {
    const seen = await asked(editor, target.documents.requirements!, [failing])
    await editor.goto(path)
    await expect(editorContent(editor), failing).toContainText(TEXT, { timeout: 30_000 })
    await expect(editor.locator('[data-specs-problem]'), failing).toHaveCount(0)
    expect(seen[failing], failing).toBeGreaterThan(1)
    await editor.unrouteAll({ behavior: 'wait' })
  }
})

test('who may not see the project, and an address without a spec, get the page that is not found', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const notFound = en('web.shell.notFound.title')
  for (const [person, slug] of [[VIEWER, target.spec.slug], [EDITOR, 'no-such-spec']] as const) {
    const { page, consoleGuard } = team.people[person]!
    consoleGuard.allow(/status of 40[34]/)
    await page.goto(specsPaths.spec(team.orgSlug, target.project.key, slug, 'requirements'))
    await expect(page.getByRole('heading', { level: 1, name: notFound }), person).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('body')).not.toContainText(target.spec.title)
  }
})
