/**
 * CWK-7: which model stands behind **Recommended**, **Strong** and **Quick** (docs/cloud/organisation-ai.md, "Models for hard and for
 * simple work").
 *
 * - What may stand there is a model of one of the organisation's shared connections that the policy allows (`offeredModels`): those that a
 *   connection lists, and where it lists none, those that its provider is known to have.
 * - `suggestWords` works out a start from the names of the models: the default model of the default connection where it is large enough for
 *   hard work, a small one for simple work, and one between the two. An admin chooses it, or something else (`putWords`).
 * - `standing` says what a word stands for at this moment, for one workspace: the chosen model while it is offered there, else the next one
 *   that fits (`fitting`), with the name of the one it stands in for.
 *
 * Nobody chose: `chosen` is null. Recommended then names no model at all, so a run, a job and an answer take the model they took before;
 * Strong and Quick take what is suggested. TIM-2, with `specs.full_depth`: for the project's agent what is suggested stands behind all three
 * (`suggests`), so that Recommended decides by the work there too, whatever small model the organisation has as its default.
 *
 * Nothing here reads a key: names, slugs and model ids only.
 */
import type { OrgTx } from '@nexgile/db'
import type { AiModelDetails, ModelBehindWord, ModelKind, ModelsBehindWords, ModelWord, ModelWork, ProjectModelWords } from '@nexgile/platform-client'
import { MODEL_KINDS, MODEL_WORD_OF_KIND, MODEL_WORDS, modelKindFor, ModelsBehindWords as ModelsSchema, runModelKindFor, RUN_MODEL_ROLES, type RunModelRole } from '@nexgile/platform-client'
import { modelCapabilityRank, modelFamily, newerModelFirst } from '@nexgile/shared/agent/model-router'
import { orgConnectionTakesModelDetails } from '@nexgile/shared/config/org-ai-connections'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { readSetting } from '../../stored-setting.ts'
import { chatModelsOf, offeredModels as knownModels } from './cowork-models.ts'
import type { PricedConnection } from './model-price.ts'

export interface OfferedModel extends ModelBehindWord {
  connectionName: string
  /** The connection asks Anthropic itself: a chat that began with one of these cannot go on with a model of another kind of connection, nor the other way round. */
  isDirect: boolean
  /** On a server of the organisation's own, and nobody entered a price for it: what it does counts as 0 US dollars. */
  hasNoPrice: boolean
}

/** What is on offer, and where the default is. */
export interface Offer {
  models: OfferedModel[]
  /** The default model of the default connection, or its first one. */
  default: ModelBehindWord | null
}

export interface PricedOffer extends Offer {
  /** By the name of the connection: where the prices of its models come from (`priceOfModel`). */
  connections: ReadonlyMap<string, PricedConnection>
}

interface OfferRow {
  slug: string
  name: string
  provider_type: string
  preset_id: string
  base_url: string | null
  models: unknown
  default_model: string | null
  model_details: Record<string, AiModelDetails> | null
}

/** Not for text: a model for speech, pictures or vectors never stands behind a word by itself. */
const OTHER_USE = /(^|[^a-z])(embed\w*|audio|image|tts|transcribe|realtime|moderation|whisper|dall|rerank\w*|guard)([^a-z]|$)/i

/**
 * The models that the organisation shares and its policy allows, by connection. `workspaceId`: only those that reach this workspace (a
 * connection for chosen workspaces reaches no other); absent: all of them.
 */
