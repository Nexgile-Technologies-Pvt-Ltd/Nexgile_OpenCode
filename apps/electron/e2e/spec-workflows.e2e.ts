/**
 * Spec workflows (E5-2 to E5-7): EARS requirements, bugfix specs, Requirements-First and
 * Design-First flows with approval gates, Analyze Requirements, running tasks.md with live
 * status, Quick Spec and Sync Files.
 *
 * Rows: KR-67 (Requirements-First), KR-68 (Design-First), KR-69 (EARS), KR-70 (Analyze Requirements),
 * KR-71 (bugfix specs), KR-72 (Quick Spec, Sync Files), KR-74 (run tasks with live status),
 * KR-75 (parallel waves), KR-76 (Sync Files marks implemented tasks).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type {} from '@nexgile/app-ui/shared/types' // Browser window.electronAPI contract; erased at runtime.
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, startFakeLlmServer, systemPromptText, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'
import { pickMode } from './support/modes'
import { expectAccessible } from './support/axe'

const REPLY = 'Done with this step.'

let llm: FakeLlmServer
/** Per-test scripted answers (tool calls); undefined falls back to REPLY. */
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: REPLY, respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

/** The agent's turns: streaming chat requests other than title generation. */
const chatRequests = () => llm.requests.filter(r => r.body?.stream === true && !systemPromptText(r.body).startsWith('Reply with ONLY'))

function findSpecDir(roots: string[], name: string): string | null {
  for (const root of roots) {
    if (!existsSync(root)) continue
    const entries = readdirSync(root, { recursive: true }) as string[]
    const suffix = join('.nexgile', 'specs', name)
    const match = entries.find(entry => String(entry).endsWith(suffix))
    if (match) return join(root, String(match))
  }
  return null
}

/** Create a spec with the Specs panel's "+" dialog; returns its folder once it exists. */
async function createSpecFromPanel(
  window: Page,
  roots: string[],
  opts: { name: string; slug: string; description: string; type?: 'Feature' | 'Bug'; flow?: string; designLevel?: string },
): Promise<string> {
  await openCustomizeEntry(window, 'Specs')
  await window.getByRole('button', { name: 'New spec' }).first().click()
  const dialog = window.getByRole('dialog')
  if (opts.type === 'Bug') await dialog.getByRole('radio', { name: /Bug/ }).click()
  if (opts.flow) await dialog.getByRole('radio', { name: new RegExp(opts.flow) }).click()
  if (opts.designLevel) await dialog.getByRole('radio', { name: new RegExp(opts.designLevel) }).click()
  await dialog.getByRole('textbox', { name: 'Spec name' }).fill(opts.name)
  await dialog.getByRole('textbox', { name: 'Description' }).fill(opts.description)
  await dialog.getByRole('button', { name: 'Create spec' }).click()
  await expect.poll(() => findSpecDir(roots, opts.slug)).not.toBeNull()
  return findSpecDir(roots, opts.slug)!
}

/** Switch the open session to Execute, so the fake model's file writes run without prompts. */
async function useExecuteMode(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

/** The chat's agent as the composer reports it (there is no agent picker: Settings → Agents) */
const composerAgent = (window: Page) => window.locator('form[data-composer-agent]').first()

/**
 * Choose a spec-writing mode with `/slug`. The composer has no agent picker or mode button: the
 * built-in Spec, Bug Fix and Quick Spec agents are the modes of the same names, which run the same workflows.
 */
const chooseMode = (window: Page, slug: string) => pickMode(window, slug)

/** The spec folder the server created for this turn (from its <spec_request> context). */
function specRequestPath(body: any): string | null {
  return /<spec_request [^>]*path="([^"]+)"/.exec(allMessagesText(body))?.[1] ?? null
}

/** A `write` tool call of the fake model. */
function writeCall(path: string, content: string) {
  return { name: 'write', arguments: { path, content } }
}

/** Contents of a spec's workflow.json. */
function readWorkflow(specDir: string): any {
  return JSON.parse(readFileSync(join(specDir, 'workflow.json'), 'utf-8'))
}

/** Open a spec's page from the Specs panel. */
async function openSpec(window: Page, slug: string): Promise<void> {
  await openCustomizeEntry(window, 'Specs')
  await window.locator('[data-list-role="specs"]').locator(`[data-spec-name="${slug}"]`).click()
  await expect(window.getByRole('tablist', { name: 'Spec documents' })).toBeVisible()
}

