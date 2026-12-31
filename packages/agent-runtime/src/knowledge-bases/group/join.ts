/**
 * One order out of what several knowledge bases have found (KNW-8). Pure: docs/agents/search.md says why it is made like this.
 *
 * Each base has its own idea of how well a part fits: a word that is rare in a small base is everywhere in a large one, and the likeness of two models are
 * other numbers. So nothing of that is compared. How rare a word is is counted over all of the bases, as if they were one, and a likeness is what it means for
 * its model. A base whose meaning nobody could compare is not put behind the others for that: its best part counts as much of a meaning as their best ones.
 * What a base says about itself counts too, where that was compared with the question: of two parts that fit alike, the one from the base for such questions is first.
 */
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import type { SearchWay } from '@nexgile/agent-spec/schema'
import { isNewer } from '../../search/age.ts'
import { codesOf, hasCode } from '../../search/codes.ts'
import { notTwice, samenessOf, UNKNOWN_SCALE } from '../../search/order.ts'
import { rarityOf } from '../../search/words.ts'
import type { FoundPart, SearchAnswer } from '../../search/index.ts'
import type { FoundDocumentRow } from '../../store/index.ts'

export interface AnswerOfBase {
  base: string
  answer: Pick<SearchAnswer, 'parts' | 'model' | 'toJoin'>
  /** How it was searched, and what the meaning counts beside the words where both do. */
  by: SearchWay
  meaning: number
}
export interface JoinedPart extends FoundPart {
  base: string
  /** The same text in other bases. */
  alsoInBases: Array<{ base: string; of: FoundDocumentRow }>
  /** It has a code of the question, and comes before all others. */
  isFirst: boolean
}

const keyOf = ({ document, number }: Pick<FoundPart, 'document' | 'number'>): string => `${document}#${number}`
const sameText = ({ text }: Pick<FoundPart, 'text'>): string => text.replace(/\s+/g, ' ').trim()
const within = (value: number): number => Math.max(0, Math.min(1, value))

/**
 * So much of how well its base fits counts for a part. With 200 questions over 14 bases, the right part is the first one for eight more of them than without it,
 * and among the first five for two more. With 0.8 it was worse again: then a good base brings bad parts along.
 */
const OF_ITS_BASE = 0.4

/** All parts, the best one first, each with a score from 0 to 1 that says the same whatever its base. `fits`: how well each base fits the question by what it says about itself. */
export function joinBases(question: string, answers: readonly AnswerOfBase[], fits: ReadonlyMap<string, number | null> = new Map()): JoinedPart[] {
  const shares = sharesOver(question, answers)
  const meanings = meaningsOver(answers)
  const codes = codesOf(question)
  // when only some were compared, such as the ones that a model did not name, the others would stand behind them for nothing
  const isCompared = answers.every(({ base }) => (fits.get(base) ?? null) !== null)
  const scored = answers.flatMap(({ base, answer, by, meaning }) => {
    // where the meaning could not be compared the words count in full in that base, and here both do again: a meaning stands for the one that is missing
    const weight = by === 'words' ? 0 : by === 'meaning' ? 1 : meaning
    return answer.parts.map((part, place) => {
      const [m, w] = [meanings(base, place) * Math.min(1, 2 * weight), shares(part) * Math.min(1, 2 * (1 - weight))]
      const isFirst = weight < 1 && hasCode(`${part.of.title}\n${part.place}\n${part.text}`, codes)
      const its = isCompared ? OF_ITS_BASE * fits.get(base)! : 0
      return { ...part, base, alsoInBases: [], isFirst, score: 1 - (1 - m) * (1 - w) * (1 - its), at: place }
    })
  })
  scored.sort((a, b) => Number(b.isFirst) - Number(a.isFirst) || b.score - a.score || a.at - b.at || (a.base < b.base ? -1 : a.base > b.base ? 1 : 0))
  const joined = new Map<string, JoinedPart>()
  for (const { at: _, ...part } of scored) {
    const known = joined.get(sameText(part))
    if (!known) joined.set(sameText(part), part)
    // of the same text in two bases, the one whose document counts the most by its age says how old it is
    else if (known.base !== part.base && isNewer(part.aged, known.aged)) joined.set(sameText(part), { ...part, isFirst: known.isFirst, score: known.score, alsoInBases: [...[known.of, ...known.alsoIn].map((of) => ({ base: known.base, of })), ...known.alsoInBases] })
    else if (known.base !== part.base) for (const of of [part.of, ...part.alsoIn]) if (!known.alsoInBases.some((one) => one.base === part.base && one.of.id === of.id)) known.alsoInBases.push({ base: part.base, of })
  }
  return [...joined.values()]
}

