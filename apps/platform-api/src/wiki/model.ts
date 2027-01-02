/**
 * The model that writes a repository's wiki (docs/cloud/repository-wiki.md): the organisation's own, asked by this program as the chat
 * of Cowork asks it (`modules/ai-settings/cowork.ts`), so no workspace has to run. A connection to a server of the company cannot be
 * asked from here: the network of a workspace is needed for it, and the wiki says so (`no_model`).
 *
 * The page of a pull request asks it for its explanation in the same way (`pull-requests/explain`), as a review, for the person who asked.
 *
 * Each question has a most that it can cost (`mostUsd`), known before it is asked, so that a limit of money holds: that of the wiki and of all
 * wikis (`store.setAside`), and the budgets of the organisation (docs/cloud/budgets.md), in which it counts as other work that nobody asked for.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import type { SpendWork, WikiProblem } from '@nexgile/platform-client'
import type { AppDeps } from '../http/deps.ts'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { costOfCall, mostOfCall, type ListCost } from '@nexgile/shared/config/list-prices'
import { ownTexts } from '../modules/message-rules/own-texts.ts'
import { type AskedFor, modelsAllowedFor } from '../modules/rule-sets/hold.ts'
import { apiKeyOf, chatConnection, holdMoney, recordTokens } from '../modules/ai-settings/cowork.ts'
import { askModel, chatModelNamed, chatModelsOf, ChatProblem, NOTHING_USED, type ChatModel, type ChatReply } from '../modules/ai-settings/cowork-models.ts'
import { FAKE_PROVIDER, scriptedName, toFake } from '../modules/ai-settings/made-up-model.ts'
import type { Question } from './prompts.ts'

export interface ModelAnswer {
  text: string
  usd: number
  tokensIn: number
  tokensOut: number
  /** It ends before its end. */
  isCut: boolean
}

export interface WikiModel {
  name: string
  /** The most that a question can cost. */
  mostUsd(question: Question, maxTokens: number): number
  ask(question: Question, opts: { signal: AbortSignal; maxTokens: number }): Promise<ModelAnswer>
  /** A rule of the organisation names this file (CTL-13), so nothing of it belongs into a question. Left out: no rule names any. */
  leavesOut?(path: string): boolean
}
/** Whether nothing of a file goes to this model. */
export const isKeptFrom = (model: WikiModel, path: string): boolean => model.leavesOut?.(path) ?? false

/** The model did not answer. `isPassing`: later it may; `againAt`: when, where that is known. `usd`: what the provider counted all the same. */
export class ModelRefused extends Error {
  override readonly name = 'ModelRefused'
  constructor(
    readonly problem: WikiProblem,
    readonly isPassing: boolean,
    readonly usd: number,
    readonly againAt: Date | null = null,
  ) {
    super(`The model did not answer: ${problem}`)
  }
}

export interface WikiModels {
  /** The model for an organisation; a wanted one that it does not have any more is its usual one. `by`: who asked, whose budgets count too, and for which repository (CTL-6). */
  of(orgId: string, wanted: string | null, by?: AskedFor): Promise<WikiModel | null>
  names(tx: OrgTx, by?: AskedFor): Promise<string[]>
}

/** For a model whose price is not known, so that a limit of money holds for it too: dollars for a million tokens, as the larger models cost. */
const UNKNOWN_PRICE: ListCost = { input: 5, output: 25, cacheRead: 5, cacheWrite: 5 }
/** Bytes of a token at the least: code with many signs and numbers has about this much. */
const BYTES_OF_A_TOKEN = 2.5
const LONGEST_MS = 300_000

const PASSING: ReadonlySet<ChatProblem['code']> = new Set(['limited', 'timeout', 'provider'])
const PROBLEMS: Readonly<Record<ChatProblem['code'], WikiProblem>> = { credentials: 'credentials', balance: 'balance', limited: 'busy', timeout: 'busy', provider: 'busy', model: 'model', too_long: 'answer', filtered: 'answer' }

const tokensOf = (text: string): number => Math.ceil(Buffer.byteLength(text, 'utf8') / BYTES_OF_A_TOKEN)

