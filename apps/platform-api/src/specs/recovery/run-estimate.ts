/**
 * TIM-3: what the work of a long run costs with the models behind its word (docs/specs/recovery-runs.md, "What it will cost").
 *
 * - **Before anything is written**, it is the tokens that a requirement, the look at whether it is complete (DPH-5) and the check of a rule
 *   usually take (`TOKENS`), at the prices of the models that
 *   the word gives to the steps: what somebody entered for a server of their own, else the list prices of the provider, else what the last
 *   jobs with that model cost. A model whose price nobody knows is taken to cost what the usual ones do (`ASSUMED_USD`).
 * - **With each branch that is finished** it moves towards what the branches cost until now, and its range gets smaller. A branch that was
 *   written with another word counts by what that word costs, so a change of the word changes the estimate at once.
 */
import type { OrgTx } from '@nexgile/db'
import { MODEL_WORDS, type AiModelDetails, type LongWorkStep, type ModelBehindWord, type ModelWord, type RecoveryEstimate, type RecoveryTree, type RecoveryTreeFactors } from '@nexgile/platform-client'
import { orgConnectionTakesModelDetails } from '@nexgile/shared/config/org-ai-connections'
import { ASSUMED_TREE_RATES, branchesFor, isToWrite, PRODUCT_PAGE, TREE_MODEL_FACTORS, workOf } from '@nexgile/spec-model/product-tree'
import { chatModelsOf } from '../../modules/ai-settings/cowork-models.ts'
import { chosenWords, isSame, offerOf } from '../../modules/ai-settings/model-words.ts'
import { agentWorkspaceOf } from '../agent-jobs/readiness.ts'
import { tokenPrice, WRITTEN } from '../agent-jobs/token-price.ts'
import { lookedAt } from '../depth/check-store.ts'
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

/**
 * What the steps take, measured with a strong and with a quick model over a shop of 85 files (docs/specs/recovery-runs.md):
 * - `start`: a branch by itself. It reads its sources, what was read of the others and its rules before it writes anything, however little that is.
 * - `write`: one requirement that the tree expects.
 * - `look`: a second agent looks whether one written requirement is complete (DPH-5), with all sources of its page.
 * - `check`: one rule, until it agrees with the code; about one in five is written again, and read by the last check.
 * - `page`: one page of the design, or the designs of the features of one branch.
 */
export const TOKENS = {
  start: { write: { fresh: 60_000, again: 700_000, written: 45_000 } },
  write: { write: { fresh: 2_000, again: 100_000, written: 11_000 } },
  look: { complete: { fresh: 68_000, again: 55_000, written: 4_500 } },
  check: { check: { fresh: 900, again: 0, written: 900 }, rewrite: { fresh: 250, again: 0, written: 430 }, last_check: { fresh: 300, again: 0, written: 550 } },
  page: { write: { fresh: 60_000, again: 600_000, written: 60_000 } },
} as const satisfies Record<string, Partial<Record<LongWorkStep, Tokens>>>
type Part = keyof typeof TOKENS
/**
 * WHL-7: the same for a product that nobody built, measured with the quick model over 30 features and 128 requirements: its sources are a few documents,
 * and nobody holds a rule against code.
 */
export const TOKENS_NEW: Record<Part, Partial<Record<LongWorkStep, Tokens>>> = {
  start: { write: { fresh: 40_000, again: 500_000, written: 32_000 } },
  write: { write: { fresh: 1_500, again: 60_000, written: 6_500 } },
  look: { complete: { fresh: 18_000, again: 26_000, written: 2_000 } },
  check: {},
  page: TOKENS.page,
}
/** And its time for a requirement: 26 seconds with the quick model, where one that is read from code takes about a minute. */
const TIME_OF_NEW = 0.5
const PARTS = Object.keys(TOKENS) as Part[]

/** The same in US dollars with a large model, while nobody knows what the models cost. Together they are the middle of `ASSUMED_TREE_RATES`. */
export const ASSUMED_USD: Record<Part, number> = { start: TREE_MODEL_FACTORS.strong.branchUsd, write: 0.05, look: 0.11, check: 0.0094, page: TREE_MODEL_FACTORS.strong.pageUsd }
/** Of the requirements that the tree expects so many are written, and so many rules come with each of them, before a branch has ended. */
const WRITTEN_FIRST = 0.75
const RULES_FIRST = 4
/** How far the truth may be from the middle: before anything is measured, and at least. */
const WIDTH = 0.35
const LEAST_WIDTH = 0.12
/** So many rules, or requirements that were looked at, say as much as one finished branch. */
const OF_A_BRANCH = { check: 20, look: 10 } as const
/** What is at work takes at least this part of a branch until it ends. */
const LEAST_LEFT = 0.1

