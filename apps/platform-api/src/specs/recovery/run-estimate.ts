/**
 * TIM-3: what the work of a long run costs with the models behind its word (docs/specs/recovery-runs.md, "What it will cost").
 *
 * - **Before anything is written**, it is the tokens that a requirement and a rule usually take (`TOKENS`), at the prices of the models that
 *   the word gives to the steps: what somebody entered for a server of their own, else the list prices of the provider, else what the last
 *   jobs with that model cost. A model whose price nobody knows is taken to cost what the usual ones do (`ASSUMED_USD`).
 * - **With each branch that is finished** it moves towards what the branches cost until now, and its range gets smaller. A branch that was
 *   written with another word counts by what that word costs, so a change of the word changes the estimate at once.
 */
import type { OrgTx } from '@nexgile/db'
import { MODEL_WORDS, type AiModelDetails, type LongWorkStep, type ModelBehindWord, type ModelWord, type RecoveryEstimate, type RecoveryTree, type RecoveryTreeFactors } from '@nexgile/platform-client'
import { orgConnectionTakesModelDetails } from '@nexgile/shared/config/org-ai-connections'
import { ASSUMED_TREE_RATES, isToWrite, PRODUCT_PAGE, TREE_MODEL_FACTORS, workOf } from '@nexgile/spec-model/product-tree'
import { chatModelsOf } from '../../modules/ai-settings/cowork-models.ts'
import { chosenWords, isSame, offerOf } from '../../modules/ai-settings/model-words.ts'
import { agentWorkspaceOf } from '../agent-jobs/readiness.ts'
import { tokenPrice, WRITTEN } from '../agent-jobs/token-price.ts'
import { verdictCosts } from '../rule-verdicts/store.ts'
import { ASSUMED_PAGE, RULES_MEASURED_FROM } from './estimate.ts'
import { productPagesLeft } from './product-pages.ts'
import { chooseModel, sortingModel } from './step-models.ts'
import type { RunRow } from './store.ts'
import { readFeatures } from './tree-store.ts'

/** Tokens: read for the first time, read again from the cache of the model, and written with what it thinks. */
interface Tokens {
  fresh: number
  again: number
  written: number
}
/** US dollars for a million of them. */
export type ModelPrice = Tokens

/** What the steps take for one requirement with its part of the design (`write`), and for one rule until it agrees with the code (`check`; about one in four is looked at again). */
export const TOKENS = {
  write: { write: { fresh: 15_000, again: 300_000, written: 5_000 } },
  check: { check: { fresh: 900, again: 0, written: 2_000 }, rewrite: { fresh: 250, again: 0, written: 600 }, last_check: { fresh: 300, again: 0, written: 800 } },
} as const satisfies Record<'write' | 'check', Partial<Record<LongWorkStep, Tokens>>>
type Part = keyof typeof TOKENS
const PARTS = Object.keys(TOKENS) as Part[]

/** The same in US dollars with a large model, while nobody knows what the models cost. Together they are the middle of `ASSUMED_TREE_RATES`. */
export const ASSUMED_USD: Record<Part, number> = { write: 0.0405, check: 0.012 }
/** How far the truth may be from the middle: before anything is measured, and at least. */
const WIDTH = 0.35
const LEAST_WIDTH = 0.12
/** So many rules say as much as one finished branch. */
const RULES_OF_A_BRANCH = 20
/** What is at work takes at least this part of a branch until it ends. */
const LEAST_LEFT = 0.1

export interface WordCosts {
  /** US dollars for one requirement, and for one rule. */
  usd: Record<ModelWord, Record<Part, number>>
  /** How long a requirement takes, compared with Strong. */
  minutes: Record<ModelWord, number>
}

const costOf = (price: ModelPrice, t: Tokens): number => (price.fresh * t.fresh + price.again * t.again + price.written * t.written) / 1e6

