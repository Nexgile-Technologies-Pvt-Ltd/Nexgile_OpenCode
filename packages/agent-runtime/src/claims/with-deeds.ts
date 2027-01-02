/**
 * The sentences of an answer, held against what was read and against what was done (docs/agents/sources-of-answers.md#what-was-done). "Your parcel was sent on
 * Monday" is nothing that the agent has done, but a system says it. So a sentence that no entry of the work carries is looked for in what was read,
 * without what the person has written themselves. Then a rule is not enough that says what happens after a booking when there was no booking.
 */
import { type AnswerText, claimsOf, type HeldClaim, isEnough, type NumberedPassage, type ReadSource } from '@nexgile/agent-spec/claims'
import type { DeedsMode } from '@nexgile/agent-spec/schema'
import type { AskShare, DeedKind, DeedShare } from '../contracts/index.ts'
import { type Deed, type HeldDeed, holdDeeds } from './deeds.ts'
import { type AskModel, holdAnswer } from './hold-answer.ts'

export interface HeldWithDeeds {
  claims: Array<HeldClaim & { deed?: DeedKind; /** The entries of the work that carry it, or that say something else, by their places. */ byDeeds?: number[] }>
  share: { claims: number; held: number }
  deeds: DeedShare
  problem: string | null
  passages: Map<number, NumberedPassage>
  asked: number
}

/** Which question it is, for the names of durable steps. */
export type DeedQuestion = 'sentences' | 'deeds' | 'said'
export type LookQuestion = DeedQuestion | 'asks'

/** What the person wrote and what the agent said before shows nothing of what was done. */
const SHOWS_NOTHING = new Set(['person', 'earlier'])

const NOTE = `Each of these sentences says that something was done for the reader, or that somebody is going to do it. The list of what the program itself has done does not show it. So say "yes" only when a passage says that just this was done, or will be done, for this reader in this case. A rule or an instruction is enough only when it says that it happens by itself in every case like this one. When it says what happens after something was asked for, booked, passed on or opened, and no passage says that this was done, say "no". What the reader wishes, and what somebody only asks for, is "no".`

type SideBySide = <T>(all: ReadonlyArray<() => Promise<T>>) => Promise<T[]>

/** `sources`: with their kinds, as the step has collected them. */
export async function holdWithDeeds(
  { texts, whole, sources, deeds, mode }: { texts: readonly AnswerText[]; /** As in `holdDeeds`. */ whole?: string; sources: ReadonlyArray<ReadSource & { kind: string }>; deeds: readonly Deed[]; mode: DeedsMode },
  askFor: (which: DeedQuestion) => AskModel,
  sideBySide: SideBySide = (all) => Promise.all(all.map((one) => one())),
): Promise<HeldWithDeeds> {
  const [read, done] = (await sideBySide<unknown>([
    async () => (mode === 'too' ? await holdAnswer(texts, sources, askFor('sentences'), sideBySide) : null),
    async () => await holdDeeds(texts, deeds, askFor('deeds'), sideBySide, whole),
  ])) as [Awaited<ReturnType<typeof holdAnswer>> | null, Awaited<ReturnType<typeof holdDeeds>>]
  const plain = (): HeldClaim[] => texts.flatMap(({ field, text }) => claimsOf(text).map(({ start, end, text: words, isCourtesy }) => ({ field, start, end, text: words, is: isCourtesy || done.deeds ? 'nothing' as const : 'unknown' as const, by: [], says: '', missing: [] })))
  const claims: HeldWithDeeds['claims'] = read?.claims ?? plain()
  const passages = new Map(read?.passages)
  let asked = done.asked + (read?.asked ?? 0)
  let problem = read?.problem ?? done.problem

  if (!done.deeds) {
    // nobody knows which of them say that something was done
    for (const one of claims) if (one.is === 'held') one.is = 'unknown'
    return { claims, share: shareOf(claims), deeds: null, problem, passages, asked }
  }

  const open = done.deeds.filter((one) => {
    const claim = claims[one.at]!
    claim.deed = one.kind
    if (one.isDone) Object.assign(claim, { is: 'held', by: [], byDeeds: one.by, missing: [], says: '' })
    // an amount that differs from what was booked is wrong, whatever was read
    return !one.isDone && one.missing.length === 0 && (read === null || claim.is !== 'none')
  })
  const isOpen = new Set(open.map(({ at }) => at))
  const shown = sources.flatMap((source, at) => (SHOWS_NOTHING.has(source.kind) ? [] : [{ source, at }]))
  let said: Awaited<ReturnType<typeof holdAnswer>> | null = null
  if (open.length > 0 && shown.length > 0) {
    said = await holdAnswer(texts, shown.map(({ source }) => source), askFor('said'), sideBySide, { only: isOpen, note: NOTE })
    asked += said.asked
    problem ??= said.problem
  }
  // the passages of this question have numbers of their own
  const first = Math.max(0, ...passages.keys())
  const isSaid = new Set<number>()
  for (const { at } of open) {
    const one = said?.claims[at]
    if (!one) continue
    for (const number of one.by) {
      const passage = said!.passages.get(number)!
      passages.set(first + number, { ...passage, number: first + number, source: shown[passage.source]!.at })
    }
    Object.assign(claims[at]!, { is: one.is, by: one.by.map((number) => first + number), missing: one.missing, says: one.says })
    if (one.is === 'held') isSaid.add(at)
  }
  for (const one of done.deeds) if (!one.isDone && !isSaid.has(one.at)) Object.assign(claims[one.at]!, notDone(one, claims[one.at]!, said?.problem ? 'unknown' : 'none'))
  return { claims, share: shareOf(claims), deeds: { said: done.deeds.length, held: done.deeds.filter(({ isDone, at }) => isDone || isSaid.has(at)).length }, problem, passages, asked }
}

/** The sources can say something else about it too, which stays. */
const notDone = ({ by, says, missing }: HeldDeed, claim: HeldClaim, is: 'none' | 'unknown'): Partial<HeldWithDeeds['claims'][number]> => ({ is, byDeeds: by, missing: missing.length > 0 ? missing : claim.missing, says: says || claim.says })

const shareOf = (claims: readonly HeldClaim[]): { claims: number; held: number } => ({ claims: claims.filter(({ is }) => is !== 'nothing').length, held: claims.filter(({ is }) => is === 'held').length })

/** The sentences of an answer where nobody needs a source for them: only what was asked is looked at. */
export const notHeld = (texts: readonly AnswerText[]): Omit<HeldWithDeeds, 'deeds'> => ({
  claims: texts.flatMap(({ field, text }) => claimsOf(text).map(({ start, end, text: words }) => ({ field, start, end, text: words, is: 'nothing' as const, by: [], says: '', missing: [] }))),
  share: { claims: 0, held: 0 }, problem: null, passages: new Map(), asked: 0,
})

/** Whether the answer goes on. Of the sentences about what was done, each one has to be true, and nothing that was asked may be left out. */
export const isEnoughWith = ({ claims, held, deeds, asks }: { claims: number; held: number; deeds?: DeedShare; asks?: AskShare }, least: string): boolean =>
  isEnough({ claims, held }, least) && (deeds === undefined || (deeds !== null && deeds.held >= deeds.said)) && (asks === undefined || (asks !== null && asks.answered >= asks.asked))