export interface WordCosts {
  /** US dollars for each part of the work. */
  usd: Record<ModelWord, Record<Part, number>>
  /** How long a requirement takes, compared with Strong and a product that is there. */
  minutes: Record<ModelWord, number>
  /** Rules that are thought to come with a requirement before a branch has ended: none where there is no code to hold them against. */
  rules: number
}

const costOf = (price: ModelPrice, t: Tokens): number => (price.fresh * t.fresh + price.again * t.again + price.written * t.written) / 1e6

/** What a part of a new product takes of the same part of one that is there, with a model whose prices nobody knows: most of the money is for what is written. */
const partOfNew = (part: Part): number => {
  const written = (t: Partial<Record<LongWorkStep, Tokens>>) => Object.values(t).reduce((n, step) => n + step.written, 0)
  return written(TOKENS_NEW[part]) / written(TOKENS[part])
}

/** `modelOf`: the model of a step with a word; null: the default one, whatever the word is. `isNew`: nobody built the product yet. */
export function wordCosts(modelOf: (word: ModelWord, step: LongWorkStep) => ModelBehindWord | null, priceOf: (model: ModelBehindWord) => ModelPrice | null, isNew = false): WordCosts {
  const steps = PARTS.flatMap((part) => Object.entries((isNew ? TOKENS_NEW : TOKENS)[part]).map(([step, tokens]) => ({ part, step: step as LongWorkStep, tokens })))
  const used = MODEL_WORDS.flatMap((word) => steps.map(({ step }) => modelOf(word, step)))
  // one model: a word changes nothing
  const isOne = used.every((m) => m === null || (used[0] !== null && isSame(m, used[0])))
  const prices = used.map((m) => (m ? priceOf(m) : null))
  const isKnown = prices.every((p) => p !== null && costOf(p, TOKENS.write.write) > 0)
  const usdOf = (word: ModelWord, part: Part): number => {
    // Recommended writes with the strong model, and has the rest done by the quick one
    if (!isKnown) return ASSUMED_USD[part] * (isNew ? partOfNew(part) : 1) * (isOne || word === 'strong' || (word === 'recommended' && part !== 'look' && part !== 'check') ? 1 : TREE_MODEL_FACTORS.quick.usd)
    return steps.filter((s) => s.part === part).reduce((n, s) => n + costOf(priceOf(modelOf(word, s.step)!)!, s.tokens), 0)
  }
  const record = <T>(of: (word: ModelWord) => T) => Object.fromEntries(MODEL_WORDS.map((word) => [word, of(word)])) as Record<ModelWord, T>
  return { usd: record((word) => Object.fromEntries(PARTS.map((part) => [part, usdOf(word, part)])) as Record<Part, number>), minutes: record((word) => (isNew ? TIME_OF_NEW : 1) * (isOne ? 1 : TREE_MODEL_FACTORS[word].minutes)), rules: isNew ? 0 : RULES_FIRST }
}

/** The default model does all of it, and nobody knows what it costs. */
export const costsWithoutWords = (run: Pick<RunRow, 'isNew'>): WordCosts => wordCosts(() => null, () => null, run.isNew)

/** What a run did until now. */
export interface WorkDone {
  /** The branches that ended, with the requirements that their features were taken to have, and what else they had to write counted like them. */
  branches: ReadonlyArray<{ requirements: number; usd: number; ms: number; word: ModelWord }>
  /** The rules that were checked, and how many the ended branches have. */
  rules: { checked: readonly DoneWith[]; written: number }
  /** The requirements that a second agent looked at. */
  looked: readonly DoneWith[]
}

/** So many rules or requirements were done with one word; null: with the default model. */
export interface DoneWith {
  word: ModelWord | null
  count: number
  costUsd: number
}

export interface Rates {
  /** US dollars for each part of the work, by the word; how far from it the truth may be. */
  usd: Record<ModelWord, Record<Part, number>>
  minutes: Record<ModelWord, number>
  /** Rules that a requirement brings, and how many requirements are written for each that the tree expects. */
  rules: number
  looks: number
  width: number
  basis: 'assumed' | 'measured'
}

/** Between what was thought and what is measured: after one branch half of each, after nine nine tenths. */
const between = (measured: number, n: number, thought = 1): number => (measured * n + thought) / (n + 1)

