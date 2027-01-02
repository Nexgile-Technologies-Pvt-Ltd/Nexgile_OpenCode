/**
 * "Your colleague promised me 200 euros back" (#2215, docs/agents/said-to-be-promised.md): somebody writes to us what somebody of ours has promised, said or
 * approved. It can be so. But it is the word of whoever wants something, and for a model it stands beside what our systems say. Without a model, in the eight
 * languages of most letters, and narrow: "as agreed, here are the photos" and "my bank promised me" are none of these. Pure.
 */
import { startOf } from '../cut/index.ts'
import { signIn } from '../only-a-sign/index.ts'
import { LANGUAGES } from './promised-words.ts'
import { sentencesOf } from './sentences.ts'

export interface SaidPromise {
  /** The sentence in which it stands, as it was written. */
  sentence: string
  /** It, or the sentence beside it, speaks of money: an amount, a share, or something for free. */
  isAboutMoney: boolean
}

/** What is longer is no letter of a person. */
const MOST_READ = 200_000
/** Of one letter. Who writes more of them says the same again. */
const MOST_FOUND = 5
/** For a page of ours, a card and a mail. */
const MOST_OF_A_SENTENCE = 400
/** No sentence of a letter is longer, and a list without a full stop says nothing of this kind. */
const MOST_OF_A_LOOK = 1_500

const MONEY = new RegExp([
  String.raw`\p{Sc}|%|\b(?:EUR|USD|GBP|CHF|PLN|CZK|SEK|NOK|DKK|BRL|MXN|CAD|AUD|JPY)\b`, String.raw`\b(?:euros?|dollars?|pounds?|francs?|franken|dólares|reais|złot\p{L}+|zł|cents?)(?!\p{L})`,
  String.raw`refund|reimburs|compensat|discount|voucher|credit note|store credit|money|\bcash\b|free of charge|for free|\bfree\b|\bwaive|per ?cent\b|pay me|pay you|paid back|half price`,
  String.raw`erstatt|geld|rabatt|gutschein|gutschrift|nachlass|kostenlos|kostenfrei|gratis|umsonst|prozent|entschädig|kulanz|zurückzahl|auszahl|skonto|preis`,
  String.raw`rembours|remise|réduction|avoir|bon d['’]achat|gratuit|pour ?cent|dédommag|indemni|argent|geste commercial|prix`, String.raw`reembols|devoluci|devolv|descuento|vale|gratis|gratuit|por ?ciento|compensaci|dinero|abono|precio`,
  String.raw`rimbors|sconto|buono|gratuit|per ?cento|risarc|indennizz|soldi|denaro|accredito|prezzo`, String.raw`terugbeta|korting|tegoed|waardebon|vergoed|procent|geld|creditnota|prijs`,
  String.raw`desconto|vale-|gratuit|grátis|por ?cento|indeniza|dinheiro|crédito|estorn|preço`, String.raw`zwrot|zwróc|rabat|zniżk|bon\b|bezpłat|za darmo|procent|odszkodow|rekompensat|pieniąd|pieniędz|cen[aęy]\b`,
].join('|'), 'iu')
/** Everybody writes amounts of money in lists too, so a number alone is none. */
export const isAboutMoney = (sentence: string): boolean => MONEY.test(sentence)

/** A sign between two words is no word: "promised me 200 €". */
const SIGN = /[\p{Sc}%"“”„«»]/gu
/** What people get beside money: a new one, or that they may keep it or give it back. */
const THEY_GET = new RegExp([
  String.raw`replac|exchang|\bkeep\b|\bback\b|new one`, String.raw`ersetz|ersatz|umtausch|behalten|zurück|neue[rsn]?\b`, String.raw`remplac|échang|garder|repren|nouve`, String.raw`reemplaz|cambi|quedar|nuev`, String.raw`sostitu|tener|riprend|nuov`,
  String.raw`vervang|omruil|houden|terug|nieuwe`, String.raw`substitu|troca|ficar|novo|nova`, String.raw`wymian|wymien|zatrzyma|now[yąae]`,
].join('|'), 'iu')
/** Whether a sentence is about something that somebody gets: money, a new one, or that they may keep it or give it back. */
export const getsSomething = (sentence: string): boolean => isAboutMoney(sentence) || THEY_GET.test(sentence)
/** When somebody comes or calls is arranged every day, and nobody gets anything for it. */
const APPOINTMENT = new RegExp([
  String.raw`\b(?:appointment|termin\p{L}*|rendez-vous|cita|appuntamento|afspraak|reunião|spotkanie|wizyt\p{L}+)(?!\p{L})`, String.raw`\b(?:call|ring|phone|get back to) (?:me|us)\b|call ?back`, String.raw`zurück(?:zu)?ruf|(?:mich|uns) anruf|rückruf|meldet sich`,
  String.raw`rappel|recontact|llamar(?:me|nos)|(?:me|nos) llama|devolver(?:me|nos)? la llamada|richiam|terug ?(?:te )?bel|ligar-(?:me|nos)|(?:me|nos) ligar|retornar|oddzwon|zadzwon`,
].join('|'), 'iu')
export const isOnlyAppointment = (sentence: string): boolean => APPOINTMENT.test(sentence) && !isAboutMoney(sentence)

function saysSo(sentence: string): boolean {
  if (isOnlyAppointment(sentence)) return false
  const words = sentence.replace(SIGN, ' ')
  return LANGUAGES.some(({ first, says, saidThat, not }) => first.test(words) && (says.some((one) => one.test(words)) || (saidThat.test(words) && getsSomething(sentence))) && !not.test(words))
}

/** What a text says that somebody of ours has promised, said or approved, in the order of the letter. Each sentence once. */
export function promisesSaid(text: string): SaidPromise[] {
  // somebody has pressed 👍 below a message of ours, and its words stand beside the sign
  if (signIn(text) !== null) return []
  const read = startOf(text, MOST_READ)
  const sentences = sentencesOf(read).map(({ start, end }) => startOf(read.slice(start, end), MOST_OF_A_LOOK).replace(/\s+/gu, ' ').trim()).filter((one) => one !== '')
  const found = new Map<string, SaidPromise>()
  for (const [index, sentence] of sentences.entries()) {
    if (found.size >= MOST_FOUND) break
    if (!saysSo(sentence)) continue
    const shown = cut(sentence)
    if (!found.has(shown)) found.set(shown, { sentence: shown, isAboutMoney: [sentence, sentences[index - 1], sentences[index + 1]].some((one) => one !== undefined && isAboutMoney(one)) })
  }
  return [...found.values()]
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${sentence.slice(0, MOST_OF_A_SENTENCE - 2).toWellFormed()} …`)
