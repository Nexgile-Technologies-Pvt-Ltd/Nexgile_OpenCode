/**
 * Examples that must stay right (SAF-2, docs/agents/content-rules.md#examples-that-must-stay-right): a text, and what has to become of it. They run
 * with each change of the rules, and a version with a broken one is approved only by somebody who says why.
 *
 * An example can hold a word of a secret list, or words of a real letter. So it is stored encrypted, and whoever only reads the rules sees that it
 * is there and whether it is right, and not its text.
 */
import { addRules, type ExampleResult, RULE_BEGINNINGS, type RuleExample, RuleExampleSchema } from '@nexgile/agent-spec/content-rules'
import type { OrgTx } from '@nexgile/db'
import {
  type StudioContentRulesPage, STUDIO_RULE_TRY_LIMITS as L, type StudioContentRulesSeen, type StudioRuleExample, type StudioRuleExampleConflict, type StudioRuleExampleRun, type StudioRuleExamples, type StudioRuleExamplesThen,
  type StudioRuleExampleText,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { person } from '../projects/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { type RulesActor, rulesOf, seal, seesSecrets, unseal } from './env.ts'
import * as db from './examples-store.ts'
import type { ExampleRow } from './examples-store.ts'
import { pageOf, save } from './service.ts'
import { lockRules, newestSigned, openVersion } from './store.ts'
import type { KeptExample } from './text-checks.ts'

export const EXAMPLE_LABEL = 'studio-rule-example'
const encoder = new TextEncoder()
const bytesOf = (example: RuleExample): Uint8Array => encoder.encode(JSON.stringify(example))

export async function openExamples(env: Pick<ReleaseEnv, 'decryptForOrg'>, tx: OrgTx, rows: readonly ExampleRow[]): Promise<KeptExample[]> {
  const examples: KeptExample[] = []
  for (const { id, revision, sealed } of rows) {
    examples.push({ id, revision, example: JSON.parse(new TextDecoder().decode(await unseal(env, tx, EXAMPLE_LABEL, id, new Uint8Array(sealed)))) as RuleExample })
  }
  return examples
}

const exampleJson = ({ id, revision, beginning, changedBy, changedByName, changedAt }: ExampleRow, example: RuleExample | null): StudioRuleExample => ({
  id, revision, example, beginning, changed: { by: person(changedBy, changedByName), at: changedAt.toISOString() },
})

export async function examplesOf(env: ReleaseEnv, tx: OrgTx, actor: RulesActor): Promise<StudioRuleExamples> {
  const rows = await db.listExamples(tx)
  const opened = seesSecrets(actor) ? await openExamples(env, tx, rows) : null
  return { examples: rows.map((row, i) => exampleJson(row, opened?.[i]!.example ?? null)), mayWrite: actor.mayWrite }
}

/** What a run says of each example, for whoever asks. */
export const runsFor = (actor: RulesActor, examples: readonly KeptExample[], results: readonly ExampleResult[]): StudioRuleExampleRun[] =>
  results.map((result, i) => ({ id: examples[i]!.id, revision: examples[i]!.revision, state: result.state, faults: result.state === 'broken' && seesSecrets(actor) ? result.faults : [] }))

/** The examples as they were when somebody looked at all of them, and how they ended. */
export interface ExamplesLookedAt {
  examples: ReadonlyArray<{ id: string; revision: number }>
  then: StudioRuleExamplesThen
}

export const lookedAt = (examples: readonly KeptExample[], results: readonly ExampleResult[]): ExamplesLookedAt => ({
  examples: examples.map(({ id, revision }) => ({ id, revision })),
  then: { of: examples.length, broken: results.filter(({ state }) => state === 'broken').length, notRun: results.filter(({ state }) => state === 'not_run').length },
})

// ── steps ────────────────────────────────────────────────────────────────────

const over = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })
const refuse = (reason: StudioRuleExampleConflict['reason'], message: string, example: StudioRuleExample) => new ApiError('conflict', message, { details: { reason, example } satisfies StudioRuleExampleConflict })
const gone = () => new ApiError('not_found', 'There is no such example.')

function readExample(written: StudioRuleExampleText): RuleExample {
  const read = RuleExampleSchema.safeParse(written)
  if (read.success) return read.data
  throw new ApiError('validation_failed', 'Something in this example is wrong.', { details: read.error.issues.slice(0, 50).map(({ path, message }) => ({ path: path.join('.'), message })) })
}

/** The characters of its text as the schema counts them: an emoji is one. */
const charsOf = ({ text }: { text: string }) => Array.from(text).length

function checkRoom(kept: ReadonlyArray<Pick<ExampleRow, 'chars'>>, more: ReadonlyArray<{ chars: number }>): void {
  if (kept.length + more.length > L.examples) throw over('studio_rule_examples', L.examples, `An organisation can have at most ${L.examples} examples. Delete those that nobody needs.`)
  if ([...kept, ...more].reduce((sum, { chars }) => sum + chars, 0) > L.examplesChars) throw over('studio_rule_examples_chars', L.examplesChars, `The texts of all examples together can have at most ${L.examplesChars} characters. Delete those that nobody needs.`)
}

const recordChange = (env: ReleaseEnv, tx: OrgTx, actor: RulesActor, details: AuditDetailsOf<'studio.rules.examples_changed'>): Promise<void> =>
  env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.rules.examples_changed', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...actor.meta, details }, tx)

