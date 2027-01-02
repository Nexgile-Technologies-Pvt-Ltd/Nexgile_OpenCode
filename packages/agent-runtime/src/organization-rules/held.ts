/** What the rules of the organisation mean in this Runtime: with the servers that its settings name, and beside the rules of its areas. */
import type { OrganizationRules, ReadRules } from '@nexgile/agent-spec/content-rules'
import { allowsCloudCheck, allowsMemoryService, allowsModel, allowsOutsidePlace } from '@nexgile/agent-spec/content-rules'
import { type DataPlace, forbiddenOf, type MakerOfRules, nameOfMaker, PLACE_NAMES, whoGets } from '@nexgile/agent-spec/model-makers'
import { type AreaCheck, type AreaChecks, isCloudKind, joinChecks, USUAL_PLACES } from '../company-checks/index.ts'
import { type ContentPolicy, joinEqual, NOTHING_ASKED, parseContentPolicy } from '../content-checks/index.ts'
import { CONTENT_PLACES } from '../contracts/index.ts'
import type { ConnectionSettings } from '../models/index.ts'

/** A rule that does not hold here, as a way to it in the version. `area`: only there. */
export interface NotHeld {
  what: string
  /** `not_known`: this program is too old for it. `no_server`: the settings name none with this id or of this kind. `no_places`: such a server gets no text that nobody chose for it. `no_judge`: the area has no model that looks for topics. `no_part`: the part that does it is off in the area. */
  why: 'not_known' | 'no_server' | 'no_places' | 'not_allowed' | 'no_judge' | 'no_part'
  area?: string
}

/** The part of an area that holds the rule, when `why` is `no_part`. */
export const partOfRule = (what: string): 'answer_sources' | 'organization_rules' => (what === 'content.sources' || what === 'content.whatWasDone' || what === 'content.everyQuestion' ? 'answer_sources' : 'organization_rules')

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
  /** Where code and browsers of agents may run outside. Null: nothing is said, and each area decides. */
  outside: OrganizationRules['outside'] | null
  /** Which services of clouds may check texts. Null: nothing is said, and each area decides. */
  clouds: OrganizationRules['clouds'] | null
  /** The ids of those in the settings of this Runtime that may not. */
  cloudsNotAllowed: ReadonlySet<string>
  notHeld: NotHeld[]
}

