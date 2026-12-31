/** Who the caller is, and what they may do where. The first request of the console, and of a program that tests its key. */
import { getArea, listRuns, listToldAlerts, rolesInAreas, ROLES } from '@nexgile/agent-runtime/store'
import { hasOpenStart } from '@nexgile/agent-runtime/triggers'
import { asksForHarm, asksForMeanings, CONTENT_CHECK_LIMITS, type ContentPolicy, DEFAULT_HARM_POLICY, HARM_ANSWERS, textsOf, TOPIC_RULES } from '@nexgile/agent-runtime/content-checks'
import { AWAY_RULES, CLOUD_KINDS, FOUND_RULES, isCloudKind, USUAL_FOUND } from '@nexgile/agent-runtime/company-checks'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_LEVELS, HARM_RULES, ORDER_MARKS } from '@nexgile/agent-runtime/contracts'
import { JUDGE_ROLE } from '@nexgile/agent-runtime/evals'
import { EMBEDDING_ROLE } from '@nexgile/agent-runtime/models'
import { linesOf } from '@nexgile/agent-runtime/organization-rules'
import { FIT_AWAY, FIT_RULES, SEVERAL_TOPICS, SURENESS } from '@nexgile/agent-spec/content-rules'
import { BELOW } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { AREA_FEATURES, type AreaFeature, hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, RoleName } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { rulesOfPackages } from '../package-rules.ts'
import type { Runtime } from '../runtime.ts'
import { isStudioOnPages } from '../studio-trust-part.ts'
import { seesAllAlerts } from './alerts.ts'

/** The same schema under each name. */
const record = <K extends string, T extends z.ZodType>(names: readonly K[], value: T) => Object.fromEntries(names.map((name) => [name, value])) as Record<K, T>

/** The new parts that the settings turn on in this area. Not there: none is. */
const Features = z.array(z.enum(AREA_FEATURES)).optional()
const featuresOf = ({ settings }: Runtime, area: string): { features?: AreaFeature[] } => {
  const { features = [] } = settings.areas.find(({ id }) => id === area) ?? {}
  return features.length > 0 ? { features } : {}
}

const Area = z.object({
  id: Id,
  name: z.string(),
  roles: z.array(RoleName),
  /** `starts`: there are starts that they see. `runs`: there are runs that they may see, or that they can start. Somebody whose roles only a package names may have neither. */
  sees: z.object({ starts: z.boolean(), runs: z.boolean(), /** Knowledge bases, in an area with this part: for whoever sees which there are, and for whoever has a role that one of them names. */ bases: z.boolean().optional(), /** Alerts, in an area with this part: for whoever sees them all, and for whoever was told of one. */ alerts: z.boolean().optional(), /** The page "Studio", where the settings file has it: for administrators. */ studio: z.boolean().optional(), /** Nexgile runs this Runtime for you, and they see who of its support may look inside. */ help: z.boolean().optional() }),
  features: Features,
  /** In it, whoever runs this Runtime for you looks whether it works. Nothing in it is work of yours, and it stands last. */
  isCheck: z.literal(true).optional(),
})
type Area = z.output<typeof Area>

/** Whoever has a role of the Runtime sees them all. */
async function whatTheySee({ store, bases, settings, help }: Runtime, area: string, roles: readonly string[], personId: string): Promise<Area['sees']> {
  const more = { ...(hasFeature(settings, area, 'knowledge') && { bases: await bases.hasFor(area, roles) }), ...(isStudioOnPages(settings) && roles.includes('administrator') && { studio: true }), ...(help?.isIn(area) && ['administrator', 'auditor'].some((role) => roles.includes(role)) && { help: true }) }
  const hasAlerts = hasFeature(settings, area, 'alerts')
  const [hasRole, all] = [ROLES.some((role) => roles.includes(role)), seesAllAlerts(roles)]
  if (hasRole && (all || !hasAlerts)) return { starts: true, runs: true, ...more, ...(hasAlerts && { alerts: true }) }
  return store.inArea(area, async (tx) => {
    const ofAlerts = hasAlerts ? { alerts: (await listToldAlerts(tx, { forPerson: personId, limit: 1 })).length > 0 } : {}
    if (hasRole) return { starts: true, runs: true, ...more, ...ofAlerts }
    const starts = await hasOpenStart(tx, roles)
    return { starts, runs: starts || (await listRuns(tx, { forPerson: personId, limit: 1 })).length > 0, ...more, ...ofAlerts }
  }, 'me.sees')
}