/** The same text at the same place is one example: two of them could want different things. */
const isAbout = (a: RuleExample, b: RuleExample): boolean => a.text === b.text && a.place === b.place
const isSame = (a: RuleExample, b: RuleExample): boolean => JSON.stringify(RuleExampleSchema.parse(a)) === JSON.stringify(RuleExampleSchema.parse(b))
const THERE = 'This text is an example already. Change that one.'

async function allHeld(env: ReleaseEnv, tx: OrgTx): Promise<Array<{ row: ExampleRow; example: RuleExample }>> {
  await lockRules(tx)
  const rows = await db.listExamples(tx)
  const opened = await openExamples(env, tx, rows)
  return rows.map((row, i) => ({ row, example: opened[i]!.example }))
}

export async function addExample(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, body: StudioRuleExampleText): Promise<StudioRuleExample> {
  const example = readExample(body)
  const kept = await allHeld(env, tx)
  const same = kept.find((one) => isAbout(one.example, example))
  if (same) {
    // a second press
    if (isSame(same.example, example)) return exampleJson(same.row, same.example)
    throw refuse('example_there', THERE, exampleJson(same.row, same.example))
  }
  const [id, chars] = [Bun.randomUUIDv7(), charsOf(example)]
  checkRoom(kept.map(({ row }) => row), [{ chars }])
  await db.insertExample(tx, { id, chars, sealed: await seal(env, tx, EXAMPLE_LABEL, id, bytesOf(example)), from: null }, { userId: actor.userId, at: new Date(env.now()) })
  await recordChange(env, tx, actor, { added: 1, changed: 0, deleted: 0, of: kept.length + 1, beginning: null })
  return exampleJson((await db.findExample(tx, id))!, example)
}

export async function changeExample(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, id: string, body: { revision: number; example: StudioRuleExampleText }): Promise<StudioRuleExample> {
  const example = readExample(body.example)
  const kept = await allHeld(env, tx)
  const before = kept.find(({ row }) => row.id === id)
  if (!before) throw gone()
  if (isSame(before.example, example)) return exampleJson(before.row, before.example)
  if (before.row.revision !== body.revision) throw refuse('example_changed', 'Somebody changed this example meanwhile. Look at it again.', exampleJson(before.row, before.example))
  const same = kept.find((one) => one !== before && isAbout(one.example, example))
  if (same) throw refuse('example_there', THERE, exampleJson(same.row, same.example))
  const chars = charsOf(example)
  checkRoom(kept.filter((one) => one !== before).map(({ row }) => row), [{ chars }])
  await db.updateExample(tx, id, { sealed: await seal(env, tx, EXAMPLE_LABEL, id, bytesOf(example)), chars, userId: actor.userId, at: new Date(env.now()) })
  await recordChange(env, tx, actor, { added: 0, changed: 1, deleted: 0, of: kept.length, beginning: null })
  return exampleJson((await db.findExample(tx, id))!, example)
}

/** One that is not there, or is another organisation's, is not found: as everywhere. A page takes that for deleted. */
export async function deleteExample(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, id: string): Promise<void> {
  await lockRules(tx)
  if (!(await db.deleteExample(tx, id))) throw gone()
  await recordChange(env, tx, actor, { added: 0, changed: 0, deleted: 1, of: await db.countExamples(tx), beginning: null })
}

/**
 * Puts a ready beginning into the draft, or begins one with it: its rules on top of what is there, never looser, and its examples. Pressed twice, it changes
 * nothing the second time.
 */
export async function beginWith(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, name: string, seen: StudioContentRulesSeen): Promise<StudioContentRulesPage> {
  const beginning = RULE_BEGINNINGS.find(({ id }) => id === name)
  if (!beginning) throw new ApiError('not_found', 'There is no such ready beginning.')
  const kept = await allHeld(env, tx)
  const open = await openVersion(tx)
  const from = open ?? (await newestSigned(tx))
  const before = from ? await rulesOf(env, tx, from) : {}
  const { sets, ...own } = before
  const beside = sets && { sets }
  const rules = { ...addRules(own, beginning.rules), ...beside }
  // `save` says when somebody was faster, or when the version waits for a second person
  if (JSON.stringify({ ...addRules(own, {}), ...beside }) !== JSON.stringify(rules)) await save(env, tx, actor, { ...seen, rules })

  const taken = new Set(kept.flatMap(({ row }) => (row.beginning === beginning.id ? [row.beginningNumber] : [])))
  const added = beginning.examples.flatMap((example, i) => (taken.has(i + 1) || kept.some((one) => isAbout(one.example, example)) ? [] : [{ example, number: i + 1, chars: charsOf(example) }]))
  checkRoom(kept.map(({ row }) => row), added)
  const at = new Date(env.now())
  for (const { example, number, chars } of added) {
    const id = Bun.randomUUIDv7()
    await db.insertExample(tx, { id, chars, sealed: await seal(env, tx, EXAMPLE_LABEL, id, bytesOf(example)), from: { beginning: beginning.id, number } }, { userId: actor.userId, at })
  }
  if (added.length > 0) await recordChange(env, tx, actor, { added: added.length, changed: 0, deleted: 0, of: kept.length + added.length, beginning: beginning.id })
  return pageOf(env, tx, actor)
}
