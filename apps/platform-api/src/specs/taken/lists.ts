/**
 * DPH-8: the lists of what the agent took from pictures and notes, before it writes (docs/specs/ask-the-agent.md, "From a
 * picture"): what `ask_questions` stores from what the agent named, and what a person makes of them. No database here.
 *
 * - Every text is one line; what looks like a credential, a card number or an IBAN is hidden, for a line can become a criterion.
 * - A line is known by what it names (`lineKey`): one that the person struck in this chat is not listed again, also not from
 *   the same picture attached twice.
 * - What nothing explains (`unclear`) and what two lists say differently (`differs`) has to be asked: a card that names one
 *   without a question is refused.
 */
import { TAKEN_LIMITS, type AgentChatTakenAnswer, type TakenBox, type TakenLine, type TakenList } from '@nexgile/platform-client'
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { maskPersonalData } from '@nexgile/shared/personal-data'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../http/errors.ts'

const L = TAKEN_LIMITS

export type NamedList = NonNullable<SpecsMcpToolInput<'ask_questions'>['taken']>[number]
export type NamedLine = NamedList['lines'][number]

/** A list as it is stored. `same`: what tells the picture or file from every other, whatever its id is here; nobody is shown it. */
export type StoredList = TakenList & { same: string }
/** The lists as people and programs get them. */
export const shownLists = (lists: readonly StoredList[]): TakenList[] => lists.map(({ same: _same, ...list }) => list)
/** What a list is of, once it was looked up. */
export type ListPlace = Omit<StoredList, 'id' | 'lines' | 'leftOut'>

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const cut = (text: string, max: number) => {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}
/** One line without what nobody may read twice: a picture of a badge or of a card gives no number away. */
export const cleanLine = (text: string, max: number): string => cut(maskPersonalData(redactSecretsInText(text.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()), { kinds: ['card', 'iban', 'national_id'] }).text, max)

const folded = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
/** What a line names: a part of a picture by its kind and its name, anything else by what it says. */
export const lineKey = (line: { kind: string; name?: string | undefined; says?: string | undefined }): string => `${line.kind}|${folded(line.name ?? '') || `=${folded(line.says ?? '')}`}`

/** The number behind the `L` of a line. */
export const lineNumber = (id: string): number => Number(id.slice(1))

/** The last number that a card uses, with the lines a person added to it. */
export function lastLine(taken: readonly TakenList[], answer: AgentChatTakenAnswer | null): number {
  const own = taken.flatMap((list) => list.lines.map((l) => lineNumber(l.id)))
  return Math.max(0, ...own) + (answer?.added.length ?? 0)
}

