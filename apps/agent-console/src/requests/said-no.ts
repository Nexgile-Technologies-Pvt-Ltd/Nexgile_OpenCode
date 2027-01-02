/** Who has said no to what agents do with them (docs/agents/said-no.md), in the words of the page. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { areaPath } from '../state/address.ts'
import type { Kind, OneRequest } from './words.ts'

export type ListedNo = Answer<'said_no.list'>['list'][number]
export type NoTo = ListedNo['what']
export type MarkKind = ListedNo['marks'][number]
export interface Mark { kind: MarkKind; is: string }

export const NO_TO = ['decide', 'write', 'use', 'died'] as const satisfies readonly NoTo[]
export const MARK_KINDS = ['email', 'phone', 'number'] as const satisfies readonly MarkKind[]
export const MOST_MARKS = 10

/** Which of them somebody wants to see, as it stands in the address of the page. */
export interface NoAsked { state: 'open' | 'over'; what: NoTo | ''; search: string; after: string }
export function noAskedOf(address: URLSearchParams): NoAsked {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  return { state: read('state') === 'over' ? 'over' : 'open', what: NO_TO.find((one) => one === read('what')) ?? '', search: read('search'), after: /^[1-9]\d{0,8}$/.test(read('after')) ? read('after') : '' }
}
export function pathToNoes(area: string, { state = 'open', ...asked }: Partial<NoAsked> = {}): string {
  const text = new URLSearchParams(Object.entries({ state: state === 'over' ? state : '', ...asked }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'requests', 'said-no') + (text && `?${text}`)
}
/** The form, for the person of this request. */
export const pathToNewNo = (area: string, request: number | null = null): string => `${areaPath(area, 'requests', 'said-no', 'new')}${request === null ? '' : `?request=${request}`}`

/** Kinds of requests that agents have to keep to from then on, with what is mostly meant. */
const MEANT: Partial<Record<Kind, NoTo>> = { no_automation: 'decide', limit: 'use' }
export const noMeantBy = (what: Kind): NoTo | null => (Object.hasOwn(MEANT, what) ? MEANT[what]! : null)

/** What a request knows of the person that is an address or a number. A name is none: others are called the same. */
export function marksOf({ who }: Pick<OneRequest, 'who'>): Mark[] {
  const marks = [who?.contact ?? '', ...(who?.texts ?? [])].flatMap((text): Mark[] => {
    const is = text.trim()
    if (/^\S+@\S+\.\S+$/.test(is)) return [{ kind: 'email', is }]
    if (/^(?:\+|00)[\d\s().\/-]{7,}$/.test(is)) return [{ kind: 'phone', is }]
    return /\d/.test(is) && /^\S{4,}$/.test(is) ? [{ kind: 'number', is }] : []
  })
  return marks.filter((mark, index) => marks.findIndex((one) => one.is === mark.is) === index).slice(0, MOST_MARKS)
}

export const markNames = ({ t, language }: Pick<Texts, 't' | 'language'>, marks: readonly MarkKind[]): string =>
  new Intl.ListFormat(language, { type: 'conjunction' }).format(MARK_KINDS.filter((kind) => marks.includes(kind)).map((kind) => t(`requests.agents.known.${kind}`)))
