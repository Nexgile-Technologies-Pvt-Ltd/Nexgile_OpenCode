/**
 * What stands beside a conversation with an agent of a draft (TLK-1, docs/agents/sheets.md#in-studio), without React. The answers say which versions there are. What a person
 * changes by hand is a version of its own at once, but only here: the Runtime hears of it with the next message, because Studio reaches it only with an order.
 */
import { isSheetKind, type SheetContent, type SheetKind, withByHand } from '@nexgile/agent-spec/sheets'
import type { TrySheetAbout, TrySheetChange, TrySource, TryTool } from '@nexgile/agent-spec/studio-link'
import { answerIn, isOpenTry, type TurnOfModel } from './talk'

export interface ByHand {
  sheet: number
  /** The number that it gets when nobody makes another one before. */
  version: number
  at: string
  change: TrySheetChange
  /** The try with whose message it went to the Runtime. Null: it waits for the next message. */
  sentWith: string | null
}
export interface VersionHere extends Omit<TrySheetAbout, 'kind'> {
  kind: SheetKind
  /** The answer that has told of it, or what the person has made by hand. */
  of: { tryId: string } | { byHand: ByHand }
}

/** One of a newer Runtime is shown as its text, as far as there is one. */
const kindOf = (kind: string): SheetKind => (isSheetKind(kind) ? kind : 'document')

const told = ({ answer }: TurnOfModel): TrySheetAbout[] => (answer.seen ? [...answerIn(answer.seen).sheets] : [])
const newestTold = (turns: readonly TurnOfModel[], sheet: number): number => Math.max(0, ...turns.flatMap(told).filter((one) => one.sheet === sheet).map(({ version }) => version))

/** All versions that one model and the person have made, by their sheets, the oldest first. */
export function versionsIn(turns: readonly TurnOfModel[], byHand: readonly ByHand[]): Map<number, VersionHere[]> {
  const all = new Map<number, VersionHere[]>()
  const add = (one: VersionHere): void => void all.set(one.sheet, [...(all.get(one.sheet) ?? []).filter(({ version }) => version !== one.version), one])
  for (const turn of turns) for (const { kind, ...about } of told(turn)) add({ ...about, kind: kindOf(kind), of: { tryId: turn.answer.try.id } })
  for (const one of byHand) {
    const from = all.get(one.sheet)?.find(({ version }) => version === one.change.from)
    if (!from) continue
    const { title } = one.change
    add({ sheet: one.sheet, version: one.version, kind: from.kind, title: title === undefined ? from.title : title.trim() || null, by: 'person', basedOn: one.change.from, at: one.at, of: { byHand: one } })
  }
  for (const [sheet, versions] of all) all.set(sheet, versions.toSorted((a, b) => a.version - b.version))
  return all
}

/** The version of before with what the person has changed. Null: it does not fit, which only a page of an older version can bring. The Runtime makes the same out of it, and draws a diagram. */
export function changedBy(content: SheetContent, { text, cells }: Pick<TrySheetChange, 'text' | 'cells'>): SheetContent | null {
  if (text !== undefined) {
    switch (content.kind) {
      case 'page': return { ...content, html: text, refused: [] }
      case 'diagram': return text === content.text ? content : { ...content, text, drawn: null, problem: null }
      case 'document': case 'code': return { ...content, text }
      default: return null
    }
  }
  if (!cells) return content
  if (!('data' in content)) return null
  const made = withByHand(content.data, cells)
  return made.ok ? { ...content, data: made.data } : null
}

/** `moved`: the versions of this sheet from `from` on have a number that is higher by `by`. */
export interface Settled { byHand: readonly ByHand[]; moved: ReadonlyArray<{ sheet: number; from: number; by: number }> }
/**
 * What is left of it once the answers are known. What came to the Runtime is told by the answer, and what came with a message that was refused waits for the next one. When the
 * agent or somebody else has made a version meanwhile, those of the person come behind it.
 */
export function settled(byHand: readonly ByHand[], turns: readonly TurnOfModel[]): Settled {
  const left = byHand.flatMap((one): ByHand[] => {
    const turn = one.sentWith === null ? undefined : turns.find(({ answer }) => answer.try.id === one.sentWith)
    if (!turn) return [one]
    if (told(turn).some(({ sheet, by }) => sheet === one.sheet && by === 'person')) return []
    return turn.answer.seen && !isOpenTry(turn.answer.try) ? [{ ...one, sentWith: null }] : [one]
  })
  const moved: Array<{ sheet: number; from: number; by: number }> = []
  for (const sheet of new Set(left.map((one) => one.sheet))) {
    const own = left.filter((one) => one.sheet === sheet)
    const from = Math.min(...own.map(({ version }) => version))
    const by = newestTold(turns, sheet) + 1 - from
    // one that is on its way keeps its number: the answer says in a moment what became of it
    if (by > 0 && own.every(({ sentWith }) => sentWith === null)) moved.push({ sheet, from, by })
  }
  const next = left.map((one) => {
    const move = moved.find(({ sheet }) => sheet === one.sheet)
    if (!move) return one
    const { change } = one
    return { ...one, version: one.version + move.by, change: { ...change, newest: change.newest + move.by, from: change.from >= move.from ? change.from + move.by : change.from } }
  })
  const isSame = moved.length === 0 && next.length === byHand.length && next.every((one, at) => one === byHand[at])
  return { byHand: isSame ? byHand : next, moved }
}

/** What stands in the place of the content when it is too long for Studio. */
export const TOO_LONG = 'too_long'

/** The read that a source of a sheet names, and the number that the answers have for it. */
export function readOf(receipt: string, turns: readonly TurnOfModel[]): { source: TrySource | null; tool: TryTool | null } {
  const answers = turns.flatMap(({ answer }) => (answer.seen ? [answerIn(answer.seen)] : [])).toReversed()
  const tool = answers.flatMap(({ tools }) => tools).find((one) => one.receipt === receipt) ?? null
  return { tool, source: (tool && answers.flatMap(({ sources }) => sources).find(({ key }) => key === tool.key)) ?? null }
}
