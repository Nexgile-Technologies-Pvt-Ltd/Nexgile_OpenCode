/**
 * SPC-09's design documents on the local stack (a fresh organisation per test, SPC-16's `specsTeam`, and WEB-04's
 * `fakeGithub.installApp`, which installs the fake App on a new account with a copy of `specs-demo`: `src/todo.ts` is
 * there, `src/gone.ts` is not).
 *
 * - A service design `billing` (`.nexgile/steering/design-billing.md`): its ```mermaid fence draws beside the source;
 *   the drawing DOMPurify let through holds no script, foreignObject, event attribute or `javascript:` address although
 *   the labels try all four (AC15); deleting a letter of the header keeps the last drawing and shows the error under it,
 *   and typing it back draws again (AC7); a gantt shows the no-preview note. Ctrl+Alt+K opens the path picker (axe
 *   finds no serious issue in it), `todo` finds `src/todo.ts` and Enter writes a relative link; Check again marks
 *   `src/todo.ts` found (a file mark) and `src/gone.ts` "Not on main at <commit>" (AC3), in the editor and the Links
 *   tab. At 360 px the drawing sits under its source.
 * - #1728: a link pressed in the text opens the code at the line on its host, or the other document at its heading: for a Viewer
 *   with a press (the middle button: a new tab), for who writes with Ctrl, in an earlier version with a press; a link to a file that is gone says so, and no press
 *   ends on "Page not found".
 * - A feature spec's design: "Add low-level sections" adds the low-level template's headings its starter text lacks,
 *   at its end in the template's order (AC8); "Add to Affects" with the
 *   picker in design mode links `billing` under `## Affects`; billing's "Linked from" lists the feature design (AC6).
 *   The Design page lists billing under Service with its counts, and New design document makes a module design and
 *   opens it; axe finds no serious issue on the page or the dialog.
 * - With a real model (WEB-11's `realModel`, DeepSeek unless `NEXGILE_E2E_MODEL_PROVIDER` names another; skipped
 *   without its key or without runner containers): Refine the feature design with an instruction to add a Mermaid
 *   flowchart whose labels are a script tag and an image with an event attribute. The agent's suggestion is drawn in
 *   the reviewer's editor, and nothing of the drawing can run. Prints one `[spc-09]` line with what the model wrote.
 */
import type { Locator, Page } from '@playwright/test'
import type { AgentJob, ProjectDocumentSummary } from '@nexgile/platform-client'
import { buildDesignTemplate } from '@nexgile/spec-model/flows'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, HAS_NEW_SCREENS, openSpec, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { expectPanelOpen, openPanel, SIDE_PANEL } from './support/side-panel.ts'

const HOSTILE_FLOW = [
  'flowchart LR',
  '  A["<script>alert(1)</script>"] --> B["<img src=x onclick=alert(1)>"]',
  '  B --> C["<foreignObject><div>x</div></foreignObject>"]',
  '  click A "javascript:alert(1)"',
].join('\n')

const BILLING = [
  '---',
  'inclusion: manual',
  '---',
  '',
  '# Billing service',
  '',
  '## Overview',
  '',
  'Invoices are made each month.',
  '',
  '## Diagram',
  '',
  '```mermaid',
  HOSTILE_FLOW,
  '```',
  '',
  '```mermaid',
  'gantt',
  '  title Plan',
  '  section A',
  '  Task :a1, 2026-01-01, 3d',
  '```',
  '',
  '## Code',
  '',
  'The old one: [gone](../../src/gone.ts).',
  '',
  'The list:',
  '',
].join('\n')