export async function offerOf(tx: OrgTx, workspaceId?: string | null): Promise<PricedOffer> {
  const rows = await tx.named('ai_settings.model_words.offer')<OfferRow>`
    select c.slug, c.name, c.provider_type, c.preset_id, c.base_url, c.models, c.default_model, c.model_details
    from org_ai_connections c
    where c.org_id = ${tx.orgId} and (${workspaceId === undefined} or c.workspace_scope = 'all' or exists (
      select 1 from org_ai_connection_workspaces w where w.org_id = ${tx.orgId} and w.connection_id = c.id and w.workspace_id = ${workspaceId ?? null}::uuid))
    order by lower(c.name), c.slug`
  const [policy] = await tx.named('ai_settings.model_words.policy')<{ allowed_models: string[] | null; default_connection_slug: string | null }>`
    select allowed_models, default_connection_slug from org_ai_policies where org_id = ${tx.orgId}`
  const allowed = (model: string) => isModelAllowed(policy?.allowed_models ? { allowedModels: policy.allowed_models } : {}, model)
  const models: OfferedModel[] = []
  const connections = new Map<string, PricedConnection>()
  let first: ModelBehindWord | null = null
  for (const row of rows) {
    connections.set(row.slug, { presetId: row.preset_id, baseUrl: row.base_url, details: row.model_details })
    const usable = namesOf(row).filter(allowed)
    const isOwnServer = orgConnectionTakesModelDetails({ presetId: row.preset_id, baseUrl: row.base_url })
    for (const model of usable) {
      const { inputPrice, outputPrice } = row.model_details?.[model] ?? {}
      models.push({ connection: row.slug, connectionName: row.name, model, isDirect: row.provider_type === 'anthropic', hasNoPrice: isOwnServer && inputPrice === undefined && outputPrice === undefined })
    }
    if (row.slug !== policy?.default_connection_slug) continue
    const model = row.default_model && allowed(row.default_model) ? row.default_model : usable[0]
    first = model ? { connection: row.slug, model } : null
  }
  return { models, default: first, connections }
}

/** The names of a connection's models. Most connections are made with a key alone and name none: theirs are the ones that the catalogue has for the provider. */
export function namesOf(row: Pick<OfferRow, 'provider_type' | 'preset_id' | 'base_url' | 'models' | 'default_model'>): string[] {
  const listed = Array.isArray(row.models) ? row.models.filter((m): m is string => typeof m === 'string' && m.length > 0) : []
  if (listed.length) return [...new Set([...listed, ...(row.default_model ? [row.default_model] : [])])]
  const address = { presetId: row.preset_id, providerType: row.provider_type, baseUrl: row.base_url }
  return [...new Set([...(row.default_model ? [row.default_model] : []), ...knownModels(address, chatModelsOf(address))])]
}

export const isSame = (a: ModelBehindWord | null | undefined, b: ModelBehindWord | null | undefined): boolean => !!a && !!b && a.connection === b.connection && a.model === b.model
const offers = (models: readonly ModelBehindWord[], one: ModelBehindWord): boolean => models.some((m) => isSame(m, one))

/**
 * How large a model is for each kind of work, the best size first (`modelCapabilityRank`: 1 small, 2 in the middle, 3 large, 4 the largest).
 * One whose name says nothing (null) comes before those that are known to be of the wrong size.
 */
const SIZES: Record<ModelKind, ReadonlyArray<number | null>> = {
  strong: [3, 4, 2, null, 1],
  middle: [2, 3, null, 4, 1],
  quick: [1, 2, null, 3, 4],
}

/** The models that fit a kind of work, the best first: by size, then of the connection of `near`, of its family, and the newest. */
export function fitting(kind: ModelKind, models: readonly OfferedModel[], near: ModelBehindWord | null): OfferedModel[] {
  const family = near && modelFamily(near.model)
  // what the order asks of a model is read from its name once: some providers have hundreds of them, and an organisation has several providers
  return models
    .filter((m) => !OTHER_USE.test(m.model))
    .map((m) => ({
      m,
      place: SIZES[kind].indexOf(modelCapabilityRank(m.model) ?? null),
      away: near === null || m.connection === near.connection ? 0 : 1,
      strange: near === null || modelFamily(m.model) === family ? 0 : 1,
    }))
    .sort((a, b) => a.place - b.place || a.away - b.away || a.strange - b.strange || newerModelFirst(a.m.model, b.m.model) || a.m.model.localeCompare(b.m.model))
    .map(({ m }) => m)
}

