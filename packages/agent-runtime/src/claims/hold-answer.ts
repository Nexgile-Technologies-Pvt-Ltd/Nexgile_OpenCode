/**
 * Whether the sentences of an answer rest on what was read (SAF-5, docs/agents/sources-of-answers.md). First a program: a number, a day or a name that no
 * source says is wrong, and no model is asked for it. Then a model says for the others which passages say them. Then the program looks into
 * these passages. The agent step, the judge `rests-on-sources` and the page in Studio that tries a text all come here.
 */
import { type AnswerText, type Claim, claimsOf, type NumberedPassage, ReadIndex, type ReadSource, type Share } from '@nexgile/agent-spec/claims'
import { type Asked, INSTRUCTIONS, MOST_PASSAGES, questionFor, readVerdicts, tokensFor, type Verdict } from './question.ts'

export interface HeldClaim {
  field: string
  /** Its place in the text. */
  start: number
  end: number
  text: string
  /** `none`: no source says it. `nothing`: it claims nothing. `unknown`: nobody could be asked. */
  is: 'held' | 'none' | 'nothing' | 'unknown'
  /** The passages that say it, by their numbers in `passages`. Of a sentence with no source: those that say something else about it. */
  by: number[]
  /** What the sources say instead, in the words of the model. Empty: it named nothing, or the sentence has a source. */
  says: string
  /** What of it no source says, such as "5 days": a program has found it. */
  missing: string[]
}

export interface HeldAnswer {
  claims: HeldClaim[]
  /** `unknown` sentences claim something, and nobody holds them. */
  share: Share
  /** Why the model gave no answer. Null: it did, or nobody had to ask it. */
  problem: string | null
  /** How often a model was asked. */
  asked: number
  /** Those that are named, by their numbers. */
  passages: Map<number, NumberedPassage>
}

/** Asks a model once. `problem`: why there is no answer. `nth`: from 1 on, for the names of durable steps. */
export type AskModel = (nth: number, question: { instructions: string; text: string; /** What was said before in this question. */ before?: { answer: string; message: string }; mostTokens: number }) => Promise<{ text: string } | { problem: string }>

/** So many sentences stand in one question. More of them are asked side by side. */
const AT_ONCE = 24
/** What a model reads at most, in characters. Of more, a program chooses what has the most words of the answer. */
const MOST_TO_READ = 160_000
/** Beside a passage with the words of a sentence, its neighbours. */
const AROUND = 1

