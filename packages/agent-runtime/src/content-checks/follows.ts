/**
 * What follows from how bad a find is (GRD-4, docs/agents/checks-by-a-model.md): one table for all rules of an area that say `by_severity`, and for what a model
 * judges. When two levels are put together, the stricter word of both tables holds for the rules of both.
 */
import { type Follow, type FollowTable, followTableOf, type Severity, severityOfValue, severityOfMark, severityOfRule } from '@nexgile/agent-spec/content-rules'
import type { ContentPlace, ContentRule } from '../contracts/index.ts'
import type { OwnRule } from './own-rules.ts'
import type { ContentPolicy, Topic, TopicRule } from './policy.ts'

export const tableOf = ({ severity }: Pick<ContentPolicy, 'severity'>): FollowTable => followTableOf(severity?.then)

/** Who warns lets the text go on. */
export const ruleOfFollow = (follow: Follow): ContentRule => (follow === 'warn' ? 'note' : follow)
export const topicOfFollow = (follow: Follow): TopicRule => (follow === 'ask' ? 'approval' : follow === 'warn' ? 'note' : follow)

const withTableOwn = (rule: OwnRule, table: FollowTable): OwnRule =>
  rule.severity === undefined || !rule.bySeverity || rule.bySeverity.length === 0 ? rule
    : { ...rule, places: { ...rule.places, ...(Object.fromEntries(rule.bySeverity.map((place) => [place, ruleOfFollow(table[rule.severity!])])) as Partial<Record<ContentPlace, ContentRule>>) } }
const withTableTopic = (topic: Topic, table: FollowTable): Topic => (topic.severity === undefined || !topic.bySeverity ? topic : { ...topic, then: topicOfFollow(table[topic.severity]) })

/** The same rules, and those that hang on the table say what it says. */
export function withTable(policy: ContentPolicy): ContentPolicy {
  if (!policy.own.some(({ bySeverity }) => bySeverity) && !policy.topics.some(({ bySeverity }) => bySeverity)) return policy
  const table = tableOf(policy)
  return { ...policy, own: policy.own.map((rule) => withTableOwn(rule, table)), topics: policy.topics.map((topic) => withTableTopic(topic, table)) }
}

/** What people are told of a rule of the area with words or a pattern: `warn`, when the table says so. */
export const followOfOwn = (rule: OwnRule, place: ContentPlace, table: FollowTable): Follow | null => (rule.severity !== undefined && rule.bySeverity?.includes(place) ? table[rule.severity] : null)
export const followOfTopic = (topic: Topic, table: FollowTable): Follow | null => (topic.severity !== undefined && topic.bySeverity ? table[topic.severity] : null)

/** How bad a find is, by the rules of the area. */
export const badnessOfValue = ({ severity, own }: Pick<ContentPolicy, 'severity' | 'own'>, kind: string, then: string, by: string | undefined): Severity =>
  kind === 'own' ? (own.find(({ name }) => name === by)?.severity ?? severityOfRule(then)) : severityOfValue(kind, then, severity?.of)
export const badnessOfMark = ({ severity, topics }: Pick<ContentPolicy, 'severity' | 'topics'>, mark: string, by: string | undefined): Severity =>
  (mark === 'topic' ? topics.find(({ name }) => name === by)?.severity : undefined) ?? severityOfMark(mark, severity?.of)
