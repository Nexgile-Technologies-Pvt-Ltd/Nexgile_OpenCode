/**
 * DGN-3 (#2258) in the web app on the local stack: from the requirements of a feature to its design. Whoever presses **Write the design first** reads
 * that the agent began, where to read along and how to stop it.
 *
 * - The card stands there after a reload and for the others too; only whoever asked, and an Admin, can stop it. A Viewer has no card.
 * - Stopped, everything is as before, and nothing was written. A server that is away says so on the card.
 * - What the agent wrote waits in the design; once it is accepted the work items are next.
 * - By keyboard; 390 px, and 320 px in dark.
 */
import type { Page } from '@playwright/test'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { shareConnection } from './support/chat-turns.ts'
import { openPanel } from './support/side-panel.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COLLEAGUE = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const SHOTS = process.env.SHOTS

const w = (key: string, values?: Record<string, string | number>) => en(`specs.onePage.next.${key}`, values)
const card = (page: Page) => page.locator('[data-document-alert="feature-next"]')
const writeFirst = (page: Page) => card(page).locator('[data-next-design]')
const stop = (page: Page) => card(page).locator('[data-next-design-stop]')

const PAGE = `## Overview

Customers find their basket again.

## Requirements

### REQ-BSK-001: Find the basket again

**User Story:** As a customer, I want to find my basket again, so that I can go on where I stopped.

#### Acceptance Criteria

- **AC-BSK-001.1** WHEN a customer signs in, THE SYSTEM SHALL show the basket of their last visit.
`
const HOW = 'The basket is kept in the database.'

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('DGN-3: "Write the design first" says that the agent began, where to read along and how to stop it; what it wrote comes before the work items', async ({ browser, specsTeam, scriptedModel }) => {
    // a cold agent workspace starts its runner container first
    test.setTimeout(600_000)
    const answers = [gate(), gate()]
    let turns = 0
    const model = await scriptedModel((body) => {
      const design = /<untrusted_design_document [^>]*>\n([\s\S]*?)\n<\/untrusted_design_document>/.exec(lastUserText(body))?.[1]
      if (design === undefined) return undefined
      const answer = answers[Math.min(turns++, 1)]!
      return { holdUntil: answer.promise, content: `Here it is.\n\n\`\`\`\`markdown\n${design.replace(/(## How it works\n\n)[^\n]*/, `$1${HOW}`)}\n\`\`\`\`\n` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COLLEAGUE, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    await shareConnection(team, model)
    await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
    const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
    for (const [email, role] of [[EDITOR, 'editor'], [COLLEAGUE, 'editor'], [VIEWER, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
    const { page: editor, consoleGuard } = team.people[EDITOR]!
    const [colleague, viewer] = [team.people[COLLEAGUE]!.page, team.people[VIEWER]!.page]
    consoleGuard.allow(/feature-designs|cancel|500|ERR_FAILED|Failed to load/)
    const client = clientOf(team, editor)
    const at = { orgId: team.orgId, projectId: project.id }
    const feature = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: 'saved-basket', title: 'Saved basket' } })
    await seedDocument(team, feature.id, PAGE)
    const path = `${specsPaths.project(team.orgSlug, 'SHOP')}/features/saved-basket`
    const jobs = async () => (await client.call('specs.agentJobs.list', { params: at, query: {} })).jobs.map((job) => job.status)
    await openShown(editor, team, path, writeFirst(editor))

    // the server is away: the reason stands on the card, and the button is there again
    await editor.route('**/feature-designs', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
    await writeFirst(editor).click()
    await expect(card(editor).getByRole('alert')).toBeVisible()
    await expect(writeFirst(editor)).toBeEnabled()
    expect(await jobs()).toEqual([])
    await editor.unroute('**/feature-designs')

    // by keyboard, and pressed twice: it begins once
    await writeFirst(editor).focus()
    await editor.keyboard.press('Enter')
    await editor.keyboard.press('Enter')
    await expect(card(editor)).toContainText(w('design.running'), { timeout: 30_000 })
    await expect(card(editor)).toContainText(w('design.beforeItems'))
    await expect(card(editor).getByRole('alert')).toHaveCount(0)
    await expect(writeFirst(editor)).toHaveCount(0)
    await expect(card(editor).locator('[data-next-work-items]')).toHaveCount(0)
    await expect(stop(editor)).toBeVisible({ timeout: 30_000 })
    expect(await jobs()).toHaveLength(1)
    await expectNoSeriousViolations(editor)

    // after a reload, and for the others; only whoever asked can stop it
    await editor.reload()
    await expect(stop(editor)).toBeVisible({ timeout: 30_000 })
    await openShown(colleague, team, path, card(colleague))
    await expect(card(colleague)).toContainText(w('design.running'))
    await expect(card(colleague).locator('[data-next-design-open]')).toBeVisible()
    await expect(stop(colleague)).toHaveCount(0)
    await openShown(viewer, team, path, viewer.getByRole('heading', { name: 'Saved basket' }).first())
    await expect(card(viewer)).toHaveCount(0)

    for (const [width, height, colorScheme] of [[390, 844, 'light'], [320, 640, 'dark']] as const) {
      await colleague.setViewportSize({ width, height })
      await colleague.emulateMedia({ colorScheme })
      await openPanel(colleague, 'comments')
      await expect(card(colleague).locator('[data-next-design-open]')).toBeVisible()
      await expect(async () => expect(await sideways(colleague)).toEqual([])).toPass({ timeout: 10_000 })
      if (SHOTS) await colleague.screenshot({ path: `${SHOTS}/design-first-${width}.png` })
    }
    await colleague.setViewportSize({ width: 1280, height: 800 })
    await colleague.emulateMedia({ colorScheme: 'light' })
    if (SHOTS) await editor.screenshot({ path: `${SHOTS}/design-first-running.png` })

    // the server is away while it is stopped; then it is stopped, and all is as before
    await editor.route('**/cancel', (route) => route.abort())
    await stop(editor).click()
    await expect(card(editor).getByRole('alert')).toBeVisible()
    await editor.unroute('**/cancel')
    await stop(editor).click()
    await expect(writeFirst(editor)).toBeVisible({ timeout: 30_000 })
    await expect(writeFirst(colleague)).toBeVisible({ timeout: 30_000 })
    await expect(card(editor).getByRole('alert')).toHaveCount(0)
    expect(await jobs()).toEqual(['canceled'])
    answers[0]!.open()

    // again: what it writes waits in the design, and nothing of it is in the text
    await writeFirst(editor).click()
    await expect(stop(editor)).toBeVisible({ timeout: 30_000 })
    answers[1]!.open()
    await expect(card(editor)).toContainText(w('design.waits'), { timeout: 300_000 })
    await expect(card(editor)).toContainText(w('design.suggested_one', { formatted: '1' }))
    if (SHOTS) await editor.screenshot({ path: `${SHOTS}/design-first-waits.png` })
    const [design] = (await client.call('specs.featureDesigns.list', { params: at, query: { featureId: feature.id } })).items
    const documentId = design!.design!.documentId
    expect(await storedMarkdown(team, documentId)).not.toContain(HOW)
    await card(editor).locator('[data-next-design-read]').click()
    await expect(editor).toHaveURL(new RegExp(`/design/${design!.design!.name}$`))

    // accepted: the work items are next, made from the requirements and the design
    for (const one of (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items) {
      await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: one.id }, body: {} })
    }
    await openShown(editor, team, path, card(editor).locator('[data-next-work-items]'))
    await expect(card(editor)).toContainText(w('items.withDesign'))
    expect(await storedMarkdown(team, documentId)).toContain(HOW)
  })
})
