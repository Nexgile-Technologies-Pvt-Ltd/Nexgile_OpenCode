/**
 * What holds in a unit and in all below it (ORG-3, docs/agents/units.md#rules-from-above): which models and ready connections agents may use,
 * what they may cost in a month, who approves a release, and what more the content checks look for. A place says something itself, or leaves it
 * to what is above it. It can be stricter than what is above, never looser: a looser value is refused, and when somebody makes the rule above
 * stricter later, that holds below too.
 *
 * A place has two sets of rules. `given`: what those above say about it. `own`: what the unit says itself. So a unit cannot change what it was
 * given. The whole organisation has one set, `own`, which Owners and Admins write.
 *
 * GET /units/:place/rules   studio.units.rules      studio.project.view
 * PUT /units/:place/rules   studio.units.setRules   studio.unit.manage     and who looks after the unit; its budget alone: who looks after its people
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioPerson, StudioUnitRef } from './studio-projects.ts'
import { studioPeople } from './studio-rights.ts'
import { StudioUnitLimitNow, StudioUnitLimitOf, StudioUnitLimits } from './studio-unit-limits.ts'
import { STUDIO_UNIT_COMPANY } from './studio-units.ts'

export const STUDIO_UNIT_RULE_LIMITS = {
  /** Models that a place allows, and characters of the name of one. */
  models: 200,
  model: 200,
  /** Ready connections that a place names. */
  connections: 500,
  /** Things that the content checks look for more. */
  content: 200,
  /** US dollars in a month. */
  monthUsd: 9_999_999,
  /** Sets of rules of a place that are kept. */
  kept: 1_000,
  /** Characters that say why. */
  reason: 200,
} as const
const L = STUDIO_UNIT_RULE_LIMITS

const Model = z.string().trim().min(1).max(L.model).refine((text) => !/[\p{Cc}\p{Cf}\s]/u.test(text), 'must be the name of a model, without spaces')
const App = z.string().max(100).regex(/^[a-z0-9][a-z0-9-]*$/)
const Word = z.string().max(40).regex(/^[a-z][a-z_]*$/)
const unique = (list: readonly string[]): boolean => new Set(list).size === list.length

/** `only`: these and no others. `not`: all but these. */
export const StudioUnitConnections = z.union([
  z.strictObject({ only: z.array(App).max(L.connections).refine(unique, 'names one twice') }),
  z.strictObject({ not: z.array(App).min(1).max(L.connections).refine(unique, 'names one twice') }),
])
export type StudioUnitConnections = z.infer<typeof StudioUnitConnections>

/** The content checks do at least this with a kind of data in a place. The words are those of the settings of a Runtime (docs/agents/content-checks.md). */
export const StudioUnitContent = z.strictObject({ kind: Word, place: Word, rule: Word })
export type StudioUnitContent = z.infer<typeof StudioUnitContent>

/** What a place says itself. Null, or an empty list: it adds nothing to what is above it. */
export const StudioUnitRuleSet = z.strictObject({
  models: z.array(Model).min(1).max(L.models).refine(unique, 'names one twice').nullable(),
  connections: StudioUnitConnections.nullable(),
  /** `4000` or `4000.50`, in US dollars. */
  monthUsd: z.string().regex(/^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/, 'must be an amount such as 4000 or 4000.50').nullable(),
  /** A release is approved by somebody with a place in this unit or below it. Not for the whole organisation, of which everybody is. */
  approverOfUnit: z.boolean(),
  content: z.array(StudioUnitContent).max(L.content),
  /** What all Runtimes of the place may use together in an hour, a day and so on (studio-unit-limits.ts). `monthUsd` stands beside them. */
  limits: StudioUnitLimits,
})
export type StudioUnitRuleSet = z.infer<typeof StudioUnitRuleSet>
export const STUDIO_UNIT_RULE_FIELDS = ['models', 'connections', 'monthUsd', 'approverOfUnit', 'content', 'limits'] as const satisfies ReadonlyArray<keyof StudioUnitRuleSet>
export type StudioUnitRuleField = (typeof STUDIO_UNIT_RULE_FIELDS)[number]

