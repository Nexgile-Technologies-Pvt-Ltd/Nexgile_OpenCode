/** A shop with a page about returns, and what the tests of "everything connected" (LNK-2 to LNK-4) connect to it. */
import { createHash, randomUUID } from 'node:crypto'
import { editorSpec, seedDocument, type EditorSpec } from './spec-editor.ts'
import { clientOf, expect, setNewScreens, type SpecsTeam } from './specs-fixtures.ts'

export const EDDIE = 'editor@acme.test'
export const VICTOR = 'viewer@acme.test'
export const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

export const SAID = 'We take everything back within 14 days.'
export const REQUIREMENTS = `# Requirements: Returns

## Introduction

A buyer sends something back.

## Requirements

### Requirement 1: Ask for a return

**User Story:** As a buyer, I want to send something back, so that I only pay for what I keep.

#### Acceptance Criteria

1. WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the return.
2. WHEN the order is a gift THE SYSTEM SHALL ask for the giver.
3. WHEN the parcel is lost THE SYSTEM SHALL ask the carrier.
`

export interface Shop {
  team: SpecsTeam
  target: EditorSpec
  at: { orgId: string; projectId: string }
  requirements: string
}
export async function shop(team: SpecsTeam, key = 'CNX'): Promise<Shop> {
  const target = await editorSpec(team, { [EDDIE]: 'editor', [VICTOR]: 'viewer' }, key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await setNewScreens(team, true)
  return { team, target, at: { orgId: team.orgId, projectId: target.project.id }, requirements: target.documents.requirements! }
}
export async function aFile(s: Shop, name: string, text: string, contentType = 'text/markdown'): Promise<string> {
  const client = clientOf(s.team)
  const bytes = Buffer.from(text)
  const files = [{ name, contentType, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }]
  const to = (await client.call('specs.knowledge.project.upload', { params: s.at, body: { files } }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: s.team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: s.team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return to.fileId
}
export const aSource = (s: Shop, anchor: string, fileId: string, quote: string) =>
  clientOf(s.team).call('specs.sources.create', { params: { orgId: s.team.orgId, documentId: s.requirements }, body: { anchor, target: { kind: 'knowledge', fileId, quote } } }, { idempotencyKey: randomUUID() })
export const anItem = (s: Shop, title: string, requirementIds?: string[]) => clientOf(s.team).call('specs.workItems.create', { params: s.at, body: { title, specId: s.target.spec.id, ...(requirementIds ? { requirementIds } : {}) } })
export async function aTest(s: Shop, title: string, anchor: string): Promise<{ id: string; key: string }> {
  const body = { title, status: 'active' as const, steps: [{ action: 'Ask for a return', expected: 'It is accepted' }], criteria: [`${s.target.spec.slug}:${anchor}`] }
  return (await clientOf(s.team).call('specs.testCases.create', { params: s.at, body }, { idempotencyKey: randomUUID() })).testCase
}
export async function results(s: Shop, of: ReadonlyArray<{ id: string; result: 'pass' | 'fail' }>): Promise<void> {
  const client = clientOf(s.team)
  const org = { orgId: s.team.orgId }
  const made = await client.call('specs.testRuns.create', { params: s.at, body: { name: 'Release 4', caseIds: of.map((t) => t.id) } })
  await client.call('specs.testRuns.start', { params: { ...org, runId: made.run.id } })
  const { items } = await client.call('specs.testRuns.executions', { params: { ...org, runId: made.run.id }, query: { limit: 100, groupBy: 'none' } })
  for (const one of items) {
    const { execution } = await client.call('specs.testExecutions.get', { params: { ...org, executionId: one.id } })
    await client.call('specs.testExecutions.update', { params: { ...org, executionId: one.id }, body: { version: execution.version, result: of.find((t) => t.id === one.caseId)!.result, comment: 'By hand' } })
  }
}
