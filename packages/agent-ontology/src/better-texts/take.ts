/** What a proposal makes of a call when a person takes it over: its texts, and the name by which an agent calls it. */
import { contentText, followIds, freeId, idFrom, textDigest, type EntryContent, type MapEntry } from '../entry/index.ts'
import type { EntryKind } from '../kinds.ts'
import type { TextProposal } from './ask.ts'
import { byPlace, textsOf, withTexts, type TextChange } from './texts.ts'

type Language = 'en' | 'de'
const INSTEAD = { en: (name: string) => `Take ${name} for it.`, de: (name: string) => `Nimm dafür ${name}.` }
const SUCH_AS = { en: ', such as ', de: ', zum Beispiel ' }

/** "Not for returns. Take read-return for it." */
export const withInstead = (whenNot: string, name: string, language: Language): string => `${/[.!?]$/.test(whenNot) ? whenNot : `${whenNot}.`} ${INSTEAD[language](name)}`
/** "The number of the order, such as O-100" */
export const withExample = (text: string, example: string | null, language: Language): string => (example === null ? text : `${text.replace(/[.\s]+$/u, '')}${SUCH_AS[language]}${example}`)

/** The texts of a proposal. A place about which it says nothing stays as it is. `nameOf`: what the call with this key is called now, or null when it is gone. */
export function changeOf({ title, when, whenNot, instead, words, fields }: TextProposal, language: Language, nameOf: (key: string) => string | null): TextChange {
  const other = instead === null ? null : nameOf(instead)
  const written = Object.entries(fields).flatMap(([place, { text, example }]) => (text === null ? [] : [[place, withExample(text, example, language)] as const]))
  return {
    ...(title !== null && { title }), ...(when !== null && { when }), ...(whenNot !== null && { whenNot: other === null ? whenNot : withInstead(whenNot, other, language) }), ...(words.length > 0 && { words }),
    ...(written.length > 0 && { fields: Object.fromEntries(written) }),
  }
}

/** Without the places that a person wrote. */
export function withoutPlaces(change: TextChange, keep: ReadonlySet<string>): TextChange {
  const { fields, ...texts } = change
  const left = Object.entries(fields ?? {}).filter(([place]) => !keep.has(place))
  return { ...Object.fromEntries(Object.entries(texts).filter(([place]) => !keep.has(place))), ...(left.length > 0 && { fields: Object.fromEntries(left) }) }
}

/** Whether the change says anything new. */
export function changesTexts(content: EntryContent, change: TextChange): boolean {
  const [before, after] = [byPlace(textsOf(content)), byPlace(textsOf(withTexts(content, change)))]
  return [...after].some(([place, text]) => text !== before.get(place)) || [...before].some(([place]) => !after.has(place))
}

/** An approval holds for one name, and agents call it by that. Only a draft that nobody has approved gets another one. */
export const mayBeRenamed = ({ state, approved, inUse }: Pick<MapEntry, 'state' | 'approved' | 'inUse'>): boolean => state !== 'approved' && state !== 'outdated' && approved === undefined && inUse === undefined

/** They make a name longer and say nothing. */
const SMALL = /(?<![\p{L}\p{N}])(?:an?|the|eine?[nmrs]?|de[rmns]|die|das)(?![\p{L}\p{N}])/giu

/** The name for a title: `read-state-of-order`. The one of now stays when the title makes it, with or without a number behind it. */
export function nameFor(title: string, kind: EntryKind, now: string, taken: ReadonlySet<string>): string {
  const wanted = idFrom(title.replace(SMALL, ' '), kind)
  if (wanted === now || now.replace(/-\d+$/, '') === wanted) return now
  return freeId(wanted, taken)
}

/** A sentence about when not to take a call names the other one. */
const withName = (text: string, from: string, to: string): string => text.replaceAll(new RegExp(`(?<![\\p{L}\\p{N}_-])${from.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)}(?![\\p{L}\\p{N}_-])`, 'gu'), () => to)

/**
 * An entry after some got a new name, also itself, or the same object when it names none of them. What a machine found last stays: it is compared with what
 * the machine says the next time, and that has the names of the file.
 */
export async function followNames(entry: MapEntry, names: ReadonlyMap<string, string>): Promise<MapEntry> {
  const idOf = (kind: EntryKind, id: string): string | undefined => names.get(`${kind}/${id}`)
  const own = idOf(entry.kind, entry.content.id)
  const follow = (content: EntryContent): EntryContent => followIds(entry.kind, own === undefined ? content : { ...content, id: own }, idOf)
  const { whenNot } = textsOf(entry.content)
  const told = whenNot === null ? null : [...names].reduce((text, [key, to]) => withName(text, key.slice(key.indexOf('/') + 1), to), whenNot)
  const content = follow(told === whenNot ? entry.content : withTexts(entry.content, { whenNot: told }))
  const proposals = await Promise.all((entry.proposals ?? []).map(async (one) => {
    const next = follow(one.content)
    return next === one.content ? one : { ...one, content: next, digest: await textDigest(contentText(next)) }
  }))
  if (content === entry.content && proposals.every((one, index) => one === entry.proposals![index])) return entry
  return { ...entry, content, ...(entry.proposals && { proposals }) }
}
