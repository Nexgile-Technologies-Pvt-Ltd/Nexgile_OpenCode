/**
 * Whether a letter says nothing but thanks (docs/agents/only-thanks.md). Nobody has to answer it, and nobody has to read it before they say yes. It asks no model, and it is strict:
 * one word that it does not know, a question or a number, and the letter is one like any other. To take a letter for thanks that wants something would be worse than the other way round.
 */
import { withoutWarning } from '../mail-text/warning.ts'
import { BESIDE_NAMES, IN_NAMES, NO_NAMES, THANKS, type ThanksWords } from './words.ts'

/** Nobody thanks for longer than this, with their address below it. */
const MOST_LETTERS = 3_000
const MOST_SIGNED = 20
const MOST_IN_NAME = 4
const MOST_IN_LINE = 12

/** They say yes, or no. Below "Shall we cancel it?" that is an answer. */
const ANSWERS = /[👍👎👌✅❌✔✖☑🆗]/u
const PICTURES = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u200D\uFE0E\uFE0F\u20E3]+|(?<!\S)(?:[:;=]['-]?[)D(*P]+|<3|\^\^|[xX]{2,3})(?!\S)/gu

/** What a mail program or a telephone writes below a letter by itself. */
const BY_PROGRAM = /^(?:(?:sent|gesendet|envoyé|enviado|inviato|verzonden|verstuurd|wysłan[eoy]) (?:from|with|via|using|von|mit|über|depuis|de|avec|desde|da|con|vanaf|met|via|z|do meu|dal mio)\b|von meinem \S+ gesendet|get outlook for|holen sie sich outlook|téléchargez outlook|obtener outlook|scarica outlook)/iu
/** The long text of a lawyer that stands below each letter of a company. */
const BY_LAWYER = /\b(?:confidential|confidentiality|intended (?:only|solely|recipient)|privileged|vertraulich\w*|bestimmungsgemäß\w*|rechtlich geschützt\w*|confidentiel\w*|confidencial\w*|riservat\w*|vertrouwelijk\w*|poufn\w*|environment before printing|umwelt|auf den ausdruck)\b/iu
const IS_BELOW = /^(?:-- ?|[-_=*~–—]{3,})$/u
const AFTERWARDS = /^(?:p\.? ?s\.?|nb|n\.b\.|anm(?:erkung)?\.?|note|notiz)(?:\s|:|$)/iu
/** A telephone number, an address, a website, the number of a house or of a register. */
const IS_CONTACT = /^(?:[+(]?\d[\d\s()./-]*|\S+@\S+\.\S+|(?:https?:\/\/|www\.)\S+|[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,}(?:\/\S*)?)$/u
const LABEL = /^(?:t|f|m|e|w|tel|telefon|telephone|téléphone|teléfono|telefono|telefoon|telefone|phone|mobil|mobile|mob|cell|handy|portable|móvil|cellulare|fax|e-?mail|mail|web|website|internet|hrb|hra|ust-?id(?:-?nr)?|vat|tva|siret|iban|bic)[.:]*$/iu

const TITLES = /(?<![\p{L}\d])(mr|mrs|ms|dr|prof|sra?|m|mme|sig|dott|hr|fr|st|dhr|mevr)\.(?=\s)/giu
const AND: ReadonlySet<string> = new Set(['and', 'und', 'et', 'y', 'e', 'en', 'i', 'oraz'])

const fold = (word: string): string => word.normalize('NFC').toLowerCase().replaceAll('ß', 'ss')
interface Word { word: string; isNamed: boolean }
const wordsOf = (line: string): Word[] => (line.normalize('NFC').match(/[\p{L}\p{M}][\p{L}\p{M}\d]*(?:[-.][\p{L}\p{M}\d]+)*/gu) ?? []).map((one) => ({ word: fold(one), isNamed: /^\p{Lu}/u.test(one) }))

const startsWith = (line: readonly Word[], all: ThanksWords['greets']): number => all.find((phrase) => phrase.every((word, index) => line[index]?.word === word))?.length ?? 0
const isName = ({ word, isNamed }: Word): boolean => isNamed && !NO_NAMES.has(word)

/** A letter is read line by line. Before the thanks only a greeting can stand, and behind it also who has signed. */
class Reader {
  hasThanks = false
  isSigned = false

  private readonly known: ThanksWords
  private readonly hasSmall: boolean
  constructor(known: ThanksWords, hasSmall: boolean) {
    this.known = known
    this.hasSmall = hasSmall
  }

  /** Whoever writes everything with capital letters names nobody. */
  private names(words: readonly Word[]): boolean {
    const isOne = (one: Word): boolean => BESIDE_NAMES.has(one.word) || isName(one)
    return words.length > 0 && words.length <= MOST_IN_NAME && this.hasSmall && isOne(words[0]!) && words.every((one) => isOne(one) || IN_NAMES.has(one.word))
  }

  private isThanks(all: readonly Word[]): boolean {
    const { thanks, around, links } = this.known
    const isKnown = ({ word }: Word): boolean => thanks.has(word) || around.has(word)
    let end = all.length
    while (end > 0 && !isKnown(all[end - 1]!)) end -= 1
    const [said, names] = [all.slice(0, end), all.slice(end)]
    if (!said.some(({ word }) => thanks.has(word)) || (names.length > 0 && (links.has(said.at(-1)!.word) || !this.names(names)))) return false
    return said.every((one, index) => isKnown(one) || (this.hasSmall && isBeside(said, index)))
  }

  /** What stands between two commas. */
  private part(all: readonly Word[], isFirst: boolean): boolean {
    if (all.length === 0) return true
    const text = all.map(({ word }) => word).join(' ')
    if (this.known.wishes.test(text)) return true
    if (this.isThanks(all)) return (this.hasThanks = true)
    // "Danke und einen schönen Tag"
    const and = all.findIndex(({ word }, index) => index > 0 && AND.has(word) && this.known.wishes.test(all.slice(index + 1).map((one) => one.word).join(' ')))
    if (and > 0) return this.part(all.slice(0, and), isFirst)
    const greets = startsWith(all, this.known.greets)
    if (greets > 0) {
      let at = greets
      while (at < all.length && at - greets < MOST_IN_NAME && !this.known.thanks.has(all[at]!.word) && this.names([all[at]!])) at += 1
      if (at === all.length) return true
      const rest = all.slice(at)
      return this.known.wishes.test(rest.map(({ word }) => word).join(' ')) || (this.isThanks(rest) && (this.hasThanks = true))
    }
    const closes = this.hasThanks ? startsWith(all, this.known.closes) : 0
    if (closes > 0 && (closes === all.length || this.names(all.slice(closes)))) return (this.isSigned = true)
    // "Thanks, Anna"
    return !isFirst && this.names(all)
  }

  line(line: string): boolean {
    const isSentence = (text: string): boolean => text.split(/[,;:–—]|\s-\s/u).every((part, index) => this.part(wordsOf(part), index === 0))
    const before = { ...this }
    if (!/\d/u.test(line) && line.replaceAll(TITLES, '$1').split(/[.!…]+(?=\s|$)/u).every(isSentence)) return true
    Object.assign(this, { hasThanks: before.hasThanks, isSigned: before.isSigned })
    return this.hasThanks && this.signs(line)
  }

  /** Below the thanks: a name, a company, a street, a telephone number. No sentence. */
  private signs(line: string): boolean {
    const parts = line.split(/\s*(?:\||·|•|,|;|\s[-–—/]\s)\s*/u).filter((part) => part !== '')
    return this.hasSmall && parts.every((part) => {
      if (IS_CONTACT.test(part)) return true
      const all = part.split(/\s+/u)
      if (all.length > MOST_IN_LINE || (/[.!]$/u.test(part) && all.length > 3)) return false
      const named = all.filter((one) => !LABEL.test(one) && !/^[+(]?\d[\d()./-]*\p{L}?$/u.test(one) && !IS_CONTACT.test(one) && !/^[&+/]+$/u.test(one))
      return named.every((one) => {
        const word = fold(one).replaceAll(/^[("'“„«]+|[)"'”“»:,.]+$/gu, '')
        return IN_NAMES.has(word) || IN_NAMES.has(`${word}.`) || (/^[("'“„«]*\p{Lu}/u.test(one) && wordsOf(one).every(({ word: inside }) => !NO_NAMES.has(inside)))
      })
    })
  }
}

/** "Thank you Ms Meyer for your help": a name with a word beside it that says so. */
function isBeside(all: readonly Word[], index: number): boolean {
  const { word } = all[index]!
  if (BESIDE_NAMES.has(word)) return isName(all[index + 1] ?? { word: '', isNamed: false }) || BESIDE_NAMES.has(all[index + 1]?.word ?? '') || word === 'team'
  return isName(all[index]!) && index > 0 && (BESIDE_NAMES.has(all[index - 1]!.word) || (index > 1 && isName(all[index - 1]!) && BESIDE_NAMES.has(all[index - 2]!.word)))
}

/** `said`: what the sender has written now, without the mails below it. What their reader's mail server has written above it is none of theirs. */
export function saysOnlyThanks(said: string): boolean {
  const { text } = withoutWarning(said)
  if (text.length > MOST_LETTERS || /[?¿؟？]/u.test(text.replaceAll(/https?:\/\/\S+/gu, '')) || ANSWERS.test(text)) return false
  const lines = text.replaceAll(/\r\n?/gu, '\n').replaceAll(/[\u200B\u2060\uFEFF]/gu, '').replaceAll(PICTURES, ' ').split('\n').map((line) => line.trim())
  const words = lines.join(' ')
  if (!/\p{L}/u.test(words)) return false
  const hasSmall = /\p{Ll}/u.test(words)
  return THANKS.some((known) => {
    const reader = new Reader(known, hasSmall)
    let signed = 0
    for (const line of lines) {
      if (line === '' || BY_PROGRAM.test(line)) continue
      if (AFTERWARDS.test(line)) return false
      if (reader.hasThanks && (IS_BELOW.test(line) || (line.length > 60 && BY_LAWYER.test(line)))) return true
      if (!reader.line(line) || (reader.isSigned && ++signed > MOST_SIGNED)) return false
    }
    return reader.hasThanks
  })
}

/** What stands at the end of nearly every letter of a company, and is no question that waits for an answer. */
const USUAL = /\b(?:questions?|help|feedback|fragen?|hilfe|preguntas?|dudas?|ayuda|domande|dubbi|aiuto|vragen|hulp|perguntas?|dúvidas?|ajuda|pytania|pomoc|aide|interested)\b/iu
const MOST_USUAL = 9

/** Whether a letter asks for an answer. Then a mere "Thanks!" below it is one. */
export function asksSomething(text: string): boolean {
  return withoutWarning(text).text.replaceAll(/https?:\/\/\S+/gu, ' ').split(/(?<=[.!?؟？\n])/u).some((question) => {
    if (!/[?؟？]$/u.test(question)) return false
    const count = question.match(/[\p{L}\d]+/gu)?.length ?? 0
    return count > 0 && !(count <= MOST_USUAL && USUAL.test(question))
  })
}
