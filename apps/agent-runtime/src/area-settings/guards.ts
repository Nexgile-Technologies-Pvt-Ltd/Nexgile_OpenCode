/**
 * The named policies of an area for programs with a model of their own (GRD-6, #2184) as settings `guards.<name>`. Each change is a version, which a program can
 * name, so they live in the list of changes and not in the settings file. A policy only adds to what the area asks; whoever takes something out of one needs a
 * second person, as with the rules of the area.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { looserPlaces, NOTHING_ASKED } from '@nexgile/agent-runtime/content-checks'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { EMBEDDING_ROLE } from '@nexgile/agent-runtime/models'
import { contentOfCall, GUARD_ID, GUARD_LIMITS, type GuardPolicies, type GuardPolicy, guardPolicySchema } from '@nexgile/agent-runtime/guard'
import { NEEDS_A_JUDGE, NEEDS_TOPICS_SORTED, readValue, type Settings } from '../settings.ts'

const JUDGE = 'judge'
const NONE: GuardPolicies = {}

export function looserPolicy(from: GuardPolicy, to: GuardPolicy): SettingProblem[] {
  const contentOf = (policy: GuardPolicy) => contentOfCall(NOTHING_ASKED, [{ name: 'policy', version: 1, policy }])
  const content = looserPlaces(contentOf(from), contentOf(to)).map(({ path, message }): SettingProblem => ({ path: ['rules', ...path], message }))
  const rules = new Set((to.tools ?? []).map(({ reason: _, ...rule }) => JSON.stringify(rule)))
  const tools = (from.tools ?? []).flatMap(({ reason: _, ...rule }, index): SettingProblem[] => (rules.has(JSON.stringify(rule)) ? [] : [{ path: ['tools', index], message: 'is missing, or is another rule than before' }]))
  const [kept, were] = [to.map?.kept ?? 'here', from.map?.kept ?? 'here']
  const map: SettingProblem[] = kept === 'here' && were !== 'here' ? [{ path: ['map', 'kept'], message: `is "here", and "${were}" keeps nothing in the Runtime` }] : []
  return [...content, ...tools, ...map]
}

export function guardsKind({ areas }: Pick<Settings, 'areas'>): KeyedKind<GuardPolicy> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return keyedKind<GuardPolicy>({
    key: GUARD_ID,
    isThere: (id) => byId.get(id)?.features.includes('organization_rules') ?? false,
    console: { how: 'free' },
    onPagesAlone: true,
    looser: looserPolicy,
    second: 'looser',
    // taken away and made again with less in it, it would be a way around the second person
    remembers: true,
    forRuns: 'at_once',
    ofFile: () => NONE,
    read: (_id, value) => readValue<GuardPolicy>(guardPolicySchema, value),
    write: (value) => value as unknown as Json,
    // the rule for the kind "secret" is no secret
    isNoSecret: (path) => path[0] === 'rules' && path.at(-1) === 'secret',
    needs(_id, would, now, key) {
      const rules = would[key]?.rules
      const roles = now('models') as object
      return [
        ...(rules?.topics && !(JUDGE in roles) ? [{ path: ['rules', 'topics'], message: 'needs a model that says whether a text is about them: "models.judge"' }] : []),
        ...(rules?.only_topics && ![JUDGE, EMBEDDING_ROLE].some((role) => role in roles) ? [{ path: ['rules', 'only_topics'], message: NEEDS_TOPICS_SORTED }] : []),
        ...(rules?.judged && !((rules.judged.model ?? JUDGE) in roles) ? [{ path: ['rules', 'judged'], message: `${NEEDS_A_JUDGE}: "models.${rules.judged.model ?? JUDGE}"` }] : []),
        ...(Object.keys(would).length > GUARD_LIMITS.policies ? [{ path: [], message: `would be more than ${GUARD_LIMITS.policies} policies in this area` }] : []),
      ]
    },
  })
}