/** A start for the three words; null while there is no model. The default model keeps its work where its size fits it. */
export function suggestWords(offer: Offer): ModelsBehindWords | null {
  const near = offer.default
  const own = near && offers(offer.models, near) ? near : null
  const pick = (kind: ModelKind): ModelBehindWord | null => {
    if (own && modelCapabilityRank(own.model) === SIZES[kind][0]) return own
    const [best] = fitting(kind, offer.models, near)
    // nothing on offer says that it is better than the default
    if (own && (!best || (modelCapabilityRank(own.model) === undefined && SIZES[kind].indexOf(modelCapabilityRank(best.model) ?? null) > 0))) return own
    return best ? { connection: best.connection, model: best.model } : null
  }
  const [strong, middle, quick] = MODEL_KINDS.map(pick)
  return strong && middle && quick ? { strong, recommended: middle, quick } : null
}

/** What a word stands for: a model, and the chosen one that it stands in for. */
export interface Standing extends ModelBehindWord {
  kind: ModelKind
  connectionName: string
  insteadOf: string | null
}

/** What stands behind a kind of work now; null while nothing is on offer. */
export function standing(kind: ModelKind, offer: Offer, chosen: ModelsBehindWords | null): Standing | null {
  const wanted = (chosen ?? suggestWords(offer))?.[MODEL_WORD_OF_KIND[kind]]
  if (!wanted) return null
  const found = offer.models.find((m) => isSame(m, wanted)) ?? fitting(kind, offer.models, wanted)[0]
  if (!found) return null
  return { kind, connection: found.connection, connectionName: found.connectionName, model: found.model, insteadOf: isSame(found, wanted) ? null : wanted.model }
}

/** The one to ask when `now` does not answer: the next that fits, and another one than it. Null when there is none. `goesOn`: the same chat goes on with it. */
export function nextAfter(now: Standing, offer: Offer, { goesOn = false }: { goesOn?: boolean } = {}): ModelBehindWord | null {
  const isDirect = offer.models.find((m) => isSame(m, now))?.isDirect
  const [next] = fitting(now.kind, offer.models.filter((m) => !isSame(m, now) && (!goesOn || m.isDirect === isDirect)), now)
  return next ? { connection: next.connection, model: next.model } : null
}

/** What an admin chose. A row that is not as it was written counts as nothing chosen. */
export async function chosenWords(tx: OrgTx): Promise<{ words: ModelsBehindWords | null; version: number; at: Date | null }> {
  const [row] = await tx.named('ai_settings.model_words.get')<{ model_words: unknown; model_words_version: number; model_words_at: Date | null }>`
    select model_words, model_words_version, model_words_at from org_ai_policies where org_id = ${tx.orgId}`
  const words = readSetting(ModelsSchema, row?.model_words).result
  return { words: words.success ? words.data : null, version: Number(row?.model_words_version ?? 0), at: row?.model_words_at ?? null }
}

export const gone = (words: ModelsBehindWords | null, offer: Offer): ModelWord[] => (words ? MODEL_WORDS.filter((word) => !offers(offer.models, words[word])) : [])
export const canChoose = (offer: Offer): boolean => offer.models.filter((m) => !OTHER_USE.test(m.model)).length > 1

/** What the choice at an item, a run or an automation says of the words: whether there is something to choose, and what each stands for. */
export async function wordsNow(tx: OrgTx): Promise<ProjectModelWords> {
  const { words: chosen } = await chosenWords(tx)
  return wordsOf(await offerOf(tx), chosen)
}

export function wordsOf(offer: Offer, chosen: ModelsBehindWords | null, { suggests = false }: { suggests?: boolean } = {}): ProjectModelWords {
  const now = Object.fromEntries(
    MODEL_KINDS.flatMap((kind) => {
      const one = standing(kind, offer, chosen)
      return one ? [[MODEL_WORD_OF_KIND[kind], { model: one.model, insteadOf: one.insteadOf }]] : []
    }),
  )
  return { canChoose: canChoose(offer), isSet: suggests || chosen !== null, words: Object.keys(now).length === MODEL_KINDS.length ? (now as NonNullable<ProjectModelWords['words']>) : null }
}

