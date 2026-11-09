/**
 * Spec workflows (E5-2 to E5-7): EARS requirements, bugfix specs, Requirements-First and
 * Design-First flows with approval gates, Analyze Requirements, running tasks.md with live
 * status, Quick Spec and Sync Files.
 *
 * Rows: KR-69 (EARS).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, transcriptMessage } from './support/setup'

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
