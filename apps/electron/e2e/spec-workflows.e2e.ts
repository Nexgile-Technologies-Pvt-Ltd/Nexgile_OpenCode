/**
 * Spec workflows (E5-2 to E5-7): EARS requirements, bugfix specs, Requirements-First and
 * Design-First flows with approval gates, Analyze Requirements, running tasks.md with live
 * status, Quick Spec and Sync Files.
 *
 * Rows: KR-69 (EARS), KR-71 (bugfix specs).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastMessageRole, lastUserText, startFakeLlmServer, systemPromptText, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt, transcriptMessage } from './support/setup'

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
  await window.getByRole('button', { name: /^Permission Mode:/ }).click()
  await window.getByRole('option', { name: /^Execute/ }).click()
  await expect(window.getByRole('button', { name: 'Permission Mode: Execute' })).toBeVisible()
}

/** Choose an agent in the composer's agent picker. */
async function chooseAgent(window: Page, name: RegExp): Promise<void> {
  await window.getByRole('button', { name: 'Agent' }).click()
  await window.getByRole('listbox', { name: 'Agent' }).getByRole('option', { name }).click()
  await window.keyboard.press('Escape')
}

/** The spec folder the server created for this turn (from its <spec_request> context). */
function specRequestPath(body: any): string | null {
  return /<spec_request [^>]*path="([^"]+)"/.exec(allMessagesText(body))?.[1] ?? null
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
  await expect(check.getByText('3 of 3 acceptance criteria are in EARS form')).toBeVisible()
  for (const pattern of ['event', 'unwanted', 'state', 'optional', 'ubiquitous', 'complex']) {
    await expect(check.locator(`[data-ears-pattern="${pattern}"]`)).toBeVisible()
  }
  await expect(check.getByRole('button', { name: 'Copy the Event-driven template' })).toBeVisible()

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

  // KR-27 / KR-71: the Bug Fix agent is a built-in agent of the composer's picker
  await chooseAgent(window, /Bug Fix/)
  await expect(window.getByRole('button', { name: 'Agent' })).toHaveAttribute('data-agent', 'bugfix')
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
  expect(systemPromptText(firstTurn.body)).toContain('<bugfix_agent>')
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
  await expect(window.getByRole('button', { name: 'Agent' })).toHaveAttribute('data-agent', 'bugfix')
  await openSpec(window, 'search-ignores-accents')
  await expect(window.getByTestId('bugfix-check').getByText('0 of 4 sections written')).toBeVisible()

  expect(pageErrors).toEqual([])
})
