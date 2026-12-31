/**
 * A named policy of an area for programs with a model of their own (GRD-6, docs/agents/checks-for-programs.md): what it asks beside the content rules of the
 * area and of the organization, which calls of tools it holds, and where the values that it hides are kept. A call names it, or several of them.
 */
import { PackageContentRulesSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { policyOfPackage, withPackage } from '../content-checks/of-package.ts'
import type { ContentPolicy } from '../content-checks/policy.ts'

export const GUARD_LIMITS = {
  /** Of an area. */
  policies: 50,
  /** That one call names. */
  policiesInCall: 10,
  toolRules: 100,
  /** Texts or addresses of one rule. */
  listed: 200,
  reason: 300,
  /** Characters of one call, all of its texts together. */
  chars: 500_000,
  messages: 200,
  /** For so long a map stays here at most: 30 days. */
  mapMinutes: 43_200,
  requestsPerMinute: 1_000_000,
} as const
const L = GUARD_LIMITS

/** The name of a policy, as a call writes it. */
export const GUARD_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** `shop`, or `shop@3` for its third version. */
export const GUARD_NAMED = /^([a-z0-9][a-z0-9-]{0,63})(?:@([1-9]\d{0,8}))?$/

/** What follows for a call of a tool, the mildest first. */
export const TOOL_RULE_THEN = ['note', 'ask', 'refuse'] as const
export type ToolRuleThen = (typeof TOOL_RULE_THEN)[number]

const Amount = z.string({ error: 'write a number as text, such as "1000"' }).regex(/^-?\d{1,18}(?:\.\d{1,6})?$/, 'is not a number such as "1000" or "0.5"')
const Texts = z.array(z.string().trim().min(1).max(500)).min(1).max(L.listed)
const Hosts = z.array(z.string().trim().toLowerCase().min(1).max(253).regex(/^(?:(?:\*?\.)?[^\s/@:*.][^\s/@:*]*|\[?[0-9a-f:.]+\]?)$/, 'is not the name of a server such as "example.com", "*.example.com" for all below it, or ".example.com" for both, and not the word "inside"')).min(1).max(L.listed)

/** One of these says when a rule holds a value. */
const CONDITIONS = ['moreThan', 'lessThan', 'is', 'isNot', 'to', 'notTo'] as const
export const toolRuleSchema = z
  .strictObject({
    /** The name of the tool, as the program calls it. A `*` at its end stands for any ending: `pay-*`, or `*` for every tool. */
    tool: z.string().trim().min(1).max(200).regex(/^[^*]*\*?$/, 'has a "*" somewhere else than at its end'),
    /** The value that is looked at: `amount`, `to.iban`, `items.price` for the price of each item. Left out: all values of the call. */
    value: z.string().trim().min(1).max(200).optional(),
    moreThan: Amount.optional(),
    lessThan: Amount.optional(),
    /** Holds the value when it is one of these, in small or large letters. */
    is: Texts.optional(),
    /** Holds the value when it is none of these. */
    isNot: Texts.optional(),
    /** Holds an address, of the web or of email, that leads to one of these servers. `inside`: to any place inside of a network, such as 10.0.0.1. */
    to: Hosts.optional(),
    /** Holds an address that leads to any other server than these. */
    notTo: Hosts.optional(),
    then: z.enum(TOOL_RULE_THEN),
    /** For the person who is asked, and for the one who reads that it was refused. */
    reason: z.string().trim().min(1).max(L.reason).optional(),
  })
  .superRefine((rule, ctx) => {
    const given = CONDITIONS.filter((name) => rule[name] !== undefined)
    if (given.length > 1) ctx.addIssue({ code: 'custom', message: `has ${given.map((name) => `"${name}"`).join(' and ')}: write one, and a second rule for the other`, path: [given[1]!] })
    if (given.length === 0 && rule.value !== undefined) ctx.addIssue({ code: 'custom', message: `says nothing without one of ${CONDITIONS.map((name) => `"${name}"`).join(', ')}`, path: ['value'] })
    if (given.length === 1 && rule.value === undefined && given[0] !== 'to' && given[0] !== 'notTo') ctx.addIssue({ code: 'custom', message: 'is missing: it says which value is looked at', path: ['value'] })
  })
export type ToolRule = z.output<typeof toolRuleSchema>

/** Where the hidden values are: `here`, under a number; with the `program`, locked, so that nothing stays here; or `nowhere`, and then nothing can be put back. */
export const MAP_KEPT = ['here', 'program', 'nowhere'] as const
export type MapKept = (typeof MAP_KEPT)[number]
export const DEFAULT_MAP = { kept: 'here', minutes: 1_440 } as const satisfies { kept: MapKept; minutes: number }

export const USD_PER_DAY = '10'

export const guardPolicySchema = z
  .strictObject({
    /** For people, in the list of the area. */
    title: z.string().trim().min(1).max(100).optional(),
    /** Content rules in the words of `content_rules` of a package. They can only add to those of the area and of the organization. */
    rules: PackageContentRulesSchema.optional(),
    tools: z.array(toolRuleSchema).min(1).max(L.toolRules).optional(),
    map: z.strictObject({ kept: z.enum(MAP_KEPT), minutes: z.int().min(1).max(L.mapMinutes).default(DEFAULT_MAP.minutes) }).optional(),
    /** What the user of the program reads when a text is blocked. Left out: a sentence of the Runtime, in their language. */
    says: z.string().trim().min(1).max(L.reason).optional(),
    /** So many calls with this policy from one access key in a minute. */
    perMinute: z.int().min(1).max(L.requestsPerMinute).optional(),
    /** The most that questions to a model may cost in a day, for all calls with this policy, in US dollars: only `topics` and `only_topics` ask one. Left out: `USD_PER_DAY`. */
    usdPerDay: z.string({ error: 'write an amount as text, such as "10.00"' }).regex(/^\d{1,6}(?:\.\d{1,6})?$/, 'is not an amount such as "10.00"').optional(),
  })
  .superRefine((policy, ctx) => {
    if (!policy.rules && !policy.tools) ctx.addIssue({ code: 'custom', message: 'asks for nothing: write "rules" or "tools"' })
  })
export type GuardPolicy = z.output<typeof guardPolicySchema>
export type GuardPolicies = Readonly<Record<string, GuardPolicy>>

/** A policy that a call names, in the version that holds for it. */
export interface NamedPolicy {
  name: string
  version: number
  policy: GuardPolicy
}
export const nameOfPolicy = ({ name, version }: Pick<NamedPolicy, 'name' | 'version'>): string => `${name}@${version}`

const asked = new WeakMap<GuardPolicy, ContentPolicy>()
/** The content rules that a policy adds, and nothing else. Null: it has none. */
export function contentOfPolicy(policy: GuardPolicy): ContentPolicy | null {
  if (!policy.rules) return null
  const known = asked.get(policy) ?? policyOfPackage(policy.rules)
  asked.set(policy, known)
  return known
}

/** What holds for a call: the rules of the area with everything that the policies add. Of each kind of thing in each place the strictest rule wins. */
export const contentOfCall = (area: ContentPolicy, policies: readonly NamedPolicy[]): ContentPolicy =>
  policies.reduce((content, { policy }) => {
    const adds = contentOfPolicy(policy)
    return adds ? withPackage(content, adds) : content
  }, area)

/** Where the values of a call are kept: with several policies, where the fewest can read them and for the shortest time. */
export function mapOfCall(policies: readonly NamedPolicy[]): { kept: MapKept; minutes: number } {
  const maps = policies.flatMap(({ policy }) => (policy.map ? [policy.map] : []))
  if (maps.length === 0) return DEFAULT_MAP
  return { kept: MAP_KEPT[Math.max(...maps.map(({ kept }) => MAP_KEPT.indexOf(kept)))]!, minutes: Math.min(...maps.map(({ minutes }) => minutes)) }
}
