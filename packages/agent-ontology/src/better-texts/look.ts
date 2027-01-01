/**
 * What a program finds in the texts of a service, whoever wrote them: two that say almost the same, so that an agent takes one for the other, and one that
 * promises more than its call does.
 */
import type { EntryKind } from '../kinds.ts'
import type { EntryContent } from '../entry/index.ts'
import { wordsOf } from '../from-openapi/words.ts'
import type { CallTexts } from './texts.ts'
import { placeOf, wordsThatSay } from './weak.ts'

export interface Told {
  key: string
  kind: EntryKind
  content: EntryContent
  texts: CallTexts
}

/** What a text can say that a call does. */
const DOES = {
  deletes: /(?<!\p{L})(?:delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|purg(?:e|es|ed|ing)|destroy(?:s|ed)?|lösch(?:t|e|en)|gelöscht|entfern(?:t|e|en)|vernichte[tn]?)(?!\p{L})/iu,
  pays: /(?<!\p{L})(?:pay(?:s|ing)?(?! ?(?:out|ment))|refund(?:s|ed|ing)?|transfer(?:s|red|ring)?|charg(?:e|es|ed|ing)|bezahl(?:t|e|en)|überweis(?:t|e|en)|erstatte[tn]?|bucht ab)(?!\p{L})/iu,
  sends: /(?<!\p{L})(?:send(?:s|ing)?|emails?(?= (?:the|a|an|every|all)(?!\p{L}))|notif(?:y|ies|ying)|publish(?:es|ing)?|versende[tn]?|verschick(?:t|e|en)|benachrichtig(?:t|e|en)|veröffentlich(?:t|e|en))(?!\p{L})/iu,
  changes: /(?<!\p{L})(?:creat(?:e|es|ing)|updat(?:e|es|ing)|chang(?:e|es|ing)|cancel(?:s|ling|ing)?|approv(?:e|es|ing)|sav(?:e|es|ing)|writ(?:e|es|ing)|set(?:s|ting)?(?= the)|add(?:s|ing)?(?! (?:up|filters?))|erstell(?:t|e|en)|änder(?:t|e|n)|storniert?|stornieren|genehmig(?:t|e|en)|speicher(?:t|e|n)|leg(?:t|e|en) .{0,40} an)(?!\p{L})/iu,
} as const
export type Promised = keyof typeof DOES

/** The first words of a sentence say what the call does. Behind "that", "which" or "was" stands something about the thing: "orders that somebody cancelled". */
const ABOUT_THE_THING = /(?<!\p{L})(?:that|which|who|whose|was|were|been|has|have|already|if|when|before|after|to see|whether|die|der|das|wurde|wurden|sind|ob|wenn|bevor|nachdem|bereits)(?!\p{L})/iu
const mainPart = (sentence: string): string => sentence.slice(0, ABOUT_THE_THING.exec(sentence)?.index ?? sentence.length)
const ARTICLE = String.raw`(?<!\p{L})(?:an?|the|one|this|its|their|his|each|every|all|any|no|of|for|by|with|about|which|eine?[rnms]?|de[rnms]|die|das|diese\p{L}?|jede\p{L}?|zu[rm]|vo[nm]|für|über) `
/** "Read refunds" and "Lists the changes": what stands behind such a word is what is read. */
const READS = /(?<!\p{L})(?:reads?|lists?|finds?|shows?|gets?|fetch(?:es)?|search(?:es)?|counts?|returns?|gives?|looks? up|lies|liest|listet?|findet?|zeigt?|sucht?|holt?|zählt?)(?: (?:open|new|old|last|latest|own|offene|neue|alte|letzte))? $/iu
const CAN_BE_THINGS = /^(?:refunds?|transfers?|charges?|emails?|changes|updates|deletes|sets|änderungen)$/i
/** "Read a refund" and "the last bank transfer" name a thing. "Refund an order" and "the call deletes it" do something. */
const isThing = (before: string, word: string): boolean =>
  new RegExp(`${ARTICLE}$`, 'iu').test(before) || (CAN_BE_THINGS.test(word) && READS.test(before)) || (/^(?:refund|transfer|charge|email)$/i.test(word) && new RegExp(`${ARTICLE}(?:[\\p{L}-]+ ){1,2}$`, 'iu').test(before))