test('writes requirements in EARS form from templates and flags criteria that are not (KR-69)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  const specDir = await createSpecFromPanel(window, roots, { name: 'Note sharing', slug: 'note-sharing', description: 'Share a note by link' })

  // The starter requirements.md is the EARS template
  const requirements = readFileSync(join(specDir, 'requirements.md'), 'utf-8')
  expect(requirements).toContain('## Introduction')
  expect(requirements).toContain('Share a note by link')
  expect(requirements).toContain('**User Story:** As a <role>, I want <capability>, so that <benefit>')
  expect(requirements).toContain('1. WHEN <trigger> THEN THE <system> SHALL <response>')
  expect(requirements).toContain('2. IF <unwanted condition> THEN THE <system> SHALL <response>')

  // The Spec agent is told to write EARS criteria from the same templates
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const writeTurn = chatRequests().find(r => lastUserText(r.body).includes('Write the feature spec'))!
  const system = systemPromptText(writeTurn.body)
  expect(system).toContain('EARS')
  expect(system).toContain('WHEN <trigger> THEN THE <system> SHALL <response>')
  expect(system).toContain('WHERE <feature is included> THE <system> SHALL <response>')

  // The spec page's Requirements tab checks the criteria and offers the templates
  await openSpec(window, 'note-sharing')
  const check = window.getByTestId('ears-check')
  // Criteria that still have the template's blanks do not count as written
  await expect(check.getByText('0 of 3 acceptance criteria are in EARS form')).toBeVisible()
  await expect(check.getByText('3 acceptance criteria still have blanks of the template to fill in')).toBeVisible()
  for (const pattern of ['event', 'unwanted', 'state', 'optional', 'ubiquitous', 'complex']) {
    await expect(check.locator(`[data-ears-pattern="${pattern}"]`)).toBeVisible()
  }
  await expect(check.getByRole('button', { name: 'Copy the Event-driven template' })).toBeVisible()
  await expectAccessible(window)

  // Criteria written outside EARS are flagged, live, when the file changes
  writeFileSync(join(specDir, 'requirements.md'), [
    '# Requirements Document: Note sharing',
    '',
    '## Introduction',
    '',
    'Share a note by link.',
    '',
    '## Requirements',
    '',
    '### Requirement 1: Share link',
    '',
    '**User Story:** As a writer, I want a share link, so that others can read my note',
    '',
    '#### Acceptance Criteria',
    '',
    '1. WHEN the writer clicks Share THEN THE system SHALL copy a read-only link',
    '2. The link should expire',
    '',
  ].join('\n'))
  await expect(check.getByText('1 of 2 acceptance criteria are in EARS form')).toBeVisible({ timeout: 15_000 })
  await expect(check.locator('[data-ears-issue="1.2"]')).toContainText('uses "should" instead of SHALL')

  expect(pageErrors).toEqual([])
})