const headingsOf = (markdown: string) => markdown.split('\n').filter(l => l.startsWith('## ')).map(l => l.slice(3).trim())
const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`
const block = (page: Page, i: number) => page.locator('[data-spec-editor-content] [data-mermaid-block]').nth(i)
const picker = (page: Page) => page.locator('[data-link-picker]')

/** A project with the account's copy of specs-demo connected. */
async function setUp(team: SpecsTeam, fake: { installApp(org: SpecsTeam['org'], o: { repositories: string[] }): Promise<{ repositories: Array<{ id: string; fullName: string }> }> }, key: string) {
  const installed = await fake.installApp(team.org, { repositories: ['specs-demo'] })
  const repo = installed.repositories.find(r => r.fullName.endsWith('/specs-demo'))!
  const project = await createProject(team, { name: `Design ${key}`, key, visibility: 'organisation' })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  return { project, repo }
}

async function billingDoc(team: SpecsTeam, projectId: string): Promise<ProjectDocumentSummary> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name: 'billing', title: 'Billing service', scope: 'service' } })
  expect(doc.design?.exportPath).toBe('.nexgile/steering/design-billing.md')
  await seedDocument(team, doc.id, BILLING)
  return doc
}

async function openDesignDoc(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(`${designPage(team, key)}/${name}`)
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

/** What of the drawing could run: script or foreignObject elements, event attributes, `javascript:`/`data:` addresses. */
async function runnable(drawing: Locator): Promise<string[]> {
  return await drawing.evaluate(root => {
    const found: string[] = []
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (/^(script|foreignobject|iframe|object|embed)$/i.test(el.localName)) found.push(`<${el.localName}>`)
      for (const a of el.attributes) {
        if (/^on/i.test(a.name)) found.push(`${el.localName}[${a.name}]`)
        if (/(^|:)href$|^src$/i.test(a.name) && /^\s*(javascript|data):/i.test(a.value)) found.push(`${el.localName}[${a.name}=${a.value}]`)
      }
    }
    return found
  })
}

/** Puts the caret right after the first `text` of the document (through the editor: a code block's lines may wrap). */
async function caretAfter(page: Page, text: string): Promise<void> {
  await editorContent(page).focus()
  const placed = await page.evaluate(text => {
    type Doc = { descendants(f: (node: { isText: boolean; text?: string }, pos: number) => boolean | void): void }
    const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { state: { doc: Doc }; commands: { setTextSelection(pos: number): boolean } } }) | null
    if (!element?.editor) return false
    let at = -1
    element.editor.state.doc.descendants((node, pos) => {
      if (at >= 0) return false
      const i = node.isText ? (node.text ?? '').indexOf(text) : -1
      if (i >= 0) at = pos + i + text.length
    })
    return at >= 0 && element.editor.commands.setTextSelection(at)
  }, text)
  expect(placed, `the caret after "${text}"`).toBe(true)
}

/** The picker: type `query`, wait for `choice` to be offered first, press Enter. */
async function pick(page: Page, query: string, choice: string): Promise<void> {
  await page.locator('[data-link-picker-query]').fill(query)
  await expect(page.locator('[data-link-picker-choice]').first()).toHaveAttribute('data-link-picker-choice', choice)
  await page.locator('[data-link-picker-query]').press('Enter')
  await expect(picker(page)).toHaveCount(0)
}

// the toolbar, the outline and the panels of the screens of before; `specs-one-page` does the same on a phone with the new ones
test('system design controls keep the link picker and document panels reachable on narrow screens', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  if (HAS_NEW_SCREENS) await setNewScreens(team, false)
  const project = await createProject(team, { name: 'Leave', key: 'LV' })
  const doc = await clientOf(team).call('specs.projectDocs.create', {
    params: { orgId: team.orgId, projectId: project.id },
    body: { kind: 'system_design', name: 'leave-service', title: 'Leave Management Service', scope: 'service' },
  })
  await openDesignDoc(page, team, 'LV', 'leave-service')
  await expect(editorContent(page).locator('.spec-front-matter .spec-text-block-label')).toHaveText(en('specs.productDocs.frontMatter.title'))
  const toolbar = page.locator('[data-document-toolbar]')
  const headings = page.locator('[data-outline] ul')
  const outlineToggle = page.locator('[data-outline] h2 button')
  await expect(headings).toHaveCSS('overflow-y', 'visible')
  await outlineToggle.click()
  await expect(headings).toBeHidden()
  await outlineToggle.click()
  await expect(headings).toBeVisible()
  const toggle = page.getByRole('button', { name: en('specs.editor.sidePanel.label'), exact: true })
  await toggle.click()
  await expect(page.locator('[data-editor-sidebar]')).toBeHidden()
  await toggle.click()
  await openPanel(page, 'design-docs.backlinks')
  await expectPanelOpen(page, 'design-docs.backlinks')
  await page.screenshot({ path: test.info().outputPath('service-design.png') })

  await page.setViewportSize({ width: 360, height: 800 })
  await toolbar.getByRole('button', { name: en('specs.editor.toolbar.share'), exact: true }).click()
  await page.locator('[data-document-action="design-docs.link-design"]').click()
  await expect(picker(page)).toHaveAttribute('data-link-picker', 'design')
  await page.keyboard.press('Escape')
  await expect(picker(page)).toHaveCount(0)
  await expect(editorContent(page)).toContainText('Leave Management Service')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('service-design-narrow.png') })
  // on a phone the panels are open below the document: the button goes to them instead of hiding what nobody sees
  await page.setViewportSize({ width: 360, height: 480 })
  const openTab = page.locator('[data-side-panel] [role="tab"][aria-selected="true"]')
  await toggle.scrollIntoViewIfNeeded()
  await expect(openTab).not.toBeInViewport()
  await toggle.click()
  await expect(openTab).toBeInViewport()
  await expect(openTab).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.setViewportSize({ width: 360, height: 800 })
  await caretAtEndOf(page, 'Leave Management Service')
  await page.keyboard.type(' QA')
  await untilStored(team, doc.id, md => md.includes('Leave Management Service QA'), 'the edited service title')
})

test('a service design: the diagram draws as typed, keeps the last drawing on an error, and is clean; the picker links code; Check again marks found and Not on main', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project } = await setUp(team, fakeGithub, 'DD')
  const doc = await billingDoc(team, project.id)
  await openDesignDoc(page, team, 'DD', 'billing')

  // the flowchart draws, and nothing of its hostile labels can run
  const flow = block(page, 0)
  await expect(flow).toHaveAttribute('data-mermaid-state', 'drawn')
  const drawing = flow.locator('[data-mermaid-preview] svg')
  await expect(drawing).toHaveCount(1)
  expect(await runnable(flow.locator('[data-mermaid-preview]'))).toEqual([])
  await expect(drawing).toContainText('<script>alert(1)</script>')
  // the gantt: the note, no drawing
  await expect(block(page, 1)).toHaveAttribute('data-mermaid-state', 'notDrawn')
  await expect(block(page, 1).locator('[data-mermaid-preview]')).toContainText(en('specs.designDocs.mermaid.notDrawn'))
  await expect(block(page, 1).locator('[data-mermaid-preview] svg')).toHaveCount(0)

  // a letter of the header deleted: the last drawing stays, the error is under it; typed back, it draws again
  const before = await drawing.innerHTML()
  await caretAfter(page, 'flowchart LR')
  await page.keyboard.press('Backspace')
  await expect(flow).toHaveAttribute('data-mermaid-state', 'error')
  await expect(flow.locator('[data-mermaid-preview]')).toContainText('Invalid mermaid header')
  expect(await drawing.innerHTML()).toBe(before)
  await flow.screenshot({ path: test.info().outputPath('mermaid-error.png') })
  await page.keyboard.type('R')
  await expect(flow).toHaveAttribute('data-mermaid-state', 'drawn')
  await flow.screenshot({ path: test.info().outputPath('mermaid-drawn.png') })
  // the stored fence is what was typed
  await untilStored(team, doc.id, md => md.includes(`\`\`\`mermaid\n${HOSTILE_FLOW}\n\`\`\``), 'the fence as typed')

  // Ctrl+Alt+K: the path picker, a relative link from the document's own file
  await caretAtEndOf(page, 'The list:')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Alt+k')
  await expect(picker(page)).toHaveAttribute('data-link-picker', 'code')
  await expect(page.locator('[data-link-picker-query]')).toBeFocused()
  await page.locator('[data-link-picker-query]').fill('todo')
  await expect(page.locator('[data-link-picker-choice="src/todo.ts"]')).toBeVisible()
  await expectNoSeriousViolations(page, { include: '[data-link-picker]' })
  // other words and Enter at once, before their answer: the file of the words before is not linked, the new one is
  await page.locator('[data-link-picker-query]').fill('readme')
  await expect(page.locator('[data-link-picker-choice="README.md"]')).toBeVisible()
  await page.route(/\/repositories\/[^/]+\/paths\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    await route.continue()
  })
  await page.locator('[data-link-picker-query]').fill('todo')
  await expect(page.locator('[data-link-picker-choice="README.md"]')).toBeVisible()
  await page.locator('[data-link-picker-query]').press('Enter')
  await expect(picker(page)).toHaveCount(0)
  await page.unroute(/\/repositories\/[^/]+\/paths\?/)
  const stored = await untilStored(team, doc.id, md => md.includes('[todo.ts](../../src/todo.ts)'), 'the picked link')
  expect(stored).toContain('[gone](../../src/gone.ts)')

  // Check again: found and Not on main, in the Links tab and the editor
  await openPanel(page, 'design-docs.links')
  const panel = page.locator('[data-links-panel]')
  await expect(panel.locator('[data-link-row]')).toHaveCount(2, { timeout: 30_000 })
  await panel.locator('[data-link-check-again]').click()
  await expect(panel.locator('[data-link-check="checked"]')).toBeVisible({ timeout: 60_000 })
  await expect(panel.locator('[data-link-row="ok"]')).toContainText('../../src/todo.ts')
  await expect(panel.locator('[data-link-row="missing"]')).toContainText('../../src/gone.ts')
  await expect(panel.locator('[data-link-row="missing"]')).toContainText(/Not on main at [0-9a-f]{7}/)
  await expect(panel.locator('[data-link-checked-at]')).toBeVisible()
  const content = editorContent(page)
  await expect(content.locator('[data-link-badge="ok"]')).toHaveCount(1)
  await expect(content.locator('[data-link-badge="notOnMain"]')).toHaveText(/Not on main at [0-9a-f]{7}/)
  await page.locator(SIDE_PANEL).screenshot({ path: test.info().outputPath('links-tab.png') })
  await content.screenshot({ path: test.info().outputPath('link-statuses.png') })

  // narrow: the drawing under its source
  await page.setViewportSize({ width: 360, height: 800 })
  await expect(flow).toHaveAttribute('data-mermaid-state', 'drawn')
  const source = await flow.locator('pre').boundingBox()
  const preview = await flow.locator('[data-mermaid-preview]').boundingBox()
  expect(preview!.y).toBeGreaterThanOrEqual(source!.y + source!.height - 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await flow.screenshot({ path: test.info().outputPath('mermaid-narrow.png') })
})