/** Its price is known, also when that is nothing. */
export interface Priced {
  asked: ChatModel
  priced: boolean
}
const priceOf = ({ asked, priced }: Priced): ListCost => (priced ? asked.cost : UNKNOWN_PRICE)

function usdOf(model: Priced, usage: ChatReply['usage']): number {
  if (model.priced && usage.cost.total > 0) return usage.cost.total
  return costOfCall(priceOf(model), usage)
}

/** What the questions are for: the kind of work in the budgets, the name in the use of AI, and the made-up model that answers them in the local stack. */
export interface ModelUse {
  work: SpendWork
  source: string
  fakeModel: string
  /** Its questions hold only what the rules for messages looked at already (CTL-13). */
  isLookedAt?: true
}
const FOR_WIKIS: ModelUse = { work: 'other', source: 'repository_wiki', fakeModel: 'nexgile-fake-wiki' }

export function wikiModels(deps: Pick<AppDeps, 'db' | 'keys' | 'usage' | 'logger' | 'config' | 'now'>, use: ModelUse = FOR_WIKIS): WikiModels {
  const fakeUrl = deps.config.directModelFakeUrl
  /** In the local stack every connection of the organisation leads to the made-up model. */
  const fakeOf = async (tx: OrgTx, by: AskedFor): Promise<{ asked: ChatModel; name: string } | null> => {
    const [row] = await tx.named('wiki.model.fake')<{ model: string | null }>`
      select coalesce(default_model, models->>0) as model from org_ai_connections where org_id = ${tx.orgId} and workspace_scope = 'all' order by updated_at desc limit 1`
    const allowed = await modelsAllowedFor(tx, null, by)
    if (!row || (allowed && !isModelAllowed({ allowedModels: allowed }, row.model))) return null
    const like = chatModelNamed(chatModelsOf({ presetId: 'deepseek', providerType: 'pi', baseUrl: null }), 'made-up')
    return like && { asked: { ...like, id: scriptedName(row.model) ?? use.fakeModel, baseUrl: FAKE_PROVIDER, cost: { input: 1, output: 4, cacheRead: 0, cacheWrite: 0 } }, name: row.model ?? 'made-up' }
  }
  return {
    async names(tx, by = {}) {
      if (fakeUrl) {
        const fake = await fakeOf(tx, by)
        return fake ? [fake.name] : []
      }
      return (await chatConnection(tx, undefined, by))?.models ?? []
    },
    async of(orgId, wanted, by = {}) {
      let asked: ChatModel
      let name: string
      let priced = true
      let apiKey = 'made-up'
      if (fakeUrl) {
        const fake = await deps.db.withOrg(orgId, (tx) => fakeOf(tx, by), { name: 'wiki.model' })
        if (!fake) return null
        ;({ asked, name } = fake)
      } else {
        const selected = await deps.db.withOrg(orgId, async (tx) => {
          const one = (wanted === null ? null : await chatConnection(tx, wanted, by)) ?? (await chatConnection(tx, undefined, by))
          return one && { asked: one.asked, priced: one.priced, name: one.model, apiKey: await apiKeyOf(deps, tx, one.row) }
        }, { name: 'wiki.model' })
        if (!selected) return null
        ;({ asked, priced, name, apiKey } = selected)
      }
      const { userId = null } = by
      const work = { orgId, userId, work: use.work }
      const rules = use.isLookedAt ? null : await ownTexts(deps, orgId, by)
      const model = modelOf({ asked, priced }, name, {
        apiKey,
        ...(fakeUrl ? { fetch: toFake(fakeUrl) } : {}),
        async hold(cost, signal) {
          const held = await throughOutage(() => holdMoney(deps, work, { ...(priced ? cost : { most: 0, certain: 0 }), priced }, signal))
          // others hold what is left of a budget: a minute later there is mostly room
          if (held === 'busy') throw new ModelRefused('busy', true, 0)
          if ('end' in held) throw new ModelRefused('budget', false, 0, new Date(held.end.resetsAt))
          return held.purseId
        },
        // a model without a price counts as nothing in the budgets, which name it; the limits of the wikis take the usual price of a large one
        counted: (usage, usd, purseId) => recordTokens(deps, { ...work, model: name, priced, turnId: crypto.randomUUID(), purseId, source: use.source, usd: priced ? usd : 0 }, usage),
      })
      return !rules ? model : {
        ...model,
        leavesOut: rules.leavesOut,
        async ask({ instructions, message }, opts) {
          const texts = await rules.clean([instructions, message], opts.signal)
          // nobody can look for names now, because too little memory is free: a minute later there is mostly some
          if (!texts) throw new ModelRefused('busy', true, 0)
          return model.ask({ instructions: texts[0]!, message: texts[1]! }, opts)
        },
      }
    },
  }
}