/** `modelOf`: the model of a step with a word; null: the default one, whatever the word is. */
export function wordCosts(modelOf: (word: ModelWord, step: LongWorkStep) => ModelBehindWord | null, priceOf: (model: ModelBehindWord) => ModelPrice | null): WordCosts {
  const steps = PARTS.flatMap((part) => Object.entries(TOKENS[part]).map(([step, tokens]) => ({ part, step: step as LongWorkStep, tokens })))
  const used = MODEL_WORDS.flatMap((word) => steps.map(({ step }) => modelOf(word, step)))
  // one model: a word changes nothing
  const isOne = used.every((m) => m === null || (used[0] !== null && isSame(m, used[0])))
  const prices = used.map((m) => (m ? priceOf(m) : null))
  const isKnown = prices.every((p) => p !== null && costOf(p, TOKENS.write.write) > 0)
  const usdOf = (word: ModelWord, part: Part): number => {
    if (!isKnown) return ASSUMED_USD[part] * (isOne ? 1 : TREE_MODEL_FACTORS[part === 'check' && word === 'recommended' ? 'quick' : word].usd)
    return steps.filter((s) => s.part === part).reduce((n, s) => n + costOf(priceOf(modelOf(word, s.step)!)!, s.tokens), 0)
  }
  const record = <T>(of: (word: ModelWord) => T) => Object.fromEntries(MODEL_WORDS.map((word) => [word, of(word)])) as Record<ModelWord, T>
  return { usd: record((word) => ({ write: usdOf(word, 'write'), check: usdOf(word, 'check') })), minutes: record((word) => (isOne ? 1 : TREE_MODEL_FACTORS[word].minutes)) }
}

/** What a run did until now. */
export interface WorkDone {
  /** The branches that ended, with the requirements that their features were taken to have, and what else they had to write counted like them. */
  branches: ReadonlyArray<{ requirements: number; usd: number; ms: number; word: ModelWord }>
  /** The rules that were checked, and how many the ended branches have. */
  rules: { checked: readonly CheckedRules[]; written: number }
}

/** Rules that were checked with one word; null: with the default model. */
export interface CheckedRules {
  word: ModelWord | null
  rules: number
  costUsd: number
}

export interface Rates {
  /** US dollars for one requirement, written and checked, by the word; how far from it the truth may be. */
  usd: Record<ModelWord, Record<Part, number>>
  minutes: Record<ModelWord, number>
  /** Rules that a requirement brings. */
  rules: number
  width: number
  basis: 'assumed' | 'measured'
}

/** Between what was thought and what is measured: after one branch half of each, after nine nine tenths. */
const between = (measured: number, n: number): number => (measured * n + 1) / (n + 1)

/** What the check of one rule costs with a word. What was checked with another word counts by what that word costs. */
export function ruleRate(costs: WordCosts, checked: readonly CheckedRules[], word: ModelWord): number {
  const rules = checked.reduce((n, c) => n + c.rules, 0)
  const usd = checked.reduce((n, c) => n + c.costUsd, 0)
  const thought = checked.reduce((n, c) => n + c.rules * costs.usd[c.word ?? 'recommended'].check, 0)
  return costs.usd[word].check * (usd > 0 && thought > 0 ? between(usd / thought, rules / RULES_OF_A_BRANCH) : 1)
}

export function ratesAfter(costs: WordCosts, done: WorkDone): Rates {
  const branches = done.branches.filter((b) => b.requirements > 0 && b.usd > 0)
  const n = branches.length
  const sum = (of: (b: WorkDone['branches'][number]) => number) => branches.reduce((all, b) => all + of(b), 0)
  const requirements = sum((b) => b.requirements)
  const written = n === 0 ? 1 : between(sum((b) => b.usd) / sum((b) => b.requirements * costs.usd[b.word].write), n)
  const time = n === 0 ? 1 : between(sum((b) => b.ms / 60_000) / sum((b) => b.requirements * costs.minutes[b.word] * ASSUMED_TREE_RATES.minutes), n)
  const { rules } = done
  const record = <T>(of: (word: ModelWord) => T) => Object.fromEntries(MODEL_WORDS.map((word) => [word, of(word)])) as Record<ModelWord, T>
  return {
    usd: record((word) => ({ write: costs.usd[word].write * written, check: ruleRate(costs, rules.checked, word) })),
    minutes: record((word) => costs.minutes[word] * time * ASSUMED_TREE_RATES.minutes),
    rules: n === 0 ? 1 : between(rules.written / requirements, n),
    width: Math.max(LEAST_WIDTH, WIDTH / Math.sqrt(1 + n)),
    basis: n === 0 ? 'assumed' : 'measured',
  }
}

const each = (rates: Rates, word: ModelWord): number => rates.usd[word].write + rates.rules * rates.usd[word].check

/** The rates of a tree, which are those of Strong, and what the other words do to them. */
export function treeRates(rates: Rates): Pick<RecoveryTree, 'rates' | 'factors'> {
  const strong = each(rates, 'strong')
  const factor = (word: ModelWord): RecoveryTreeFactors[ModelWord] => ({ usd: each(rates, word) / strong, minutes: rates.minutes[word] / rates.minutes.strong })
  return {
    rates: { ...ASSUMED_TREE_RATES, lowUsd: strong * (1 - rates.width), highUsd: strong * (1 + rates.width), minutes: rates.minutes.strong, basis: rates.basis },
    factors: { recommended: factor('recommended'), strong: factor('strong'), quick: factor('quick') },
  }
}