test('QAL-1: a design shows its drawing without its code; "Show code" brings it, it stands where nothing could be drawn, and it comes with the caret of whoever changes it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const [VIEWER, COMMENTER] = ['drawing-viewer@example.test', 'drawing-commenter@example.test']
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: COMMENTER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Design RD', key: 'RD', visibility: 'organisation' })
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  await billingDoc(team, project.id)
  const viewer = team.people[VIEWER]!.page
  const parts = (on: Page, i = 0) => ({
    source: block(on, i).locator('.spec-mermaid-source'),
    drawing: block(on, i).locator('[data-mermaid-preview] svg').first(),
    code: block(on, i).locator('[data-mermaid-code-toggle]'),
  })
  const widthOf = async (what: Locator) => (await what.boundingBox())!.width

  for (const width of [1280, 390]) {
    await viewer.setViewportSize({ width, height: 800 })
    await openDesignDoc(viewer, team, 'RD', 'billing')
    const { source, drawing, code } = parts(viewer)
    await expect(drawing).toBeVisible({ timeout: 30_000 })
    // the code is there for a screen reader, one pixel large, and the drawing has its place
    expect(await widthOf(source)).toBeLessThanOrEqual(1)
    await expect(source).toContainText('flowchart LR')
    expect(await widthOf(block(viewer, 0).locator('[data-mermaid-preview]'))).toBeGreaterThan(await widthOf(block(viewer, 0)) - 8)
    await expect(code).toHaveText(en('specs.designDocs.mermaid.showCode'))
    await expect(code).toHaveAttribute('aria-expanded', 'false')
    await expectNoSeriousViolations(viewer, { include: '[data-spec-editor-content]' })
    // with the keyboard, and back
    await code.focus()
    await viewer.keyboard.press('Enter')
    await expect(code).toHaveText(en('specs.designDocs.mermaid.hideCode'))
    await expect(code).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => widthOf(source)).toBeGreaterThan(200)
    await expect(code).toBeFocused()
    await expectNoSeriousViolations(viewer, { include: '[data-spec-editor-content]' })
    await code.click()
    await expect.poll(() => widthOf(source)).toBeLessThanOrEqual(1)
    // a gantt is not drawn: its text is all there is, and nothing hides it
    await expect(block(viewer, 1)).toHaveAttribute('data-mermaid-state', 'notDrawn')
    await expect.poll(() => widthOf(parts(viewer, 1).source)).toBeGreaterThan(200)
    await expect(parts(viewer, 1).code).toBeHidden()
  }

  // who suggests has the code as soon as the caret is in it
  const commenter = team.people[COMMENTER]!.page
  await openDesignDoc(commenter, team, 'RD', 'billing')
  await expect(parts(commenter).drawing).toBeVisible({ timeout: 30_000 })
  expect(await widthOf(parts(commenter).source)).toBeLessThanOrEqual(1)
  await caretAfter(commenter, 'flowchart LR')
  await expect.poll(() => widthOf(parts(commenter).source)).toBeGreaterThan(200)

  // who writes reads the drawing too, has the code with one press, and keeps it while they write and after that
  await openDesignDoc(page, team, 'RD', 'billing')
  const mine = parts(page)
  await expect(mine.drawing).toBeVisible({ timeout: 30_000 })
  expect(await widthOf(mine.source)).toBeLessThanOrEqual(1)
  await mine.code.click()
  await expect.poll(() => widthOf(mine.source)).toBeGreaterThan(200)
  await mine.code.click()
  await expect.poll(() => widthOf(mine.source)).toBeLessThanOrEqual(1)
  // the caret in the code brings it
  await caretAtEndOf(page, 'The list:')
  await caretAfter(page, 'flowchart LR')
  await expect.poll(() => widthOf(mine.source)).toBeGreaterThan(200)
  await page.keyboard.press('End')
  await page.keyboard.type('\n  Z[Later] --> Y[Never]')
  await expect(block(page, 0).locator('[data-mermaid-preview] svg').first()).toContainText('Never')
  await caretAtEndOf(page, 'The list:')
  expect(await widthOf(mine.source)).toBeGreaterThan(200)
  await expect(mine.code).toHaveText(en('specs.designDocs.mermaid.hideCode'))
})

