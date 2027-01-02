/**
 * How a letter addresses somebody: "Sehr geehrter Herr Kim", "Dear Ms Weber", "Chère Andrea". A model that was not told writes what a first name sounds like to
 * it, and Andrea is a man in Italy. What it was given is text, so a program can tell whether anything there says so. A first name alone does not, whoever has
 * it: a list of names would greet those with the usual ones in one way, and everybody else in another.
 */
import type { Stretch } from '../claims/sentences.ts'
import { HELLO, withoutCode } from './gaps.ts'

export type Form = 'man' | 'woman'
export interface Salutation extends Stretch {
  written: string
  form: Form
  /** The names behind it, without titles. Empty: "Dear Sir,". */
  names: string[]
  /** Only the ending of the greeting says it: "Lieber Andrea". */
  isByEnding?: true
}

const MAN = 'Mr|Mister|Herrn?|Hr|Monsieur|Señor|Signore?|[Mm]eneer|[Dd]hr|(?:[Dd]e )?[Hh]eer|Senhor'
const WOMAN = 'Mrs|Ms|Miss|Frau|Fräulein|Madame|Mme|Mlle|Mademoiselle|Señora|Señorita|Signora|Signorina|[Mm]evrouw|[Mm]evr|[Mm]w|Senhora'
/** Words that are also something else: "Sr. Engineer", and "M. Weber" for Martina. */
const SPANISH = String.raw`(?<=(?:^|\n)[ \t>*_]*|(?<!\p{L})(?:[Ee]stimad[oa]|[Aa]preciad[oa]|[Pp]rezad[oa]|[Hh]ola|[Oo]lá|[Bb]uen[oa]s (?:días|tardes|noches)|[Bb]om dia|[Bb]oa (?:tarde|noite)|[Ee]l|[Aa]l|[Dd]el|[Ll]a|[Oo]|[Aa]o|[Dd]o|[Àà]|[Dd]a|[Aa]),? )`
const IN_ITS_PLACE: ReadonlyArray<readonly [Form, string]> = [
  ['man', String.raw`${SPANISH}Sr\.?`], ['woman', String.raw`${SPANISH}(?:Sra|Srta)\.?`],
  ['man', String.raw`Sig\.(?!ra)`], ['woman', String.raw`Sig\.ra`],
  ['man', String.raw`(?<=(?<!\p{L})(?:[Bb]onjour|[Bb]onsoir|[Cc]her),? )M\.`],
]
export const TITLE = String.raw`(?:(?:Dr|Prof|Ing|Mag|Dipl|Dott|Dra|med|jur|phil|rer|nat|h\.c)(?:\.|(?=\s))[ \u00a0]*(?:-Ing\.?[ \u00a0]*)?|(?:Professor|Doktor|Doctor|Docteur|Professeur|Profesor|Doctora|Profesora|Professoressa|Dottore|Dottoressa)(?:in)?[ \u00a0]+)`
const PARTICLE = String.raw`(?:(?:von|vom|van|zu|zur|de|del|della|di|da|do|dos|du|ter|ten|tho|la|le|el|al|bin|ibn|ben)[ \u00a0]+(?:(?:der|den|dem|la|las|los|het|und)[ \u00a0]+)?)`
/** Also the sign for a name that the Runtime hides from a model, such as `[name 1 kfzqt]`. */
const NAME = String.raw`(?:(?:\p{Lu}\.[ \u00a0]?-?)+\p{Lu}[\p{L}\p{M}]+|\p{Lu}[\p{L}\p{M}]*(?:['’.-]\p{L}[\p{L}\p{M}]*)*|\[\p{Ll}[^\[\]\n]{2,80}\])`
export const NAMES = String.raw`${PARTICLE}?${NAME}(?:[ \u00a0]+${PARTICLE}?${NAME}){0,3}`
/** "Herr/Frau Weber", "Mr or Ms Weber": it says that it does not know. "Ihre Frau Anna" is married to the reader. */
const NOT_BEFORE = String.raw`(?<![\p{L}\p{N}/&-])(?<!/ ?)(?<!(?<!\p{L})(?:${MAN}|${WOMAN}|Sra?|Sig)\.?(?:ra)? (?:or|oder|bzw\.?|ou|of|o|en/of) )(?<!(?:^|[^\p{L}])(?:[Ii]hrer?|[Mm]einer?|[Dd]einer?|[Ss]einer?|[Uu]nserer?|[Ee]urer?|[Ee]iner?|[Jj]eder?) (?=Frau))`

