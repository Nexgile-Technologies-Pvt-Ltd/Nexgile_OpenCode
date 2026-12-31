/** A report can go into a public issue: whatever a system says or holds, only its kind and its length stand there (RDY-4). */
import { describe, expect, test } from 'bun:test'
import type { Json, ModelAnswer } from '../../contracts/index.ts'
import { type HttpLine, IndexAway, type IndexStore, StoreProblem } from '../../search/stores/index.ts'
import { openIndexToProve } from '../../testing/to-prove/indexes.ts'
import { type IndexDoor, indexPlan } from '../indexes/plan.ts'
import { type ModelDoor, modelPlan } from '../models/plan.ts'
import { Proof, type ProofPlan, type ProofSaid } from '../proof.ts'
import { proofText, sayApart, triedBy } from '../index.ts'
import { type Apart, versionIn } from '../results.ts'
import { sameValue } from '../values.ts'

/** Stands wherever a company has something of its own. */
const OURS = 'Quillfeather-4711'
async function checked(plan: ProofPlan): Promise<{ text: string; screen: string }> {
  const said: ProofSaid[] = []
  const report = await new Proof(plan, { tell: (one) => said.push(one), patienceMs: 0 }).run()
  return { text: `${proofText(report, 'real_account')}\n${JSON.stringify(report)}\n${JSON.stringify(triedBy(report, 'real_account'))}`, screen: JSON.stringify(said) }
}
const plan = (run: ProofPlan['steps'][number]['run']): ProofPlan => ({ kind: 'database', system: 'postgresql', title: 'PostgreSQL', steps: [{ step: 'sign_in', run }], version: () => null, isWhole: false })

describe('two values that are not the same', () => {
  test.each([
    [OURS, 'another', 'text of 17 signs', 'text of 7 signs'], [471_100.25, 1, 'number of 8 digits', 'number of 1 digits'], [OURS, null, 'text of 17 signs', 'nothing'], [true, false, 'yes or no', 'yes or no'],
    [[OURS, OURS], [OURS], 'list of 2', 'list of 1'], [{ [OURS]: OURS }, OURS, 'record of 1 fields', 'text of 17 signs'],
  ] as Array<[Json, Json, string, string]>)('%j and %j', (wanted, got, ours, theirs) => {
    const apart: Apart[] = []
    sameValue(wanted, got, 'text', { apart: (what, at, one, other) => void apart.push({ what, at, ours: one, theirs: other }) })
    expect(apart).toEqual([expect.objectContaining({ at: 'text', ours, theirs })])
    expect(apart.map(sayApart).join()).not.toContain('Quill')
  })
})

test('an index of the company: neither its name, its fields, its texts nor its address', async () => {
  const { door, size, close } = await openIndexToProve('weaviate', 'read')
  try {
    const { text } = await checked(indexPlan({ door, size, parts: 100, makes: async () => {}, isGone: async () => {} }))
    expect(text).toContain('| reads parts | works |')
    const known: string[] = []
    await door.run({ timeoutMs: 5_000, signal: AbortSignal.timeout(5_000) }, async (store, line, signal) => {
      const look = await store.look(line, door.index!, signal)
      known.push(door.index!, ...(await store.some(line, { index: door.index!, fields: door.fields!, look, also: [] }, 20, signal)).flatMap(({ id, values }) => [id, ...Object.values(values).filter((one) => typeof one === 'string' && one.length > 3)] as string[]))
    })
    expect(known.length).toBeGreaterThan(40)
    expect(known.filter((one) => text.toLowerCase().includes(one.toLowerCase()))).toEqual([])
  } finally {
    await close()
  }
}, 30_000)

test.each([
  ['a refusal', () => new StoreProblem('no_field', `There is no field "${OURS}".`)], ['a wrong sign-in', () => new IndexAway('sign_in_needed', `The account ${OURS} is not let in.`, false)],
  ['a store that is away', () => new IndexAway('away', `${OURS} does not answer.`, true)],
])('%s: whoever sits there reads the sentence, and the report has the code alone', async (_, problem) => {
  const broken = { title: 'Qdrant', can: () => ({ words: null, meaning: false, write: false }), look: () => Promise.reject(problem()) } as unknown as IndexStore<HttpLine>
  const door: IndexDoor = { system: 'qdrant', title: 'Qdrant', use: 'read', index: OURS, fields: { text: OURS } as never, texts: false, keepsFiles: null, run: (_around, work) => work(broken, {} as HttpLine, AbortSignal.timeout(1_000)) as never }
  const { text, screen } = await checked(indexPlan({ door, size: 8, makes: async () => {}, isGone: async () => {} }))
  expect(screen).toContain(OURS)
  expect(text).not.toContain(OURS)
  expect(text).toMatch(/no_field|sign_in_needed|away/)
})
test('a model that repeats what it was told, and refuses with a sentence', async () => {
  const says = (answer: Partial<ModelAnswer>): ModelDoor => ({ system: 'anthropic', title: 'Anthropic', ask: () => () => Promise.resolve(answer as ModelAnswer), seen: () => Promise.resolve([]), sees: true, contextTokens: 8_000, isKeyless: false, ends: null, today: '2027-01-04' })
  const { text, screen } = await checked(modelPlan({ door: says({ kind: 'failed', code: 'bad_request', message: `The deployment ${OURS} does not know that.`, retryAfterMs: null, model: null, usage: null, costUsd: '0' } as never), mayCost: true }))
  expect(screen).toContain(OURS)
  expect(text).not.toContain(OURS)
})
test('an error that nobody expected ends the check, and is no part of a report', async () => {
  await expect(checked(plan(() => Promise.reject(new TypeError(OURS))))).rejects.toThrow(OURS)
})

test('the version is the number alone, and not the machine behind it', () => {
  expect(['PostgreSQL 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)', '8.4.7', '10.11.6-MariaDB-log', 'Oracle AI Database 26ai Free', 'BigQuery', null, undefined, 7].map(versionIn)).toEqual(['16.16', '8.4.7', '10.11.6', '26', null, null, null, null])
})