/** Which servers of this Runtime the rules mean, and what of them does not hold here. */
export function checksOfRules({ checks = {}, clouds }: OrganizationRules, servers: readonly ServerHere[]): { checks: AreaChecks; notHeld: NotHeld[] } {
  const notHeld: NotHeld[] = []
  let asked: AreaChecks = {}
  for (const [name, { places, away = 'stop', found }] of Object.entries(checks)) {
    const meant = servers.filter(({ id, kind }) => id === name || kind === name)
    if (meant.length === 0) notHeld.push({ what: `checks.${name}`, why: 'no_server' })
    for (const { id, kind } of meant) {
      // the same rules ask for it and let no text go there: then none goes
      if (isCloudKind(kind) && !allowsCloudCheck(clouds, { id, kind })) {
        if (!notHeld.some(({ what }) => what === `checks.${name}`)) notHeld.push({ what: `checks.${name}`, why: 'not_allowed' })
        continue
      }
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
  const { content, models, memory, outside, clouds } = version.rules
  const { checks, notHeld } = checksOfRules(version.rules, servers)
  return { version, content: content ? parseContentPolicy(content, NOTHING_ASKED) : null, checks, models: models ?? null, memory: memory ?? null, outside: outside ?? null, clouds: clouds ?? null, cloudsNotAllowed: new Set(servers.flatMap(({ id, kind }) => (isCloudKind(kind) && !allowsCloudCheck(clouds, { id, kind }) ? [id] : []))), notHeld: [...version.notKnown.map((what): NotHeld => ({ what, why: 'not_known' })), ...notHeld] }
}

/** What holds in an area for its texts: the stricter of the two for each kind and place. */
export const withRules = (held: HeldRules | null, area: ContentPolicy): ContentPolicy => (held?.content ? joinEqual(held.content, area) : area)
export function withChecks(held: HeldRules | null, area: AreaChecks): AreaChecks {
  const joined = held && Object.keys(held.checks).length > 0 ? joinChecks(held.checks, area) : area
  return held && Object.keys(joined).some((id) => held.cloudsNotAllowed.has(id)) ? Object.fromEntries(Object.entries(joined).filter(([id]) => !held.cloudsNotAllowed.has(id))) : joined
}
/** Why no text goes to this service of a cloud, for the person who wants to ask it. Null: the organisation allows it, or says nothing. */
export const whyNotThisCloud = (held: HeldRules | null, id: string): string | null =>
  !held?.cloudsNotAllowed.has(id) ? null
    : held.clouds?.services.length === 0 ? 'The rules of the organization let no text go to the service of a cloud to be checked.'
    : 'The rules of the organization name the services of clouds that may check texts, and this one is not among them.'

/** Why no area may keep what agents remember in this memory service, for the person who chose it. Null: the organisation allows it, or says nothing. */
export function whyNotThisMemory(memory: HeldRules['memory'], service: string): string | null {
  if (allowsMemoryService(memory, service)) return null
  return memory?.services.length === 0 ? 'The rules of the organization say that what agents remember stays in this network.' : 'The rules of the organization name the memory services that may be used, and this one is not among them.'
}

/** Why nothing of any area may run in this place outside, for the person who chose it. Null: the organisation allows it, or says nothing. */
export function whyNotThisPlace(outside: HeldRules['outside'], place: string): string | null {
  if (allowsOutsidePlace(outside, place)) return null
  return outside?.places.length === 0 ? 'The rules of the organization say that code and browsers of agents run in this network alone.' : 'The rules of the organization name the places outside in which code and browsers of agents may run, and this one is not among them.'
}

/** What the settings call a model, and the model that it is: a deployment has the name that somebody gave it. An allowed name proves nothing alone, so both have to be allowed. */
export interface ModelNames {
  model: string
  knownAs?: string | null | undefined
}
/** Which of the two names is not allowed. */
export const nameNotAllowed = (models: HeldRules['models'], { model, knownAs }: ModelNames): keyof ModelNames | null =>
  !models ? null : !allowsModel(models, model) ? 'model' : knownAs && !allowsModel(models, knownAs) ? 'knownAs' : null

/** What a rule needs of a connection: where it leads to, and what the settings file promises of it. */
export type ConnectionOfRules = Pick<ConnectionSettings, 'kind' | 'labels'> & { address?: string; maker?: string | undefined; region?: string; location?: string }

export interface NotAllowed {
  /** Those that its connection lacks. */
  labels: string[]
  /** Who may not get a text and can get it there. */
  makers: MakerOfRules[]
  /** Where no text may go, and it can go there. */
  places: DataPlace[]
}

/**
 * Whether the organisation keeps this model from every agent. With three empty lists, a name of it is not allowed. What stays on this machine goes to nobody, and
 * is always allowed.
 */
export function notAllowed(models: HeldRules['models'], names: ModelNames, connection: ConnectionOfRules): NotAllowed | null {
  if (!models || connection.kind === 'on-this-machine') return null
  if (nameNotAllowed(models, names) !== null) return { labels: [], makers: [], places: [] }
  const labels = (models.labels ?? []).filter((label) => !connection.labels.includes(label))
  const { makers, places } = forbiddenOf(models, whoGets(connection, names.model)) ?? { makers: [], places: [] }
  return labels.length + makers.length + places.length === 0 ? null : { labels, makers, places }
}

/** Whether the rules forbid a whole connection, whatever its models are called: for whoever chooses one before there is a model. */
export const connectionNotAllowed = (models: HeldRules['models'], connection: ConnectionOfRules): NotAllowed | null => {
  if (!models || connection.kind === 'on-this-machine') return null
  // whom it sends a text on to depends on the model, so only the service itself counts here
  const { maker, places } = whoGets(connection)
  const labels = (models.labels ?? []).filter((label) => !connection.labels.includes(label))
  const forbidden = forbiddenOf(models, { makers: maker === null ? [] : [maker], places }) ?? { makers: [], places: [] }
  return labels.length + forbidden.makers.length + forbidden.places.length === 0 ? null : { labels, ...forbidden }
}

/** The same in words, for the person who chose it. */
export function whyNotThisModel(models: HeldRules['models'], names: ModelNames, connection: ConnectionOfRules): string | null {
  const why = notAllowed(models, names, connection)
  if (why === null) return null
  const { labels, makers, places } = why
  const said = [
    ...(makers.length > 0 ? [`The rules of the organization keep every text from ${listed(makers.map(nameOfMaker))}, and what is sent to this model can go there.`] : []),
    ...(places.length > 0 ? [`The rules of the organization let no text go to ${listed(places.map((place) => PLACE_NAMES[place]))}, and what is sent to this model can go there.`] : []),
    ...(labels.length > 0 ? [`The rules of the organization ask for a connection with the label ${labels.map((label) => `"${label}"`).join(' and ')}, which this one does not have in the settings file.`] : []),
  ]
  return said.length > 0 ? said.join(' ') : `The rules of the organization do not allow the model "${names[nameNotAllowed(models, names) ?? 'model']}".`
}
/** `Groq or China`: to whom and to where a text could go that may not. Null: it is something else. */
export const whereNotAllowed = ({ makers, places }: Pick<NotAllowed, 'makers' | 'places'>): string | null =>
  makers.length + places.length === 0 ? null : listed([...makers.map(nameOfMaker), ...places.map((place) => PLACE_NAMES[place])])
const listed = (names: readonly string[]): string => new Intl.ListFormat('en', { type: 'disjunction' }).format(names)