/** `may`: only these, where not every model can be named. `suggests`: nobody chose, and Recommended takes what is suggested (TIM-2). */
export interface ForWork {
  may?: ((model: ModelBehindWord) => boolean) | undefined
  suggests?: boolean
}

/**
 * The model of one piece of work that is no run (an answer, a job), by the word that a person chose for it. Null where it takes the model
 * it took before. `workspaceId`: the project's agent workspace, null while there is none.
 */
export async function modelForWork(tx: OrgTx, workspaceId: string | null, word: ModelWord, work: ModelWork, { may, suggests = false }: ForWork = {}): Promise<Standing | null> {
  const { words } = await chosenWords(tx)
  if (word === 'recommended' && !words && !suggests) return null
  const offer = await offerOf(tx, workspaceId)
  return standing(modelKindFor(word, work), may ? { ...offer, models: offer.models.filter(may) } : offer, words)
}

/** The model of one agent of a run, as the workspace is told it. */
export interface GivenModel extends ModelBehindWord {
  kind: ModelKind
  next?: ModelBehindWord
  /** The chosen model that is no longer offered. */
  insteadOf?: string
}
export type RunModels = Partial<Record<RunModelRole, GivenModel>>

/**
 * The models of a run in `workspaceId`, by the word that a person chose. None (null) where a run takes the model it always took: for
 * Recommended while nobody said what stands behind the words, and while the workspace has no model of the organisation's. `onlyReads`: the
 * run changes nothing, so Recommended gives its agent the one in the middle.
 */
export async function runModelsOf(tx: OrgTx, workspaceId: string, word: ModelWord, { onlyReads = false }: { onlyReads?: boolean } = {}): Promise<RunModels | null> {
  const { words } = await chosenWords(tx)
  if (word === 'recommended' && !words) return null
  const offer = await offerOf(tx, workspaceId)
  const given = RUN_MODEL_ROLES.flatMap((role): Array<[RunModelRole, GivenModel]> => {
    if (onlyReads && role !== 'builder') return []
    const now = standing(onlyReads ? modelKindFor(word, 'other') : runModelKindFor(word, role), offer, words)
    if (!now) return []
    // the others begin a chat of their own
    const next = nextAfter(now, offer, { goesOn: role === 'builder' })
    return [[role, { kind: now.kind, connection: now.connection, model: now.model, ...(next ? { next } : {}), ...(now.insteadOf ? { insteadOf: now.insteadOf } : {}) }]]
  })
  return given.length ? (Object.fromEntries(given) as RunModels) : null
}

/**
 * The words whose run is worked by a model that nobody entered a price for: no budget stops such a run, and whoever starts it is told
 * before. The agent that writes the code counts, which spends the most. `areOn` false: the words have no effect, so each run takes the
 * organisation's default model.
 */
export async function wordsWithoutPrice(tx: OrgTx, { areOn }: { areOn: boolean }): Promise<ModelWord[]> {
  const { words } = await chosenWords(tx)
  const offer = await offerOf(tx)
  return MODEL_WORDS.filter((word) => hasNoPrice(offer, areOn && (word !== 'recommended' || words) ? standing(runModelKindFor(word, 'builder'), offer, words) : offer.default))
}

const hasNoPrice = (offer: Offer, works: ModelBehindWord | null): boolean => offer.models.some((m) => m.hasNoPrice && isSame(m, works))

/** The same for the agent of the documents: a job that a person starts takes the default model. */
export const defaultHasNoPrice = (tx: OrgTx): Promise<boolean> => modelHasNoPrice(tx, null)

/** Whether nobody entered a price for one model; null: for the default one. */
export async function modelHasNoPrice(tx: OrgTx, model: ModelBehindWord | null): Promise<boolean> {
  const offer = await offerOf(tx)
  return hasNoPrice(offer, model ?? offer.default)
}