/** Everything that holds in a place, with what comes from above it. */
export const StudioUnitHolds = z.strictObject({
  /** Null: every model. */
  models: z.array(z.string()).max(L.models).nullable(),
  connections: z.strictObject({ only: z.array(z.string()).max(L.connections).nullable(), not: z.array(z.string()).max(L.connections * 10) }),
  /** The smallest budget of the line, and whose it is: null for the whole organisation. */
  budget: z.strictObject({ of: StudioUnitRef.nullable(), monthUsd: z.string() }).nullable(),
  /** The unit of which somebody has to approve. Null: anybody who may, and did not write the version. */
  approverOf: StudioUnitRef.nullable(),
  content: z.array(StudioUnitContent).max(L.content * 10),
  /** Every limit of the line, from the top down. Each one holds by itself. */
  limits: z.array(StudioUnitLimitOf).max(200),
})
export type StudioUnitHolds = z.infer<typeof StudioUnitHolds>

export const STUDIO_UNIT_RULE_LAYERS = ['given', 'own'] as const
export type StudioUnitRuleLayer = (typeof STUDIO_UNIT_RULE_LAYERS)[number]

export const StudioUnitRuleSetInfo = z.strictObject({
  layer: z.enum(STUDIO_UNIT_RULE_LAYERS),
  /** 0: nobody has said anything yet. */
  number: z.number().int().min(0),
  rules: StudioUnitRuleSet,
  by: StudioPerson.nullable(),
  at: Timestamp.nullable(),
  /** Why, in their words. Left out: they did not say. */
  reason: z.string().max(L.reason).optional(),
})
export type StudioUnitRuleSetInfo = z.infer<typeof StudioUnitRuleSetInfo>

export const StudioUnitRules = z.strictObject({
  /** Null: the whole organisation. */
  unit: StudioUnitRef.nullable(),
  /** What holds without the set that the person may write, or, for whoever may write none, without those of the unit itself. */
  above: StudioUnitHolds,
  /** What holds here. */
  here: StudioUnitHolds,
  sets: z.array(StudioUnitRuleSetInfo).max(2),
  /** The set that the person may write, and whether only its budget. */
  writes: z.strictObject({ layer: z.enum(STUDIO_UNIT_RULE_LAYERS), budgetOnly: z.boolean() }).nullable(),
  /** What the models of this place and of all below it cost since the first of this month, in US dollars. */
  costUsd: z.string().max(30),
  /** Left out: false. A Runtime keeps back what its models cost (OBS-5), so the sum can be too small. */
  isCostPartly: z.boolean().optional(),
  /** The names of models that connected Runtimes have told, for whoever writes a list. */
  modelsKnown: z.array(z.string()).max(L.models),
  /**
   * How many people could approve a release here, whoever wrote it: as it is now, and when somebody of this unit or below has to do it.
   * For the whole organisation both are the same.
   */
  approvers: z.strictObject({ now: z.number().int().min(0), ofUnit: z.number().int().min(0) }),
  /** Runtimes of this place and below it, and how many of them take rules from Studio. */
  /** `divides`: how many of them go by a share of the limits. A Runtime from before them holds none of these limits. */
  runtimes: z.strictObject({ all: z.number().int().min(0), take: z.number().int().min(0), divides: z.number().int().min(0) }),
  /** Where each limit of `here` stands now. */
  limitsNow: z.array(StudioUnitLimitNow).max(200),
})
export type StudioUnitRules = z.infer<typeof StudioUnitRules>

/**
 * `was`: the number of the set that the person saw. 409 `changed_meanwhile` when it is another one now. `reason`: why, for whoever asks later. Without
 * `limits`, as from a program that does not know them, those of the set stay as they are.
 */
export const StudioUnitRulesWrite = z.strictObject({ rules: StudioUnitRuleSet.extend({ limits: StudioUnitLimits.optional() }), was: z.number().int().min(0), reason: z.string().trim().max(L.reason).optional() })
export type StudioUnitRulesWrite = z.input<typeof StudioUnitRulesWrite>

const PATH = '/api/v1/orgs/:orgId/studio/units/:place/rules' as const
const params = z.strictObject({ orgId: Id, place: z.union([Id, z.literal(STUDIO_UNIT_COMPANY)]) })

export const STUDIO_UNIT_RULE_ROUTES = {
  'studio.units.rules': defineRoute({ ...studioPeople('members'), id: 'studio.units.rules', method: 'GET', path: PATH, params, response: StudioUnitRules }),
  'studio.units.setRules': defineRoute({ ...studioPeople('members'), id: 'studio.units.setRules', method: 'PUT', repeatable: true, path: PATH, params, body: StudioUnitRulesWrite, response: StudioUnitRules }),
} as const
