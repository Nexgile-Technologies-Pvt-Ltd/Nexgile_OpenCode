/**
 * Undo and Redo of somebody who may only suggest (SPC-04 step 4): the history of the shared document has nothing of theirs, because
 * the server writes it. What one request changed is one step. A suggestion that it made is taken back, or made again; one of theirs
 * from before that it corrected gets the words back that it had, or the new ones again.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { CreateSuggestionBody, SuggestionAnchorInput } from '@nexgile/platform-client'
import { decidesHere, isMine } from './decided-here'
import { suggestionErrorKey } from './errors'
import { aroundOf, correctionOf, editOf, isSame, placeBetween, saidBy, type Around, type Expected, type Said, type TextEdit } from './own-words'

/** So long the text may take to show what the server answered already, before Undo goes on with it. */
export const SHOWN_MS = 2_000

/** What the page needs of the server's answer; an older test or a server without the rest of it sends the id. */
export interface SuggestionAnswer {
  id: string
  status?: string
  beforeText?: string | null
  afterText?: string | null
  truncated?: boolean
}

/** A suggestion of this person. Made again after it was taken back it has another id, in every step at once. */
interface Own {
  id: string
}

/** The request that makes a suggestion again. */
export interface Making {
  body: CreateSuggestionBody
  /** Where it stood, in words: the anchor of the request can be another place by now. */
  around?: Around | null
}

/** What a suggestion said before a step and after it; null where it was not there. */
export interface Part {
  own: Own
  before: Said | null
  after: Said | null
  /** Makes it, as it was before the step and as it was after it. */
  makes: { before?: Making | undefined; after?: Making | undefined }
  /** Taken back halfway: nobody answered when it was to be made again. */
  isGone?: boolean
}

/** What one request changed, in the order it was done. */
export interface Step {
  parts: Part[]
}

/** What the suggestion of the answer says now, as the server has it; as the page worked it out when the answer does not have the words. */
export function saidAfter(expected: Expected, answer: SuggestionAnswer): Said | null {
  if (answer.status !== undefined && answer.status !== 'pending') return null
  if (answer.afterText !== undefined && !answer.truncated) return { inserted: answer.afterText ?? '', deleted: answer.beforeText ?? '' }
  return expected.changed.find((one) => one.id === answer.id)?.after ?? null
}

export interface TypedHistoryDeps {
  doc: () => ProseMirrorNode
  create: (body: CreateSuggestionBody) => Promise<SuggestionAnswer>
  withdraw: (id: string) => Promise<unknown>
  /** Where the shared document has an anchor now, or null. */
  placeOf: (anchor: SuggestionAnchorInput) => number | null
  /** The request for an edit of the text of now. */
  bodyOf: (edit: TextEdit) => CreateSuggestionBody
  /** Resolves when `isShown` holds, looked at after each change of the text; at the latest after `ms`. */
  shown: (isShown: () => boolean, ms: number) => Promise<unknown>
  /** The marks of this one went: what is still drawn for it goes too. */
  onWithdrawn: (id: string) => void
  /** Whether nobody answered. */
  isUnanswered: (error: unknown) => boolean
  onNotDone: (key: string) => void
}

export interface TypedHistory {
  /** Whether it was made or changed on this page. */
  has(id: string): boolean
  /** What makes suggestion `id` again as it is in the text now, or null when it is not there. */
  makingOf(id: string): Making | null
  /** What a request changed, as a step; `makes` has those that it can have changed, as they were before. */
  stepOf(body: CreateSuggestionBody, expected: Expected, makes: ReadonlyMap<string, Making>, answer: SuggestionAnswer): Step
  /** The server did this: Undo takes it back next. */
  add(step: Step): void
  /** Takes back the last step; false when there is none. */
  undo(): boolean
  /** Makes the last one again that Undo took back; false when there is none. */
  redo(): boolean
  /** Words taken back that the server does not have; Redo writes them again (`write`). */
  tookBack(write: () => void): void
  /** The same while the server is asked for them: call the function returned with what it did, or with null when it refused. */
  takesBack(write: () => void): (step: Step | null) => void
  /** Something else was written: there is nothing to do again. */
  forgetUndone(): void
  /** The person takes this one out themselves: nobody has to tell them. The function returned says that it stayed. */
  takesOut(id: string): () => void
}

