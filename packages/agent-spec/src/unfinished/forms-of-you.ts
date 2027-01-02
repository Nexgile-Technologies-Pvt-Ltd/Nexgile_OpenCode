/**
 * "Sehr geehrte Frau Weber, schick uns bitte ein Foto von deiner Lampe" (#2215, docs/agents/unfinished-letters.md#du-and-sie). A model puts a sentence of a
 * template that says "du" into a letter that says "Sie", or answers somebody with "du" who has written "Könnten Sie mir sagen". A program compares, without a
 * model: first with what the company has written down, then the text with itself, then with what people have written. Pure.
 */
import { startOf } from '../cut/index.ts'
import { writtenIn } from '../written-in/language.ts'
import { ONE_PERSON } from './asks-again.ts'
import { type FormOfYou, FORMS, IN_ENGLISH, itselfIn, LANGUAGES_WITH_TWO, type LanguageWithTwo, notBefore, notBehind, WHEN_IN_ENGLISH } from './forms-of-you-words.ts'
import { HELLO, isQuoted, withoutCode } from './gaps.ts'
import { GOODBYE } from './signed-words.ts'

interface Found {
  start: number
  end: number
}
export interface WrongForm extends Found {
  /** With a few words around it. */
  written: string
  /** What says the other form. */
  other: string
  /** Where that stands: in the text itself, in what the company has written down, or in what somebody has written in this case. */
  stands: 'here' | 'rule' | 'letter'
}

const isWithTwo = (language: string | null): language is LanguageWithTwo => (LANGUAGES_WITH_TWO as readonly (string | null)[]).includes(language)
/** So much of a text is enough to know how it speaks to somebody. */
const LOOKED_AT = 20_000
const MOST_FOUND = 200
const MOST_LETTERS = 100
/** Of what a company has written down. */
const MOST_READ = 200_000

/** Where a text speaks to somebody in this form, without what it quotes. In the order of the text. */
function saidIn(text: string, patterns: readonly RegExp[]): Found[] {
  const all: Found[] = []
  for (const pattern of patterns) {
    for (const { index, 0: found } of text.matchAll(pattern)) {
      if (!isQuoted(text, index, index + found.length)) all.push({ start: index, end: index + found.length })
      if (all.length >= MOST_FOUND) break
    }
  }
  return all.sort((a, b) => a.start - b.start)
}