const withNames = (form: Form, words: string): readonly [Form, RegExp] => [form, new RegExp(String.raw`${NOT_BEFORE}${words}[ \u00a0]+(?:${TITLE})*(?<names>${NAMES})`, 'gmu')]
const WITH_NAMES = [withNames('man', String.raw`(?:${MAN})\.?`), withNames('woman', String.raw`(?:${WOMAN})\.?`), ...IN_ITS_PLACE.map(([form, words]) => withNames(form, words))]

const GREETS = String.raw`^[ \t>*_]*`
/** "Dear Sir," and "Madame,", and not "Madame, Monsieur," or "Dear Sir or Madam,", which mean everybody. */
const NAMELESS: ReadonlyArray<readonly [Form, RegExp]> = ([['man', 'Sir|Herr|Monsieur|[Ss]eñor|[Ss]ignore|[Mm]eneer|[Hh]eer|[Ss]enhor'], ['woman', 'Madam|Frau|Madame|[Ss]eñora|[Ss]ignora|[Mm]evrouw|[Ss]enhora']] as const).map(([form, words]) => [
  form, new RegExp(String.raw`${GREETS}(?:(?:${HELLO}),?[ \t]+)?(?<it>${words})[ \t*_]*(?:$|[,:!](?!\s*(?:Sir|Madam|Herr|Frau|Monsieur|Madame|[Ss]eñor|[Ss]ignor|[Mm]eneer|[Hh]eer|[Mm]evrouw|[Ss]enhor)))`, 'gmu'),
])
const BY_ENDING: ReadonlyArray<readonly [Form, RegExp]> = ([['man', '(?:Sehr )?[Gg]eehrter|Lieber|Werter|Cher|Estimado|Apreciado|Querido|Caro|Egregio|Prezado'], ['woman', '(?:Sehr )?[Gg]eehrte|Liebe|Werte|Chère|Estimada|Apreciada|Querida|Cara|Egregia|Prezada']] as const).map(([form, words]) => [
  form, new RegExp(String.raw`${GREETS}(?<it>(?:${words})[ \u00a0]+(?:${TITLE})*(?<names>${NAMES}))[ \t*_]*(?=[,!:]|$)`, 'gmu'),
])
/** Nobody is called that, and German writes it like a name. */
const NO_NAMES = new RegExp(String.raw`^(?:(?:Geschäfts|Ehe|Vereins|Neu|Haus|Bahn|Mit|Team)?(?:kund|kolleg|freund|nachbar|gäst|gast|partner|mitglied|mieter|vermieter|nutzer|leser|hörer|bewerber|interessent|teilnehm|bestell|käufer|verkäufer|lieferant|empfänger|absender|mitarbeit|abonnent|patient|student|studier|versichert|reisend|fahrgast|bürger|spender|besuch|anwend|aktionär|anleger)\p{L}*|Familie|Team|Eltern|Damen|Herr(?:en)?|Frau(?:en)?|Grüße|Grüsse|Grüßle|Gruß|Gruss|Alle|Beteiligte|Zusammen|Client\p{L}*|Customer\p{L}*|Colleague\p{L}*|Cliente|Clienti|Usuari\p{L}*|Colega\p{L}*|Collegh?[iae]|Collègues?|Amic[oai]|Amig[oa]s?|Amie?s?|Señora?|Signora?e?|Senhora?|Monsieur|Madame|Sr|Sra|M|Mme|\p{L}+innen)$`, 'iu')

