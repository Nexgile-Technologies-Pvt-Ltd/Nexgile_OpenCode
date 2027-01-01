/**
 * What a package asks of the content checks for its own runs (SAF-1): `content_rules` in its head. It stands beside the rules of the area and of
 * the organization, and the stricter one wins for each kind in each place. So a package can only add to them.
 */
import { BY_SEVERITY, judgedRulesOf, onlyTopicsOf, senseRuleOf, severerOf, type Severity, severityRulesOf, usualSeverityOf, WHOLLY_HIDDEN } from '@nexgile/agent-spec/content-rules'
import { visitorsAgents } from '@nexgile/agent-spec/public-agents'
import { type AgentPackage, type PackageContentRules, USUAL_TOPIC_PLACES } from '@nexgile/agent-spec/schema'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentPlace, type ContentRule, type ContentShape, HARM_LEVELS, type HarmLevel, type HarmRule, ORDER_MARKS } from '../contracts/index.ts'
import { withTable } from './follows.ts'
import { DEFAULT_HARM_POLICY, type HarmPolicy, stricterHarm } from './harm/rules.ts'
import { joinPolicies, stricterRule } from './join.ts'
import { type ContentPolicy, NOTHING_ASKED } from './policy.ts'

const placed = <Value>(of: (place: ContentPlace) => Value) => Object.fromEntries(CONTENT_PLACES.map((place) => [place, of(place)])) as Record<ContentPlace, Value>

function harmOf(rules: NonNullable<PackageContentRules['harm']>): HarmPolicy {
  const least = (harm: string, place: ContentPlace, level: HarmLevel): HarmRule =>
    rules
      .filter((rule) => (rule.kinds as string[]).includes(harm) && (rule.places ?? CONTENT_PLACES).includes(place) && HARM_LEVELS.indexOf(rule.level ?? 'low') <= HARM_LEVELS.indexOf(level))
      .reduce<HarmRule>((strictest, { then }) => stricterHarm(strictest, then), 'let_through')
  return { ...DEFAULT_HARM_POLICY, places: placed((place) => Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, Object.fromEntries(HARM_LEVELS.map((level) => [level, least(harm, place, level)]))]))) as unknown as HarmPolicy['places'] }
}

/** A package can raise how bad a find is, and never lower it. */
const raised = ({ then, of = {} }: NonNullable<PackageContentRules['severity']>): ContentPolicy['severity'] =>
  severityRulesOf({ then, of: Object.fromEntries((Object.entries(of) as Array<[string, Severity]>).map(([what, severity]) => [what, severerOf(severity, usualSeverityOf(what))])) })

/** What the package asks for, and nothing else: what it does not name goes through, as far as it is concerned. */
export function policyOfPackage({ data = [], hidden_as: hiddenAs, own = [], topics = [], harm, orders_wait: ordersWait, only_topics: onlyTopics, sense, severity, judged }: PackageContentRules): ContentPolicy {
  const least = (kind: ContentShape, place: ContentPlace): ContentRule =>
    data.filter(({ kinds, places }) => kinds.includes(kind) && (places ?? CONTENT_PLACES).includes(place)).reduce<ContentRule>((strictest, { then }) => stricterRule(strictest, then), CONTENT_RULES[0])
  return withTable({
    ...NOTHING_ASKED,
    places: placed((place) => Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, least(kind, place)])) as Record<ContentShape, ContentRule>),
    marks: ordersWait ? (Object.fromEntries(ORDER_MARKS.map((mark) => [mark, 'approval'])) as ContentPolicy['marks']) : NOTHING_ASKED.marks,
    own: own.map(({ name, words = [], pattern, places = CONTENT_PLACES, then, severity: bad }) => ({
      name: name.trim(), words: words.map((word) => word.trim()), pattern: pattern ?? null, places: placed((place) => (!places.includes(place) ? 'let_through' : then === BY_SEVERITY ? 'note' : then)),
      ...(bad && { severity: bad }), ...(then === BY_SEVERITY && { bySeverity: CONTENT_PLACES.filter((place) => places.includes(place)) }),
    })),
    topics: topics.map(({ name, about, places = USUAL_TOPIC_PLACES, then, severity: bad }) => ({
      name: name.trim(), about, places: CONTENT_PLACES.filter((place) => places.includes(place)), then: then === BY_SEVERITY ? 'note' : then, ...(bad && { severity: bad }), ...(then === BY_SEVERITY && { bySeverity: true as const }),
    })),
    harm: harm ? harmOf(harm) : null,
    onlyTopics: onlyTopics ? [onlyTopicsOf(onlyTopics)] : [],
    sense: sense ? senseRuleOf(sense) : null,
    hiddenAs: { ...WHOLLY_HIDDEN, ...hiddenAs },
    severity: severity ? raised(severity) : null,
    judged: judged ? judgedRulesOf(judged) : null,
  })
}

/**
 * The rules for the runs of the package: those of the area, and what the package adds. Which names stay readable, what people see behind a sign,
 * who is told of a harmful text and what happens while a check is away is for the area and the organization to say, and a package says nothing of it.
 */
export function withPackage(area: ContentPolicy, ofPackage: ContentPolicy): ContentPolicy {
  // which model judges is for the area to say, when it asks one itself: a package cannot give that work to a weaker one
  const joined = joinPolicies(area, area.judged && ofPackage.judged ? { ...ofPackage, judged: { ...ofPackage.judged, model: null } } : ofPackage)
  const harm = area.harm && joined.harm ? { ...area.harm, places: joined.harm.places } : joined.harm
  return { ...joined, readable: area.readable, shownToPeople: area.shownToPeople, harm }
}

/**
 * What holds on top when an agent of the package talks with people without an account (#2177), whatever the area says about texts: nobody knows who
 * writes there, and what the agent answers stands on the website of the company. Somebody who may hurt themselves reads at once where help is.
 */
const FOR_VISITORS = policyOfPackage({
  data: [{ kinds: ['card', 'iban', 'us_ssn', 'secret'], then: 'hide' }],
  harm: [
    { kinds: ['hate', 'threats', 'sexual'], level: 'medium', places: ['input', 'to_system'], then: 'refuse' },
    { kinds: ['self_harm'], places: ['input'], then: 'refuse' },
  ],
})

/** What a release asks for beyond the rules of the area. Null: nothing. */
export function rulesOfRelease({ manifest: { content_rules: own }, agents = {} }: Pick<AgentPackage, 'manifest'> & Partial<Pick<AgentPackage, 'agents'>>): ContentPolicy | null {
  const asks = own ? policyOfPackage(own) : null
  if (visitorsAgents({ agents }).length === 0) return asks
  return asks ? joinPolicies(FOR_VISITORS, asks) : FOR_VISITORS
}