/** What happens with texts that can hurt people, by place, subject and level. */
const Harm = z.object({
  places: z.object(record(CONTENT_PLACES, z.object(record(CONTENT_HARMS, z.object(record(HARM_LEVELS, z.enum(HARM_RULES))))))),
  /** When the small model cannot work: the text waits, or it goes on and the record says that nobody looked. */
  away: z.enum(['wait', 'go_on']),
})
const Places = z.array(z.enum(CONTENT_PLACES))
/** What a person reads in the place of an answer, by language, with `any` for every other one. Null: the usual sentence. */
const FitSays = z.record(z.string(), z.string()).nullable()
/** A text has to belong to one of these topics, or the agent does not work on it. `sure`, `several`, `then` and `away` are the words of `content_rules` in a package. */
const TopicList = z.object({
  topics: z.array(z.object({ name: z.string(), about: z.string(), examples: z.array(z.string()) })),
  sure: z.enum(SURENESS),
  several: z.enum(SEVERAL_TOPICS),
  then: z.enum(FIT_RULES),
  says: FitSays,
  away: z.enum(FIT_AWAY),
})
/** From `least` on, a text counts as one by which nobody means anything. */
const Sense = z.object({ least: z.string(), then: z.enum(FIT_RULES), says: FitSays })
const Content = z.object({
  /** The rules of the organisation in Studio, or of a unit there, ask for some of it: here it can only be stricter (docs/agents/units.md). */
  fromStudio: z.boolean(),
  /** What happens with each kind of value, in each place on its way. */
  places: z.object(record(CONTENT_PLACES, z.object(record(CONTENT_SHAPES, z.enum(CONTENT_RULES))))),
  /** What a sign of a hidden order leads to. */
  marks: z.object(record(ORDER_MARKS, z.enum(['approval', 'note']))),
  /** Words and patterns of the area itself, by their names. What they look for is known to whoever writes the settings. */
  own: z.array(z.object({ name: z.string(), places: z.object(record(CONTENT_PLACES, z.enum(CONTENT_RULES))) })),
  /** Subjects that a model looks for. */
  topics: z.array(z.object({ name: z.string(), about: z.string(), places: z.array(z.enum(CONTENT_PLACES)), then: z.enum(TOPIC_RULES) })),
  /** The company, its products and its own people, which stay readable. */
  readable: z.array(z.string()),
  /** Whoever decides about an approval or answers a question reads the true values of these kinds. */
  shownToPeople: z.array(z.enum(CONTENT_SHAPES)),
  /** Of these kinds only the sign is kept, and the value nowhere: nobody can bring it back. */
  notKept: z.array(z.enum(CONTENT_SHAPES)),
  /** Every sentence of an answer needs a source, whatever its agent says of itself: so many of them, and what follows under it. Null: each agent says it, or the area does not have the part `answer_sources`, and then nobody holds the rule. */
  sources: z.object({ least: z.string(), below: z.enum(BELOW) }).nullable(),
  /** The topics about which the agents of this area speak alone: a text has to fit each of these lists. Empty: about everything, or the area does not have the part `organization_rules`, and then nobody holds the rule. */
  onlyTopics: z.array(TopicList),
  /** What becomes of texts without sense. Null: nobody looks for them. */
  sense: Sense.nullable(),
  /** Who says here what a text is about: the model with the role `judge`, or the search by meaning, which is less exact. Null: nobody can. */
  topicsBy: z.enum(['model', 'meaning']).nullable(),
  /** Why names and addresses cannot be looked for here now, so that the area takes nothing in. Null: they can, or the area does not ask for it. */
  namesNotPossible: z.enum(['too_little_memory', 'does_not_start', 'closed']).nullable(),
  /** Null: nobody looks for texts that can hurt people. */
  harm: Harm.extend({
    /** What whoever waits reads, by language, with `any` for every other one: when somebody may hurt themselves, and when a text did not get in. */
    says: z.object(record(HARM_ANSWERS, z.record(z.string(), z.string()))),
    /** The roles whose people are told at once. */
    tell: z.array(z.string()),
    /** Why the small model cannot work here now. */
    notPossible: z.enum(['too_little_memory', 'does_not_start', 'closed']).nullable(),
  }).nullable(),
  /** What whoever waits reads until the area has written words of its own. */
  harmWords: z.object(record(HARM_ANSWERS, z.record(z.string(), z.string()))),
  /** The servers in the settings file that check, those of the company (SAF-7) and the services of its cloud (SAF-6), and what this area lets them do. */
  checks: z.array(z.object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(['http', 'opa', ...CLOUD_KINDS]),
    isAsked: z.boolean(),
    /** Where it is asked about texts and values. Empty for `opa`, which is asked about each read and each action. */
    places: z.array(z.enum(CONTENT_PLACES)),
    away: z.enum(AWAY_RULES),
    /** Of the service of a cloud alone: what follows when it reports something. */
    found: z.enum(FOUND_RULES).nullable(),
    /** How many milliseconds it took lately, as this copy of the program saw it. Null: it was not asked since the start, or it is no service of a cloud. */
    ms: z.number().int().nullable(),
  })),
  /** The rules of the whole organisation, which no area makes looser (SAF-1). Null: there are none. */
  organization: z.object({
    name: z.string(),
    /** Of the version that holds. */
    number: z.int(),
    /**
     * Which of the lines above are as they are because the organisation asks for it: `places.input.email`, `marks.<mark>`, `checks.<id>`, `notKept.<kind>`, `sources`,
     * `sense`, and `own.0`, `topics.2` or `onlyTopics.0` for their place in the list. Every other line is the area's own.
     */
    from: z.array(z.string()),
    /** What it asks for about harmful content, whatever the area says. Null: nothing. */
    harm: Harm.nullable(),
    /** What the area lets stay readable or lets people see, and the organisation does not: it counts for nothing. */
    leftOut: z.object({ readable: z.array(z.string()), shownToPeople: z.array(z.enum(CONTENT_SHAPES)) }),
  }).nullable(),
  /**
   * What the packages of this area ask of the texts of their own runs, where that is stricter than the lines above (`content_rules` in the head of a
   * package). Of each package the release that new runs take. Null: the files of a release cannot be read now, so nobody can say.
   */
  packages: z.array(z.object({
    name: z.string(),
    title: z.string(),
    version: z.string(),
    data: z.array(z.object({ kinds: z.array(z.enum(CONTENT_SHAPES)), places: Places, then: z.enum(CONTENT_RULES) })),
    /** Words and patterns of the package itself, by the names that the record of a run gives them. */
    own: z.array(z.object({ name: z.string(), places: Places, then: z.enum(CONTENT_RULES) })),
    topics: z.array(z.object({ name: z.string(), about: z.string(), places: Places, then: z.enum(TOPIC_RULES) })),
    /** From this level on. */
    harm: z.array(z.object({ kinds: z.array(z.enum(CONTENT_HARMS)), level: z.enum(HARM_LEVELS), places: Places, then: z.enum(HARM_RULES) })),
    /** After a sign of a hidden order the next change of its runs waits for a person. */
    ordersWait: z.boolean(),
    /** Lists of topics that a text for its agents has to fit too. */
    onlyTopics: z.array(TopicList),
    /** What becomes of texts without sense in its runs. Null: the same as in the area. */
    sense: Sense.nullable(),
    /** Why the runs of this package wait, while those of the others go on: it asks for what only the small model finds, and that cannot work here now. */
    waits: z.enum(['too_little_memory', 'does_not_start', 'closed']).nullable(),
  })).nullable(),
  /** What nobody looks at. */
  limits: z.array(z.enum(CONTENT_CHECK_LIMITS)),
})

