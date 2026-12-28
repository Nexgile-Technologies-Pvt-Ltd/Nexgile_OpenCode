/** What an administrator writes about the look of the pages for employees (CHT-4), and what is wrong with it. The limits are those of the Runtime (`apps/agent-runtime/src/work-look.ts`). */
import type { TextKey } from '../i18n/index.ts'
import { isColour } from '../work/look.ts'

export const LONGEST = { name: 60, contact: 200, about: 600 } as const
/** Each has a field of its own. A text in another language keeps its field as long as it is there. */
const LANGUAGES = ['en', 'de', 'any'] as const

/** As it stands in the fields: what is empty does not hold. */
export interface WorkLook {
  name: string
  colour: string
  /** One or two letters, or a picture as `data:image/png;base64,…`. */
  sign: string
  about: Readonly<Record<string, string>>
  contact: string
}
export type LookField = 'name' | 'colour' | 'sign' | 'contact' | `about.${string}`

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** What the setting `work` says. */
export function lookIn(value: unknown): WorkLook {
  const { name, colour, sign, about, contact } = (value ?? {}) as Partial<Record<string, unknown>>
  const texts = typeof about === 'string' ? { any: about } : ((about ?? {}) as Record<string, unknown>)
  return {
    name: textOf(name), colour: textOf(colour), sign: textOf(sign), contact: textOf(contact),
    about: Object.fromEntries([...new Set([...LANGUAGES, ...Object.keys(texts)])].map((language) => [language, textOf(texts[language])])),
  }
}

/** How the setting is written: without what is empty. */
export function valueOfLook({ about, ...rest }: WorkLook): Record<string, unknown> {
  const written = (texts: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(texts).flatMap(([key, text]) => (text.trim() === '' ? [] : [[key, text.trim()]])))
  const texts = written(about)
  return { ...written(rest), ...(Object.keys(texts).length > 0 && { about: texts }) }
}

export const isSameLook = (one: WorkLook, other: WorkLook): boolean => changesOfLook(one, other).length === 0

/** The fields that are different, in the order of the page. */
export function changesOfLook(was: WorkLook, is: WorkLook): LookField[] {
  const isOther = (one: string | undefined, other: string | undefined): boolean => (one ?? '').trim() !== (other ?? '').trim()
  return [
    ...(['name', 'sign'] as const).filter((field) => isOther(was[field], is[field])),
    ...(was.colour.toLowerCase() === is.colour.toLowerCase() ? [] : (['colour'] as const)),
    ...[...new Set([...Object.keys(was.about), ...Object.keys(is.about)])].filter((language) => isOther(was.about[language], is.about[language])).map((language) => `about.${language}` as const),
    ...(isOther(was.contact, is.contact) ? (['contact'] as const) : []),
  ]
}

export const isPicture = (sign: string): boolean => sign.startsWith('data:')

const [LINE, LINES] = [/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]*$/u, /^(?:[^\p{Cc}\p{Cf}\p{Cs}]|\r?\n)*$/u]

/** What is wrong, by the field in which it stands. */
export function problemsOfLook(look: WorkLook): ReadonlyMap<LookField, { text: TextKey; count: number }> {
  const problems = new Map<LookField, { text: TextKey; count: number }>()
  const check = (field: LookField, text: string, most: number, allowed: RegExp): void => {
    if (text.trim().length > most) problems.set(field, { text: 'look.tooLong', count: most })
    else if (!allowed.test(text.trim())) problems.set(field, { text: 'look.notSeen', count: 0 })
  }
  check('name', look.name, LONGEST.name, LINE)
  check('contact', look.contact, LONGEST.contact, LINE)
  for (const [language, text] of Object.entries(look.about)) check(`about.${language}`, text, LONGEST.about, LINES)
  if (look.colour !== '' && !isColour(look.colour)) problems.set('colour', { text: 'look.colour.wrong', count: 0 })
  const letters = look.sign.trim()
  if (!isPicture(letters) && (/[\p{C}\p{Z}]/u.test(letters) || [...new Intl.Segmenter().segment(letters)].length > 2)) problems.set('sign', { text: 'look.sign.wrong', count: 0 })
  return problems
}