test('the Bug Fix agent writes a bugfix spec: current, expected and unchanged behaviour, root cause (KR-71)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  const BUG = 'Export crashes on empty notes'
  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    if (lastMessageRole(body) === 'tool') return { content: 'I wrote bugfix.md. Please review it.' }
    const dir = specRequestPath(body)
    if (!dir || !lastUserText(body).includes(BUG)) return undefined
    return {
      toolCalls: [{
        name: 'write',
        arguments: {
          path: `${dir}/bugfix.md`,
          content: [
            `# Bugfix Document: ${BUG}`,
            '',
            '## Summary',
            '',
            'Exporting an empty note crashes the app.',
            '',
            '## Current Behaviour',
            '',
            '### Steps to Reproduce',
            '',
            '1. Create an empty note',
            '2. Choose Export > Markdown',
            '',
            'The app throws "Cannot read properties of undefined (reading \'blocks\')".',
            '',
            '## Expected Behaviour',
            '',
            '1. WHEN the user exports an empty note THEN THE system SHALL write an empty Markdown file',
            '',
            '## Unchanged Behaviour',
            '',
            'Notes with content export exactly as before.',
            '',
            '## Root Cause',
            '',
            '`exportNote()` in export.ts reads `note.body.blocks` without checking that `body` exists (high confidence).',
            '',
          ].join('\n'),
        },
      }],
    }
  }

  // KR-27 / KR-71: the Bug Fix workflow is the Bug Fix mode of the mode chip
  await chooseMode(window, 'bugfix')
  await useExecuteMode(window)
  await sendPrompt(window, BUG)

  // Its first message starts a bugfix spec: bugfix.md, the fix design and the fix tasks
  const slug = 'export-crashes-on-empty-notes'
  await expect.poll(() => findSpecDir(roots, slug)).not.toBeNull()
  const specDir = findSpecDir(roots, slug)!
  expect(existsSync(join(specDir, 'requirements.md'))).toBe(false)
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8')).toContain('## Regression Risk')
  expect(readFileSync(join(specDir, 'tasks.md'), 'utf-8')).toContain('Write a failing test that reproduces the bug')

  // The agent writes bugfix.md with the four sections
  await expect(transcriptMessage(window, 'I wrote bugfix.md. Please review it.')).toBeVisible({ timeout: 90_000 })
  const firstTurn = chatRequests().find(r => lastUserText(r.body).includes(BUG))!
  expect(systemPromptText(firstTurn.body)).toContain('<mode slug="bugfix" name="Bug Fix">')
  expect(allMessagesText(firstTurn.body)).toContain('<spec_request type="bugfix"')
  await expect.poll(() => readFileSync(join(specDir, 'bugfix.md'), 'utf-8')).toContain('## Root Cause')
  expect(toolResultTexts(chatRequests().at(-1)!.body).join('\n')).not.toMatch(/blocked/i)

  // The spec page's Bugfix tab checks the four sections
  await openSpec(window, slug)
  const check = window.getByTestId('bugfix-check')
  await expect(check.getByText('4 of 4 sections written')).toBeVisible()
  await expect(check.locator('[data-bugfix-section="current"]')).toContainText('Written, with 2 steps to reproduce')
  for (const section of ['current', 'expected', 'unchanged', 'rootCause']) {
    await expect(check.locator(`[data-bugfix-section="${section}"]`)).toHaveAttribute('data-complete', 'true')
  }

  // A Bug spec started from the panel "+" also uses the bugfix layout and the Bug Fix agent
  const panelDir = await createSpecFromPanel(window, roots, { name: 'Search ignores accents', slug: 'search-ignores-accents', description: 'Searching cafe does not find café', type: 'Bug' })
  const panelBugfix = readFileSync(join(panelDir, 'bugfix.md'), 'utf-8')
  expect(panelBugfix).toContain('Searching cafe does not find café')
  expect(panelBugfix).toContain('## Unchanged Behaviour')
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'bugfix')
  await openSpec(window, 'search-ignores-accents')
  await expect(window.getByTestId('bugfix-check').getByText('0 of 4 sections written')).toBeVisible()

  expect(pageErrors).toEqual([])
})

