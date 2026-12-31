/** Texts out of the made-up sentences: one alone or a few behind each other, now and then all in small letters or in capitals, tables and lines of a file. */
import type { Text } from '../learner.ts'
import { DE, DE_WIDE } from './made-up-de.ts'
import { EN, EN_WIDE } from './made-up-en.ts'
import { ES, FR } from './made-up-more.ts'
import { DE_PEOPLE, EN_PEOPLE } from './made-up-people.ts'
import { type Language, NAMES_LIKE_JOBS, NAMES_LIKE_TOWNS, type Random, type Sources, Values } from './made-up-values.ts'

/** Beside the short ones: those with a choice at many places, and those in which somebody does something. */
const WIDE: Record<Language, ReadonlyArray<readonly string[]>> = { de: [DE, DE_WIDE, DE_PEOPLE], en: [EN, EN_WIDE, EN_PEOPLE], fr: [FR], es: [ES] }
/** How often each language comes. */
const TURNS: ReadonlyArray<readonly [Language, number]> = [['de', 0.42], ['en', 0.84], ['fr', 0.92], ['es', 1]]

const KIND: Readonly<Record<string, string>> = { T: 'TWN', C: 'CTY', R: 'REG', O: 'ORG', J: 'JOB', S: 'JOB', K: 'JOB', P: 'PER', F: 'PER', f: 'PER', N: 'PER', t: 'PER', j: 'PER' }

export class MadeUp {
  private readonly values: Values
  constructor(private readonly random: Random, sources: Sources) {
    this.values = new Values(random, sources)
  }

  private value(slot: string, language: Language): string {
    const { values } = this
    switch (slot) {
      case 'T': return values.town(language)
      case 'C': return values.country(language)
      case 'R': return values.region(language)
      case 'O': return values.organisation(language)
      case 'J': return values.job(language)
      case 'S': return values.somebody(language)
      case 'K': return values.bentJob(language)
      case 'M': return values.title(language)
      case 'P': return values.person(language)
      case 'F': return values.first()
      case 'f': return values.child()
      case 'N': return values.family(language)
      case 't': return values.pick(NAMES_LIKE_TOWNS[language])
      case 'j': return values.pick(NAMES_LIKE_JOBS[language])
      case 'd': return values.date(language)
      case 'z': return values.postalCode(language)
      case 's': return values.street(language)
      case 'w': return values.word(language)
      case 'a': return values.wordInTwoSenses(language)
      case 'x': return values.townOfAThing(language)
      default: return String(values.is(0.6) ? values.int(1, 60) : values.int(100, 99_999))
    }
  }

  /** `(a|b)` is one of them. */
  private chosen(frame: string): string {
    for (let next = frame; ; frame = next) {
      next = frame.replace(/\(([^()]*\|[^()]*)\)/, (_, all: string) => this.values.pick(all.split('|')))
      if (next === frame) return frame
    }
  }

