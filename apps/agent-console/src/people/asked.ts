/** Which of the people and which of the access keys somebody wants to see, and who had which role before. Both lists stand on one page, so a step in one leaves the other as it is. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CallInput } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

export interface AskedPeople {
  /** A part of the name or of the address, or empty. */
  person: string
  /** A role, or empty for everybody. */
  role: string
  /** `next` of the page before, or empty. */
  after: string
}

export interface AskedKeys {
  /** A part of the name, the beginning of the key, or empty. */
  key: string
  /** `working` for those that still work, or empty. */
  only: string
  /** `next` of the page before, or empty. */
  before: string
}

export const EVERYBODY: AskedPeople = { person: '', role: '', after: '' }
export const EVERY_KEY: AskedKeys = { key: '', only: '', before: '' }

/** So many stand on the page at once. */
const PAGE = 50
const ROLE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** What somebody writes into the address and nobody knows counts as nothing. */
export function askedOf(address: URLSearchParams): { people: AskedPeople; keys: AskedKeys } {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  return {
    people: { person: read('person'), role: ROLE.test(read('role')) ? read('role') : '', after: read('after') },
    keys: { key: read('key'), only: read('only') === 'working' ? 'working' : '', before: read('before') },
  }
}

/** `?person=ada&only=working`, or nothing. */
export function searchFor(people: AskedPeople, keys: AskedKeys): string {
  const text = new URLSearchParams(Object.entries({ ...people, ...keys }).filter(([, value]) => value !== '')).toString()
  return text && `?${text}`
}

/** The page "People and keys" of an area, with this person in its list. */
export const pathToPerson = (area: string, person: string): string => areaPath(area, 'access') + searchFor({ ...EVERYBODY, person }, EVERY_KEY)

/** Who had which role on which day: `access/roles?search=ada&role=finance-lead&day=2026-12-01`. */
export interface AskedTimes {
  search: string
  role: string
  /** `2026-12-01`, or empty for all that the record has. */
  day: string
  after: string
}
export const ALL_TIMES: AskedTimes = { search: '', role: '', day: '', after: '' }
const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
export function timesAsked(address: URLSearchParams): AskedTimes {
  const { people: { role, after } } = askedOf(address)
  const day = address.get('day')?.trim() ?? ''
  return { search: startOf(address.get('search')?.trim() ?? '', 200), role, day: isDay(day) ? day : '', after }
}
export function pathToTimes(area: string, asked: Partial<AskedTimes> = {}): string {
  const text = new URLSearchParams(Object.entries({ ...ALL_TIMES, ...asked }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'access', 'roles') + (text && `?${text}`)
}
export const timesQuery = ({ search, role, day, after }: AskedTimes): NonNullable<CallInput<'people.role_times'>['query']> => ({ ...(search && { search }), ...(role && { role }), ...(day && { day }), ...(after && { after }), limit: PAGE })

export const peopleQuery = ({ person, role, after }: AskedPeople): NonNullable<CallInput<'people.list'>['query']> => ({ ...(person && { search: person }), ...(role && { role }), ...(after && { after }), limit: PAGE })
export const keysQuery = ({ key, only, before }: AskedKeys): NonNullable<CallInput<'access_keys.list'>['query']> => ({ ...(key && { search: key }), ...(only && { only: 'working' as const }), ...(before && { before }), limit: PAGE })
