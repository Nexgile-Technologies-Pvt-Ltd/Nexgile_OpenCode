/**
 * FND-06 (#457), live: the spec and steering model moved to `@nexgile/spec-model`, and the desktop
 * app reads specs and steering through it. DeepSeek drives the app, and each check compares what
 * the app did with what the package says, so the app and the package cannot drift apart:
 *
 * - Steering front matter (now js-yaml `safeLoad` in the package, gray-matter before): a BOM and
 *   CRLF file, a comment-only front matter and a `!!js/function` tag reach the model by the
 *   inclusion `parseSteeringContent` reads, and the Steering panel shows the same inclusion.
 * - Specs: the starter documents the app writes are `buildStarterDocument`'s, the checkpoint card
 *   counts what `parseSpec` and `specCheckpointCounts` count in DeepSeek's requirements.md, and
 *   Proceed records the approval in a `workflow.json` that `parseWorkflowState` reads.
 *
 * Both tests need DEEPSEEK_API_KEY and skip without it.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { parseWorkflowState, specMetaFromWorkflowState } from '@nexgile/spec-model'
import { specCheckpointCounts } from '@nexgile/spec-model/checkpoint'
import { parseSpec } from '@nexgile/spec-model/grammar'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { expect, test } from './support/fixtures'
import type { AppProfile } from './support/app'
import { lastUserText, type RecordedRequest } from './support/fake-llm-server'
import { pickMode } from './support/modes'
import { DEEPSEEK_MODEL, startRealModelProxy, type RealModelProxy } from './support/real-model-proxy'
import { completeOnboardingWithFakeLlm, openCustomizeEntry, sendPrompt } from './support/setup'
import { steeringRow } from './support/steering'

let proxy: RealModelProxy | undefined

test.afterEach(async ({}, testInfo) => {
  // On a failure, what DeepSeek did: the tools it called and each answer's size, status and timing
  if (proxy && testInfo.status !== testInfo.expectedStatus) {
    console.log('[spec-model-live] tool calls:', JSON.stringify(proxy.toolCalls().map(c => c.name)))
    console.log('[spec-model-live] responses:', JSON.stringify(proxy.responses))
  }
  await proxy?.close()
  proxy = undefined
})

/** A trusted project folder as the workspace's working directory, then a new chat in it. */
async function openProjectChat(window: Page, profile: AppProfile, project: string): Promise<void> {
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
}

/** Bypass permissions: DeepSeek's file writes run without asking (deleting files still asks). */
async function bypassPermissions(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

const isAgentRequest = (r: RecordedRequest) => r.body?.stream === true && Array.isArray(r.body?.tools) && r.body.tools.length > 0

/** Send a prompt, wait until the turn ends, and return the agent request that carried it. */
async function promptAndWait(window: Page, prompt: string): Promise<RecordedRequest> {
  const before = proxy!.requests.length
  await sendPrompt(window, prompt)
  const carried = () => proxy!.requests.slice(before).find(r => isAgentRequest(r) && lastUserText(r.body).includes(prompt))
  await expect.poll(() => !!carried(), { timeout: 120_000 }).toBe(true)
  await expect(window.getByRole('button', { name: 'Stop response' })).toHaveCount(0, { timeout: 180_000 })
  return carried()!
}

const STEERING: Record<string, { text: string; codeword: string }> = {
  // A BOM, CRLF line ends and a YAML comment inside the front matter
  tech: { text: '﻿---\r\ninclusion: always\r\n# a comment\r\n---\r\nThe project codeword is MAPLE-4417.\r\n', codeword: 'MAPLE-4417' },
  // A quoted description with a colon
  ops: { text: '---\ninclusion: manual\ndescription: "Deploy rules: read before a release"\n---\nThe deploy codeword is CEDAR-9021.\n', codeword: 'CEDAR-9021' },
  // Front matter holding only a comment: no keys, so the default inclusion
  notes: { text: '---\n# only a comment\n---\nThe notes codeword is BIRCH-3380.\n', codeword: 'BIRCH-3380' },
  // A js-yaml 3 code tag: the safe schema refuses it, the lines are read leniently and no code runs
  evil: { text: '---\nrun: !!js/function "function () { return 1 }"\ninclusion: manual\ndescription: Hidden rules\n---\nThe hidden codeword is ASPEN-7752.\n', codeword: 'ASPEN-7752' },
}

const PANEL_LABEL = { always: 'Always', manual: 'Manual', auto: 'Auto', fileMatch: 'File match' } as const

test('DeepSeek gets the steering files by the inclusion @nexgile/spec-model reads from their front matter', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(480_000)
  const project = join(profile.home, 'project')
  const steeringDir = join(project, '.nexgile', 'steering')
  mkdirSync(steeringDir, { recursive: true })
  for (const [name, { text }] of Object.entries(STEERING)) writeFileSync(join(steeringDir, `${name}.md`), text)

  // What the package reads, pinned: a change to the parser that moves a file fails here first
  const parsed = Object.fromEntries(Object.entries(STEERING).map(([name, { text }]) => [name, parseSteeringContent(text)]))
  expect(Object.fromEntries(Object.entries(parsed).map(([name, p]) => [name, p.inclusion]))).toEqual({ tech: 'always', ops: 'manual', notes: 'always', evil: 'manual' })
  expect(parsed.evil!.warning).toContain('not valid YAML')
  expect(parsed.ops!.description).toBe('Deploy rules: read before a release')

  proxy = await startRealModelProxy({ apiKey: apiKey! })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)

  // The always files reach DeepSeek, the manual ones are only listed
  const first = await promptAndWait(window, 'Reply with every codeword your steering rules give you, and nothing else.')
  const firstText = lastUserText(first.body)
  for (const [name, { codeword }] of Object.entries(STEERING)) {
    if (parsed[name]!.inclusion === 'always') expect(firstText).toContain(codeword)
    else expect(firstText).not.toContain(codeword)
  }
  expect(firstText).toContain('#ops (manual, workspace): Deploy rules: read before a release')
  await expect(window.getByText(/MAPLE-4417/).last()).toBeVisible()
  await expect(window.getByText(/BIRCH-3380/).last()).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('spec-model-live-steering-always.png') })

  // A manual file arrives when the message names it
  const manual = await promptAndWait(window, 'Use #ops and reply with only the deploy codeword.')
  expect(lastUserText(manual.body)).toContain('CEDAR-9021')
  expect(lastUserText(manual.body)).not.toContain('ASPEN-7752')
  await expect(window.getByText(/CEDAR-9021/).last()).toBeVisible()

  // The Steering panel shows each file with the same inclusion
  await openCustomizeEntry(window, 'Steering')
  for (const name of Object.keys(STEERING)) {
    await expect(steeringRow(window, name, PANEL_LABEL[parsed[name]!.inclusion])).toBeVisible()
  }
  await window.screenshot({ path: test.info().outputPath('spec-model-live-steering-panel.png') })
  expect(pageErrors).toEqual([])
})