export interface HowAsked {
  apiKey: string
  fetch?: typeof fetch
  /** Before each question, with what it costs at most and in any case; answers the purse that holds it, or throws `ModelRefused`. */
  hold: (cost: { most: number; certain: number }, signal: AbortSignal) => Promise<string | null>
  /** After each question; without `usage`: it was sent, and nobody knows what it cost. */
  counted: (usage: ChatReply['usage'] | null, usd: number, purseId: string | null) => Promise<void>
}

/** Its own for each provider; `__tests__/real-model.ts` asks one without an organisation. */
export function modelOf(model: Priced, name: string, how: HowAsked): WikiModel {
  const { asked } = model
  const price = priceOf(model)
  const reach = (question: Question, written: number) => mostOfCall(price, tokensOf(question.instructions) + tokensOf(question.message) + 100, written)
  const certainUsd = (question: Question) => reach(question, 0)
  const mostUsd = (question: Question, maxTokens: number) => reach(question, Math.min(maxTokens, asked.maxTokens))
  return {
    name,
    mostUsd,
    async ask(question, { signal, maxTokens }) {
      const { instructions, message } = question
      const purseId = await how.hold({ most: mostUsd(question, maxTokens), certain: certainUsd(question) }, signal)
      let text = ''
      const answerOf = async (usage: ChatReply['usage'], isCut: boolean): Promise<ModelAnswer> => {
        // a provider that does not count is counted by the letters that went and came
        const counted = usage.input + usage.cacheRead + usage.cacheWrite + usage.output > 0
        const tokensIn = counted ? usage.input + usage.cacheRead + usage.cacheWrite : tokensOf(instructions) + tokensOf(message)
        const tokensOut = counted ? usage.output : tokensOf(text)
        const usd = counted ? usdOf(model, usage) : costOfCall(price, { input: tokensIn, output: tokensOut, cacheRead: 0, cacheWrite: 0 })
        await how.counted(counted ? usage : { ...usage, input: tokensIn, output: tokensOut }, usd, purseId)
        return { text, usd, tokensIn, tokensOut, isCut }
      }
      try {
        const reply = await askModel(asked, { turns: [], message }, {
          instructions, apiKey: how.apiKey, isPlain: true, maxTokens,
          signal: AbortSignal.any([signal, AbortSignal.timeout(LONGEST_MS)]),
          onText: (part) => {
            text += part
          },
          ...(how.fetch ? { fetch: how.fetch } : {}),
        })
        return await answerOf(reply.usage, reply.cut)
      } catch (cause) {
        const problem = cause instanceof ChatProblem ? cause : null
        // one that refused counted nothing; of one that was cut off without a count nobody knows it
        const isRefused = problem !== null && problem.status !== null && problem.status >= 400
        let usd = 0
        if (isRefused) await how.counted(NOTHING_USED, 0, purseId)
        else if (problem?.usage) usd = (await answerOf(problem.usage, true)).usd
        else {
          usd = text === '' ? 0 : costOfCall(price, { input: tokensOf(message), output: tokensOf(text), cacheRead: 0, cacheWrite: 0 })
          await how.counted(null, usd, purseId)
        }
        throw new ModelRefused(problem ? PROBLEMS[problem.code] : 'busy', !problem || PASSING.has(problem.code), usd)
      }
    },
  }
}
