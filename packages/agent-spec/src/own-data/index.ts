/**
 * What a letter asks about the data of whoever wrote it: "and please delete everything that you have about me", below a question about a parcel. The days of
 * the law run from the day on which the letter came, so a person has to read such a sentence (docs/agents/requests-of-people.md). Without a model, in the
 * eight languages of most letters, and narrow: "please delete item 3 from my order" and "change my address" are none of these. Whoever is shown honest letters
 * every day stops reading. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import type { RequestKind } from '../content-rules/index.ts'
import { startOf } from '../cut/index.ts'
import { LANGUAGES, type WordsOfLanguage } from './words.ts'

/** `no_ads`: no advertising any more. It is an objection, so whoever notes it notes a request to limit the use of their data. */
export type OwnDataAsk = RequestKind | 'no_ads'
export const OWN_DATA_ASKS = ['delete', 'copy', 'know', 'correct', 'limit', 'no_sale', 'no_automation', 'explain', 'no_ads'] as const satisfies readonly OwnDataAsk[]
/** As what such a sentence is noted. */
export const notedAs = (what: OwnDataAsk): RequestKind => (what === 'no_ads' ? 'limit' : what)

export interface FoundAsk {
  what: OwnDataAsk
  /** The sentence in which it stands, as it was written. */
  sentence: string
}

/** What is longer is no letter of a person. */
const MOST_READ = 200_000
/** A sentence on a page of ours. */
export const MOST_OF_A_SENTENCE = 600
/** An article of the GDPR, as its languages write it, and what it gives a right to. */
const ARTICLES = /\bart(?:\.|icle|ikel|[íi]culo|icolo|igo|ykuł|)[ \u00a0]{0,2}(\d{2})(?!\d)(?=.{0,60}(?:\bGDPR\b|\bDS-?GVO\b|\bRGPD\b|\bAVG\b|\bRODO\b|\bGeneral Data Protection|\bDatenschutz-?Grundverordnung))/giu
const OF_ARTICLE: Readonly<Record<string, OwnDataAsk>> = { 15: 'know', 16: 'correct', 17: 'delete', 18: 'limit', 20: 'copy', 21: 'limit', 22: 'no_automation' }
/** A notice that names them all tells others about their rights. */
const MOST_ARTICLES = 2
/** What a mail before this one said: somebody else has written it. */
const QUOTED = /^[ \t]*>.*$/gmu

/** "To unsubscribe, click here": a letter to many, and not one of a person. */
const A_NOTICE = /\b(?:clic?k|clic|clique[zr]?|klick\p{L}*|klik|clicca|kliknij|link)\b/iu

const fits = (all: readonly RegExp[] | undefined, sentence: string): boolean => all?.some((one) => one.test(sentence)) ?? false

function asksOf(sentence: string, language: WordsOfLanguage): OwnDataAsk[] {
  const { asks, not, rights, first } = language
  const found = new Set<OwnDataAsk>()
  for (const what of OWN_DATA_ASKS) if (fits(asks[what], sentence) && !fits(not[what], sentence)) found.add(what)
  if (A_NOTICE.test(sentence)) found.delete('no_ads')
  // "under Art. 17 GDPR" counts when it is about whoever writes, or when the sentence is a title: "Request for erasure under Art. 17 GDPR"
  if (!first.test(sentence)) return [...found]
  for (const [what, all] of Object.entries(rights) as Array<[OwnDataAsk, readonly RegExp[]]>) if (fits(all, sentence)) found.add(what)
  return [...found]
}

function byArticle(sentence: string): OwnDataAsk[] {
  const named = [...new Set([...sentence.matchAll(ARTICLES)].map(([, number]) => number!))].filter((number) => OF_ARTICLE[number])
  if (named.length === 0 || named.length > MOST_ARTICLES || !LANGUAGES.some(({ first }) => first.test(sentence))) return []
  return named.map((number) => OF_ARTICLE[number]!)
}

/** What was asked, each kind once with the first sentence in which it stands, in the order of the letter. */
export function asksAboutOwnData(text: string): FoundAsk[] {
  const read = startOf(text, MOST_READ).replace(QUOTED, '')
  const found = new Map<OwnDataAsk, string>()
  /** The sentence before spoke of data of whoever writes, so "delete them" is about these. In one sentence it is the same: "which data about me do you have, and please delete it". */
  let isAboutTheirs = false
  for (const { start, end } of sentencesOf(read)) {
    const sentence = read.slice(start, end).replace(/\s+/gu, ' ').trim()
    if (sentence === '') continue
    const near = LANGUAGES.filter(({ first, ads }) => first.test(sentence) || ads.test(sentence))
    const asked = new Set<OwnDataAsk>([...near.flatMap((one) => asksOf(sentence, one)), ...(near.length > 0 ? byArticle(sentence) : [])])
    if ((isAboutTheirs || asked.has('know')) && LANGUAGES.some(({ deleteIt, not }) => deleteIt.test(sentence) && !fits(not.delete, sentence))) asked.add('delete')
    // whoever says that it must not be sold limits nothing else, and whoever wants a copy also wants to see it
    if (asked.has('no_sale') || asked.has('no_ads')) asked.delete('limit')
    if (asked.has('copy')) asked.delete('know')
    for (const what of OWN_DATA_ASKS) if (asked.has(what) && !found.has(what)) found.set(what, cut(sentence))
    isAboutTheirs = near.some(({ own }) => own.test(sentence))
  }
  return [...found].map(([what, sentence]) => ({ what, sentence }))
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${sentence.slice(0, MOST_OF_A_SENTENCE - 2).toWellFormed()} …`)