/** `1 requirement · 2 acceptance criteria`, as en.json's chat.specCheckpoint.counts.* words it. */
function requirementsCountsText(requirements: number, criteria: number): string {
  return `${requirements} requirement${requirements === 1 ? '' : 's'} · ${criteria} acceptance criteri${criteria === 1 ? 'on' : 'a'}`
}

test('DeepSeek writes a spec the app and @nexgile/spec-model read the same way', async ({ launch, profile }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  proxy = await startRealModelProxy({ apiKey: apiKey! })
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, proxy, DEEPSEEK_MODEL)
  await openProjectChat(window, profile, project)
  await bypassPermissions(window)
  await pickMode(window, 'spec')
  await sendPrompt(window, 'A tiny command line tool that counts the lines of a text file. Keep the spec very small: one requirement with two acceptance criteria.')

  // Spec mode asks for the workflow first; the app creates the spec for the one picked
  const workflowQuestion = window.locator('[data-user-question="followup"]').filter({ visible: true })
  await expect(workflowQuestion).toBeVisible({ timeout: 180_000 })
  await workflowQuestion.getByRole('button', { name: /Requirements-First/ }).click()

  const card = window.locator('[data-spec-checkpoint="requirements"]').filter({ visible: true })
  await expect(card).toBeVisible({ timeout: 300_000 })
  const name = await card.getAttribute('data-spec-checkpoint-name')
  expect(name).toBeTruthy()
  const specDir = join(project, '.nexgile', 'specs', name!)
  const read = (file: string) => readFileSync(join(specDir, file), 'utf-8')

  // The documents of later phases are still the package's starter documents (the gate keeps them)
  expect(read('design.md')).toBe(buildStarterDocument('design', name!, undefined, 'feature'))
  expect(read('tasks.md')).toBe(buildStarterDocument('tasks', name!, undefined, 'feature'))

  // The card counts what the package counts in DeepSeek's requirements.md
  const state = parseWorkflowState(JSON.parse(read('workflow.json')))
  expect(state).not.toBeNull()
  const meta = specMetaFromWorkflowState(state!)
  expect(meta).toMatchObject({ type: 'feature', workflow: 'requirements-first' })
  const doc = parseSpec(name!, { requirements: read('requirements.md'), design: read('design.md'), tasks: read('tasks.md') }, meta)
  const counts = specCheckpointCounts(doc, 'requirements')
  expect(counts.requirements).toBeGreaterThan(0)
  expect(counts.criteria).toBeGreaterThan(0)
  await expect(card.locator('[data-spec-checkpoint-counts]')).toHaveText(requirementsCountsText(counts.requirements!, counts.criteria!))
  await expect(card.locator('[data-spec-checkpoint-path]')).toHaveText(`.nexgile/specs/${name}/requirements.md`)
  console.log(`[spec-model-live] ${name}: ${counts.requirements} requirement(s), ${counts.criteria} criteria`)
  await window.screenshot({ path: test.info().outputPath('spec-model-live-requirements-card.png') })

  // The Session details panel lies over the conversation once the spec preview takes the window's
  // right side; close it as a person would, so the card's Proceed can be clicked
  const details = window.getByRole('complementary', { name: 'Session details' })
  if (await details.count()) {
    await details.getByRole('button', { name: 'Close session details' }).click()
    await expect(details).toHaveCount(0)
  }

  // Proceed: workflow.json records the approval, and still reads as the same spec
  await window.locator('[data-spec-checkpoint-choice="proceedDesign"]').filter({ visible: true }).click()
  await expect.poll(() => Object.keys(parseWorkflowState(JSON.parse(read('workflow.json')))?.approvals ?? {}), { timeout: 60_000 }).toContain('requirements')
  const approved = parseWorkflowState(JSON.parse(read('workflow.json')))!
  expect(specMetaFromWorkflowState(approved)).toEqual(meta)
  await expect.poll(() => proxy!.toolCalls().filter(c => c.name === 'mcp__session__spec_checkpoint').map(c => c.arguments?.phase), { timeout: 120_000 }).toContain('requirements')
  expect(pageErrors).toEqual([])
})