  /** Other words in the place of some, so that the model does not learn a sentence by heart: what is left says enough. */
  private otherWords(part: string, language: Language): string {
    return part.replace(/(?<![\p{L}\p{N}'’-])\p{L}[\p{L}'’]+(?![\p{L}-])/gu, (word, at: number) => {
      if (this.random() > (word.length > 4 ? 0.22 : 0.04)) return word
      const isFirst = /(?:^|[.!?]\s*)$/.test(part.slice(0, at))
      const other = language === 'de' && /^\p{Lu}/u.test(word) && !isFirst ? this.values.word(language) : this.values.smallWord(language)
      return /^\p{Lu}/u.test(word) ? other[0]!.toUpperCase() + other.slice(1) : other
    })
  }

  /** The frame with its values, put behind `text`. */
  private fill(frame: string, language: Language, text: string, spans: Text['spans']): string {
    // what stands before a colon says what comes, and with another word it would be wrong
    const isLoose = this.values.is(0.6) && !frame.includes(':')
    for (const part of this.chosen(frame).split(/(\{\w\}|\[[^\]]+\])/)) {
      if (part.startsWith('[')) {
        spans.push([text.length, text.length + part.length - 2, 'PER'])
        text += part.slice(1, -1)
        continue
      }
      const slot = /^\{(\w)\}$/.exec(part)?.[1]
      if (!slot) {
        text += isLoose ? this.otherWords(part, language) : part
        continue
      }
      if (slot === 'E' || slot === 'G') {
        const { before, name, isCountry } = slot === 'E' ? this.values.withArticle(language) : this.values.articleOf(language)
        text += `${/(?:^|[\n.!?] ?)$/.test(text) ? before[0]!.toUpperCase() + before.slice(1) : before} `
        spans.push([text.length, text.length + name.length, isCountry ? 'CTY' : 'REG'])
        text += name
        continue
      }
      let value = this.value(slot, language)
      const isJob = slot === 'J' || slot === 'S'
      // `a accountant`
      if (isJob && language === 'en' && / a $/.test(text) && /^[aeiou]/i.test(value)) text = `${text.slice(0, -1)}n `
      if ((slot === 'a' || slot === 'w') && /(?:^|\n|[.!?] )$/.test(text)) value = value[0]!.toUpperCase() + value.slice(1)
      if (isJob && /^\p{Ll}/u.test(value) && /(?:^|\n|: )$/.test(text) && this.values.is(0.6)) value = value[0]!.toUpperCase() + value.slice(1)
      const what = KIND[slot]
      if (what) {
        // the article of `the United States` is none of it
        const article = /^(?:the|die|der|das|les|los|las|la|le|el) (?=\p{Lu})/u.exec(value)?.[0].length ?? 0
        spans.push([text.length + article, text.length + value.length, what])
      }
      text += value
    }
    return text
  }

  private table(language: Language): Text {
    const { values } = this
    const german = language === 'de'
    const columns = [
      ['T', german ? 'Ort' : 'City'], ['T', german ? 'Stadt' : 'Town'], ['C', german ? 'Land' : 'Country'], ['O', german ? 'Firma' : 'Company'], ['J', german ? 'Beruf' : 'Job'], ['J', german ? 'Position' : 'Job title'], ['R', german ? 'Bundesland' : 'State'],
      ['P', 'Name'], ['P', german ? 'Kunde' : 'Customer'], ['n', german ? 'Nummer' : 'Number'], ['d', german ? 'Datum' : 'Date'], ['w', german ? 'Artikel' : 'Item'], ['w', german ? 'Farbe' : 'Colour'], ['w', 'Status'],
    ] as const
    const chosen = Array.from({ length: values.int(2, 5) }, () => values.pick(columns))
    const [begin, between, end] = values.pick([['| ', ' | ', ' |'], ['', ';', ''], ['', ',', ''], ['', '\t', '']] as const)
    const spans: Text['spans'] = []
    // a line of a table alone is read too
    const hasHead = values.is(0.7)
    let text = hasHead ? begin + chosen.map(([, head]) => head).join(between) + end : ''
    if (begin && hasHead) text += `\n|${' --- |'.repeat(chosen.length)}`
    for (let line = values.int(2, 6); line > 0; line--) {
      text += `${text ? '\n' : ''}${begin}`
      chosen.forEach(([slot], i) => (text = this.fill(`${i ? between : ''}{${slot}}`, language, text, spans)))
      text += end
    }
    return { src: 'made-up', lang: language, text, spans }
  }

  one(): Text {
    const { values } = this
    const turn = this.random()
    const language = TURNS.find(([, until]) => turn < until)![0]
    if (values.is(0.06) && (language === 'de' || language === 'en')) return this.table(language)
    const spans: Text['spans'] = []
    let text = ''
    for (let left = values.pick([1, 1, 1, 1, 2, 2, 3, 4, 6]); left > 0; left--) {
      text = this.fill(values.pick(values.pick(WIDE[language])), language, text, spans)
      if (left > 1) text += /[.!?]$/.test(text) ? values.pick([' ', ' ', ' ', '\n']) : '\n'
    }
    const made: Text = { src: 'made-up', lang: language, text, spans }
    const loud = values.random01()
    if (loud < 0.1) return { ...made, text: sameLength(text, text.toLowerCase()) }
    if (loud < 0.13) return { ...made, text: sameLength(text, text.toUpperCase()) }
    return made
  }
}

const sameLength = (text: string, other: string): string => (other.length === text.length ? other : text)
