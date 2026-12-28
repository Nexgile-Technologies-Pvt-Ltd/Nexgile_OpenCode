/**
 * OLD-2: what becomes of a piece of code: its verdict from what the agents said, and its row when the code around it, or its
 * place, changes. Pure.
 */
import { CODE_SORT_LIMITS } from '@nexgile/platform-client'
import { codePieces, likeName, pieceText } from '@nexgile/shared/codebase-index/code-pieces'
import { settledByThree, settledByTwo } from '@nexgile/spec-model/code-kinds'
import type { FileRow, Look, LookNo, PieceRow, Verdict } from './store.ts'

const TRIES = CODE_SORT_LIMITS.tries
type Said = Pick<PieceRow, 'first' | 'firstTries' | 'second' | 'secondTries' | 'third' | 'thirdTries'>

const WAITING: Verdict = { state: 'waiting', kind: null, settledBy: null }
const FOR_A_PERSON: Verdict = { state: 'person', kind: null, settledBy: null }

/**
 * What the looks make of a piece. Both agents say the same: settled. They do not, or one of them gave no usable answer
 * twice: the third decides, when it is sure and agrees with one of them. Everything else is for a person, and so is a piece
 * of which neither agent said anything: nobody would be there to agree with the third.
 */
export function verdictOf({ first, firstTries, second, secondTries, third, thirdTries }: Said): Verdict {
  const two = settledByTwo(first, second)
  if (two) return { state: 'settled', kind: two, settledBy: 'two' }
  if (!(first || firstTries >= TRIES) || !(second || secondTries >= TRIES)) return WAITING
  if (!first && !second) return FOR_A_PERSON
  const three = settledByThree(first, second, third)
  if (three) return { state: 'settled', kind: three, settledBy: 'three' }
  return third || thirdTries >= TRIES ? FOR_A_PERSON : WAITING
}

/** The piece once an agent said what it is, or (null) gave no usable answer. What a person decided stays. */
export function withLook(p: PieceRow, look: LookNo, said: (Look & { sure: boolean }) | null): PieceRow {
  const next = { ...p }
  if (look === 3) said ? (next.third ??= said) : next.thirdTries++
  else {
    const one = said && { kind: said.kind, why: said.why }
    if (look === 1) one ? (next.first ??= one) : next.firstTries++
    else one ? (next.second ??= one) : next.secondTries++
  }
  return p.settledBy === 'person' ? next : { ...next, ...verdictOf(next) }
}

/** One sentence for what the piece is: of an agent that said the same. */
export const whyOf = (p: Pick<PieceRow, 'kind' | 'first' | 'second' | 'third'>): string | null => [p.third, p.first, p.second].find((l) => l && l.kind === p.kind)?.why ?? null

const hashOf = (words: string) => new Bun.CryptoHasher('sha256').update(words).digest('hex')

/** The pieces of a file that nobody was asked about yet. */
export function newPieces(file: Pick<FileRow, 'id' | 'path'>, sortRepositoryId: string, text: string): PieceRow[] {
  return codePieces(file.path, text).map((p, i) => ({
    id: Bun.randomUUIDv7(),
    sortRepositoryId,
    fileId: file.id,
    ordinal: i + 1,
    unit: p.kind,
    name: p.name,
    likeName: likeName(p.kind, p.name),
    partNth: p.part?.nth ?? null,
    partOf: p.part?.of ?? null,
    lineFrom: p.from,
    lineTo: p.to,
    codeLines: p.codeLines,
    chars: pieceText(text, p).length,
    wordsHash: hashOf(p.words),
    ...WAITING,
    first: null,
    firstTries: 0,
    second: null,
    secondTries: 0,
    third: null,
    thirdTries: 0,
    decidedBy: null,
    decidedAt: null,
  }))
}

/** Takes one of `among` that says the same as `piece`, the one of the same name before another. */
class SameWords {
  private readonly byHash: Map<string, PieceRow[]>
  constructor(among: readonly PieceRow[]) {
    this.byHash = Map.groupBy(among, (p) => p.wordsHash)
  }
  take(piece: PieceRow): PieceRow | null {
    const same = this.byHash.get(piece.wordsHash)
    if (!same?.length) return null
    const named = same.findIndex((p) => p.name === piece.name && p.partNth === piece.partNth)
    return same.splice(Math.max(0, named), 1)[0]!
  }
}

const saidOf = ({ first, firstTries, second, secondTries, third, thirdTries }: PieceRow): Said => ({ first, firstTries, second, secondTries, third, thirdTries })
const isUntouched = (p: PieceRow) => p.state === 'waiting' && !p.first && !p.second && p.firstTries === 0 && p.secondTries === 0

/**
 * A file that was read again: a piece that says the same keeps its row, wherever in the file it stands now, and so its kind
 * and what a person decided. `loose` are those that the file has no more.
 */
export function readAgain(before: readonly PieceRow[], now: readonly PieceRow[]): { pieces: PieceRow[]; loose: PieceRow[] } {
  const same = new SameWords(before)
  const kept = new Set<string>()
  // those that kept their name choose first: of two that say the same, each stays what it was
  const names = new Set(before.map((p) => p.name))
  const found = new Map<PieceRow, PieceRow>()
  for (const p of now.toSorted((a, b) => Number(names.has(b.name)) - Number(names.has(a.name)))) {
    const old = same.take(p)
    if (!old) continue
    found.set(p, old)
    kept.add(old.id)
  }
  const pieces = now.map((p) => {
    const old = found.get(p)
    if (!old) return p
    const { state, kind, settledBy, decidedBy, decidedAt } = old
    return { ...p, id: old.id, ...saidOf(old), state, kind, settledBy, decidedBy, decidedAt }
  })
  return { pieces, loose: before.filter((p) => !kept.has(p.id)).map((p) => ({ ...p, fileId: null })) }
}

/** Pieces that went to another file: the new one gets what is known of the old one, a person's decision too. */
export function moved(loose: readonly PieceRow[], found: readonly PieceRow[]): PieceRow[] {
  const same = new SameWords(loose.filter((p) => !isUntouched(p)))
  return found.filter(isUntouched).flatMap((p) => {
    const old = same.take(p)
    if (!old) return []
    const { state, kind, settledBy, decidedBy, decidedAt } = old
    return [{ ...p, ...saidOf(old), state, kind, settledBy, decidedBy, decidedAt }]
  })
}

/** The same code at another place: the agents would say the same again. What a person said counts only where they said it. */
export function copied(piece: PieceRow, from: PieceRow): PieceRow {
  const said = saidOf(from)
  return { ...piece, ...said, ...verdictOf(said) }
}
