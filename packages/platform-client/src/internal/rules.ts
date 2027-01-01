/**
 * CTL-6 (#2386): the sets of rules that hold in a workspace, as its runner gets them (under PLT-15's rules for runner routes; docs/cloud/rule-sets.md):
 *
 * GET  /internal/v1/runner/rules        runner.rules       every set that can hold for some work there, and for which work, signed
 * POST /internal/v1/runner/rules/held   runner.rulesHeld   the runner took an answer over, or refused it
 *
 * The answer is one signed text (a JWS of the platform's own key, which the runner already checks the tokens of people with), so that the runner can keep it
 * beside the workspace and still knows, after a restart and while the platform is away, that nobody changed it. `RulesAnswer` is what is in it. The runner
 * joins the sets of each piece of work itself (`joinRules` of `@nexgile/shared/rule-sets`), because who asks for it changes from message to message.
 *
 * CTL-13 (#2393): the rules for messages (docs/cloud/message-rules.md) come with the same answer, in `messages`, while their own switch is on. The runner says
 * that it holds them (`held` with `messages`): one that is too old for them does not, and the page names its workspace.
 *
 * CTL-14 (#2394): what the organisation says about plugins (docs/cloud/plugin-rules.md) comes with it too, in `plugins`. The runner fetches the copy of each
 * plugin itself and says which ones it cannot use as they are:
 *
 * GET  /internal/v1/runner/plugins/:pluginId/versions/:number/bundle   runner.orgPlugins.bundle     the tar of the version that is used
 * POST /internal/v1/runner/plugins/troubles                            runner.orgPlugins.troubles   everything that is wrong now, each time all of it
 *
 * Answers accept extra fields, as every runner answer does; a kind of rule that a runner does not know it cannot hold, and it says so (`unknown`).
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { MESSAGE_RULE_ACTIONS, MESSAGE_RULE_LIMITS, MESSAGE_RULE_KINDS } from '../schemas/message-rules.ts'
import { ORG_PLUGIN_BUNDLE_TYPE, ORG_PLUGIN_LIMITS, PLUGIN_TROUBLES, PluginRulesToHold } from '../schemas/org-plugins.ts'
import { RULE_DOORS, RULE_PLACES, RULE_SET_LIMITS, SetRules } from '../schemas/rule-sets.ts'

/** The part of the routes after `/internal/v1/runner/`. */
export const RULES_ROUTE = 'rules'
export const RULES_ANSWER_TYPE = 'nexgile-rules+jwt'
export const rulesAudience = (workspaceId: string): string => `nexgile-rules:${workspaceId}`
/**
 * For so long an answer may be used without a new one: a day after that the platform has not been heard, and the runner holds everything it knows for everybody.
 * The runner asks again for a new signature well before (`RULES_FRESH_SECONDS`).
 */
export const RULES_ANSWER_SECONDS = 24 * 3600
export const RULES_FRESH_SECONDS = 6 * 3600
export const RULES_ANSWER_MAX_BYTES = 8 * 1024 * 1024

const Uuid = z.uuid()
/** By their place in `sets`. */
const Which = z.array(z.number().int().min(0).max(RULE_SET_LIMITS.sets)).max(RULE_SET_LIMITS.sets)

/** Rules as they are held: the words for models have become names, and the packages hosts (`heldRules`). */
export const HeldSetRules = SetRules.omit({ models: true, network: true })
  .extend({ models: z.array(z.string().max(300)).max(1_000).optional(), network: z.array(z.string().max(300)).max(1_000).optional() })
  .loose()

