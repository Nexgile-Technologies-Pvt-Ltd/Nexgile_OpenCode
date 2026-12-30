/**
 * Property-based tests generated from a spec's requirements (E5-9).
 *
 * Row: KR-77 (property-based tests derived from requirements). On a spec's Requirements tab the
 * user chooses "Generate property tests": every acceptance criterion becomes a correctness
 * property in properties.md, an agent writes one property-based test per property with the
 * project's library (fast-check here), runs them and records each result in properties.md, and
 * the spec page lists the properties with their results.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, transcriptMessage } from './support/setup'
import { isWritten } from './support/files'

const REPLY = 'Done with this step.'
const SUMMARY = 'Property tests written: 2 pass, 1 fails, 1 is not testable.'

let llm: FakeLlmServer
let respond: ((body: any) => FakeTurn | undefined) | undefined

test.beforeEach(async () => {
  respond = undefined
  llm = await startFakeLlmServer({ reply: REPLY, respond: body => respond?.(body) })
})

test.afterEach(async () => {
  await llm.close()
})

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

async function openSpec(window: Page, slug: string): Promise<void> {
  await openCustomizeEntry(window, 'Specs')
  await window.locator('[data-list-role="specs"]').locator(`[data-spec-name="${slug}"]`).click()
  await expect(window.getByRole('tablist', { name: 'Spec documents' })).toBeVisible()
}

const REQUIREMENTS = [
  '# Requirements Document: Cart',
  '',
  '## Introduction',
  '',
  'A shopping cart.',
  '',
  '## Requirements',
  '',
  '### Requirement 1: Add items',
  '',
  '**User Story:** As a shopper, I want to add items, so that I can buy them',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the shopper adds an item THEN THE cart SHALL contain that item',
  '2. IF the quantity is zero or negative THEN THE cart SHALL reject the item',
  '',
  '### Requirement 2: Totals',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHILE the cart is not empty THE cart SHALL show a total equal to the sum of line totals',
  '2. WHERE discounts are enabled THE cart SHALL apply at most one discount code',
  '',
].join('\n')

test('generates property-based tests from a spec\'s requirements and shows their results (KR-77)', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  const roots = [profile.home, profile.configDir]
  await completeOnboardingWithFakeLlm(window, llm)

  // A feature spec whose requirements have four EARS criteria, in a fast-check project
  await openCustomizeEntry(window, 'Specs')
  await window.getByRole('button', { name: 'New spec' }).first().click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Spec name' }).fill('Cart')
  await dialog.getByRole('textbox', { name: 'Description' }).fill('A shopping cart')
  await dialog.getByRole('button', { name: 'Create spec' }).click()
  await expect.poll(() => findSpecDir(roots, 'cart')).not.toBeNull()
  const specDir = findSpecDir(roots, 'cart')!
  const projectRoot = dirname(dirname(dirname(specDir)))
  await expect(transcriptMessage(window, REPLY)).toHaveText(REPLY, { timeout: 90_000 })
  writeFileSync(join(specDir, 'requirements.md'), REQUIREMENTS)
  writeFileSync(join(projectRoot, 'package.json'), JSON.stringify({ name: 'cart', devDependencies: { 'fast-check': '^3.0.0', typescript: '^5.0.0' } }, null, 2))

  // The agent writes the tests and records each property's result in properties.md
  const propertiesPath = join(specDir, 'properties.md')
  const testPath = join(projectRoot, 'src', 'cart.property.test.ts')
  let prompt = ''
  respond = (body) => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const user = lastUserText(body)
    if (!user.includes('Write property-based tests for the spec in .nexgile/specs/cart')) return undefined
    if (lastMessageRole(body) === 'tool') return { content: SUMMARY }
    prompt = user
    const recorded = readFileSync(propertiesPath, 'utf-8')
      .replace(/(### P1\.1\n[\s\S]*?)- Test: _not written yet_\n- Status: _not run_/, '$1- Test: src/cart.property.test.ts › "P1.1: an added item is in the cart"\n- Status: passed (100 runs)')
      .replace(/(### P1\.2\n[\s\S]*?)- Test: _not written yet_\n- Status: _not run_/, '$1- Test: src/cart.property.test.ts › "P1.2: non-positive quantities are rejected"\n- Status: failed (counterexample: quantity = 0 was accepted)')
      .replace(/(### P2\.1\n[\s\S]*?)- Test: _not written yet_\n- Status: _not run_/, '$1- Test: src/cart.property.test.ts › "P2.1: total is the sum of lines"\n- Status: passed (100 runs)')
      .replace(/(### P2\.2\n[\s\S]*?)- Status: _not run_/, '$1- Status: not testable: discounts are not implemented yet')
    return { toolCalls: [
      { name: 'write', arguments: { path: testPath, content: "import fc from 'fast-check'\n// P1.1 (Requirement 1, criterion 1.1)\n" } },
      { name: 'write', arguments: { path: propertiesPath, content: recorded } },
    ] }
  }

  // The Requirements tab offers the optional property-based tests
  await openSpec(window, 'cart')
  const panel = window.getByTestId('spec-property-tests')
  await expect(panel).toContainText('Optional: turn each acceptance criterion into a correctness property')
  await panel.getByRole('button', { name: 'Generate property tests' }).click()

  // properties.md: one correctness property per acceptance criterion
  await expect.poll(() => isWritten(propertiesPath)).toBe(true)
  const written = readFileSync(propertiesPath, 'utf-8')
  expect(written).toContain('# Correctness properties: cart')
  for (const id of ['P1.1', 'P1.2', 'P2.1', 'P2.2']) expect(written).toContain(`### ${id}`)
  expect(written).toContain('For every input or state in which the quantity is zero or negative, the cart shall reject the item')

  // A chat with the agent opens; approve its file writes if it asks
  const summary = transcriptMessage(window, SUMMARY)
  await expect.poll(async () => {
    const allow = window.getByRole('button', { name: 'Yes', exact: true })
    if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => undefined)
    return summary.isVisible()
  }, { timeout: 90_000 }).toBe(true)
  expect(prompt).toContain('fast-check (TypeScript)')
  expect(prompt).toContain('.nexgile/specs/cart/properties.md')
  expect(prompt).toContain('do not weaken the property to make it pass')
  expect(prompt).not.toContain('not installed yet')
  expect(readFileSync(testPath, 'utf-8')).toContain("import fc from 'fast-check'")

  // The spec page lists each property with the result the agent recorded
  await openSpec(window, 'cart')
  await expect(panel).toContainText('Passed: 2 · Failed: 1 · Not testable: 1 · Not run: 0', { timeout: 15_000 })
  await expect(panel.locator('[data-property-id="P1.1"]')).toHaveAttribute('data-status', 'passed')
  await expect(panel.locator('[data-property-id="P1.2"]')).toHaveAttribute('data-status', 'failed')
  await expect(panel.locator('[data-property-id="P1.2"]')).toContainText('counterexample: quantity = 0 was accepted')
  await expect(panel.locator('[data-property-id="P1.2"]')).toContainText('src/cart.property.test.ts')
  await expect(panel.locator('[data-property-id="P2.1"]')).toHaveAttribute('data-status', 'passed')
  await expect(panel.locator('[data-property-id="P2.2"]')).toHaveAttribute('data-status', 'not_testable')
  await expect(panel.locator('[data-property-id="P2.2"]')).toContainText('discounts are not implemented yet')
  await expect(panel.getByRole('button', { name: 'Generate again' })).toBeVisible()

  expect(pageErrors).toEqual([])
})
