/**
 * Figures that an agent has made up (DAT-5, docs/agents/questions.md#how-a-question-runs). Asked "And yesterday?" after an answer about last week, a model names a sum for
 * yesterday now and then without a look into the tables. A program sees that: the sum stands in nothing that the model was told.
 */
import { factsIn, type Fact } from './facts.ts'
import { ReadIndex, withUnit } from './hold.ts'

/** "The last 30 days" is no figure of the company. */
const SPANS: ReadonlySet<string> = new Set(['second', 'minute', 'hour', 'day', 'week', 'month', 'year'])
/** "The top 10", "die letzten 12": how many somebody wants to see. */
const HOW_MANY = /(?:^|[^\p{L}])(?:top|first|last|next|best|worst|largest|erste[nr]?|letzte[nr]?|nächste[nr]?|beste[nr]?|größte[nr]?|premi[eè]r[es]?s?|derni[eè]r[es]?s?|primer[oa]s?|últim[oa]s?|prim[ie]|ultim[ie]|eerste|laatste)\s+$/iu
const isYear = ({ text, unit }: Fact): boolean => unit === null && /^(?:19|20)\d\d$/u.test(text)
/** The number of an entry in a list: "2. Gross turnover". */
const isMark = (text: string, { start, end }: Fact): boolean => /(?:^|\n)[ \t>*-]*$/u.test(text.slice(0, start)) && /^[.)](?:\s|$)/u.test(text.slice(end))

const isFigure = (text: string, fact: Fact): boolean =>
  fact.kind === 'number' && !fact.isWord && !(fact.unit !== null && SPANS.has(fact.unit)) && !isYear(fact) && !isMark(text, fact) && !HOW_MANY.test(text.slice(0, fact.start))

/** The figures in `text` that stand in none of these texts, as they are written there. However one is written, it is the same: "1.500 €" and `1500.00`. */
export function figuresNotIn(text: string, read: readonly string[]): string[] {
  const figures = factsIn(text).filter((fact) => isFigure(text, fact))
  if (figures.length === 0) return []
  const index = new ReadIndex([{ title: '', parts: read.map((one) => ({ place: '', text: one })) }])
  return [...new Set(figures.filter((fact) => index.saying(fact, text).length === 0).map((fact) => withUnit(text, fact)))]
}