test('Requirements-First: design.md is locked until the user approves requirements.md in the chat (KR-67)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  const REQUEST = 'Share notes by link'
  let dir = ''
  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const user = lastUserText(body)
    if (lastMessageRole(body) === 'tool') {
      if (user.includes(REQUEST)) return { content: 'I wrote requirements.md. Please review it and approve it.' }
      if (user.includes('go ahead')) return { content: 'I wrote design.md. Please review it and approve it.' }
      return undefined
    }
    if (user.includes(REQUEST)) {
      dir = specRequestPath(body) ?? ''
      if (!dir) return undefined
      // The agent writes requirements.md, then tries to run ahead to design.md
      return { toolCalls: [
        writeCall(`${dir}/requirements.md`, '# Requirements Document: Share notes\n\n## Requirements\n\n### Requirement 1: Link\n\n#### Acceptance Criteria\n\n1. WHEN the user clicks Share THEN THE system SHALL copy a link\n'),
        writeCall(`${dir}/design.md`, '# Design Document: Share notes\n\nEARLY DESIGN\n'),
      ] }
    }
    if (user.includes('go ahead') && dir) return { toolCalls: [writeCall(`${dir}/design.md`, '# Design Document: Share notes\n\nAPPROVED DESIGN\n')] }
    return undefined
  }

  // Settings → Modes → New spec workflow: Requirements first (with Ask, the default, the agent asks first)
  await window.evaluate(() => globalThis.window.electronAPI.setSpecDefaultWorkflow('requirements-first'))
  await chooseMode(window, 'spec')
  await useExecuteMode(window)
  await sendPrompt(window, REQUEST)

  // The spec runs Requirements-First, bound to this chat
  await expect(transcriptMessage(window, 'I wrote requirements.md. Please review it and approve it.')).toBeVisible({ timeout: 90_000 })
  const specDir = findSpecDir(roots, 'share-notes-by-link')!
  expect(readWorkflow(specDir)).toMatchObject({ flow: 'requirements-first', approvals: {} })
  expect(readWorkflow(specDir).sessionId).toBeTruthy()

  // requirements.md was written; design.md was blocked by the gate, even in Execute mode
  expect(readFileSync(join(specDir, 'requirements.md'), 'utf-8')).toContain('copy a link')
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8')).not.toContain('EARLY DESIGN')
  const gated = toolResultTexts(chatRequests().at(-1)!.body).join('\n')
  expect(gated).toContain('waiting for the user to approve requirements.md')

  // The spec page shows requirements.md waiting for approval and design.md / tasks.md locked
  await openSpec(window, 'share-notes-by-link')
  const bar = window.getByTestId('spec-workflow')
  await expect(bar).toHaveAttribute('data-current-phase', 'requirements')
  await expect(bar.locator('[data-workflow-phase="design"]')).toHaveAttribute('data-state', 'locked')
  await expect(bar.getByText('Waiting for your approval of requirements.md')).toBeVisible()
  // The page uses the panel's full width, not the 680px detail column
  const widths = await bar.evaluate(el => ({
    bar: el.getBoundingClientRect().width,
    panel: el.closest('[data-slot="scroll-area"]')!.getBoundingClientRect().width,
    // Inside the panel, less its scrollbar
    inner: el.closest('[data-slot="scroll-area-viewport"]')!.clientWidth,
  }))
  expect(widths.panel).toBeGreaterThan(760)
  expect(widths.bar).toBeGreaterThan(widths.inner - 60)

  // Return to this spec's bound chat by identity; Recents no longer displays mode badges.
  // Approving in the chat unlocks design.md and tells the agent to write it.
  await window.locator(`[data-session-id="${readWorkflow(specDir).sessionId}"]`).first().click()
  const before = chatRequests().length
  await sendPrompt(window, 'Looks good, go ahead')
  await expect(transcriptMessage(window, 'I wrote design.md. Please review it and approve it.')).toBeVisible({ timeout: 90_000 })
  const approvalTurn = chatRequests().slice(before).find(r => lastUserText(r.body).includes('go ahead'))!
  expect(allMessagesText(approvalTurn.body)).toContain('<spec_gate spec="share-notes-by-link" approved="requirements.md" next="design.md">')
  expect(readWorkflow(specDir).approvals.requirements).toBeTruthy()
  await expect.poll(() => readFileSync(join(specDir, 'design.md'), 'utf-8')).toContain('APPROVED DESIGN')

  await openSpec(window, 'share-notes-by-link')
  await expect(bar).toHaveAttribute('data-current-phase', 'design')
  await expect(bar.locator('[data-workflow-phase="requirements"]')).toHaveAttribute('data-state', 'approved')

  expect(pageErrors).toEqual([])
})