/** Without initials, "of" and "the": "K. Weber" and "De Vries" are Weber and Vries. Mr Le is called that. */
export const wordsOfName = (names: string): string[] => {
  const all = (names.match(/\[[^\]]*\]|[\p{L}\p{M}'’.-]+/gu) ?? []).map((one) => one.replace(/^(?:\p{Lu}\.-?)+|['’]s$/gu, '')).filter((one) => /^[\p{Lu}[]/u.test(one))
  return all.filter((one, at) => at === all.length - 1 || !/^(?:De|Di|Da|Do|Du|La|Le|El|Al|Van|Von|Den|Der|Ter|Ten)$/u.test(one))
}

/** In their order. */
export function salutationsIn(text: string): Salutation[] {
  const read = withoutCode(text)
  const all: Salutation[] = []
  const add = (one: Salutation): void => void all.push(one)
  const from = (match: RegExpMatchArray, own: string): Stretch & { written: string } => {
    const start = match.index! + match[0].indexOf(own)
    return { start, end: start + own.length, written: own }
  }
  for (const [form, pattern] of WITH_NAMES) for (const match of read.matchAll(pattern)) add({ ...from(match, match[0].trimEnd()), form, names: wordsOfName(match.groups!['names']!) })
  for (const [form, pattern] of NAMELESS) for (const match of read.matchAll(pattern)) add({ ...from(match, match.groups!['it']!), form, names: [] })
  for (const [form, pattern] of BY_ENDING) {
    for (const match of read.matchAll(pattern)) {
      const names = wordsOfName(match.groups!['names']!)
      if (names.length > 0 && !names.some((one) => NO_NAMES.test(one))) add({ ...from(match, match.groups!['it']!), form, names, isByEnding: true })
    }
  }
  let end = 0
  return all.sort((a, b) => a.start - b.start || b.end - a.end).filter((one) => one.start >= end && (end = one.end) > 0)
}

const ALL_WORDS = 'Mr Mister Mrs Ms Miss Herr Herrn Hr Frau Fräulein Monsieur Madame Mme Mlle Mademoiselle Señor Señora Señorita Sr Sra Srta Signor Signore Signora Signorina Sig Meneer Dhr Heer Mevrouw Mevr Senhor Senhora Sir Madam Sehr Geehrter Geehrte Lieber Liebe Werter Werte Cher Chère Estimado Estimada Apreciado Apreciada Querido Querida Caro Cara Egregio Egregia Prezado Prezada'.toLowerCase().split(' ')
/** Where the last words of a text that is still being written can become one: "Guten Tag He", "Dear Mr". Null: nothing there can. */
export function salutationBeginsAt(text: string): number | null {
  const from = Math.max(0, text.length - LONGEST)
  const end = text.slice(from)
  const open = OPEN.exec(end)
  if (open) return from + open.index
  const last = /(?<!\p{L})\p{L}+\.?(?:ra?)?$/u.exec(end)
  if (last && ALL_WORDS.some((one) => one.startsWith(last[0].replace(/\.(?:ra?)?$/u, '').toLowerCase()))) return from + last.index
  return null
}
const LONGEST = 200
const OPEN = new RegExp(String.raw`(?<!\p{L})(?:${MAN}|${WOMAN}|Sr|Sra|Srta|Sig|M|[Gg]eehrte|[Gg]eehrter|Liebe|Lieber|Werte|Werter|Cher|Chère|(?:Estimad|Apreciad|Querid|Car|Egregi|Prezad)[oa])(?:\.(?:ra)?)?[ \u00a0]+(?:[\p{L}\p{M}'’.-]+[ \u00a0]+){0,5}[\p{L}\p{M}'’.-]*$`, 'u')

