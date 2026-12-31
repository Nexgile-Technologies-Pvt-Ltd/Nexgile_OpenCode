/**
 * WHL-1, for a run with runner containers: a scripted model that reads a product and makes its tree with one feature (`title`) that has all of
 * the code, and writes that branch. The answers have the forms of `platform-api/src/specs/recovery/__tests__/shop.ts`, whose parser reads the prompts.
 */
import { askedOf } from '../../../../platform-api/src/specs/recovery/__tests__/shop.ts'
import type { FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { offeredToolName } from '../../../../electron/e2e/support/fake-llm-server.ts'
import { promptOf, stepOf, type Body } from './scripted-prompt.ts'
import { expect, type clientOf } from './specs-fixtures.ts'

type PlatformClient = ReturnType<typeof clientOf>

const JOB = '# Specs agent job: '
const block = (language: string, value: unknown): FakeTurn => ({ content: `Sorted.\n\n\`\`\`${language}\n${JSON.stringify(value)}\n\`\`\`` })

/** What the readers and the agent of the tree answer; null: something else is asked. */
export function treeTurn(body: Body, title: string): FakeTurn | null {
  const text = promptOf(body, JOB)
  if (text === null || !/^# Specs agent job: (what do people do with this part|what do these documents say|where do the documents of a product|one tree|the last corrections of a tree)/.test(text)) return null
  const asked = askedOf(text)
  const does = `Customers do this: ${title}.`
  if (asked.step === 'code' || asked.step === 'documents') return block('product-part', { features: [{ name: title, does, under: null, from: asked.items.map((i) => i.key), says: [] }], shared: [], leftOut: [] })
  if (asked.step === 'tree') return block('product-tree', { features: [{ code: 'ORD', name: title, does, under: null, from: asked.findings.map((f) => f.id), page: asked.pages.find((p) => p.name === title)?.key }], shared: [], leftOut: [] })
  if (asked.step === 'repair') return block('product-tree-repair', { names: asked.names.map((code) => ({ code, name: `${title} once more` })), places: [] })
  return asked.step === 'compare' ? block('product-tree-differs', { compared: asked.features.map((f) => ({ feature: f.code, about: 'What is said of it?', a: f.documents[0], aSays: 'this', b: f.found[0], bSays: 'this', verdict: 'same' })) }) : null
}

/** What the agent does that writes the branch, with `page` as what it proposes besides its title; null: something else is asked. */
export function branchTurn(body: Body, project: string, title: string, page: Record<string, unknown> = { markdown: '## Overview\n\nA customer orders a basket.\n' }): FakeTurn | null {
  if (promptOf(body, '## This answer writes one branch of the tree of a long run') === null) return null
  const [readSkill, propose] = [offeredToolName(body, /read_skill$/), offeredToolName(body, /propose_document$/)]
  const step = stepOf(body)
  if (step > 1 || !readSkill || !propose) return { content: 'The documents of this branch are proposed.' }
  // a document is proposed only by who read its writing rules, and a branch without one is tried again minutes later
  if (step === 0) return { toolCalls: [{ name: readSkill, arguments: { project, skill: 'requirements-writing-rules' } }] }
  return { toolCalls: [{ name: propose, arguments: { type: 'feature', title, summary: 'What a customer does', ...page } }] }
}

/** Waits until the product is read, and says yes to its tree, as the person whose client this is. */
export async function approveTree(client: PlatformClient, at: { orgId: string; projectId: string; runId: string }): Promise<void> {
  const run = async () => client.call('specs.recovery.get', { params: at })
  await expect.poll(async () => (await run()).state, { timeout: 300_000, message: 'the product is read' }).toBe('planned')
  const { version } = await client.call('specs.recovery.tree.get', { params: at })
  await client.call('specs.recovery.tree.approve', { params: at, body: { version } })
}