/** What the check of one rule, or the look at one requirement, costs with a word. What was done with another word counts by what that word costs. */
export function rateOf(part: keyof typeof OF_A_BRANCH, costs: WordCosts, done: readonly DoneWith[], word: ModelWord): number {
  const count = done.reduce((n, d) => n + d.count, 0)
  const usd = done.reduce((n, d) => n + d.costUsd, 0)
  const thought = done.reduce((n, d) => n + d.count * costs.usd[d.word ?? 'recommended'][part], 0)
  return costs.usd[word][part] * (usd > 0 && thought > 0 ? between(usd / thought, count / OF_A_BRANCH[part]) : 1)
}

export function ratesAfter(costs: WordCosts, done: WorkDone): Rates {
  const branches = done.branches.filter((b) => b.requirements > 0 && b.usd > 0)
  const n = branches.length
  const sum = (of: (b: WorkDone['branches'][number]) => number) => branches.reduce((all, b) => all + of(b), 0)
  const requirements = sum((b) => b.requirements)
  const written = n === 0 ? 1 : between(sum((b) => b.usd) / sum((b) => branchUsd(costs.usd[b.word], b.requirements)), n)
  const time = n === 0 ? 1 : between(sum((b) => b.ms / 60_000) / sum((b) => b.requirements * costs.minutes[b.word] * ASSUMED_TREE_RATES.minutes), n)
  const { rules, looked } = done
  const record = <T>(of: (word: ModelWord) => T) => Object.fromEntries(MODEL_WORDS.map((word) => [word, of(word)])) as Record<ModelWord, T>
  return {
    usd: record((word) => {
      const { start, write, page } = costs.usd[word]
      return { start: start * written, write: write * written, look: rateOf('look', costs, looked, word), check: rateOf('check', costs, rules.checked, word), page }
    }),
    minutes: record((word) => costs.minutes[word] * time * ASSUMED_TREE_RATES.minutes),
    rules: n === 0 ? costs.rules : between(rules.written / requirements, n, costs.rules),
    looks: n === 0 ? WRITTEN_FIRST : between(looked.reduce((all, l) => all + l.count, 0) / requirements, n, WRITTEN_FIRST),
    width: Math.max(LEAST_WIDTH, WIDTH / Math.sqrt(1 + n)),
    basis: n === 0 ? 'assumed' : 'measured',
  }
}

/** What a branch costs with so many requirements, without what others look at in it. */
const branchUsd = (usd: Record<Part, number>, requirements: number): number => usd.start + requirements * usd.write
/** What somebody else does with one requirement of a branch. */
const lookedUsd = (rates: Rates, word: ModelWord): number => rates.looks * rates.usd[word].look + rates.rules * rates.usd[word].check
const each = (rates: Rates, word: ModelWord): number => rates.usd[word].write + lookedUsd(rates, word)

/** Measured: 256 answers read 820 rules, and those once more that were written again, in 187 minutes of their work. */
const SECONDS_OF_A_RULE = 14
/** How long the rules take until they are checked, when `atOnce` answers read them beside each other. */
export const checkMinutes = (rules: number, atOnce: number, secondsOfARule = SECONDS_OF_A_RULE): number => (rules * secondsOfARule) / 60 / Math.max(1, atOnce)

/** The rates of a tree, which are those of Strong, and what the other words do to them. `atOnce`: helpers that write, and answers that check rules, at the same time. */
export function treeRates(rates: Rates, atOnce: { helpers: number; checks: number }): Pick<RecoveryTree, 'rates' | 'factors'> {
  const strong = each(rates, 'strong')
  const factor = (word: ModelWord): RecoveryTreeFactors[ModelWord] => ({ usd: each(rates, word) / strong, minutes: rates.minutes[word] / rates.minutes.strong, branchUsd: rates.usd[word].start, pageUsd: rates.usd[word].page })
  return {
    rates: { ...ASSUMED_TREE_RATES, lowUsd: strong * (1 - rates.width), highUsd: strong * (1 + rates.width), minutes: rates.minutes.strong, checkMinutes: checkMinutes(rates.rules, atOnce.checks), helpers: atOnce.helpers, basis: rates.basis },
    factors: { recommended: factor('recommended'), strong: factor('strong'), quick: factor('quick') },
  }
}

const cents = (usd: number) => Math.round(usd * 100) / 100

