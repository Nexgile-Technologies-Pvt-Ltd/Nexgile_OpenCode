/** Rules of a feature document and a spec's change of one of them (IMP-3), for the suites that need a pair of ids. */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { createRuleChange, featureRules } from '../../src/specs/feature-rules.ts'
import type { SpecsChangeActor, SpecsContext } from '../../src/specs/store.ts'

/** Give a document its text, as a new revision, without the co-editing service. */
export async function writeMarkdown(tx: OrgTx, documentId: string, markdown: string): Promise<void> {
  await tx.named('tests.write_markdown')`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${createHash('sha256').update(markdown).digest('hex')}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where org_id = ${tx.orgId} and id = ${documentId}`
}

export const RULE_FEATURE = (words: string) => `# Checkout\n\n## Requirements\n\n- REQ-PAY-001 ${words}\n\n## Behaviour and rules\n\n- A cart is kept for a day.\n`
export const RULE_REQUIREMENTS = (words: string) => `# Requirements\n\n## Requirement 1: Pay\n\n### Acceptance criteria\n\n1.1 ${words}\n`

/** A feature with two rules and the spec's criterion 1.1 that changes the first of them. */
export async function aRuleChange(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  ids: { featureId: string; specId: string; requirementsId: string },
  words = { rule: 'The system shall take cards up to 100 euros.', criterion: 'The system shall take cards up to 500 euros.' },
): Promise<{ ruleId: string; changeId: string }> {
  await writeMarkdown(tx, ids.featureId, RULE_FEATURE(words.rule))
  await writeMarkdown(tx, ids.requirementsId, RULE_REQUIREMENTS(words.criterion))
  const { list } = await featureRules(tx, ids.featureId, new Date(ctx.now()), { certainty: true })
  const ruleId = list.items[0]!.id
  const { change } = await createRuleChange(tx, ctx, actor, ids.specId, { criterionId: '1.1', ruleId, action: 'change', reason: null })
  return { ruleId, changeId: change.id }
}