const cents = (usd: number) => Math.round(usd * 100) / 100

/** What the run will have cost at its end. `left`: the requirements of the branches that wait or are at work, with what those cost until now; `open`: rules that wait for their check. */
export function runEstimate(rates: Rates, o: { spentUsd: number; word: ModelWord; left: ReadonlyArray<{ requirements: number; usd: number }>; open: number; branches: number }): RecoveryEstimate {
  const { write, check } = rates.usd[o.word]
  const branches = o.left.reduce((n, b) => n + Math.max(LEAST_LEFT * b.requirements * write, b.requirements * write - b.usd) + b.requirements * rates.rules * check, 0)
  const middle = branches + o.open * check
  return { lowUsd: cents(o.spentUsd + middle * (1 - rates.width)), highUsd: cents(o.spentUsd + middle * (1 + rates.width)), basis: rates.basis, areas: o.branches }
}

/** How far from its middle the check of a rule may be: before enough of them were measured, and then. The first look is enough for most, and a wrong rule is read again. */
const RULE_RANGE = { assumed: { low: 0.6, high: 1.6 }, measured: { low: 1, high: 1.8 } } as const

export function ruleRange(costs: WordCosts, checked: readonly CheckedRules[], word: ModelWord): { low: number; high: number } {
  const rate = ruleRate(costs, checked, word)
  const { low, high } = RULE_RANGE[checked.reduce((n, c) => n + c.rules, 0) >= RULES_MEASURED_FROM ? 'measured' : 'assumed']
  return { low: rate * low, high: rate * high }
}

/** DGN-2: what the pages of the design cost with a word: those that ended (one that another word wrote counts by what that word costs), and one before any did. */
export function pageCosts(costs: WordCosts, ended: ReadonlyArray<{ usd: number; word: ModelWord | null }>, word: ModelWord): { ended: number[]; assumed: { low: number; high: number } } {
  const { write } = costs.usd[word]
  const factor = write / ASSUMED_USD.write
  return { ended: ended.map((p) => (p.word === null ? p.usd : (p.usd * write) / costs.usd[p.word].write)), assumed: { low: ASSUMED_PAGE.low * factor, high: ASSUMED_PAGE.high * factor } }
}

// ---- the database ----

/** The costs with the models that are behind the words now. */
export async function costsOfWords(tx: OrgTx, run: Pick<RunRow, 'projectId' | 'models' | 'modelWord'>): Promise<WordCosts> {
  const { words: chosen } = await chosenWords(tx)
  const offer = await offerOf(tx, await agentWorkspaceOf(tx, run.projectId))
  const modelOf = (word: ModelWord, step: LongWorkStep): ModelBehindWord | null => {
    // a model that is away is waited for, so it does the rest too
    const found = chooseModel(step, word, { offer, chosen, models: run.models, away: [], mayBeWeaker: true, at: new Date(0) })
    return 'model' in found ? found.model : null
  }
  const steps = PARTS.flatMap((part) => Object.keys(TOKENS[part]) as LongWorkStep[])
  const models = MODEL_WORDS.flatMap((word) => steps.flatMap((step) => modelOf(word, step) ?? [])).filter((m, i, all) => all.findIndex((other) => isSame(m, other)) === i)
  const prices = new Map(await Promise.all(models.map(async (m) => [`${m.connection}\n${m.model}`, await priceOf(tx, m)] as const)))
  return wordCosts(modelOf, (m) => prices.get(`${m.connection}\n${m.model}`) ?? null)
}

/** US dollars for one token that the model sorting code reads; null when nothing says it. With the switch off it is the default model, as before. */
export async function sortingPrice(tx: OrgTx, projectId: string): Promise<number | null> {
  const model = await sortingModel(tx, projectId)
  if (!model) return tokenPrice(tx)
  const price = await priceOf(tx, model)
  return price && price.fresh / 1e6
}

interface PriceRow {
  provider_type: string
  preset_id: string
  base_url: string | null
  details: AiModelDetails | null
}