/** How much of the telling words of the question a part has, a rare one counted for more, as if all bases were one. */
function sharesOver(question: string, answers: readonly AnswerOfBase[]): (part: FoundPart) => number {
  const words = [...new Set(tellingWords(searchWords(question)))]
  if (words.length === 0) return () => 0
  const finder = new Finder(words)
  const has = ({ of, place, text }: FoundPart): number[] => [...finder.countIn(wordsOf(`${of.title} ${place} ${text}`)).keys()]
  const counted = answers.flatMap(({ answer }) => (answer.toJoin?.words?.counts.length === words.length ? [answer.toJoin.words] : []))
  // an index of the company does not say how many of its parts have a word. When no other base does either, what was found is all that there is to count
  const [counts, parts] = counted.length > 0
    ? [words.map((_, word) => counted.reduce((sum, one) => sum + one.counts[word]!, 0)), counted.reduce((sum, one) => sum + one.parts, 0)]
    : ((all) => [words.map((_, word) => all.filter((those) => those.includes(word)).length), all.length] as const)(answers.flatMap(({ answer }) => answer.parts.map(has)))
  const says = rarityOf(counts, parts)
  const whole = says.reduce((sum, one) => sum + one, 0)
  return (part) => (whole === 0 ? 0 : has(part).reduce((sum, word) => sum + says[word]!, 0) / whole)
}

/** What the likeness of each part means, from 0 to 1, by its base and its place there. */
function meaningsOver(answers: readonly AnswerOfBase[]): (base: string, place: number) => number {
  // the numbers of a model that nobody has measured say only which of its parts are nearer: the nearest one of all its bases, and the least near one
  const unmeasured = new Map<string, { from: number; to: number }>()
  for (const { answer } of answers) {
    if (answer.model === null || answer.toJoin?.scale) continue
    for (const { likeness } of answer.parts) {
      if (likeness === null) continue
      const { from, to } = unmeasured.get(answer.model) ?? { from: likeness, to: likeness }
      unmeasured.set(answer.model, { from: Math.min(from, likeness), to: Math.max(to, likeness) })
    }
  }
  const known = new Map(answers.flatMap(({ base, answer }) => {
    const { model } = answer
    if (model === null || answer.parts.every(({ likeness }) => likeness === null)) return []
    const scale = answer.toJoin?.scale ?? null
    const { from, to } = scale ?? unmeasured.get(model)!
    return [[base, answer.parts.map(({ likeness }) => (likeness === null ? 0 : to > from ? within((likeness - from) / (to - from)) : scale === null ? within((likeness - UNKNOWN_SCALE.from) / (UNKNOWN_SCALE.to - UNKNOWN_SCALE.from)) : 0))] as const]
  }))
  const others = [...known.values()].map((all) => all.toSorted((a, b) => b - a))
  /** What a part at this place of the other bases means, one with the other. Without any, no part has a meaning, and only the words count. */
  const usual = (place: number): number => {
    const those = others.map((all) => all[Math.min(place, all.length - 1)] ?? 0)
    return those.length === 0 ? 0 : those.reduce((sum, one) => sum + one, 0) / those.length
  }
  return (base, place) => known.get(base)?.[place] ?? usual(place)
}

/** What says nearly the same as a better part comes behind what says something else, whichever base it is from. `alike` made room for others. */
export function withoutTwins(parts: readonly JoinedPart[], answers: readonly AnswerOfBase[], limit: number): { shown: JoinedPart[]; alike: JoinedPart[] } {
  if (parts.length < 2) return { shown: [...parts], alike: [] }
  const of = new Map(answers.map(({ base, answer }) => [base, answer]))
  // two vectors can be compared when one model has made both. Everything else is compared by its words
  const models = [...new Set(answers.flatMap(({ answer }) => (answer.model !== null && answer.toJoin ? [answer.model] : [])))]
  const sameness = new Map(models.map((model) => {
    const scale = answers.find(({ answer }) => answer.model === model && answer.toJoin?.scale)?.answer.toJoin?.scale ?? UNKNOWN_SCALE
    return [model, samenessOf(parts.map((part) => ({ text: part.text, vector: of.get(part.base)?.model === model ? (of.get(part.base)!.toJoin?.vectors.get(keyOf(part)) ?? null) : null })), scale.alike)] as const
  }))
  const byWords = samenessOf(parts.map(({ text }) => ({ text, vector: null })), 1)
  const same = (one: number, other: number): number => (sameness.get(of.get(parts[one]!.base)?.model ?? '') ?? byWords)(one, other)
  const fits = parts.map(({ score }) => score).sort((a, b) => b - a)
  const places = notTwice(fits, same, limit)
  const chosen = new Set(places)
  return { shown: places.map((at) => parts[at]!), alike: parts.slice(0, limit).filter((_, at) => !chosen.has(at)) }
}
