/**
 * The rules of an organisation for the texts of all its agents (SAF-1): what no agent may take in or give out. An area of a Runtime may be
 * stricter, never looser. The fields are those of an area in the settings file, and what a version does not say is left to the areas.
 */
import { z } from 'zod'
import { startOf } from '../cut/index.ts'
import { DATA_PLACES, MAKERS_OF_RULES } from '../model-makers/index.ts'
import { OrganizationContentSchema } from './content.ts'
import { AWAY_RULES, CONTENT_PLACES, FOUND_RULES } from './words.ts'

const CHECKS_MOST = 50
const isEachOnce = (names: readonly string[]): boolean => new Set(names).size === names.length
const NAMES_MOST = 200
/** What the JSON of all rules has at most, in characters. A list of words can be long. */
export const RULES_MOST = 1_000_000

/**
 * Which servers of the company are asked. The name is the id of a server in the settings file of a Runtime, or a kind, such as
 * `azure-content-safety`: then all servers of this kind are asked. A Runtime that has none says so, and holds everything else.
 */
export const OrganizationCheckSchema = z.strictObject({
  places: z.array(z.enum(CONTENT_PLACES)).min(1, 'names no place').refine((places) => new Set(places).size === places.length, 'names a place twice').optional(),
  away: z.enum(AWAY_RULES).default('stop'),
  found: z.enum(FOUND_RULES).optional(),
})

/** `*` stands for any characters, so `claude-*` allows each version of a family. */
const ModelName = z.string().trim().min(1, 'is missing').max(200, 'has more than 200 characters').regex(/^[^\s\p{C}]+$/u, 'is one word, such as "claude-*"').refine((name) => /[^*]/.test(name), 'allows every model. Leave "names" out for that')
export const OrganizationModelsSchema = z
  .strictObject({
    /** The models that may be asked, by the name that a vendor gives them. Without it, each name may be asked. */
    names: z.array(ModelName).min(1, 'allows no model at all').max(NAMES_MOST).optional(),
    /** What the connection of a model needs (docs/agents/models.md, "Labels"). */
    labels: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'is not a label: small letters, digits and "-", at most 63')).min(1).max(20).optional(),
    /** Makers of models, and services, that get no text of an agent (BLD-1). It counts who can get it, also behind a service that sends it on. */
    notFrom: z.array(z.enum(MAKERS_OF_RULES, { error: `is none of the makers that this version knows: ${MAKERS_OF_RULES.join(', ')}` })).min(1, 'names no maker').refine(isEachOnce, 'names a maker twice').optional(),
    /** Parts of the world into which no text of an agent may go. `unknown`: where nobody has said where it goes. */
    notIn: z.array(z.enum(DATA_PLACES, { error: `is none of the places: ${DATA_PLACES.join(', ')}` })).min(1, 'names no place').refine(isEachOnce, 'names a place twice').optional(),
  })
  .refine((models) => Object.values(models).some((value) => value !== undefined), 'needs "names", "labels", "notFrom" or "notIn"')

/**
 * Where what agents remember may be kept besides the database of the Runtime: the ids of memory services (docs/agents/memory.md), such as `agentcore`.
 * An empty list: nowhere, and it stays in the network of the company. Without this part, each area decides.
 */
export const OrganizationMemorySchema = z.strictObject({
  services: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'is not the id of a memory service: small letters, digits and "-", at most 63')).max(50).refine((services) => new Set(services).size === services.length, 'names a service twice'),
})

/**
 * Where code and browsers of agents may run besides the own sealed boxes: the ids of places (docs/agents/outside-places.md), such as `e2b`. An empty
 * list: nowhere, and code, files and pages stay in the network of the company. Without this part, each area decides.
 */
export const OrganizationOutsideSchema = z.strictObject({
  places: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'is not the id of a place outside: small letters, digits and "-", at most 63')).max(50).refine(isEachOnce, 'names a place twice'),
})

/**
 * Which services of clouds may get the texts of agents to check them (docs/agents/cloud-checks.md): their ids in the settings file of a Runtime, or their
 * kinds, such as `azure-ai-language`. An empty list: none, and no text leaves the network for a check. Without this part, each area decides.
 */
export const OrganizationCloudsSchema = z.strictObject({
  services: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'is not the id or the kind of a service: small letters, digits and "-", at most 63')).max(CHECKS_MOST).refine(isEachOnce, 'names a service twice'),
})

/** The parts of the rules, for whoever puts something beside them. */
export const ORGANIZATION_RULES_FIELDS = {
  content: OrganizationContentSchema.optional(),
  checks: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'is not the id or the kind of a server: small letters, digits and "-", at most 63'), OrganizationCheckSchema).refine((checks) => Object.keys(checks).length <= CHECKS_MOST, `has more than ${CHECKS_MOST}`).optional(),
  models: OrganizationModelsSchema.optional(),
  memory: OrganizationMemorySchema.optional(),
  outside: OrganizationOutsideSchema.optional(),
  clouds: OrganizationCloudsSchema.optional(),
}
export const OrganizationRulesSchema = z
  .strictObject(ORGANIZATION_RULES_FIELDS)
  .refine((rules) => JSON.stringify(rules).length <= RULES_MOST, `has more than ${RULES_MOST.toLocaleString('en')} characters`)