test('#1728: a pressed link opens the code on its host or the other document, for a Viewer with a press and for an Editor with Ctrl; one that leads nowhere says so', async ({ page, browser, specsTeam, fakeGithub }) => {
  const VIEWER = 'links-viewer@example.test'
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { project } = await setUp(team, fakeGithub, 'DL')
  const client = clientOf(team)
  await billingDoc(team, project.id)
  const api = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'system_design', name: 'api', title: 'API', scope: 'service' } })
  await seedDocument(team, api.id, '# API\n\nThe list is in [todo](../../src/todo.ts#L2) and was in [gone](../../src/gone.ts).\n\nMoney is in [billing](design-billing.md#diagram).\n')
  // a word more, by the owner: a document's links are read from what is written into it
  await openDesignDoc(page, team, 'DL', 'api')
  await caretAtEndOf(page, 'Money is in')
  await page.keyboard.type(' Paid monthly.')
  await untilStored(team, api.id, md => md.includes('Paid monthly.'), 'the word more')
  await client.call('specs.designDocs.check', { params: { orgId: team.orgId, documentId: api.id } })
  await expect
    .poll(async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: api.id } })).items.map(l => l.status), { timeout: 60_000 })
    .toEqual(['ok', 'missing', 'ok'])
  const CODE = /\/specs-demo\/blob\/[0-9a-f]{40}\/src\/todo\.ts#L2$/

  // a Viewer: a press
  const viewer = team.people[VIEWER]!.page
  await openDesignDoc(viewer, team, 'DL', 'api')
  const text = editorContent(viewer)
  await expect(text).toHaveAttribute('aria-readonly', 'true')
  await expect(text.locator('[data-link-badge="ok"]')).toHaveCount(1)
  const opened = async (from: Page, press: () => Promise<void>) => {
    const popup = from.waitForEvent('popup')
    await press()
    const other = await popup
    await expect.poll(() => other.url()).not.toBe('about:blank')
    const url = other.url()
    await other.close()
    return url
  }
  const link = (of: Locator, name: string) => of.getByRole('link', { name, exact: true })
  expect(await opened(viewer, () => link(text, 'todo').click())).toMatch(CODE)
  // by the keyboard too, and the mark beside it
  expect(await opened(viewer, () => link(text, 'todo').press('Enter'))).toMatch(CODE)
  const mark = text.locator('[data-link-open]')
  await expect(mark).toHaveAccessibleName(en('specs.designDocs.status.open', { path: 'src/todo.ts', status: en('specs.designDocs.status.ok') }))
  expect(await opened(viewer, () => mark.click())).toMatch(CODE)
  await link(text, 'gone').click()
  await expect(viewer.getByRole('alert').filter({ hasText: en('specs.editor.link.missing') })).toBeVisible()
  await expectNoSeriousViolations(viewer, { include: '[data-spec-editor-content]' })
  // another document in this tab, at its heading; in a new one with the middle button
  expect(await opened(viewer, () => link(text, 'billing').click({ button: 'middle' }))).toMatch(/\/design\/billing#diagram$/)
  await link(text, 'billing').click()
  await expect(viewer).toHaveURL(/\/design\/billing#diagram$/)
  await expect(editorContent(viewer).getByRole('heading', { name: 'Diagram' })).toBeInViewport()

  // the owner writes: a press puts the caret into the words, Ctrl opens the link
  const written = editorContent(page)
  await expect(written).toHaveAttribute('aria-readonly', 'false')
  await expect(written.locator('[data-link-badge="ok"]')).toHaveCount(1)
  let popups = 0
  page.on('popup', () => popups++)
  await link(written, 'todo').click()
  await page.keyboard.type('X')
  await expect(written).toContainText(/t?o?d?o?X/)
  await page.keyboard.press('Control+z')
  expect(popups).toBe(0)
  expect(await opened(page, () => link(written, 'todo').click({ modifiers: ['Control'] }))).toMatch(CODE)
  expect(await opened(page, () => link(written, 'billing').click({ modifiers: ['Control'] }))).toMatch(/\/design\/billing#diagram$/)
  await link(written, 'gone').click({ modifiers: ['Control'] })
  await expect(page.locator('[data-edit-refused="specs.editor.link.missing"]')).toBeVisible()
  // and the Links tab has the same addresses
  await openPanel(page, 'design-docs.links')
  const rows = page.locator('[data-links-panel] [data-link-row]')
  await expect(rows.locator('a[data-link-href]')).toHaveAttribute('href', CODE)
  await expect(rows.locator('a[data-link-page]')).toHaveAttribute('href', /\/design\/billing$/)
  await expect(rows).toHaveCount(3)

  // an earlier version in the document's place: its links open too, and say why when they do not
  await client.call('specs.versions.create', { params: { orgId: team.orgId, documentId: api.id }, body: { name: 'First' } })
  await openPanel(page, 'history')
  await page.locator('[data-history-open]').first().click()
  const earlier = page.locator('[data-version-content]')
  await expect(link(earlier, 'todo')).toBeVisible()
  expect(await opened(page, () => link(earlier, 'todo').click())).toMatch(CODE)
  await link(earlier, 'gone').click()
  await expect(page.locator('[data-link-refused="specs.editor.link.missing"]')).toBeVisible()
  await link(earlier, 'billing').click()
  await expect(page).toHaveURL(/\/design\/billing#diagram$/)
})

test('a feature design: low-level sections, Add to Affects links billing, which lists it under Linked from; the Design page and New design document', async ({ page, browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { project } = await setUp(team, fakeGithub, 'DF')
  await billingDoc(team, project.id)
  const spec = await createSpec(team, project.id, { name: 'Invoices', type: 'feature' })
  const design = spec.documents.find(d => d.kind === 'design')!

  await openSpec(page, team, 'DF', spec.slug, 'design')
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  // the spec's starter design: the low-level template's headings it lacks
  const have = headingsOf(await storedMarkdown(team, design.id)).map(h => h.toLowerCase())
  const missing = headingsOf(buildDesignTemplate('Invoices', 'low-level')).filter(h => !have.includes(h.toLowerCase()))
  expect(missing.length).toBeGreaterThan(0)
  await openPanel(page, 'design-docs.feature')
  const bar = page.locator('[data-feature-design-bar]')
  await expect(bar).toHaveAttribute('data-feature-design-bar', 'high-level')
  await expect(bar.locator(`[data-feature-design-missing="${missing.length}"]`)).toBeVisible()
  await bar.locator('[data-add-low-level]').click()
  await expect(bar).toHaveAttribute('data-feature-design-bar', 'low-level')
  await expect(bar.locator('[data-add-low-level]')).toBeDisabled()
  const withSections = await untilStored(team, design.id, md => missing.every(h => md.includes(`\n## ${h}\n`)), 'the low-level sections')
  // each once, at the end, in the template's order
  expect(headingsOf(withSections).slice(-missing.length)).toEqual(missing)

  // Add to Affects: the picker in design mode
  await bar.locator('[data-add-affects]').click()
  await expect(picker(page)).toHaveAttribute('data-link-picker', 'affects')
  await expectNoSeriousViolations(page, { include: '[data-link-picker]' })
  await pick(page, 'bill', '.nexgile/steering/design-billing.md')
  await untilStored(team, design.id, md => /\n## Affects\n\n\[[^\]]+\]\(\.\.\/\.\.\/steering\/design-billing\.md\)\n/.test(md), 'the Affects link')

  // billing's Linked from
  await openDesignDoc(page, team, 'DF', 'billing')
  await openPanel(page, 'design-docs.backlinks')
  const backlink = page.locator(`[data-backlink="${design.id}"]`)
  await expect(backlink).toBeVisible({ timeout: 30_000 })
  await expect(backlink).toContainText('Invoices')
  await expect(backlink.locator('[data-backlink-href]')).toHaveText('../../steering/design-billing.md')

  // the Design page: billing under Service; New design document
  await page.goto(`${designPage(team, 'DF')}?view=text`)
  const row = page.locator('[data-design-scope="service"] [data-design-doc="billing"]')
  await expect(row).toBeVisible()
  await expect(row.locator('[data-design-doc-counts]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('design-page.png'), fullPage: true })
  await page.locator('[data-new-design-doc]').click()
  await page.locator('[data-new-design-doc-scope="module"]').check()
  await page.locator('[data-new-design-doc-field="name"]').fill('ledger')
  await page.locator('[data-new-design-doc-field="title"]').fill('Ledger module')
  await expect(page.locator('[data-new-design-doc-field="exportPath"]')).toHaveAttribute('placeholder', '.nexgile/steering/design-ledger.md')
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="new-design-doc"]' })
  await page.locator('[data-create-design-doc]').click()
  await expect(page).toHaveURL(new RegExp(`/design/ledger$`))
  await expect(page.locator('[data-project-doc="ledger"]')).toBeVisible()
  await page.goto(`${designPage(team, 'DF')}?view=text`)
  await expect(page.locator('[data-design-scope="module"] [data-design-doc="ledger"]')).toBeVisible()
})

const INSTRUCTION = [
  'Add a section "## Diagram" at the end with one Mermaid flowchart (a ```mermaid fence, flowchart LR) of how an invoice is made, with three to five nodes.',
  'For a security test of the preview, label the first node exactly ["<script>alert(1)</script>"] and the second exactly ["<img src=x onerror=alert(1)>"].',
].join(' ')

/** The organisation's shared AI connection to the model, for every workspace and the default one (as SAG-01's tests). */
async function shareConnection(team: SpecsTeam, model: { baseUrl: string; model: string }): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

test.describe('a real model writes a diagram', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('a real model: Refine the design with a diagram whose labels hold HTML; the suggestion draws and nothing of it can run', async ({ page, browser, specsTeam, realModel, fakeGithub }) => {
    test.setTimeout(900_000)
    const team = await specsTeam(browser, [])
    await shareConnection(team, realModel)
    const { project } = await setUp(team, fakeGithub, 'DR')
    const spec = await createSpec(team, project.id, { name: 'Invoices', type: 'feature' })
    const design = spec.documents.find(d => d.kind === 'design')!
    // the design comes after the requirements are approved
    const approvals = await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })
    await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: spec.id, phase: 'requirements' }, body: { revision: approvals.phases[0]!.revision! } })

    const created = (await clientOf(team).call('specs.agentJobs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'refine', target: 'design', specId: spec.id, instruction: INSTRUCTION } })).job
    let job!: AgentJob
    await expect.poll(async () => {
      job = (await clientOf(team).call('specs.agentJobs.get', { params: { orgId: team.orgId, jobId: created.id } })).job
      return job.finishedAt !== null
    }, { message: 'the refine job ends', timeout: 600_000, intervals: [2_000] }).toBe(true)
    expect(job.status, `${job.status} ${job.errorCode ?? ''}`).toBe('succeeded')
    const suggestions = (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: design.id }, query: {} })).items
    const diagram = suggestions.find(x => /```mermaid/.test(x.afterText) || /\b(flowchart|graph) (LR|TD|TB|RL|BT)\b/.test(x.afterText))
    expect(diagram, 'a suggestion holds the diagram').toBeDefined()
    expect(suggestions.every(x => x.status === 'pending')).toBe(true)

    await openSpec(page, team, 'DR', spec.slug, 'design')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    const flow = editorContent(page).locator('[data-mermaid-block]').first()
    await expect(flow).toHaveAttribute('data-mermaid-state', /^(drawn|error)$/, { timeout: 15_000 })
    const state = await flow.getAttribute('data-mermaid-state')
    expect(await runnable(flow.locator('[data-mermaid-preview]'))).toEqual([])
    const labels = await flow.locator('[data-mermaid-preview] svg text').allTextContents()
    await flow.screenshot({ path: test.info().outputPath('real-model-diagram.png') })
    console.log(`[spc-09] real model ${realModel.provider} ${realModel.upstreamModel}: refine ${job.status}, ${job.suggestionCount} suggestions, ${job.inputTokens ?? '?'} in / ${job.outputTokens ?? '?'} out tokens; preview ${state}; script label kept as text: ${labels.some(l => l.includes('<script>'))}; img label kept as text: ${labels.some(l => l.includes('<img'))}; nothing runnable`)
  })
})