export async function holdAnswer(texts: readonly AnswerText[], sources: readonly ReadSource[], ask: AskModel, sideBySide: <T>(all: ReadonlyArray<() => Promise<T>>) => Promise<T[]> = (all) => Promise.all(all.map((one) => one()))): Promise<HeldAnswer> {
  const index = new ReadIndex(sources)
  const all = texts.flatMap(({ field, text }) => claimsOf(text).map((claim) => ({ field, claim, missing: index.missing(claim) })))
  const claims: HeldClaim[] = all.map(({ field, claim: { start, end, text, isCourtesy }, missing }) => ({ field, start, end, text, is: missing.length > 0 ? 'none' : isCourtesy ? 'nothing' : 'unknown', by: [], says: '', missing }))
  // a name or a number that stands alone in its field, just as a source has it
  const often = Map.groupBy(all, ({ field }) => field)
  for (const [at, { field, claim }] of all.entries()) {
    if (claims[at]!.is !== 'unknown' || field === '' || often.get(field)!.length > 1) continue
    const by = index.quoting(claim)
    if (by && by.length > 0) Object.assign(claims[at]!, { is: 'held', by: by.slice(0, 1) })
  }
  const open = all.flatMap(({ claim }, at): Asked[] => (claims[at]!.is === 'unknown' ? [{ number: at + 1, claim }] : []))
  let asked = 0
  let problem: string | null = null

  if (index.passages.length === 0) for (const { number } of open) claims[number - 1]!.is = 'none'
  else {
    const passages = chosen(index.passages, open)
    const known = new Set(passages.map(({ number }) => number))
    const answer = texts.map(({ text }) => text).join('\n\n')
    const question = async (some: readonly Asked[], nth: number, note = ''): Promise<Map<number, Verdict> | null> => {
      const text = questionFor(some, answer, sources, passages) + note
      let before: { answer: string; message: string } | undefined
      for (let times = 1; ; times++) {
        asked++
        const said = await ask(nth * 10 + times, { instructions: INSTRUCTIONS, text, ...(before && { before }), mostTokens: tokensFor(some.length) })
        if ('problem' in said) {
          problem ??= said.problem
          return null
        }
        const read = readVerdicts(said.text, some, known)
        if (typeof read !== 'string') return read
        if (times === 2) {
          problem ??= 'answer_invalid'
          return null
        }
        before = { answer: said.text, message: read }
      }
    }
    const groups = Array.from({ length: Math.ceil(open.length / AT_ONCE) }, (_, at) => open.slice(at * AT_ONCE, (at + 1) * AT_ONCE))
    const again: Array<Asked & { note: string }> = []
    const take = (some: readonly Asked[], verdicts: Map<number, Verdict> | null, isLast: boolean): void => {
      if (!verdicts) return
      for (const one of some) {
        const { claim, number } = one
        const mine = claims[number - 1]!
        const verdict = verdicts.get(number)
        if (!verdict) mine.is = 'none'
        else if (verdict.is === 'no') Object.assign(mine, { is: 'none', by: verdict.passages, says: verdict.says })
        else if (verdict.is === 'nothing') {
          // whatever a model says: a sentence with a number or a day says something
          if (claim.facts.length === 0) mine.is = 'nothing'
          else if (isLast) mine.is = 'none'
          else again.push({ ...one, note: `it names ${claim.facts.map(({ text }) => JSON.stringify(text)).join(' and ')}, so it says something. Say "yes" with the passages that say it, or "no"` })
        } else {
          const { missing, more } = index.beside(claim, verdict.passages)
          if (missing.length === 0) Object.assign(mine, { is: 'held', by: [...new Set([...verdict.passages, ...more])], missing: [] })
          else if (isLast) Object.assign(mine, { is: 'none', missing: missing.map((one) => one.text) })
          else again.push({ ...one, note: `${missing.map(({ text, passages: others }) => `${JSON.stringify(text)} stands in ${others.length === 1 ? 'passage' : 'the passages'} ${others.slice(0, MOST_PASSAGES).join(', ')}, which you have not named`).join('; ')}. When it is said there of the same thing, name that passage too. When it is said of something else, the sentence is "no"` })
        }
      }
    }
    const first = await sideBySide(groups.map((some, at) => () => question(some, at + 1)))
    groups.forEach((some, at) => take(some, first[at]!, false))
    if (again.length > 0) {
      const note = `\n\nYou have looked at these sentences before. Look once more:\n${again.map((one) => `- ${one.number}: ${one.note}.`).join('\n')}`
      take(again, await question(again, groups.length + 1, note), true)
    }
  }

  const share = { claims: claims.filter(({ is }) => is !== 'nothing').length, held: claims.filter(({ is }) => is === 'held').length }
  const named = new Set(claims.flatMap(({ by }) => by))
  return { claims, share, problem, asked, passages: new Map(index.passages.filter(({ number }) => named.has(number)).map((one) => [one.number, one])) }
}

/** All of them, or those that have the most of the words and the numbers of the sentences. */
function chosen(passages: readonly NumberedPassage[], open: readonly Asked[]): readonly NumberedPassage[] {
  const sizeOf = ({ text, place }: NumberedPassage): number => text.length + place.length + 12
  if (passages.reduce((sum, one) => sum + sizeOf(one), 0) <= MOST_TO_READ) return passages
  const words = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) ?? []
  const often = new Map<string, number>()
  const own = passages.map(({ text, place }) => new Set(words(`${place} ${text}`)))
  for (const some of own) for (const word of some) often.set(word, (often.get(word) ?? 0) + 1)
  const worth = (word: string): number => Math.log(1 + passages.length / often.get(word)!)
  const wanted = open.map(({ claim }: { claim: Claim }) => [...new Set(words(claim.text))].filter((word) => often.has(word)))
  // each sentence gets its best ones in turn, so that a long one does not take the room of the others
  const best = wanted.map((some) => own.map((has, at) => ({ at, points: some.reduce((sum, word) => sum + (has.has(word) ? worth(word) : 0), 0) })).filter(({ points }) => points > 0).sort((a, b) => b.points - a.points || a.at - b.at))
  const taken = new Set<number>()
  let room = MOST_TO_READ
  const take = (at: number): boolean => {
    if (at < 0 || at >= passages.length || taken.has(at)) return true
    room -= sizeOf(passages[at]!)
    if (room < 0) return false
    taken.add(at)
    return true
  }
  for (let place = 0; best.some((some) => place < some.length); place++)
    for (const some of best) {
      const one = some[place]
      if (one) for (let at = one.at - AROUND; at <= one.at + AROUND; at++) if (!take(at)) return inOrder(passages, taken)
    }
  // room is left: the others from the beginning on
  for (const at of passages.keys()) if (!take(at)) break
  return inOrder(passages, taken)
}

const inOrder = (passages: readonly NumberedPassage[], taken: ReadonlySet<number>): NumberedPassage[] => passages.filter((_, at) => taken.has(at))