/** Each server of the settings file, also one that this area does not ask. */
function checksOf({ settings, areaSettings, companyChecks }: Runtime, area: string): z.input<typeof Content>['checks'] {
  const asked = areaSettings.of(area, 'checks')
  return settings.checks.map(({ id, name, kind }) => {
    const check = Object.hasOwn(asked, id) ? asked[id]! : null
    return { id, name, kind, isAsked: check !== null, places: kind === 'opa' ? [] : [...(check?.places ?? [])], away: check?.away ?? 'stop', found: isCloudKind(kind) ? (check?.found ?? USUAL_FOUND) : null, ms: companyChecks.msOf(id) }
  })
}

function organizationIn({ organizationRules: { held }, areaSettings }: Runtime, area: string): z.input<typeof Content>['organization'] {
  return held && { name: held.version.organization.name, number: held.version.number, ...linesOf(held, areaSettings.ownOf(area, 'content'), areaSettings.of(area, 'content')) }
}

/** As plain lists, because the answer is checked against its shape. */
const fitOf = ({ onlyTopics, sense }: Pick<ContentPolicy, 'onlyTopics' | 'sense'>): Pick<z.input<typeof Content>, 'onlyTopics' | 'sense'> => ({
  onlyTopics: onlyTopics.map((list) => ({ ...list, topics: list.topics.map((topic) => ({ ...topic, examples: [...topic.examples] })), says: list.says && { ...list.says } })),
  sense: sense && { ...sense, says: sense.says && { ...sense.says } },
})
const whoSortsTopics = (models: object): 'model' | 'meaning' | null => (JUDGE_ROLE in models ? 'model' : EMBEDDING_ROLE in models ? 'meaning' : null)