/** As people write them, with everything left out that they did not say. */
export type OrganizationRules = z.input<typeof OrganizationRulesSchema>

/** Whether a model of this name may be asked. */
export function allowsModel({ names }: NonNullable<OrganizationRules['models']>, model: string): boolean {
  if (!names) return true
  const [lower, version] = [model.toLowerCase(), 'i']
  return names.some((name) => new RegExp(`^${name.split('*').map((part) => part.replace(/[\\^$.+?()[\]{}|/]/g, String.raw`\$&`)).join('.*')}$`, version).test(lower))
}

/** Whether what agents remember may be kept in this memory service. */
export const allowsMemoryService = (memory: OrganizationRules['memory'] | null, service: string): boolean => !memory || memory.services.includes(service)
/** Whether code or a browser of an agent may run in this place outside. */
export const allowsOutsidePlace = (outside: OrganizationRules['outside'] | null, place: string): boolean => !outside || outside.places.includes(place)

/** Whether a text may go to this service of a cloud to be checked. */
export const allowsCloudCheck = (clouds: OrganizationRules['clouds'] | null, { id, kind }: { id?: string; kind: string }): boolean => !clouds || clouds.services.includes(kind) || (id !== undefined && clouds.services.includes(id))

export interface HeldRules {
  /** What this program knows of them. */
  rules: OrganizationRules
  /** What it does not know and leaves out, as a way to it in the rules as they were written: `content.topics[2].then`, `sources`. */
  notKnown: string[]
}

type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)
const MOST_ROUNDS = 100

/**
 * The rules that a newer Studio has written, for a program that does not know all of their words: it says which, and holds everything else. A
 * rule without the word that says what follows gets the usual one, which is a careful one.
 */
export function readKnownRules(written: unknown): HeldRules {
  const rules: unknown = structuredClone(written)
  const notKnown: string[] = []
  /** Where an entry of a list stood before others were left out. */
  const places = new WeakMap<object, string>()
  const mark = (value: unknown, at: string): void => {
    if (Array.isArray(value)) {
      value.forEach((entry: unknown, i) => {
        if (typeof entry === 'object' && entry !== null) places.set(entry, `${at}[${i}]`)
        mark(entry, `${at}[${i}]`)
      })
    } else if (isGroup(value)) for (const [name, inner] of Object.entries(value)) mark(inner, at === '' ? name : `${at}.${name}`)
  }
  mark(rules, '')

  const leaveOut = (path: readonly PropertyKey[]): void => {
    const way: unknown[] = [rules]
    let label = ''
    const labels = ['']
    for (const part of path) {
      const holder = way.at(-1)
      const value = Array.isArray(holder) ? (holder[Number(part)] as unknown) : isGroup(holder) && Object.hasOwn(holder, String(part)) ? holder[String(part)] : undefined
      label = (typeof value === 'object' && value !== null && places.get(value)) || (typeof part === 'number' ? `${label}[${part}]` : label === '' ? String(part) : `${label}.${String(part)}`)
      way.push(value)
      labels.push(label)
    }
    // of a field that is missing, or a place that nobody knows, whatever needs it goes
    let at = path.length
    while (at > 1 && way[at] === undefined) at--
    const holder = way[at - 1]
    const name = path[at - 1]!
    if (Array.isArray(holder)) {
      const [gone] = holder.splice(Number(name), 1) as unknown[]
      notKnown.push(typeof gone === 'string' ? `${labels[at - 1]}: ${startOf(gone, 60)}` : labels[at]!)
      // a rule that is left without a place holds nowhere, and not in the usual ones
      if (holder.length === 0 && path[at - 2] === 'places') leaveOut(path.slice(0, at - 2))
    } else if (isGroup(holder)) {
      delete holder[String(name)]
      notKnown.push(labels[at]!)
    }
  }

  for (let round = 0; round < MOST_ROUNDS; round++) {
    const read = OrganizationRulesSchema.safeParse(rules)
    if (read.success) return { rules: rules as OrganizationRules, notKnown: [...new Set(notKnown)] }
    const paths = read.error.issues.flatMap((issue) => (issue.code === 'unrecognized_keys' ? issue.keys.map((key) => [...issue.path, key]) : [[...issue.path]]))
    // the last entry of a list first, so that the others keep their places
    const later = (a: PropertyKey[], b: PropertyKey[]): number => {
      const i = a.findIndex((part, at) => part !== b[at])
      return i === -1 ? 0 : typeof a[i] === 'number' && typeof b[i] === 'number' ? b[i] - a[i] : 0
    }
    if (paths.some((path) => path.length === 0)) break
    for (const path of paths.toSorted(later)) leaveOut(path)
  }
  return { rules: {}, notKnown: ['rules'] }
}
