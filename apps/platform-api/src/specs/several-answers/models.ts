/**
 * NXT-2: which models answer a question that several are asked (docs/specs/ask-the-agent.md#ask-several).
 *
 * - On offer is what a chat of the project may name (`agentModelsOf`): the models of the connections that reach its agent, as far as the
 *   organisation allows them. A guest is told of none.
 * - A model that two connections have counts once (`sameModel`): two answers of one model are no two opinions.
 * - When nobody chooses, the strong ones are asked, each of another maker as long as there are enough makers: models of one maker learned from
 *   much the same and miss the same things.
 */
import type { OrgTx } from '@nexgile/db'
import { SEVERAL_ANSWERS_LIMITS, SEVERAL_ANSWERS_MODELS, type AgentChatModelChoice, type ModelsBehindWords } from '@nexgile/platform-client'
import { modelCapabilityRank, modelFamily } from '@nexgile/shared/agent/model-router'
import { chosenWords, fitting, offerOf, standing, type OfferedModel, type PricedOffer } from '../../modules/ai-settings/model-words.ts'
import { offersModel, agentModelsOf } from '../agent-chat/models.ts'
import { agentWorkspaceOf } from '../agent-jobs/readiness.ts'

const isIt = (a: AgentChatModelChoice, b: AgentChatModelChoice): boolean => a.connection === b.connection && a.model === b.model

/** One model by whatever name a connection has for it: without the maker, the region, the day of its release and how a version is written. */
export const sameModel = (model: string): string =>
  (model.toLowerCase().replace(/^pi\//, '').split('/').pop() ?? '')
    .replace(/^(?:us|eu|global|apac)\./, '')
    .replace(/^(?:anthropic|openai|meta|mistral|google|amazon|deepseek|qwen)\./, '')
    .replace(/(?:[-@:](?:20\d{6}|20\d\d-\d\d-\d\d|latest|v\d+(?::(?!20\d{6})\d+)?))+$/, '')
    .replace(/[._]/g, '-')

/** Each model once, the first of its connections; the order stays. */
export function eachOnce<M extends AgentChatModelChoice>(models: readonly M[]): M[] {
  const seen = new Set<string>()
  return models.filter((m) => {
    const key = sameModel(m.model)
    return !seen.has(key) && seen.add(key)
  })
}

/** Who is asked when nobody chooses. `strongest`: the best first, each once. A small model is asked only when there are no others. */
export function usualModels<M extends AgentChatModelChoice>(strongest: readonly M[], most: number = SEVERAL_ANSWERS_MODELS.usual): M[] {
  const makers = new Set<string>()
  const others: M[] = []
  const first = strongest.filter((m) => {
    const maker = modelFamily(m.model)
    const isNew = !makers.has(maker) && modelCapabilityRank(m.model) !== 1
    if (isNew) makers.add(maker)
    else others.push(m)
    return isNew
  })
  return [...first, ...others].slice(0, most)
}

/** What is on offer, the strongest first and each once; the one that stands behind Strong goes before all. */
export function strongestFirst(offer: PricedOffer, words: ModelsBehindWords | null, may: (model: AgentChatModelChoice) => boolean): OfferedModel[] {
  const models = offer.models.filter(may)
  const strong = standing('strong', { ...offer, models }, words)
  const sorted = fitting('strong', models, strong)
  return eachOnce([...sorted.filter((m) => strong !== null && isIt(m, strong)), ...sorted.filter((m) => strong === null || !isIt(m, strong))]).slice(0, SEVERAL_ANSWERS_LIMITS.models)
}

export interface OnOffer {
  offer: PricedOffer
  /** The strongest first, each once. */
  models: OfferedModel[]
}

export async function modelsOnOffer(tx: OrgTx, projectId: string): Promise<OnOffer> {
  const list = await agentModelsOf(tx, projectId)
  const offer = await offerOf(tx, await agentWorkspaceOf(tx, projectId))
  const { words } = await chosenWords(tx)
  return { offer, models: strongestFirst(offer, words, (m) => offersModel(list, m)) }
}

/** The chosen ones as they are on offer now. One that is on offer by another connection's name only is found there; null: it is not on offer. */
export const chosenAmong = ({ offer, models }: OnOffer, chosen: readonly AgentChatModelChoice[]): Array<OfferedModel | null> =>
  chosen.map((c) => {
    const known = models.find((m) => isIt(m, c))
    if (known) return known
    const same = models.find((m) => sameModel(m.model) === sameModel(c.model))
    return same && offer.models.some((m) => isIt(m, c)) ? same : null
  })