/** What the run will have cost at its end. `left`: the requirements of the branches that wait or are at work, with what those cost until now; `open`: rules that wait for their check. */
export function runEstimate(rates: Rates, o: { spentUsd: number; word: ModelWord; left: ReadonlyArray<{ requirements: number; usd: number }>; open: number; branches: number; /** Pages of the design that no row says yet. */ pages?: number }): RecoveryEstimate {
  const usd = rates.usd[o.word]
  const branches = o.left.reduce((n, b) => {
    const whole = branchUsd(usd, b.requirements)
    return n + Math.max(LEAST_LEFT * whole, whole - b.usd) + b.requirements * lookedUsd(rates, o.word)
  }, 0)
  const middle = branches + o.open * usd.check + (o.pages ?? 0) * usd.page
  return { lowUsd: cents(o.spentUsd + middle * (1 - rates.width)), highUsd: cents(o.spentUsd + middle * (1 + rates.width)), basis: rates.basis, areas: o.branches }
}

/** How far from its middle the check of a rule may be: before enough of them were measured, and then. The first look is enough for most, and a wrong rule is read again. */
const RULE_RANGE = { assumed: { low: 0.6, high: 1.6 }, measured: { low: 1, high: 1.8 } } as const

export function ruleRange(costs: WordCosts, checked: readonly DoneWith[], word: ModelWord): { low: number; high: number } {
  const rate = rateOf('check', costs, checked, word)
  const { low, high } = RULE_RANGE[checked.reduce((n, c) => n + c.count, 0) >= RULES_MEASURED_FROM ? 'measured' : 'assumed']
  return { low: rate * low, high: rate * high }
}

/** DGN-2: what the pages of the design cost with a word: those that ended (one that another word wrote counts by what that word costs), and one before any did. */
export function pageCosts(costs: WordCosts, ended: ReadonlyArray<{ usd: number; word: ModelWord | null }>, word: ModelWord): { ended: number[]; assumed: { low: number; high: number } } {
  const { page } = costs.usd[word]
  const factor = page / ASSUMED_USD.page
  return { ended: ended.map((p) => (p.word === null ? p.usd : (p.usd * page) / costs.usd[p.word].page)), assumed: { low: ASSUMED_PAGE.low * factor, high: ASSUMED_PAGE.high * factor } }
}

// ---- the database ----

/** The costs with the models that are behind the words now. */
export async function costsOfWords(tx: OrgTx, run: Pick<RunRow, 'projectId' | 'models' | 'modelWord' | 'isNew'>): Promise<WordCosts> {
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
  return wordCosts(modelOf, (m) => prices.get(`${m.connection}\n${m.model}`) ?? null, run.isNew)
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
      coalesce((select jsonb_agg(jsonb_build_object('requirements', f.requirements, 'files', f.files, 'later', f.later)) from unnest(array(select x::uuid from jsonb_array_elements_text(a.branch -> 'features') x)) b (id) join recovery_features f on f.org_id = a.org_id and f.id = b.id), '[]') as features,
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
  const looked = await lookedAt(tx, run.id)
  return { rates: ratesAfter(costs, { branches: ended, rules: { checked, written: ended.reduce((n, b) => n + b.rules, 0) }, looked }), branches }
}

/** What a run with a tree will cost, by the word, and how many rules its branches still bring that somebody checks. While nobody approved the rest of the tree, it is of all that is in it. */
export async function treeRunEstimate(tx: OrgTx, run: RunRow, open: number, at: Date, costs: WordCosts): Promise<{ of(word: ModelWord): RecoveryEstimate; rulesToCome: number }> {
  const { rates, branches } = await ratesOfRun(tx, run, at, costs)
  // a product that nobody built has no code to check a rule with
  const rulesOf = (left: ReadonlyArray<{ requirements: number }>) => (run.isNew ? 0 : Math.round(left.reduce((all, b) => all + b.requirements, 0) * rates.rules))
  const going = branches.filter((b) => b.state === 'waiting' || b.state === 'running')
  const done = branches.length - going.length
  if (going.length > 0 || (run.state !== 'planned' && run.pause !== 'part')) return { of: (word) => runEstimate(rates, { spentUsd: run.spentUsd, word, left: going, open, branches: done }), rulesToCome: rulesOf(going) }
  // nobody approved what is left of the tree: it is thought as the branches that it will be, each with its designs
  const features = (await readFeatures(tx, run.id)).filter(isToWrite)
  const n = branchesFor(features.length, run.isNew)
  const requirements = features.reduce((all, f) => all + workOf(f), 0)
  const left = Array.from({ length: n }, () => ({ requirements: requirements / n, usd: 0 }))
  // the pages of a new product come with the first of its features
  if (n > 0 && run.isNew) left.push({ requirements: (await productPagesLeft(tx, run)) * PRODUCT_PAGE, usd: 0 })
  return { of: (word) => runEstimate(rates, { spentUsd: run.spentUsd, word, left, open, branches: done, pages: n }), rulesToCome: rulesOf(left) }
}