/** Percent with one decimal, inside the picture; null for a box without any size. */
function boxOf(box: readonly number[] | undefined): TakenBox | null {
  if (!box) return null
  const at = (v: number) => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10
  const [x, y] = [at(box[0]!), at(box[1]!)]
  const [width, height] = [at(Math.min(box[2]!, 100 - x)), at(Math.min(box[3]!, 100 - y))]
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

export interface CardOf {
  /** The number of the last line in this chat: ids go on from there. */
  after: number
  /** Keys of the lines that the person struck in this chat, by the picture or file they were of (`ListPlace.same`). */
  struck: ReadonlyMap<string, ReadonlySet<string>>
  /** The criterion that rests on a part already, by `same` and key. */
  used: ReadonlyMap<string, ReadonlyMap<string, NonNullable<TakenLine['at']>>>
}

/** The lists as they are stored, or the first problem in words that the agent can act on. `quotes`: the words of each line as its file has them. */
export function cardOf(named: readonly NamedList[], places: readonly ListPlace[], quotes: ReadonlyMap<NamedLine, string>, questions: number, { after, struck, used }: CardOf): { card: StoredList[]; leftOut: number } | { problem: string } {
  const ids = new Map<string, string>()
  const card: Array<StoredList & { differsAt: string[][] }> = []
  let number = after
  let total = 0
  for (const [i, list] of named.entries()) {
    const place = places[i]!
    const gone = struck.get(place.same)
    const known = used.get(place.same)
    const seen = new Set<string>()
    const lines: TakenLine[] = []
    const differsAt: string[][] = []
    let leftOut = 0
    for (const [k, line] of list.lines.entries()) {
      const key = lineKey(line)
      if (gone?.has(key)) {
        leftOut++
        continue
      }
      if (seen.has(key)) return { problem: `taken[${i}].lines[${k}] names "${line.name ?? line.says}" a second time. Name two that are called the same by what tells them apart ("Approve, in the row").` }
      seen.add(key)
      const id = `L${++number}`
      ids.set(`${i + 1}.${k + 1}`, id)
      lines.push({
        id,
        kind: line.kind,
        name: cleanLine(line.name ?? '', L.nameChars),
        says: cleanLine(line.says ?? '', L.saysChars),
        box: place.isPicture ? boxOf(line.box) : null,
        quote: quotes.get(line) ?? null,
        unclear: line.unclear === true,
        differs: [],
        at: known?.get(key) ?? null,
      })
      differsAt.push(line.differs ?? [])
    }
    total += lines.length
    card.push({ ...place, id: `S${i + 1}`, lines, leftOut, differsAt })
  }
  if (total > L.lines) return { problem: `taken has ${total} lines, and a card holds ${L.lines}: take the parts that people work with, and say in your answer what you left out.` }
  const leftOut = card.reduce((n, list) => n + list.leftOut, 0)
  if (total === 0) return { problem: 'The person left out every one of these lines before. Do not list them again: say in your answer that nothing is left to write from it.' }

  const byId = new Map(card.flatMap((list) => list.lines.map((l) => [l.id, l] as const)))
  for (const [i, list] of card.entries()) {
    for (const [k, line] of list.lines.entries()) {
      for (const ref of list.differsAt[k]!) {
        const [other] = ref.split('.').map(Number)
        if (other === i + 1) return { problem: `taken[${i}].lines: differs "${ref}" names a line of the same list. It is for what another picture or file says of the same thing.` }
        const id = ids.get(ref)
        // one that the person struck before says nothing any more
        if (id === undefined && (other! > named.length || Number(ref.split('.')[1]) > named[other! - 1]!.lines.length)) return { problem: `taken[${i}].lines: differs "${ref}" names no line: "2.3" is the 3rd line of the 2nd list.` }
        if (id === undefined) continue
        if (!line.differs.includes(id)) line.differs.push(id)
        const back = byId.get(id)!
        if (!back.differs.includes(line.id) && back.differs.length < 10) back.differs.push(line.id)
      }
    }
  }
  const open = [...byId.values()].filter((l) => l.unclear || l.differs.length > 0)
  if (open.length > 0 && questions === 0) {
    const names = open.slice(0, 5).map((l) => `"${l.name || l.says}"`)
    return { problem: `questions: ${names.join(', ')} ${open.length === 1 ? 'is' : 'are'} not explained, or said in two ways. Ask about ${open.length === 1 ? 'it' : 'each of them'} in the same call, with answers to choose from.` }
  }
  return { card: card.filter((list) => list.lines.length > 0).map(({ differsAt: _, ...list }) => list), leftOut }
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** What the person made of the lists, as it is stored; 422 `validation_failed` for a line or a list that the card does not have. */
export function checkedTaken(card: readonly TakenList[], given: AgentChatTakenAnswer | undefined): AgentChatTakenAnswer {
  const lines = new Set(card.flatMap((list) => list.lines.map((l) => l.id)))
  const lists = new Set(card.map((list) => list.id))
  const struck = [...new Set(given?.struck ?? [])]
  for (const [i, id] of struck.entries()) if (!lines.has(id)) throw invalid(`body.answers.taken.struck.${i}`, 'is not a line of this card')
  const added = (given?.added ?? []).map((a, i) => {
    if (!lists.has(a.list)) throw invalid(`body.answers.taken.added.${i}.list`, 'is not a list of this card')
    const text = a.text.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
    if (!text) throw invalid(`body.answers.taken.added.${i}.text`, 'must not be empty')
    return { list: a.list, text }
  })
  return { struck: struck.toSorted((a, b) => lineNumber(a) - lineNumber(b)), added, ...(given?.keepPictures === undefined ? {} : { keepPictures: given.keepPictures }) }
}

/** A line that the person added has the numbers after those of the card, in the order they were typed. */
export const addedLines = (card: readonly TakenList[], answer: AgentChatTakenAnswer): Array<{ id: string; list: string; text: string }> => {
  const last = lastLine(card, null)
  return answer.added.map((a, i) => ({ id: `L${last + i + 1}`, ...a }))
}
