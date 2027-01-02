/**
 * Whose words a request has. Somebody who said no and wrote what they want instead (`wanted`) has made the next request their own, and another person
 * decides about it. The run only passes their words on, so the inbox finds this out itself, in everything that was asked in the same case.
 *
 * Pure but for `whoWanted`. A request is theirs when it says the same as what they wanted, or when a text that they wrote anew stands in it: an agent
 * may add a hashtag, leave a field out, or send the same words to another network, and they are still theirs.
 */
import { CHECKED_NUMBERS, isRightNumber, plainNumber } from '@nexgile/agent-spec/checked-numbers'
import type { Json, JsonObject } from '../contracts/index.ts'
import { compareAmounts, isAmount } from '../ledger/index.ts'
import { type AreaTx, type Kept, listWantedInstead } from '../store/index.ts'

/** The same for a reader: spaces, line breaks, and large and small letters make no other text. */
const inShort = (text: string): string => text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase()
const isNothing = (value: Json | undefined): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)

/** One account number, once in groups of four and once without spaces. An action gets it without them, whoever wrote it. */
const isSameNumber = (one: string, other: string): boolean =>
  CHECKED_NUMBERS.some((kind) => {
    const plain = plainNumber(kind, one)
    return isRightNumber(kind, plain) && plainNumber(kind, other) === plain
  })

/** An amount can be a text or a number, and a field without a value can be left out. */
export function saysTheSame(a: Json | undefined, b: Json | undefined): boolean {
  if (isNothing(a) || isNothing(b)) return isNothing(a) && isNothing(b)
  if (typeof a === 'object' || typeof b === 'object') {
    if (typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((one, index) => saysTheSame(one, (b as Json[])[index]))
    return [...new Set([...Object.keys(a!), ...Object.keys(b!)])].every((name) => saysTheSame((a as JsonObject)[name], (b as JsonObject)[name]))
  }
  const [one, other] = [String(a), String(b)]
  return isAmount(one) && isAmount(other) ? compareAmounts(one, other) === 0 : inShort(one) === inShort(other) || isSameNumber(one, other)
}

/** A sentence, and no name, number or choice: these are the same in many requests that are not theirs. Some scripts have no spaces between words. */
const isSentence = (text: string): boolean => /\S+ \S+ \S+/u.test(text) || (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/gu)?.length ?? 0) >= 10
const textsIn = (value: Json | undefined): string[] =>
  typeof value === 'string' ? [inShort(value)] : typeof value === 'object' && value !== null ? Object.values(value).flatMap((one) => textsIn(one as Json)) : []

export interface WantedInstead { person: string; actionId: string; refused: JsonObject; wanted: JsonObject }
/** Whether what is asked now is what this person wanted instead. */
export function isTheirs({ actionId, refused, wanted }: Omit<WantedInstead, 'person'>, now: { actionId: string; input: JsonObject }): boolean {
  if (actionId === now.actionId && saysTheSame(wanted, now.input)) return true
  const before = new Set(textsIn(refused))
  const texts = textsIn(now.input)
  return textsIn(wanted).some((text) => !before.has(text) && isSentence(text) && texts.some((one) => one.includes(text)))
}

type Load = (kept: Kept) => Promise<{ actionId: string; input: JsonObject }>
/** Who has wanted this instead of something that was asked in the same case before. */
export async function whoWanted(inArea: <T>(read: (tx: AreaTx) => Promise<T>) => Promise<T>, load: Load, runId: string, now: { actionId: string; input: JsonObject }): Promise<string[]> {
  const said = await inArea((tx) => listWantedInstead(tx, runId))
  const theirs = new Set<string>()
  for (const { person, wanted, request } of said) {
    if (theirs.has(person)) continue
    const { actionId, input } = await load(request)
    if (isTheirs({ actionId, refused: input, wanted }, now)) theirs.add(person)
  }
  return [...theirs]
}
