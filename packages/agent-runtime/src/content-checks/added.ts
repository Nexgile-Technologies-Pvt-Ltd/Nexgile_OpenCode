/** What a package adds to the rules of an area (SAF-1), for whoever reads what holds there: only what is stricter than the area is already. */
import { looserSense, type OnlyTopics, type SenseRule } from '@nexgile/agent-spec/content-rules'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentHarm, type ContentPlace, type ContentRule, type ContentShape, HARM_LEVELS, HARM_RULES, type HarmLevel, type HarmRule, ORDER_MARKS } from '../contracts/index.ts'
import type { ContentPolicy, Topic } from './policy.ts'

export interface AddedRules {
  data: Array<{ kinds: ContentShape[]; places: ContentPlace[]; then: ContentRule }>
  /** By the names that the record of a run gives them. */
  own: Array<{ name: string; places: ContentPlace[]; then: ContentRule }>
  topics: Topic[]
  /** From this level on. */
  harm: Array<{ kinds: ContentHarm[]; level: HarmLevel; places: ContentPlace[]; then: HarmRule }>
  /** After a hidden order the next change waits for a person, and in the area it does not. */
  ordersWait: boolean
  /** Lists of topics that the agents of the package have to fit too. */
  onlyTopics: OnlyTopics[]
  /** What holds of texts without sense, where the package asks for more of it. */
  sense: SenseRule | null
}

const joined = (values: readonly string[]): string => values.join()

/** One line for all kinds with the same rule in the same places, the strictest first. */
function grouped<Kind extends string, Rule extends string>(kinds: readonly Kind[], rules: readonly Rule[], ruleOf: (kind: Kind, place: ContentPlace) => Rule | null): Array<{ kinds: Kind[]; places: ContentPlace[]; then: Rule }> {
  const lines = kinds.flatMap((kind) =>
    [...Map.groupBy(CONTENT_PLACES, (place) => ruleOf(kind, place))].flatMap(([then, places]) => (then === null ? [] : [{ kind, places, then }])))
  return [...Map.groupBy(lines, ({ places, then }) => `${then}/${joined(places)}`).values()]
    .map((same) => ({ kinds: same.map(({ kind }) => kind), places: same[0]!.places, then: same[0]!.then }))
    .toSorted((a, b) => rules.indexOf(b.then) - rules.indexOf(a.then))
}

/** `area`: what holds in the area. `withIt`: the two together, as `withPackage` gives them. */
export function addedRules(area: ContentPolicy, withIt: ContentPolicy): AddedRules {
  const harmAt = (policy: ContentPolicy, harm: ContentHarm, place: ContentPlace, level: HarmLevel): HarmRule => policy.harm?.places[place][harm][level] ?? HARM_RULES[0]
  const isStricter = (harm: ContentHarm, place: ContentPlace, level: HarmLevel) => harmAt(withIt, harm, place, level) !== harmAt(area, harm, place, level)
  return {
    data: grouped(CONTENT_SHAPES, CONTENT_RULES, (kind, place) => (withIt.places[place][kind] === area.places[place][kind] ? null : withIt.places[place][kind])),
    own: withIt.own.filter((rule) => !area.own.includes(rule)).map(({ name, places }) => {
      const at = CONTENT_PLACES.filter((place) => places[place] !== 'let_through')
      return { name, places: at, then: places[at[0]!] }
    }),
    topics: withIt.topics.filter((topic) => !area.topics.includes(topic)),
    // each level that says something new: `from medium on` says all of `high` too, when the same follows there
    harm: HARM_LEVELS.flatMap((level, index) =>
      grouped(CONTENT_HARMS, HARM_RULES, (harm, place) => {
        const then = harmAt(withIt, harm, place, level)
        const below = HARM_LEVELS[index - 1]
        return !isStricter(harm, place, level) || (below !== undefined && isStricter(harm, place, below) && harmAt(withIt, harm, place, below) === then) ? null : then
      }).map((line) => ({ ...line, level }))),
    ordersWait: ORDER_MARKS.some((mark) => withIt.marks[mark] !== area.marks[mark]),
    onlyTopics: withIt.onlyTopics.filter((list) => !area.onlyTopics.includes(list)),
    sense: withIt.sense && looserSense(withIt.sense, area.sense).length > 0 ? withIt.sense : null,
  }
}

export const addsNothing = ({ data, own, topics, harm, ordersWait, onlyTopics, sense }: AddedRules): boolean => !ordersWait && sense === null && [data, own, topics, harm, onlyTopics].every((list) => list.length === 0)