/** The fields of systems in which it stands, with what stands there. */
const KEY = String.raw`gender|geschlecht|geslacht|g[eé]nero|genere|genre|sexe|sexo|sesso|sex|salutation|anrede|aanhef|honorific|civilit[eé]|tratamiento|courtesy|form_?of_?address|prefix|title|titel|titre|titolo`
const VALUES: Readonly<Record<Form, string>> = {
  man: String.raw`mr|mister|herrn?|hr|male|man|mann|männlich|maennlich|mannelijk|masculin|masculino|maschile|maschio|monsieur|homme|hombre|señor|sr|senhor|homem|signore?|sig|uomo|meneer|dhr|de heer|m|h`,
  woman: String.raw`ms|mrs|miss|frau|fr|female|woman|weiblich|vrouwelijk|vrouw|f[eé]minin|femenino|feminino|femminile|femmina|madame|mme|mlle|femme|mujer|mulher|señora|señorita|sra|srta|senhora|signora|signorina|sig\.ra|donna|mevrouw|mevr|mw|f|w|v`,
}
const FIELD = new RegExp(String.raw`(?<![\p{L}\p{N}_-])(?<key>[\p{L}\p{N}_-]{0,40}?(?:${KEY})[\p{L}\p{N}_-]{0,20})["'*]{0,3}[ \t]*[:=>][ \t*]*["']?(?:(?<man>${VALUES.man})|(?<woman>${VALUES.woman}))\.?(?=[ \t]*(?:["',;}\]|)<\n\r]|$))`, 'giu')
/** In a table one of these stands in a field of its own, in the line of the name. */
const CELL: Readonly<Record<Form, RegExp>> = { man: cell(VALUES.man), woman: cell(VALUES.woman) }
function cell(values: string): RegExp {
  return new RegExp(String.raw`(?:^|[|,;\t])[ "']*(?:${values})\.?[ "']*(?:$|[|,;\t])`, 'iu')
}
/** What somebody has written about the person beside the name. It says enough to believe a letter, and not enough to say that it is wrong. */
const BESIDE: Readonly<Record<Form, RegExp>> = {
  man: new RegExp(String.raw`(?<!\p{L})(?:he|him|his|himself|husband|father|son|brother|gentleman|ehemann|gatte|vater|sohn|bruder|mari|époux|père|fils|frère|esposo|marido|padre|hijo|hermano|marito|figlio|fratello|zoon|vader|broer|pai|filho|irmão)(?!\p{L})`, 'iu'),
  woman: new RegExp(String.raw`(?<!\p{L})(?:she|her|hers|herself|wife|mother|daughter|sister|lady|kundin|ansprechpartnerin|inhaberin|mitarbeiterin|kollegin|ehefrau|gattin|mutter|tochter|schwester|épouse|mère|fille|sœur|esposa|madre|hija|hermana|moglie|figlia|sorella|dochter|moeder|zus|mãe|filha|irmã)(?!\p{L})`, 'iu'),
}
/** "Kim Weber (Ms)", "Weber, Kim, Frau" */
const BEHIND: Readonly<Record<Form, RegExp>> = { man: behind(VALUES.man), woman: behind(VALUES.woman) }
function behind(values: string): RegExp {
  return new RegExp(String.raw`^(?:[ \u00a0]+${NAME}){0,2}[ \u00a0]*[,(/][ \u00a0]*(?:${NAME},[ \u00a0]*)?(?:${values})\.?[ \u00a0]*(?:[),;/\n]|$)`, 'iu')
}
const NEAR = 160
const MOST_PLACES = 60
const WIDEST = 6_000
const FRENCH = /(?<!\p{L})(?:vous|votre|nous|monsieur|madame|bonjour|commande|cordialement|merci)(?!\p{L})/iu
/** Only where the text is French: "M. Weber" is Martina everywhere else. */
const FRENCH_M = new RegExp(String.raw`(?<![\p{L}.])M\.[ \u00a0]+(?<names>${NAMES})`, 'gu')