test('Design-First: a Low-Level Design comes first, and Approve on the spec page unlocks requirements.md (KR-68)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  let dir = ''
  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const user = lastUserText(body)
    if (lastMessageRole(body) === 'tool') {
      if (user.includes('Draft both documents')) return { content: 'I wrote design.md. Please review it and approve it.' }
      if (user.includes('I approve design.md')) return { content: 'I wrote requirements.md from the design.' }
      return undefined
    }
    if (user.includes('Draft both documents')) {
      return { toolCalls: [
        writeCall(`${dir}/design.md`, '# Design Document: Payments\n\n## Modules and Files\n\nLLD CONTENT\n'),
        writeCall(`${dir}/requirements.md`, '# Requirements Document: Payments\n\nEARLY REQUIREMENTS\n'),
      ] }
    }
    if (user.includes('I approve design.md')) {
      return { toolCalls: [writeCall(`${dir}/requirements.md`, '# Requirements Document: Payments\n\nDERIVED REQUIREMENTS\n')] }
    }
    return undefined
  }

  // The "+" dialog offers Requirements-First and Design-First; Design-First asks High-Level or Low-Level
  const specDir = await createSpecFromPanel(window, roots, { name: 'Payments', slug: 'payments', description: 'Pay for a plan by card', flow: 'Design-First', designLevel: 'Low-Level' })
  dir = specDir
  expect(readWorkflow(specDir)).toMatchObject({ flow: 'design-first', designLevel: 'low-level', approvals: {} })
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8')).toContain('Low-Level Design')

  // The agent is asked for the design first, and its spec context carries the workflow
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const firstTurn = chatRequests().find(r => lastUserText(r.body).includes('start with design.md as a Low-Level Design'))!
  expect(allMessagesText(firstTurn.body)).toContain('<spec_workflow flow="design-first" design_level="low-level">')
  await expect.poll(() => readWorkflow(specDir).sessionId).toBeTruthy()

  // requirements.md is locked until design.md is approved
  await useExecuteMode(window)
  await sendPrompt(window, 'Draft both documents now')
  await expect(transcriptMessage(window, 'I wrote design.md. Please review it and approve it.')).toBeVisible({ timeout: 90_000 })
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8')).toContain('LLD CONTENT')
  expect(readFileSync(join(specDir, 'requirements.md'), 'utf-8')).not.toContain('EARLY REQUIREMENTS')
  expect(toolResultTexts(chatRequests().at(-1)!.body).join('\n')).toContain('waiting for the user to approve design.md')

  // The spec page lists Design first and approves it with its button
  await openSpec(window, 'payments')
  const tabs = window.getByRole('tablist', { name: 'Spec documents' }).getByRole('tab')
  await expect(tabs.first()).toContainText('Design')
  const bar = window.getByTestId('spec-workflow')
  await expect(bar).toHaveAttribute('data-flow', 'design-first')
  await expect(bar).toContainText('Low-Level Design')
  await expect(bar).toHaveAttribute('data-current-phase', 'design')
  await bar.getByRole('button', { name: 'Approve design.md' }).click()

  // The approval goes to the spec's chat, which now may write requirements.md
  await expect(transcriptMessage(window, 'I wrote requirements.md from the design.')).toBeVisible({ timeout: 90_000 })
  expect(readWorkflow(specDir).approvals.design).toBeTruthy()
  await expect.poll(() => readFileSync(join(specDir, 'requirements.md'), 'utf-8')).toContain('DERIVED REQUIREMENTS')
  const approveTurn = chatRequests().find(r => lastUserText(r.body).includes('I approve design.md'))!
  expect(lastUserText(approveTurn.body)).toContain('requirements.md')

  // An approved document can be reopened for changes, which locks the later ones again
  await openSpec(window, 'payments')
  await expect(bar).toHaveAttribute('data-current-phase', 'requirements')
  await bar.getByRole('button', { name: 'Reopen design.md for changes' }).click()
  await expect(bar).toHaveAttribute('data-current-phase', 'design')
  expect(readWorkflow(specDir).approvals).toEqual({})

  expect(pageErrors).toEqual([])
})

