/**
 * What the Runtime itself asks a person, without the text of it (`../index.ts` has that too): its title in a list, and its answer in the record, in the
 * language of the reader. What a package, a system or a person has written stays as it is.
 */
import type { FormField } from '../../answers/index.ts'
import { countedIn, readCounted } from './counted.ts'
import { fill, reader, type Values } from './template.ts'
import { ASKED_BACK, type FieldWords, PACKAGE, PRESS, TITLES, type Titles } from './words.ts'

export type { FieldWords } from './words.ts'

export type Language = 'en' | 'de'
export type OwnKind = keyof typeof TITLES
export const OWN_KINDS = Object.keys(TITLES) as OwnKind[]
const KINDS: Readonly<Record<OwnKind, Titles>> = TITLES

/** The values of a title. Null: it is another one. */
type ReadTitle = (title: string) => Values | null
/** A kind without a title has the one of its step, or of a package. */
export const READ_TITLE = Object.fromEntries(OWN_KINDS.map((kind) => {
  const { en, shapes = {} } = KINDS[kind]
  return [kind, en.title === null ? null : reader(en.title, shapes)]
})) as Readonly<Record<OwnKind, ReadTitle | null>>
const readPress = reader(PRESS.en)
const readPackage = reader(PACKAGE.en)

/** What the check of the content has found, as a reader of German reads it. */
export const whatInGerman = (value: string): string => {
  const all = readCounted(value)
  return all === null ? value : countedIn('de', all)
}

/** Only the title of a question, as it stands in a list. The same one, when a package or a person has written it. */
export function titleIn(language: Language, title: string): string {
  if (language === 'en') return title
  for (const kind of OWN_KINDS) {
    const values = READ_TITLE[kind]?.(title)
    if (values) return fill(KINDS[kind].de.title!, values.what === undefined ? values : { ...values, what: whatInGerman(values.what) })
  }
  return title
}

/** The title of an approval: only a press on a computer and a package for a workbench have one of the Runtime. */
export function titleOfApprovalIn(language: Language, title: string): string {
  if (language === 'en') return title
  const [press, load] = [readPress(title), readPackage(title)]
  return press ? fill(PRESS[language], press) : load ? fill(PACKAGE[language], load) : title
}

/** Which question of the Runtime has this title. Null: none, or one whose title is the one of its step. */
export const kindOfTitle = (title: string): OwnKind | null => OWN_KINDS.find((kind) => READ_TITLE[kind]?.(title)) ?? null

/** `Buy: press "Order now"` */
export const titleOfPress = (step: string, on: string): string => fill(PRESS.en, { step, on })
/** `Check the delivery: allow the package "left-pad" from npm` */
export const titleOfPackage = (step: string, from: string, name: string): string => fill(PACKAGE.en, { step, from, name })

/** A question that has fields of the Runtime. `asked_back`: an approver has written it, and only the name of the field is of the Runtime. */
export type KindOfFields = OwnKind | 'asked_back'
const fieldsOfKind = (language: Language, kind: KindOfFields): Readonly<Record<string, FieldWords>> => (kind === 'asked_back' ? ASKED_BACK[language] : KINDS[kind][language].fields)

/** The fields of the form with their words in this language. Those of a system or of a source stay as they are. */
export function fieldsIn(language: Language, kind: KindOfFields | null, fields: readonly FormField[]): FormField[] {
  const words = kind === null ? {} : fieldsOfKind(language, kind)
  return fields.map((field) => {
    const own = Object.hasOwn(words, field.name) ? words[field.name]! : null
    if (!own) return field
    const options = field.options.flatMap((option) => (own.options && Object.hasOwn(own.options, option) ? [[option, own.options[option]!] as const] : []))
    return { ...field, title: own.title, words: new Map([...field.words, ...options]) }
  })
}

/** An answer with the names of its fields and of its choices in this language, for whoever reads the record. */
export function answerIn<T>(language: Language, kind: KindOfFields, answer: Readonly<Record<string, T>>): Record<string, T | string> {
  const words = fieldsOfKind(language, kind)
  return Object.fromEntries(Object.entries(answer).map(([name, value]) => {
    const own = Object.hasOwn(words, name) ? words[name]! : null
    return [own ? own.title.replace(/\?$/, '') : name, typeof value === 'string' && own?.options && Object.hasOwn(own.options, value) ? own.options[value]! : value]
  }))
}