const packagesIn = async (runtime: Runtime, area: string): Promise<z.input<typeof Content>['packages']> =>
  (await rulesOfPackages(runtime, area))?.map((one) => ({ ...one, topics: one.topics.map((topic) => ({ ...topic, places: [...topic.places] })), ...fitOf(one) })) ?? null

export const meRoutes = [
  route({
    id: 'me.get',
    method: 'GET',
    path: '/api/v1/me',
    who: { kind: 'signed_in' },
    summary: 'Who is signed in or whose access key this is, with the areas and the roles there.',
    answer: z.object({ kind: z.enum(['person', 'access_key']), id: Id, name: z.string(), email: z.string().nullable(), areas: z.array(Area), version: z.string(), /** It runs on the machine of a developer, with made-up people, and every run is a test. */ development: z.boolean() }),
    handle: async ({ runtime, caller }) => {
      const { store, version, settings } = runtime
      await runtime.areaSettings.look()
      const development = settings.development !== null
      if (caller.kind === 'access_key') {
        const area = await store.inArea(caller.area, (tx) => getArea(tx))
        return { kind: 'access_key' as const, id: caller.id, name: caller.name, email: null, areas: area ? [{ id: area.id, name: area.name, roles: [caller.role], sees: { starts: true, runs: true }, ...featuresOf(runtime, area.id) }] : [], version, development }
      }
      if (caller.kind !== 'person') throw new HttpError('not_signed_in', 'Sign in first.')
      const isCheck = (id: string): boolean => runtime.whole?.places.without.includes(id) ?? false
      const areas = new Map<string, { id: string; name: string; roles: string[] }>()
      for (const { area, areaName, role } of await store.asAdministrator((tx) => rolesInAreas(tx, caller.id))) {
        const entry = areas.get(area) ?? { id: area, name: areaName, roles: [] }
        entry.roles.push(role)
        areas.set(area, entry)
      }
      return { kind: 'person' as const, id: caller.id, name: caller.name, email: caller.email, areas: await Promise.all([...areas.values()].toSorted((a, b) => Number(isCheck(a.id)) - Number(isCheck(b.id))).map(async (one) => ({ ...one, ...(isCheck(one.id) && { isCheck: true as const }), sees: await whatTheySee(runtime, one.id, one.roles, caller.id), ...featuresOf(runtime, one.id) }))), version, development }
    },
  }),
  route({
    id: 'area.get',
    method: 'GET',
    path: '/api/v1/areas/:area',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The name and the time zone of an area, what is looked for in its texts, and the new parts that are on there.',
    answer: z.object({ id: Id, name: z.string(), timeZone: z.string(), content: Content, features: Features }),
    handle: async ({ runtime, area }) => {
      const found = await runtime.store.inArea(area, (tx) => getArea(tx))
      if (!found) throw new HttpError('not_found', 'There is no such area, or you have no role in it.')
      // another copy of the Runtime may have changed them a moment ago
      await Promise.all([runtime.organizationRules.look(), runtime.areaSettings.look()])
      const content = runtime.areaSettings.of(area, 'content')
      const { places, marks, own, topics, readable, shownToPeople, notKept, harm, sources } = content
      const why = asksForMeanings(content) || asksForHarm(content) ? await runtime.meanings.whyNot() : null
      return { id: found.id, name: found.name, timeZone: found.timeZone, content: { fromStudio: (runtime.studioRules?.contentOf(area).length ?? 0) > 0, places, marks, own: own.map(({ name, places }) => ({ name, places })), topics: topics.map((topic) => ({ ...topic, places: [...topic.places] })), readable: [...readable], shownToPeople: [...shownToPeople], notKept: [...notKept], sources: sources && hasFeature(runtime.settings, area, 'answer_sources') ? { ...sources } : null, ...fitOf(hasFeature(runtime.settings, area, 'organization_rules') ? content : { onlyTopics: [], sense: null }), topicsBy: whoSortsTopics(runtime.areaSettings.of(area, 'models')), namesNotPossible: asksForMeanings(content) ? why : null, harm: harm && { places: harm.places, away: harm.away, says: textsOf(harm), tell: [...harm.tell], notPossible: asksForHarm(content) ? why : null }, harmWords: textsOf(DEFAULT_HARM_POLICY), checks: checksOf(runtime, area), organization: organizationIn(runtime, area), packages: await packagesIn(runtime, area), limits: [...CONTENT_CHECK_LIMITS] }, ...featuresOf(runtime, area) }
    },
  }),
]