test('Analyze Requirements reports inconsistencies, ambiguities and missing edge cases (KR-70)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  const specDir = await createSpecFromPanel(window, roots, { name: 'Note sharing', slug: 'note-sharing', description: 'Share a note by link' })
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  writeFileSync(join(specDir, 'requirements.md'), [
    '# Requirements Document: Note sharing',
    '',
    '## Introduction',
    '',
    'Share a note by link.',
    '',
    '## Requirements',
    '',
    '### Requirement 1: Share link',
    '',
    '**User Story:** As a writer, I want a share link, so that others can read my note',
    '',
    '#### Acceptance Criteria',
    '',
    '1. WHEN the writer clicks Share THEN THE system SHALL copy a read-only link to the clipboard',
    '2. WHEN the writer clicks Share THEN THE system SHALL NOT copy a read-only link to the clipboard',
    '3. WHEN a reader opens the link THEN THE system SHALL show the note quickly',
    '4. THE system SHALL keep links for 30 days',
    '5. THE system SHALL keep links for 7 days',
    '',
  ].join('\n'))

  await openSpec(window, 'note-sharing')
  const panel = window.getByTestId('requirements-analysis')
  await expect(panel).toHaveAttribute('data-analyzed', 'false')
  await panel.getByRole('button', { name: 'Analyze Requirements' }).click()
  await expect(panel).toHaveAttribute('data-analyzed', 'true')
  await expect(panel.getByText('1 requirements, 5 acceptance criteria, 4 findings')).toBeVisible()

  // Inconsistencies: a contradiction and clashing limits
  const inconsistencies = panel.locator('[data-analysis-category="inconsistency"]')
  await expect(inconsistencies).toContainText('Inconsistencies (2)')
  await expect(inconsistencies.locator('[data-criterion="1.2"]')).toContainText('Criteria 1.1 and 1.2 contradict each other')
  await expect(inconsistencies.locator('[data-criterion="1.5"]')).toContainText('different limits')
  // Ambiguities: vague wording
  await expect(panel.locator('[data-analysis-category="ambiguity"] [data-criterion="1.3"]')).toContainText('vague term "quickly"')
  // Missing edge cases: only the happy path is specified
  await expect(panel.locator('[data-analysis-category="missing-edge-case"]')).toContainText('unwanted-behaviour criterion')

  // The report follows the file: fixing the contradiction removes it
  writeFileSync(join(specDir, 'requirements.md'), readFileSync(join(specDir, 'requirements.md'), 'utf-8')
    .replace('2. WHEN the writer clicks Share THEN THE system SHALL NOT copy a read-only link to the clipboard\n', '')
    .replace('3. WHEN a reader', '2. WHEN a reader').replace('4. THE system', '3. THE system').replace('5. THE system', '4. THE system'))
  await expect(panel.getByText('1 requirements, 4 acceptance criteria, 3 findings')).toBeVisible({ timeout: 15_000 })
  await expect(inconsistencies).toContainText('Inconsistencies (1)')

  // "Analyze with agent" hands the report to the spec's chat for a review against the code
  const before = chatRequests().length
  await panel.getByRole('button', { name: 'Analyze with agent' }).click()
  await expect.poll(() => chatRequests().slice(before).some(r => lastUserText(r.body).includes('Analyze the requirements of the spec "note-sharing"')), { timeout: 90_000 }).toBe(true)
  const turn = chatRequests().slice(before).find(r => lastUserText(r.body).includes('Analyze the requirements of the spec "note-sharing"'))!
  const text = lastUserText(turn.body)
  expect(text).toContain('**Missing edge cases**')
  expect(text).toContain('Criteria 1.3 and 1.4 give different limits')
  expect(allMessagesText(turn.body)).toContain('<spec_context name="note-sharing"')
  expect(systemPromptText(turn.body)).toContain('<spec_agent>')

  expect(pageErrors).toEqual([])
})