/** What Redo does: the step again, or the words for the first time that never reached the server. */
interface Undone {
  step?: Step
  write?: () => void
}

/** The sentence of a correction that the text has no place for any more. */
class NotThere extends Error {
  constructor(readonly key: string) {
    super(key)
  }
}

/** The request for a suggestion of its own, also beside another one of theirs. */
function asNew({ typed: _typed, ...body }: CreateSuggestionBody): CreateSuggestionBody {
  return body as CreateSuggestionBody
}

export function createTypedHistory(deps: TypedHistoryDeps): TypedHistory {
  const known = new Map<string, Own>()
  /** Taken out by this person's own typing, or by Undo; not decided. */
  const takenOut = new Set<string>()
  let isShown = () => true
  let made: Step[] = []
  let undone: Undone[] = []
  let turn: Promise<void> | null = null

  const own = (id: string): Own => {
    const one = known.get(id) ?? { id }
    known.set(id, one)
    return one
  }

  const takesOut = (id: string) => {
    const settle = decidesHere([id])
    const isNew = !takenOut.has(id)
    takenOut.add(id)
    return () => {
      settle([])
      if (isNew) takenOut.delete(id)
    }
  }

  const makingOf = (id: string): Making | null => {
    const edit = editOf(deps.doc(), id)
    return edit && { body: asNew(deps.bodyOf(edit)), around: aroundOf(deps.doc(), id) }
  }

  /** Until the text shows what the last request did: its answer can be here before. */
  const caughtUp = async () => {
    if (!isShown()) await deps.shown(isShown, SHOWN_MS)
  }

  /** The request for it in the text of now. */
  const requestOf = async ({ body, around }: Making): Promise<CreateSuggestionBody> => {
    if (!around) return body
    await caughtUp()
    const place = placeBetween(deps.doc(), deps.placeOf(body.anchor), around)
    return place ? asNew(deps.bodyOf({ ...place, text: body.text ?? '' })) : body
  }

  /** The words are where they were, or go: the suggestion stays. What it strikes only the server can give back, with all of it. */
  const correct = async (id: string, from: Said, to: Said): Promise<void> => {
    const edit = correctionOf(deps.doc(), id, from.inserted, to.inserted)
    if (!edit) throw new NotThere('specs.suggestions.errors.changed')
    await deps.create({ ...deps.bodyOf(edit), typed: true })
    isShown = () => isSame(saidBy(deps.doc(), id), to)
  }

  const takeOut = async (part: Part): Promise<void> => {
    const { id } = part.own
    const stays = takesOut(id)
    try {
      await deps.withdraw(id)
    } catch (error) {
      stays()
      throw error
    }
    part.isGone = true
    isShown = () => saidBy(deps.doc(), id) === null
    deps.onWithdrawn(id)
  }

  /** Makes a suggestion say what it said on that side of its step. */
  const bring = async (part: Part, side: 'before' | 'after'): Promise<void> => {
    const { own: one, makes } = part
    const other = side === 'before' ? 'after' : 'before'
    const from = part.isGone ? null : part[other]
    const to = part[side]
    if (from && to) {
      await caughtUp()
      const now = saidBy(deps.doc(), one.id)
      if (!now) throw new NotThere('specs.suggestions.errors.alreadyDecided')
      if (!isSame(now, from)) throw new NotThere('specs.suggestions.errors.changed')
      if (from.deleted === to.deleted) return correct(one.id, from, to)
    }
    if (from) {
      makes[other] = makingOf(one.id) ?? makes[other]
      await takeOut(part)
    }
    if (to) {
      const making = makes[side]
      if (!making) throw new NotThere('specs.suggestions.errors.anchorNotFound')
      const { id } = await deps.create(making.around ? await requestOf(making) : making.body)
      known.set(id, Object.assign(one, { id }))
      isShown = () => saidBy(deps.doc(), id) !== null
    }
    part.isGone = false
  }

  /** One after the other: a step begins in the text that the one before it left. */
  const inTurn = (work: () => Promise<void>) => {
    const mine: Promise<void> = (turn ? turn.then(work) : work()).finally(() => {
      if (turn === mine) turn = null
    })
    turn = mine
  }

  /** Walks a step back or forth. What of it did not work is `rest`: it can be tried again when nobody answered. */
  const walk = async (step: Step, isBack: boolean, onFailed: (done: Step, rest: Step, isUnanswered: boolean) => void): Promise<void> => {
    const left = isBack ? [...step.parts].reverse() : [...step.parts]
    try {
      while (left.length > 0) {
        const part = left[0]!
        await bring(part, isBack ? 'before' : 'after')
        left.shift()
      }
    } catch (error) {
      const isUnanswered = !(error instanceof NotThere) && deps.isUnanswered(error)
      const done = { parts: step.parts.filter((part) => !left.includes(part)) }
      onFailed(done, { parts: step.parts.filter((part) => left.includes(part)) }, isUnanswered)
      // of a suggestion that somebody decided or changed there is nothing to take back any more
      if (!isUnanswered) made = made.filter((one) => !one.parts.some((part) => part.own === left[0]!.own))
      deps.onNotDone(error instanceof NotThere ? error.key : suggestionErrorKey(error))
    }
  }

  const walkBack = (entry: Undone, step: Step) =>
    walk(step, true, (done, rest, isUnanswered) => {
      if (done.parts.length > 0) entry.step = done
      else undone = undone.filter((one) => one !== entry)
      // it is still there, and Undo is asked again
      if (isUnanswered) made.push(rest)
    })

  return {
    has: (id) => known.has(id),
    makingOf,
    takesOut,
    stepOf(body, expected, makes, answer) {
      const after = saidAfter(expected, answer)
      const isInto = answer.id === expected.into
      const parts = (isInto ? expected : (expected.otherwise ?? expected)).changed.map((one): Part => ({ own: own(one.id), before: one.before, after: one.id === answer.id ? after : one.after, makes: { before: makes.get(one.id) } }))
      if (!parts.some((part) => part.own.id === answer.id)) {
        const before = expected.knew.get(answer.id)
        // another one of theirs than the page expected, or a new one
        if (before) parts.push({ own: own(answer.id), before: { inserted: before.inserted, deleted: before.deleted }, after, makes: { before: makes.get(answer.id) } })
        else parts.push({ own: own(answer.id), before: null, after: after ?? { inserted: body.text ?? '', deleted: '' }, makes: { after: { body: asNew(body) } } })
      }
      return { parts: parts.filter((part) => !isSame(part.before, part.after)) }
    },
    add(step) {
      if (step.parts.length > 0) made.push(step)
    },
    undo() {
      // taken back or decided in the panel already: the one before it
      made = made.filter((step) => !step.parts.some(({ own: { id } }) => isMine(id) && !takenOut.has(id)))
      const step = made.pop()
      if (!step) return false
      const entry: Undone = { step }
      undone.push(entry)
      inTurn(() => walkBack(entry, step))
      return true
    },
    redo() {
      const entry = undone.pop()
      if (!entry) return false
      if (entry.step) made.push(entry.step)
      const isKnown = entry.step !== undefined
      inTurn(async () => {
        const { step, write } = entry
        if (!step) return write?.()
        if (!isKnown) made.push(step)
        await walk(step, false, (done, rest, isUnanswered) => {
          made = made.flatMap((one) => (one !== step ? [one] : done.parts.length > 0 ? [done] : []))
          if (isUnanswered) undone.push({ step: rest })
        })
      })
      return true
    },
    tookBack(write) {
      undone.push({ write })
    },
    takesBack(write) {
      const entry: Undone = { write }
      undone.push(entry)
      let answer: (step: Step | null) => void = () => undefined
      const answered = new Promise<Step | null>((resolve) => (answer = resolve))
      inTurn(async () => {
        const step = await answered
        if (!step || step.parts.length === 0) return
        entry.step = step
        await walkBack(entry, step)
      })
      return answer
    },
    forgetUndone() {
      undone = []
    },
  }
}