const NOTHING = /(?<!\p{L})(?:nothing|never|does not|doesn['’]t|not|no|without|nichts|nie|nicht|kein\p{L}*|ohne)(?!\p{L})/iu

/** The names in which a call says itself that it deletes, pays or sends. */
const NAMED = {
  deletes: new Set(['delete', 'remove', 'erase', 'purge', 'destroy', 'loeschen', 'löschen', 'entfernen']),
  pays: new Set(['pay', 'payment', 'payments', 'payout', 'payouts', 'refund', 'refunds', 'transfer', 'transfers', 'charge', 'charges', 'capture', 'zahlung', 'zahlungen', 'erstattung', 'erstattungen', 'ueberweisung', 'überweisung']),
  sends: new Set(['send', 'mail', 'mails', 'email', 'emails', 'message', 'messages', 'notify', 'notification', 'notifications', 'publish', 'sms', 'senden', 'versand', 'nachricht', 'nachrichten', 'dispatch', 'deliver']),
} as const

/** What a text says and its call does not do, with the word that says it, or null. */
export function promisesTooMuch({ kind, content, texts }: Told): { does: Promised; word: string } | null {
  const place = placeOf(content)
  const names = new Set([...wordsOf(place), ...wordsOf(String((content.call as { tool?: unknown } | undefined)?.tool ?? ''))])
  const method = /^[A-Z]+/.exec(place)?.[0] ?? ''
  for (const sentence of `${texts.title}. ${texts.when ?? ''}`.split(/(?<=[.!?;:])\s|\n/)) {
    const said = mainPart(sentence)
    if (NOTHING.test(said)) continue
    for (const does of ['deletes', 'pays', 'sends', 'changes'] as const) {
      const at = DOES[does].exec(said)
      const word = at?.[0]
      if (word === undefined || isThing(said.slice(0, at!.index), word)) continue
      if (kind === 'read') return { does, word }
      if (does === 'changes' || (does === 'deletes' && method === 'DELETE') || [...NAMED[does]].some((name) => names.has(name))) continue
      return { does, word }
    }
  }
  return null
}

/** They say nothing about a call ("returns an item"), and still they can be what a call is about: a return is not a parcel. */
const CAN_BE_THE_THING = new Set('return item record request service route result value list wert ergebnis eintrag liste element'.split(' '))
const wordsOfCall = ({ texts }: Told): Set<string> => {
  const text = `${texts.title}\n${texts.when ?? ''}`
  return new Set([...wordsThatSay(text), ...wordsOf(text).filter((word) => CAN_BE_THE_THING.has(word))])
}

/** From this share of the same words on, two texts say almost the same. With one word that only one of them has, it is this share in short texts. */
const TOO_CLOSE = 0.85
const TOO_CLOSE_BUT_ONE = 0.75
const LEAST = 2
export const MOST_PAIRS = 50

/** Pairs that an agent confuses, the closest first. What each says about when not to use it does not make them different. */
export function tooClose(calls: readonly Told[]): Array<{ keys: [string, string]; share: number }> {
  const said = calls.map((call) => ({ key: call.key, words: wordsOfCall(call) })).filter(({ words }) => words.size >= LEAST)
  /** Which calls have this word: only those that share one are compared, so 400 calls take no time. */
  const withWord = new Map<string, number[]>()
  const pairs: Array<{ keys: [string, string]; share: number }> = []
  for (const [index, { key, words }] of said.entries()) {
    const shared = new Map<number, number>()
    for (const word of words) for (const other of withWord.get(word) ?? []) shared.set(other, (shared.get(other) ?? 0) + 1)
    for (const [other, both] of shared) {
      const all = words.size + said[other]!.words.size - both
      const share = both / all
      if (share >= (all - both === 1 ? TOO_CLOSE_BUT_ONE : TOO_CLOSE)) pairs.push({ keys: [said[other]!.key, key], share })
    }
    for (const word of words) withWord.set(word, [...(withWord.get(word) ?? []), index])
  }
  return pairs.toSorted((a, b) => b.share - a.share).slice(0, MOST_PAIRS)
}
