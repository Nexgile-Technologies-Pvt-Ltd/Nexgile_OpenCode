/**
 * Whether the sentences of an answer rest on what was read (SAF-5, docs/agents/sources-of-answers.md). First a program: a number, a day or a name that no
 * source says is wrong, and no model is asked for it. Then a model says for the others which passages say them. Then the program looks into
 * these passages. The agent step, the judge `rests-on-sources` and the page in Studio that tries a text all come here.
 */
import { type AnswerText, asHeldAnswer, type HeldAnswer, heldByProgram, type NumberedPassage, type ReadSource } from '@nexgile/agent-spec/claims'
import { type Asked, INSTRUCTIONS, MOST_PASSAGES, questionFor, readVerdicts, tokensFor, type Verdict } from './question.ts'

export interface AskedAnswer extends HeldAnswer {
  /** How often a model was asked. */
  asked: number
}

/** Asks a model once. `problem`: why there is no answer. `nth`: from 1 on, for the names of durable steps. */
export type AskModel = (nth: number, question: { instructions: string; text: string; /** What was said before in this question. */ before?: { answer: string; message: string }; mostTokens: number }) => Promise<{ text: string } | { problem: string }>

/** So many sentences stand in one question. More of them are asked side by side. */
const AT_ONCE = 24
/** What a model reads at most, in characters. Of more, a program chooses what has the most words of the answer. */
const MOST_TO_READ = 160_000
/** Beside a passage with the words of a sentence, its neighbours. */
const AROUND = 1

/** `only`: these sentences, by their places from 0 on. The others stay as a program has left them. `note`: how these are to be read. */
export interface HoldOnly {
  only: ReadonlySet<number>
  note: string
}

export async function holdAnswer(texts: readonly AnswerText[], sources: readonly ReadSource[], ask: AskModel, sideBySide: <T>(all: ReadonlyArray<() => Promise<T>>) => Promise<T[]> = (all) => Promise.all(all.map((one) => one())), part?: HoldOnly): Promise<AskedAnswer> {
  const { claims, read, index } = heldByProgram(texts, sources)
  const open = read.flatMap((claim, at): Asked[] => (claims[at]!.is === 'unknown' && (part === undefined || part.only.has(at)) ? [{ number: at + 1, claim }] : []))
  let asked = 0
  let problem: string | null = null

  if (open.length > 0) {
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
    const ofAll = part === undefined ? '' : `\n\n${part.note}`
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
          // whatever a model says: a sentence with a number or a day says something. "Please check invoice 17" is right when 17 stands where the model says
          const there = verdict.passages.length > 0 ? index.beside(claim, verdict.passages) : null
          if (claim.facts.length === 0) mine.is = 'nothing'
          else if (there !== null && there.missing.length === 0) Object.assign(mine, { is: 'held', by: [...new Set([...verdict.passages, ...there.more])], missing: [] })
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
    const first = await sideBySide(groups.map((group, at) => () => question(group, at + 1, ofAll)))
    groups.forEach((some, at) => take(some, first[at]!, false))
    if (again.length > 0) {
      const note = `${ofAll}\n\nYou have looked at these sentences before. Look once more:\n${again.map((one) => `- ${one.number}: ${one.note}.`).join('\n')}`
      take(again, await question(again, groups.length + 1, note), true)
    }
  }

  return { ...asHeldAnswer({ claims, index }, problem), asked }
}

/** All of them, or those that have the most of the words and the numbers of the sentences. */
function chosen(passages: readonly NumberedPassage[], open: readonly Asked[]): readonly NumberedPassage[] {
  const sizeOf = ({ text, place }: NumberedPassage): number => text.length + place.length + 12
  if (passages.reduce((sum, one) => sum + sizeOf(one), 0) <= MOST_TO_READ) return passages
  const words = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) ?? []
  /** Each word with the passages that have it. */
  const having = new Map<string, number[]>()
  for (const [at, { text, place }] of passages.entries())
    for (const word of new Set(words(`${place} ${text}`))) {
      const all = having.get(word)
      if (all) all.push(at)
      else having.set(word, [at])
    }
  // each sentence gets its best ones in turn, so that a long one does not take the room of the others. Of a thousand sentences nobody needs a long list
  const most = Math.max(FEW, Math.ceil((2 * passages.length) / Math.max(1, open.length)))
  const best = open.map(({ claim }) => bestOf([...new Set(words(claim.text))].flatMap((word) => { const all = having.get(word); return all ? [all] : [] }), passages.length, most))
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
      if (one !== undefined) for (let at = one - AROUND; at <= one + AROUND; at++) if (!take(at)) return inOrder(passages, taken)
    }
  // room is left: the others from the beginning on
  for (const at of passages.keys()) if (!take(at)) break
  return inOrder(passages, taken)
}

/** So many passages are looked at for each sentence at least. */
const FEW = 64

/** The passages with the most of these words, the best first. A word that few passages have says more. */
function bestOf(having: ReadonlyArray<readonly number[]>, count: number, most: number): number[] {
  const points = new Float64Array(count)
  for (const all of having) {
    const worth = Math.log(1 + count / all.length)
    for (const at of all) points[at]! += worth
  }
  const least = count <= most ? 0 : points.slice().sort()[count - most]!
  const found: number[] = []
  for (let at = 0; at < count; at++) if (points[at]! > 0 && points[at]! >= least) found.push(at)
  return found.sort((a, b) => points[b]! - points[a]! || a - b).slice(0, most)
}

const inOrder = (passages: readonly NumberedPassage[], taken: ReadonlySet<number>): NumberedPassage[] => passages.filter((_, at) => taken.has(at))