/** What is looked for in a text before a model gets it, as the runner holds it. */
export const HeldMessageRules = z.object({
  rules: z.array(z.object({
    id: Uuid,
    name: z.string().max(MESSAGE_RULE_LIMITS.name),
    /** Only for work for which this set holds, by its place in `sets`. Null: for all of it. */
    set: z.number().int().min(0).nullable(),
    /** `MessageRuleWhat`, without the address of a service: the platform asks it for the runner. */
    what: z.object({ kind: z.enum(MESSAGE_RULE_KINDS).or(z.string().max(60)) }).loose(),
    /** Null: a service decides. */
    then: z.enum(MESSAGE_RULE_ACTIONS).nullable(),
  })).max(MESSAGE_RULE_LIMITS.rules),
  /** What holds for all of them (`MessageRulesForAll`). */
  contact: z.string().max(MESSAGE_RULE_LIMITS.contact),
  exceptions: z.array(z.string().max(MESSAGE_RULE_LIMITS.word)).max(MESSAGE_RULE_LIMITS.exceptions),
  excerpts: z.boolean(),
})
export type HeldMessageRules = z.infer<typeof HeldMessageRules>

export const RulesAnswer = z.object({
  org: Uuid,
  ws: Uuid,
  /** Whose groups count for work that nobody known asked for, such as a scheduled task: the owner of the workspace. */
  owner: Uuid,
  version: z.string().min(1).max(64),
  iat: z.number().int(),
  exp: z.number().int(),
  sets: z.array(z.object({ id: Uuid, name: z.string().max(RULE_SET_LIMITS.name), rules: HeldSetRules })).max(RULE_SET_LIMITS.sets),
  /** For everything in the workspace: its own sets, and those of its repositories, with the places through which they are here. */
  here: z.array(z.object({ set: z.number().int().min(0), through: z.array(z.object({ kind: z.enum(RULE_PLACES), name: z.string().max(400) })).max(100) })).max(RULE_SET_LIMITS.sets),
  /** For the work of these people, by their groups. Whoever is not named has none. */
  people: z.array(z.object({ id: Uuid, sets: Which })),
  /** For the runs of scheduled tasks of the workspace. */
  tasks: z.array(z.object({ id: z.string().max(200), sets: Which })),
  /** For the runs of automations of Specs. */
  automations: z.array(z.object({ id: Uuid, sets: Which })),
  /** For what comes in from outside through these doors. */
  doors: z.array(z.object({ id: z.enum(RULE_DOORS).or(z.string().max(40)), sets: Which })),
  /** Left out: messages are not looked at in this organisation. */
  messages: HeldMessageRules.optional(),
  /** Left out: the organisation says nothing about plugins. */
  plugins: PluginRulesToHold.optional(),
})
export type RulesAnswer = z.infer<typeof RulesAnswer>

export const RunnerRules = z.object({ answer: z.string().min(1).max(RULES_ANSWER_MAX_BYTES) })
export type RunnerRules = z.infer<typeof RunnerRules>

/** Why a runner did not take an answer: its signature or shape is wrong, it is older than the one that it holds, or it is for another workspace. */
export const RULES_REFUSALS = ['changed', 'too_old', 'other_workspace'] as const
export const RunnerRulesHeld = z.strictObject({
  version: z.string().min(1).max(64),
  refused: z.enum(RULES_REFUSALS).optional(),
  /** Kinds of rules in it that this runner does not know. */
  unknown: z.array(z.string().max(60)).max(50).optional(),
  /** It holds the rules for messages too, every one of them. */
  messages: z.literal(true).optional(),
  /** It holds what the organisation says about plugins, as it stood at this `stamp`. */
  plugins: z.number().int().min(0).optional(),
})
export type RunnerRulesHeld = z.infer<typeof RunnerRulesHeld>

/** The parts of the routes after `/internal/v1/runner/`. */
export const ORG_PLUGIN_TROUBLES_ROUTE = 'plugins/troubles'
export const orgPluginBundleRoute = (pluginId: string, number: number): string => `plugins/${pluginId}/versions/${number}/bundle`
export const RunnerPluginTroubles = z.strictObject({
  troubles: z.array(z.strictObject({ id: Uuid, number: z.number().int().min(1), what: z.enum(PLUGIN_TROUBLES), words: z.string().max(300) })).max(ORG_PLUGIN_LIMITS.plugins),
})
export type RunnerPluginTroubles = z.infer<typeof RunnerPluginTroubles>
export { ORG_PLUGIN_BUNDLE_TYPE }