test('runs tasks.md on the Tasks Conductor: Run all Tasks in parallel waves with live status, and one task (KR-74, KR-75)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  // Each task's session works for a moment, so the live statuses can be seen
  respond = (body) => {
    const user = lastUserText(body)
    const task = /Implement task (\d+) /.exec(user)?.[1]
    if (task) return { content: `Task ${task} is implemented and its tests pass.`, delayMs: 2_500 }
    return undefined
  }

  const specDir = await createSpecFromPanel(window, roots, { name: 'Checkout', slug: 'checkout', description: 'Pay for the cart' })
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const tasksPath = join(specDir, 'tasks.md')
  writeFileSync(tasksPath, [
    '# Implementation Plan',
    '',
    '- [ ] 1. Add the order model',
    '  - _Requirements: 1.1_',
    '- [ ] 2. Build the payment API',
    '  - _Depends: 1_',
    '- [ ] 3. Build the checkout page',
    '  - _Depends: 1_',
    '- [ ] 4. End-to-end checkout test',
    '  - _Depends: 2, 3_',
    '',
  ].join('\n'))

  await openSpec(window, 'checkout')
  await window.getByRole('tablist', { name: 'Spec documents' }).getByRole('tab', { name: /Tasks/ }).click()
  const panel = window.getByTestId('spec-tasks')
  // KR-75: the dependency graph gives three waves; 2 and 3 run side by side
  await expect(panel.getByText('4 tasks to do, in 3 parallel waves')).toBeVisible()
  const waveOf = (id: string) => panel.locator(`[data-task-id="${id}"] [data-wave]`)
  await expect(waveOf('1')).toHaveText('Wave 1')
  await expect(waveOf('2')).toHaveText('Wave 2')
  await expect(waveOf('3')).toHaveText('Wave 2')
  await expect(waveOf('4')).toHaveText('Wave 3')

  // KR-74: Run all Tasks; tasks.md shows queued and in-progress tasks live
  await panel.getByRole('button', { name: 'Run all Tasks' }).click()
  await expect(panel).toHaveAttribute('data-running', 'true')
  await expect.poll(() => readFileSync(tasksPath, 'utf-8')).toContain('- [-] 1. Add the order model')
  expect(readFileSync(tasksPath, 'utf-8')).toContain('- [~] 4. End-to-end checkout test')
  await expect(panel.locator('[data-task-id="1"]')).toHaveAttribute('data-status', 'in_progress')
  await expect(panel.locator('[data-task-id="4"]')).toHaveAttribute('data-status', 'queued')

  // Wave 2 runs both of its tasks at the same time
  await expect.poll(() => {
    const md = readFileSync(tasksPath, 'utf-8')
    return md.includes('- [x] 1.') && md.includes('- [-] 2.') && md.includes('- [-] 3.')
  }, { timeout: 60_000 }).toBe(true)
  await expect(panel.locator('[data-task-id="2"]')).toHaveAttribute('data-status', 'in_progress')
  await expect(panel.locator('[data-task-id="3"]')).toHaveAttribute('data-status', 'in_progress')

  // Then the last wave, and every box is ticked
  await expect.poll(() => readFileSync(tasksPath, 'utf-8'), { timeout: 90_000 }).toMatch(/- \[x\] 1\.[\s\S]*- \[x\] 2\.[\s\S]*- \[x\] 3\.[\s\S]*- \[x\] 4\./)
  await expect(panel).toHaveAttribute('data-running', 'false', { timeout: 30_000 })
  await expect(panel.getByText('Every task is done')).toBeVisible()
  const implemented = () => chatRequests().map(r => /Implement task (\d+) /.exec(lastUserText(r.body))?.[1]).filter(Boolean)
  expect(new Set(implemented())).toEqual(new Set(['1', '2', '3', '4']))

  // Run one task: only that task runs
  writeFileSync(tasksPath, `${readFileSync(tasksPath, 'utf-8')}- [ ] 5. Add a receipt email\n`)
  const row = panel.locator('[data-task-id="5"]')
  await expect(row).toHaveAttribute('data-status', 'not_started', { timeout: 15_000 })
  const before = implemented().length
  await row.getByRole('button', { name: 'Run task 5 Add a receipt email' }).click()
  await expect(row).toHaveAttribute('data-status', 'in_progress')
  await expect.poll(() => readFileSync(tasksPath, 'utf-8'), { timeout: 60_000 }).toContain('- [x] 5. Add a receipt email')
  expect(implemented().slice(before).filter(id => id !== '5')).toEqual([])

  expect(pageErrors).toEqual([])
})

test('Quick Spec writes requirements, design and tasks in one pass without approval gates (KR-72)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  const REQUEST = 'Export notes as PDF'
  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    if (lastMessageRole(body) === 'tool') return lastUserText(body).includes(REQUEST) ? { content: 'The Quick Spec is written: 1 requirement, a design and 2 tasks.' } : undefined
    const dir = specRequestPath(body)
    if (!dir || !lastUserText(body).includes(REQUEST)) return undefined
    // All three documents in one turn: nothing is held back by a gate
    return { toolCalls: [
      writeCall(`${dir}/requirements.md`, '# Requirements Document: PDF export\n\n## Requirements\n\n### Requirement 1: Export\n\n#### Acceptance Criteria\n\n1. WHEN the user chooses Export as PDF THEN THE system SHALL save the note as a PDF file\n'),
      writeCall(`${dir}/design.md`, '# Design Document: PDF export\n\nQUICK DESIGN\n'),
      writeCall(`${dir}/tasks.md`, '# Implementation Plan\n\n- [ ] 1. Render the note to PDF\n- [ ] 2. Add the Export as PDF menu item\n  - _Depends: 1_\n'),
    ] }
  }

  // The Quick Spec workflow is the Quick Spec mode of the mode chip
  await chooseMode(window, 'quick-spec')
  await useExecuteMode(window)
  await sendPrompt(window, REQUEST)

  await expect(transcriptMessage(window, 'The Quick Spec is written: 1 requirement, a design and 2 tasks.')).toBeVisible({ timeout: 90_000 })
  const specDir = findSpecDir(roots, 'export-notes-as-pdf')!
  expect(readWorkflow(specDir)).toMatchObject({ flow: 'quick' })
  const firstTurn = chatRequests().find(r => lastUserText(r.body).includes(REQUEST))!
  expect(systemPromptText(firstTurn.body)).toContain('<mode slug="quick-spec" name="Quick Spec">')
  expect(allMessagesText(firstTurn.body)).toContain('<spec_request type="feature" flow="quick"')
  expect(toolResultTexts(chatRequests().at(-1)!.body).join('\n')).not.toContain('waiting for the user to approve')
  expect(readFileSync(join(specDir, 'requirements.md'), 'utf-8')).toContain('save the note as a PDF file')
  expect(readFileSync(join(specDir, 'design.md'), 'utf-8')).toContain('QUICK DESIGN')
  expect(readFileSync(join(specDir, 'tasks.md'), 'utf-8')).toContain('Add the Export as PDF menu item')

  // Its page shows no approval steps
  await openSpec(window, 'export-notes-as-pdf')
  const bar = window.getByTestId('spec-workflow')
  await expect(bar).toHaveAttribute('data-flow', 'quick')
  await expect(bar).toContainText('No approval steps')
  await expect(bar.getByRole('button', { name: /^Approve/ })).toHaveCount(0)

  // The Specs panel "+" offers Quick Spec too, which starts the Quick Spec agent
  const panelDir = await createSpecFromPanel(window, roots, { name: 'Tags', slug: 'tags', description: 'Tag notes', flow: 'Quick Spec' })
  expect(readWorkflow(panelDir)).toMatchObject({ flow: 'quick' })
  await expect(composerAgent(window)).toHaveAttribute('data-composer-agent', 'quick-spec')
  await expect.poll(() => chatRequests().some(r => lastUserText(r.body).includes('Write the Quick Spec') && lastUserText(r.body).includes('Tag notes') && systemPromptText(r.body).includes('<quick_spec_agent>')), { timeout: 90_000 }).toBe(true)

  expect(pageErrors).toEqual([])
})

