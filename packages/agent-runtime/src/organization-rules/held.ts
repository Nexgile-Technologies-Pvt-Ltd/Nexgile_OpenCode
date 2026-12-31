/** What the rules of the organisation mean in this Runtime: with the servers that its settings name, and beside the rules of its areas. */
import type { OrganizationRules, ReadRules } from '@nexgile/agent-spec/content-rules'
import { allowsMemoryService, allowsModel } from '@nexgile/agent-spec/content-rules'
import { type AreaCheck, type AreaChecks, isCloudKind, joinChecks, USUAL_PLACES } from '../company-checks/index.ts'
import { type ContentPolicy, joinEqual, NOTHING_ASKED, parseContentPolicy } from '../content-checks/index.ts'
import { CONTENT_PLACES } from '../contracts/index.ts'
import type { ConnectionSettings } from '../models/index.ts'

/** A rule that does not hold here, as a way to it in the version. `area`: only there. */
export interface NotHeld {
  what: string
  /** `not_known`: this program is too old for it. `no_server`: the settings name none with this id or of this kind. `no_places`: such a server gets no text that nobody chose for it. `no_judge`: the area has no model that looks for topics. `no_part`: the part that does it is off in the area. */
  why: 'not_known' | 'no_server' | 'no_places' | 'no_judge' | 'no_part'
  area?: string
}

/** The part of an area that holds the rule, when `why` is `no_part`. */
export const partOfRule = (what: string): 'answer_sources' | 'organization_rules' => (what === 'content.sources' ? 'answer_sources' : 'organization_rules')

export interface ServerHere {
  id: string
  kind: string
}

export interface HeldRules {
  version: ReadRules
  /** What the version says of texts. Null: nothing, and an area is as it was. */
  content: ContentPolicy | null
  checks: AreaChecks
  models: OrganizationRules['models'] | null
  /** Where what agents remember may be kept outside. Null: nothing is said, and each area decides. */
  memory: OrganizationRules['memory'] | null
  notHeld: NotHeld[]
}

/** Which servers of this Runtime the rules mean, and what of them does not hold here. */
export function checksOfRules({ checks = {} }: OrganizationRules, servers: readonly ServerHere[]): { checks: AreaChecks; notHeld: NotHeld[] } {
  const notHeld: NotHeld[] = []
  let asked: AreaChecks = {}
  for (const [name, { places, away = 'stop', found }] of Object.entries(checks)) {
    const meant = servers.filter(({ id, kind }) => id === name || kind === name)
    if (meant.length === 0) notHeld.push({ what: `checks.${name}`, why: 'no_server' })
    for (const { id, kind } of meant) {
      // as in the settings file: nobody sends texts to the service of a cloud without saying which
      if (isCloudKind(kind) && !places) {
        if (!notHeld.some(({ what }) => what === `checks.${name}`)) notHeld.push({ what: `checks.${name}`, why: 'no_places' })
        continue
      }
      const check: AreaCheck = { places: CONTENT_PLACES.filter((place) => (places ?? USUAL_PLACES).includes(place)), away, ...(isCloudKind(kind) && found && { found }) }
      asked = joinChecks(asked, { [id]: check })
    }
  }
  return { checks: asked, notHeld }
}

export function holdRules(version: ReadRules, servers: readonly ServerHere[]): HeldRules {
  const { content, models, memory } = version.rules
  const { checks, notHeld } = checksOfRules(version.rules, servers)
  return { version, content: content ? parseContentPolicy(content, NOTHING_ASKED) : null, checks, models: models ?? null, memory: memory ?? null, notHeld: [...version.notKnown.map((what): NotHeld => ({ what, why: 'not_known' })), ...notHeld] }
}

/** What holds in an area for its texts: the stricter of the two for each kind and place. */
export const withRules = (held: HeldRules | null, area: ContentPolicy): ContentPolicy => (held?.content ? joinEqual(held.content, area) : area)
export const withChecks = (held: HeldRules | null, area: AreaChecks): AreaChecks => (held && Object.keys(held.checks).length > 0 ? joinChecks(held.checks, area) : area)

/** Why no area may keep what agents remember in this memory service, for the person who chose it. Null: the organisation allows it, or says nothing. */
export function whyNotThisMemory(memory: HeldRules['memory'], service: string): string | null {
  if (allowsMemoryService(memory, service)) return null
  return memory?.services.length === 0 ? 'The rules of the organization say that what agents remember stays in this network.' : 'The rules of the organization name the memory services that may be used, and this one is not among them.'
}

/** What the settings call a model, and the model that it is: a deployment has the name that somebody gave it. An allowed name proves nothing alone, so both have to be allowed. */
export interface ModelNames {
  model: string
  knownAs?: string | null | undefined
}
/** Which of the two names is not allowed. */
export const nameNotAllowed = (models: HeldRules['models'], { model, knownAs }: ModelNames): keyof ModelNames | null =>
  !models ? null : !allowsModel(models, model) ? 'model' : knownAs && !allowsModel(models, knownAs) ? 'knownAs' : null

/** Whether the organisation keeps this model from every agent. `labels`: those that its connection lacks; empty: a name of it is not allowed. What stays on this machine goes to nobody, and is always allowed. */
export function notAllowed(models: HeldRules['models'], names: ModelNames, { kind, labels }: Pick<ConnectionSettings, 'kind' | 'labels'>): { labels: string[] } | null {
  if (!models || kind === 'on-this-machine') return null
  if (nameNotAllowed(models, names) !== null) return { labels: [] }
  const lacks = (models.labels ?? []).filter((label) => !labels.includes(label))
  return lacks.length === 0 ? null : { labels: lacks }
}

/** The same in words, for the person who chose it. */
export function whyNotThisModel(models: HeldRules['models'], names: ModelNames, connection: Pick<ConnectionSettings, 'kind' | 'labels'>): string | null {
  const why = notAllowed(models, names, connection)
  if (why === null) return null
  const lacks = why.labels
  return lacks.length === 0 ? `The rules of the organization do not allow the model "${names[nameNotAllowed(models, names) ?? 'model']}".` : `The rules of the organization ask for a connection with the label ${lacks.map((label) => `"${label}"`).join(' and ')}, which this one does not have in the settings file.`
}