/** A few words around it, so that whoever reads them finds the place: "von deiner Lampe". */
function around(text: string, { start, end }: Found): string {
  const before = /(?:[\p{L}\p{N}’'-]+ )?$/u.exec(text.slice(Math.max(0, start - 30), start))![0]
  const behind = /^(?: [\p{L}\p{N}’'-]+){0,2}/u.exec(text.slice(end, end + 50))![0]
  return `${before}${text.slice(start, end)}${behind}`
}

/** Which form a company has written down for its letters in this language, with the words that say so. Null: none, both, or one that depends on somebody. */
export function ruleOfForm(instructions: readonly string[], language: LanguageWithTwo): { form: FormOfYou; written: string } | null {
  const said = new Map<FormOfYou, string>()
  const { rules, when, not, insteadOf } = FORMS[language]
  const [isBefore, isBehind] = [notBefore(`${not}|${insteadOf}`), notBehind(not)]
  for (const given of instructions) {
    const text = startOf(given, MOST_READ)
    for (const form of ['close', 'formal'] as const) {
      for (const pattern of [rules[form].says, itselfIn(rules[form].itself, language === 'nl'), IN_ENGLISH[form]]) {
        for (const { index, 0: found } of text.matchAll(pattern)) {
          const [before, behind] = [text.slice(Math.max(0, index - 80), index), text.slice(index + found.length, index + found.length + 80)]
          // "Wenn der Kunde duzt, duze ihn auch": only whoever reads the case knows
          const clause = `${/[^,.;:!?\n]*$/u.exec(before)![0]} ${/^[^,.;:!?\n]*/u.exec(behind)![0]}`
          if (when.test(clause) || WHEN_IN_ENGLISH.test(clause)) return null
          const isNot = isBefore.test(before) || isBehind.test(behind)
          const means = isNot === (form === 'close') ? 'formal' : 'close'
          if (!said.has(means)) said.set(means, sentenceAround(text, index, found.length))
        }
      }
    }
  }
  const [only, second] = [...said]
  return only && !second ? { form: only[0], written: only[1] } : null
}
function sentenceAround(text: string, at: number, length: number): string {
  const before = text.slice(Math.max(0, at - 100), at)
  const begins = [...before.matchAll(/\n|[.!?] /gu)].at(-1)
  const behind = text.slice(at + length, at + length + 100)
  return `${before.slice(begins ? begins.index + begins[0].length : 0)}${text.slice(at, at + length)}${behind.slice(0, /[.!?](?=\s|$)|\n/u.exec(behind)?.index)}`.trim()
}

/** "Liebe Frau Weber," greets nobody whom one calls "du". */
const HELLO_TO = String.raw`${HELLO}|[Hh]i|[Mm]oin|[Gg]rüezi|[Gg]rüß Gott|[Cc]hers|[Ee]xm[oa]\.?|[Cc]ar[oa]|[Ss]zanown\p{L}{1,3}|[Dd]zień dobry|[Dd]rog\p{L}{1,3}|[Bb]om dia|[Bb]oa (?:tarde|noite)|[Gg]oede\p{L}{1,2} ?(?:dag|morgen|middag|avond)`
const MR = String.raw`(?:[Hh]errn?|[Ff]rau|[Mm]adame|[Mm]onsieur|Mme|M\.|[Ss]eñora?|Sra?\.|[Ss]ignora?|Sig\.(?:ra)?|[Dd]hr\.?|[Mm]evr\.?|[Mm]evrouw|[Mm]eneer|[Hh]eer|[Ss]enhora?|[Pp]ani|[Pp]anie)(?!\p{L})`
/** What the Runtime shows a model in the place of a name: `[person 1 kfzqt]`. */
const HIDDEN_NAME = String.raw`\[\p{Ll}[\p{L} ]{1,30} \d{1,9}(?:\.\d{1,3})? [a-z]{5}\]`
const TITLED = new RegExp(String.raw`^[>*_ ]*(?:(?:${HELLO_TO}),? (?:${MR})|${MR}|[Ss]ehr geehrte[rs]?)(?: (?:Dr\.?|Prof\.?|d[eiu]|van|von|der|den|la|und|et|en|y|e|\p{Lu}[\p{L}’'.-]*|${HIDDEN_NAME})){0,6}(?=[,:!](?:\s|$)| ?\n)`, 'u')
/** Below the first line another letter begins: an answer with a draft in it speaks to two people. */
const GREETS_BELOW = new RegExp(String.raw`\n[ \t>*_]*(?:${HELLO_TO})[ \t]+\p{Lu}[^\n]{0,80}[,!:][ \t]*(?:\n|$)`, 'u')
/** One that looks from the start each time: `GOODBYE` remembers where it has found one. */
const BYE = new RegExp(GOODBYE.source, 'imu')
/** What stands below the name of a letter is no part of it: "Passt das so für dich?" */
function onlyLetter(text: string): string {
  const bye = BYE.exec(text)
  if (bye === null) return text
  const end = bye.index + bye[0].length
  return text.slice(0, end + (/^\s*\S[^\n]*(?:\n[^\n]*\S[^\n]*)*/u.exec(text.slice(end))?.[0].length ?? 0))
}
const BEGINS = new RegExp(String.raw`^[>*_\s]*(?:${HELLO_TO})(?!\p{L})`, 'u')
/** Somebody has written it to somebody, and it is no page of a guide. */
const isLetter = (text: string): boolean => ONE_PERSON.test(text) || BEGINS.test(text) || BYE.test(text)

/** What is known around a text before a word of it is written, for each language. Reading it once is enough for a whole case. */
export class FormsSaid {
  private readonly rules = new Map<LanguageWithTwo, ReturnType<typeof ruleOfForm>>()
  private readonly theirs = new Map<LanguageWithTwo, string | null>()
  private read: ReadonlyArray<{ text: string; language: string | null }> | null = null
  private readonly instructions: readonly string[]
  private readonly given: () => readonly string[]
  /** `letters`: what people have written, the newest last. They are read only when an answer needs them: most are in a language with one word. */
  constructor(instructions: readonly string[], letters: () => readonly string[]) {
    this.instructions = instructions
    this.given = letters
  }

  private get letters(): ReadonlyArray<{ text: string; language: string | null }> {
    return (this.read ??= this.given().slice(-MOST_LETTERS).map((one) => withoutCode(startOf(one, LOOKED_AT))).map((text) => ({ text, language: writtenIn(text) })))
  }

  /** Of the newest text that says it: the answer to somebody is in their language. */
  get language(): string | null {
    return this.letters.findLast(({ language }) => language !== null)?.language ?? null
  }

  rule(language: LanguageWithTwo): ReturnType<typeof ruleOfForm> {
    if (!this.rules.has(language)) this.rules.set(language, ruleOfForm(this.instructions, language))
    return this.rules.get(language)!
  }

  /** Where somebody has written "Sie" in a letter, and nobody "du". */
  formalBy(language: LanguageWithTwo): string | null {
    if (!this.theirs.has(language)) {
      const { close, formal } = FORMS[language]
      const theirs = this.letters.filter((one) => one.language === language).map(({ text }) => text)
      const found = theirs.some((text) => saidIn(text, close).length > 0) ? undefined : theirs.filter(isLetter).flatMap((text) => saidIn(text, formal).slice(0, 1).map((one) => around(text, one))).at(-1)
      this.theirs.set(language, found ?? null)
    }
    return this.theirs.get(language)!
  }
}

/** Which form is the wrong one in a text, from where on, and why. Null: both are right, or nothing says it. */
function wrongIn(given: string, said: FormsSaid): { language: LanguageWithTwo; text: string; form: FormOfYou; from: number; other: string; stands: WrongForm['stands'] } | null {
  const text = onlyLetter(withoutCode(startOf(given, LOOKED_AT)))
  if (!/\p{L}{2}/u.test(text)) return null
  const language = writtenIn(text) ?? said.language
  if (!isWithTwo(language) || GREETS_BELOW.test(text.trimStart())) return null
  const rule = said.rule(language)
  if (rule !== null) return { language, text, form: rule.form === 'formal' ? 'close' : 'formal', from: 0, other: rule.written, stands: 'rule' }
  const titled = TITLED.exec(text.trimStart())
  if (titled) return { language, text, form: 'close', from: 0, other: titled[0].replace(/^[\s>*_]+|[\s,:!.]+$/gu, ''), stands: 'here' }
  // the first of the two is the one that was chosen, and the other one has slipped in
  const [close, formal] = [saidIn(text, FORMS[language].close)[0], saidIn(text, FORMS[language].formal)[0]]
  const [first, form] = close && (!formal || close.start < formal.start) ? [close, 'formal' as const] : [formal, 'close' as const]
  const theirs = formal ? null : said.formalBy(language)
  if (theirs !== null) return { language, text, form: 'close', from: 0, other: theirs, stands: 'letter' }
  return first ? { language, text, form, from: first.end, other: around(text, first), stands: 'here' } : null
}

/** Where a text speaks to somebody in the wrong form, the first place only: whoever corrects one reads the others. */
export function wrongFormIn(given: string, said: FormsSaid): WrongForm | null {
  const wrong = wrongIn(given, said)
  if (wrong === null) return null
  const found = saidIn(wrong.text, FORMS[wrong.language][wrong.form]).find(({ start }) => start >= wrong.from)
  return found ? { ...found, written: around(wrong.text, found), other: wrong.other, stands: wrong.stands } : null
}

/** From where on a text that is still being written can turn into the wrong form: its last word, such as "dei". Null: it cannot. */
export function formBeginsAt(text: string, said: FormsSaid): number | null {
  const last = /(?<![\p{L}\p{N}])[\p{L}’']+$/u.exec(text)
  const wrong = last && wrongIn(text.slice(0, last.index), said)
  return wrong && FORMS[wrong.language].begins[wrong.form].split(' ').some((word) => word.toLowerCase().startsWith(last![0].toLowerCase())) ? last.index : null
}