test('Sync Files ticks the tasks the code already implements (KR-72, KR-76)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  respond = (body) => {
    if (!lastUserText(body).includes('Sync the task list of the spec "orders"')) return undefined
    return { content: [
      'Task 1 is in src/orders/model.ts with tests; task 2 is half done.',
      '```json',
      '{"done": ["1"], "partial": ["2"], "notes": {"1": "src/orders/model.ts defines Order, tested in model.test.ts", "2": "the list endpoint exists but has no paging"}}',
      '```',
    ].join('\n') }
  }

  const specDir = await createSpecFromPanel(window, roots, { name: 'Orders', slug: 'orders', description: 'List orders' })
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  const tasksPath = join(specDir, 'tasks.md')
  writeFileSync(tasksPath, [
    '# Implementation Plan',
    '',
    '- [ ] 1. Add the order model',
    '  - _Files: src/orders/model.ts_',
    '- [ ] 2. Add the orders list endpoint with paging',
    '- [ ] 3. Show the orders page',
    '',
  ].join('\n'))

  await openSpec(window, 'orders')
  await window.getByRole('tablist', { name: 'Spec documents' }).getByRole('tab', { name: /Tasks/ }).click()
  const panel = window.getByTestId('spec-tasks')
  await panel.getByRole('button', { name: 'Sync Files' }).click()

  // The check runs read-only in its own session; the app ticks what it found implemented
  await expect.poll(() => readFileSync(tasksPath, 'utf-8'), { timeout: 90_000 }).toContain('- [x] 1. Add the order model')
  const md = readFileSync(tasksPath, 'utf-8')
  expect(md).toContain('- [ ] 2. Add the orders list endpoint with paging')
  expect(md).toContain('- [ ] 3. Show the orders page')
  const result = panel.getByTestId('sync-result')
  await expect(result).toContainText('Marked as done: 1')
  await expect(result.locator('[data-sync-note="2"]')).toContainText('partly implemented')
  await expect(result.locator('[data-sync-note="2"]')).toContainText('no paging')
  await expect(panel.locator('[data-task-id="1"]')).toHaveAttribute('data-status', 'done')
  await expect(panel.locator('[data-task-id="2"]')).toHaveAttribute('data-status', 'not_started')

  const syncTurn = chatRequests().find(r => lastUserText(r.body).includes('Sync the task list of the spec "orders"'))!
  const prompt = lastUserText(syncTurn.body)
  expect(prompt).toContain('- 1: 1 Add the order model')
  expect(prompt).toContain('Files: src/orders/model.ts')
  expect(prompt).toContain('do not change any file')

  expect(pageErrors).toEqual([])
})