/** What a model costs, by what somebody entered, the list of its provider, or its last jobs; null when nothing says it. */
export async function priceOf(tx: OrgTx, model: ModelBehindWord): Promise<ModelPrice | null> {
  const [row] = await tx.named('specs.recovery.model_price')<PriceRow>`
    select provider_type, preset_id, base_url, model_details -> ${model.model} as details from org_ai_connections where org_id = ${tx.orgId} and slug = ${model.connection}`
  if (!row) return null
  const address = { presetId: row.preset_id, providerType: row.provider_type, baseUrl: row.base_url }
  if (orgConnectionTakesModelDetails(address)) {
    const { inputPrice, cachedInputPrice, outputPrice } = row.details ?? {}
    if (inputPrice === undefined && outputPrice === undefined) return null
    const fresh = inputPrice ?? 0
    return { fresh, again: cachedInputPrice ?? fresh, written: outputPrice ?? 0 }
  }
  const listed = chatModelsOf(address).find((m) => m.id === model.model.replace(/^pi\//, ''))
  if (listed && listed.cost.input > 0) return { fresh: listed.cost.input, again: listed.cost.cacheRead || listed.cost.input, written: listed.cost.output }
  const paid = await tokenPrice(tx, model)
  return paid === null ? null : { fresh: paid * 1e6, again: paid * 1e6 * READ_AGAIN, written: paid * 1e6 * WRITTEN }
}
/** What providers usually ask for a token that the model still has. */
const READ_AGAIN = 0.1

interface BranchRow {
  state: 'waiting' | 'running' | 'done' | 'failed'
  usd: number
  ms: number
  word: ModelWord | null
  rules: number
  features: Array<{ requirements: number | null; files: number; later: boolean }>
  /** Pages of a new product itself. */
  product: number
}

/** The branches of a run that are written, or are to be: with the requirements that their features are taken to have. */
export async function workOfBranches(tx: OrgTx, run: Pick<RunRow, 'id' | 'modelWord'>, at: Date): Promise<Array<Omit<BranchRow, 'features' | 'product' | 'word'> & { requirements: number; word: ModelWord }>> {
  const rows = await tx.named('specs.recovery.branch_costs')<BranchRow>`
    select a.state, a.cost_usd::float8 as usd, j.ms, j.word, (select count(*) from recovery_documents d join rule_verdicts v on v.org_id = d.org_id and v.recovery_document_id = d.id where d.org_id = a.org_id and d.area_id = a.id)::int as rules,
      coalesce((select jsonb_agg(jsonb_build_object('requirements', f.requirements, 'files', f.files, 'later', f.later)) from jsonb_array_elements_text(a.branch -> 'features') b join recovery_features f on f.org_id = a.org_id and f.id = b::uuid), '[]') as features,
      coalesce(jsonb_array_length(a.branch -> 'product'), 0) as product
    from recovery_areas a cross join lateral (
      select coalesce(sum(extract(epoch from coalesce(finished_at, ${at}) - started_at) * 1000), 0)::float8 as ms, (array_agg(model ->> 'word' order by started_at desc))[1] as word
      from recovery_jobs where org_id = a.org_id and area_id = a.id) j
    where a.org_id = ${tx.orgId} and a.run_id = ${run.id} and a.state <> 'left_out' and a.branch is not null`
  return rows.map(({ features, product, word, ...r }) => ({ ...r, word: word ?? run.modelWord ?? 'recommended', requirements: features.reduce((n, f) => n + workOf({ requirements: f.requirements, files: f.files, ...(f.later ? { later: true } : {}) }), product * PRODUCT_PAGE) }))
}

/** The rates of a run now, after what it did until now, and its branches. */
export async function ratesOfRun(tx: OrgTx, run: RunRow, at: Date, known?: WordCosts): Promise<{ rates: Rates; branches: Awaited<ReturnType<typeof workOfBranches>> }> {
  const costs = known ?? (await costsOfWords(tx, run))
  const branches = await workOfBranches(tx, run, at)
  const ended = branches.filter((b) => b.state === 'done' || b.state === 'failed')
  const { words: checked } = await verdictCosts(tx, run.id)
  return { rates: ratesAfter(costs, { branches: ended, rules: { checked, written: ended.reduce((n, b) => n + b.rules, 0) } }), branches }
}

/** What a run with a tree will cost, by the word. While nobody approved the rest of the tree, it is of all that is in it. */
export async function treeRunEstimate(tx: OrgTx, run: RunRow, open: number, at: Date, costs: WordCosts): Promise<(word: ModelWord) => RecoveryEstimate> {
  const { rates, branches } = await ratesOfRun(tx, run, at, costs)
  const going = branches.filter((b) => b.state === 'waiting' || b.state === 'running')
  const asks = going.length === 0 && (run.state === 'planned' || run.pause === 'part')
  const left = asks ? (await readFeatures(tx, run.id)).filter(isToWrite).map((f) => ({ requirements: workOf(f), usd: 0 })) : going
  // the pages of a new product come with the first of its features
  if (asks && left.length > 0 && run.isNew) left.push({ requirements: (await productPagesLeft(tx, run)) * PRODUCT_PAGE, usd: 0 })
  return (word) => runEstimate(rates, { spentUsd: run.spentUsd, word, left, open, branches: branches.length - going.length })
}