interface Said {
  form: Form
  names: Set<string>
  written: string
}
interface Field {
  form: Form
  start: number
  end: number
  written: string
}
/** `isThere`: something says so. `instead`: what stands there says the other. */
export interface Addressed {
  isThere: boolean
  instead?: string
}
const other = (form: Form): Form => (form === 'man' ? 'woman' : 'man')
const low = (name: string): string => name.toLowerCase()
/** "Mr and Mrs Miller": both are. */
const COUPLE = new RegExp(String.raw`(?<!\p{L})(?:${MAN}|${WOMAN}|Sra?|Sig)\.?(?:ra)?[ \u00a0]+(?:and|&|und|et|y|e|en)[ \u00a0]+(?:${MAN}|${WOMAN}|Sra?|Sig)\.?(?:ra)?[ \u00a0]+(?<names>${NAMES})`, 'gu')
/** As some systems write it: "HERR KIM WEBER". */
const shouted = (form: Form, name: string): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}/])(?<!/ )(?:${form === 'man' ? MAN : WOMAN})\.?[ \u00a0]+(?:[\p{L}\p{M}.'’-]{1,40}[ \u00a0]+){0,3}${escaped(name)}(?![\p{L}\p{N}])`, 'iu')
const escaped = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)
/** "Herr Tom Weber" is somebody else than Anna Weber, and "Herr Weber" can be anybody of that name. */
const isSame = (own: readonly string[], names: ReadonlySet<string>): boolean => {
  const common = own.filter((name) => names.has(name)).length
  return common > 1 || (common === 1 && (own.length === 1 || names.size === 1))
}

/** What texts say about how somebody is addressed. */
export class SaidOfPeople {
  private readonly texts: readonly string[]
  private said: Said[] | null = null
  private readonly fields = new Map<string, Field[]>()
  constructor(texts: readonly string[]) {
    this.texts = texts
  }

  /** The names as far as they stand there beside each other: behind "Herrn Weber" German goes on with a capital letter too. */
  namesOf(names: readonly string[]): { names: string[]; stands: boolean } {
    for (let count = names.length; count > 0; count--) {
      const all = names.slice(0, count)
      if (count === 1 ? this.placesOf(all[0]!).length > 0 : this.texts.some((text) => text.includes(all.join(' ')))) return { names: all, stands: true }
    }
    return { names: names.slice(0, 1), stands: false }
  }

  holds(form: Form, names: readonly string[]): Addressed {
    const said = (this.said ??= this.readSaid())
    if (names.length === 0) {
      const isSaid = (wanted: Form): boolean => said.some((one) => one.form === wanted) || this.texts.some((text) => this.fieldsIn(text).some((one) => one.form === wanted))
      return { isThere: isSaid(form) || this.texts.some((text) => BESIDE[form].test(text)) }
    }
    const own = names.map(low)
    const of = said.filter((one) => isSame(own, one.names))
    if (of.some((one) => one.form === form)) return { isThere: true }
    const last = shouted(form, names.at(-1)!)
    if (this.texts.some((text) => last.test(text))) return { isThere: true }
    let instead = of.find((one) => one.form === other(form))?.written
    for (const name of names) {
      for (const { text, at } of this.placesOf(name)) {
        const { isThere, other: against } = this.besides(text, at, name.length, form, own)
        if (isThere) return { isThere: true }
        instead ??= against
      }
    }
    return { isThere: false, ...(instead !== undefined && { instead }) }
  }

  private readSaid(): Said[] {
    return this.texts.flatMap((text) => {
      const all: Said[] = salutationsIn(text).flatMap(({ form, names, written }) => (names.length === 0 ? [] : [{ form, names: new Set(names.map(low)), written }]))
      for (const match of text.matchAll(COUPLE)) for (const form of ['man', 'woman'] as const) all.push({ form, names: new Set(wordsOfName(match.groups!['names']!).map(low)), written: match[0] })
      if (FRENCH.test(text)) for (const match of text.matchAll(FRENCH_M)) all.push({ form: 'man', names: new Set(wordsOfName(match.groups!['names']!).map(low)), written: match[0] })
      return all
    })
  }

  private fieldsIn(text: string): Field[] {
    const before = this.fields.get(text)
    if (before) return before
    const all = [...text.matchAll(FIELD)].flatMap((match): Field[] => {
      const [key, value] = [match.groups!['key']!, (match.groups!['man'] ?? match.groups!['woman'])!]
      const one = { start: match.index, end: match.index + match[0].length, written: `${key}: ${value}` }
      // "M" is "masculino" in Brazil and "mujer" in Spain
      if (/^m$/iu.test(value) && /sexo/iu.test(key)) return [{ ...one, form: 'man' }, { ...one, form: 'woman' }]
      return [{ ...one, form: match.groups!['man'] === undefined ? 'woman' : 'man' }]
    })
    this.fields.set(text, all)
    return all
  }

  private placesOf(name: string): { text: string; at: number }[] {
    const pattern = new RegExp(String.raw`(?<![\p{L}\p{N}])${escaped(name)}(?![\p{L}\p{N}])`, 'giu')
    const places: { text: string; at: number }[] = []
    for (const text of this.texts) {
      for (const match of text.matchAll(pattern)) {
        if (places.length === MOST_PLACES) return places
        places.push({ text, at: match.index })
      }
    }
    return places
  }

  /** What stands around one place of a name. Only what stands in the same record says that the other one is right. */
  private besides(text: string, at: number, length: number, form: Form, own: readonly string[]): { isThere: boolean; other?: string } {
    const end = at + length
    const isOfThem = (from: number, to: number): boolean => own.every((name) => text.slice(from, to).toLowerCase().includes(name))
    const fields = this.fieldsIn(text)
    const record = recordAround(text, [at, end])
    for (let around = record, level = 0; around !== null && level < 4; around = recordAround(text, around), level++) {
      const [from, to] = around
      const inside = fields.filter((one) => one.start >= from && one.end <= to && (level === 0 || this.isOfNobodyElse(text, one, around!)))
      if (inside.some((one) => one.form === form)) return { isThere: true }
      const against = level === 0 ? inside.find((one) => recordAround(text, [one.start, one.end])?.[0] === from) : undefined
      if (against && isOfThem(from, to)) return { isThere: false, other: against.written }
    }
    let against: string | undefined
    if (record === null) {
      const near = fields.filter((one) => one.start < end + NEAR * 2 && one.end > at - NEAR * 2)
      if (near.some((one) => one.form === form)) return { isThere: true }
      if (isOfThem(Math.max(0, at - NEAR * 2), end + NEAR * 2)) against = near[0]?.written
    }
    const [first, last] = record ?? [0, text.length]
    if (CELL[form].test(text.slice(edgeOf(text, at, -1), edgeOf(text, end, 1)))) return { isThere: true }
    if (BEHIND[form].test(text.slice(end, Math.min(last, end + NEAR)))) return { isThere: true }
    if (BESIDE[form].test(text.slice(Math.max(first, at - NEAR), at)) || BESIDE[form].test(text.slice(end, Math.min(last, end + NEAR)))) return { isThere: true }
    return { isThere: false, ...(against !== undefined && { other: against }) }
  }

  /** In a list, the record beside this one is of somebody else: it has a name of its own. `{ profile: { gender }, name: { last } }` is one person. */
  private isOfNobodyElse(text: string, field: Field, around: readonly [number, number]): boolean {
    const its = recordAround(text, [field.start, field.end])
    return its === null || its[0] === around[0] || !/["']?\p{L}*_?(?:name|email)["']?[ \t]*:/iu.test(text.slice(...its))
  }
}

/** Where the line of a table, or a row of a list, begins and ends. */
function edgeOf(text: string, at: number, step: 1 | -1): number {
  let edge = at
  while (Math.abs(edge - at) < WIDEST && (step === 1 ? edge < text.length : edge > 0) && !/[\n[\]{}]/u.test(text[step === 1 ? edge : edge - 1]!)) edge += step
  return edge
}

/** The smallest `{…}` around a place. Null: there is none near. */
function recordAround(text: string, [from, to]: readonly [number, number]): readonly [number, number] | null {
  let open = 0
  let start = from - 1
  for (; start >= Math.max(0, from - WIDEST); start--) {
    if (text[start] === '}') open++
    else if (text[start] === '{' && open-- === 0) break
  }
  if (open !== -1) return null
  open = 0
  for (let end = to; end < Math.min(text.length, to + WIDEST); end++) {
    if (text[end] === '{') open++
    else if (text[end] === '}' && open-- === 0) return [start, end + 1]
  }
  return null
}
