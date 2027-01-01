/**
 * What the card "Only from these addresses" says and sends (CTL-4, docs/cloud/allowed-addresses.md), without drawing it.
 *
 * Each change is a function of the list, so that it can be done again on the list that somebody else saved meanwhile.
 */
import type { TFunction } from 'i18next'
import {
  ADDRESS_LIST_LIMITS, type AddressEntry, type AddressList, type AddressListMode, type AddressRefusal, CALLER_GROUPS, type CallerGroup, isOneLine, isPrivateRange, narrowestOf, noBidiControls, type Range,
  type RangeProblem, rangeOf, readAddress, readRange, type SetAddressListBody,
} from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, listFormat, lowerCase, startSentence } from '../../../format'
import { summariseUserAgent } from '../../../pages/user-agent'
import { shortName } from '../../../shell/display'
import { formatShortDateTime } from '../../format'

export type Change = (list: AddressList) => SetAddressListBody

export const bodyOf = ({ version, mode, entries, anywhere, ask }: AddressList): SetAddressListBody => ({ version, mode, entries, anywhere, ask })

/** In the order of `CALLER_GROUPS`. */
const together = (...groups: ReadonlyArray<readonly CallerGroup[]>): CallerGroup[] => CALLER_GROUPS.filter((one) => groups.some((some) => some.includes(one)))

export const withMode = (mode: AddressListMode): Change => (list) => ({ ...bodyOf(list), mode })
export const withAsk = (ask: string): Change => (list) => ({ ...bodyOf(list), ask })
export const withAnywhere = (group: CallerGroup, isOn: boolean): Change => (list) => ({
  ...bodyOf(list),
  anywhere: isOn ? together(list.anywhere, [group]) : list.anywhere.filter((one) => one !== group),
})
export const without = (range: string): Change => (list) => ({ ...bodyOf(list), entries: list.entries.filter((one) => one.range !== range) })

/** A range that is in the list already keeps its name, and is for those of before and for the new ones. */
export const withMore = (more: readonly AddressEntry[]): Change => (list) => {
  const entries = new Map(list.entries.map((one) => [one.range, one]))
  for (const one of more) {
    const before = entries.get(one.range)
    entries.set(one.range, before ? { ...before, for: together(before.for, one.for) } : one)
  }
  return { ...bodyOf(list), entries: [...entries.values()] }
}

/** `next` in the place of `range`; also when somebody took that one out meanwhile. */
export const withChanged = (range: string, next: AddressEntry): Change => (list) => ({
  ...bodyOf(list),
  entries: list.entries.some((one) => one.range === range) ? list.entries.map((one) => (one.range === range ? next : one)) : [...list.entries, next],
})

/** One address alone stands without the number behind it, as people write it. */
export const shownRange = (range: string): string => range.replace(range.includes(':') ? /\/128$/ : /\/32$/, '')

export const isInside = (range: string): boolean => {
  const read = readRange(range)
  return typeof read !== 'string' && isPrivateRange(read)
}

const GROUP_KEYS: Record<CallerGroup, string> = { people: 'web.settings.addresses.group.people', tokens: 'web.settings.addresses.group.tokens', service_tokens: 'web.settings.addresses.group.serviceTokens' }
/** As it stands in the middle of a sentence. */
export const groupName = (group: CallerGroup, t: TFunction): string => t(GROUP_KEYS[group])

/** "People, tokens". */
export const groupNames = (groups: readonly CallerGroup[], t: TFunction, locale = activeLanguage()): string =>
  startSentence(listFormat(locale, { type: 'unit', style: 'short' }).format(groups.map((group) => groupName(group, t))), locale)

/** Whom the list would refuse as a whole: neither a range nor "From anywhere". */
export const groupsWithout = ({ entries, anywhere }: Pick<AddressList, 'entries' | 'anywhere'>): CallerGroup[] =>
  CALLER_GROUPS.filter((group) => !anywhere.includes(group) && !entries.some((one) => one.for.includes(group)))

export type You = { kind: 'unknown' } | { kind: 'inside'; at: string; name: string } | { kind: 'anywhere' | 'outside'; at: string }

type Read = Array<{ range: Range; name: string; for: readonly CallerGroup[] }>
/** A thousand ranges are read once for as long as the list is the same. */
const known = new WeakMap<readonly AddressEntry[], Read>()
function readOf(entries: readonly AddressEntry[]): Read {
  const before = known.get(entries)
  if (before) return before
  const read = entries.flatMap(({ range: text, ...one }) => {
    const range = readRange(text)
    return typeof range === 'string' ? [] : [{ ...one, range }]
  })
  known.set(entries, read)
  return read
}

/** The entry that lets somebody of the group in from there; the narrowest of several. */
export function entryFor(entries: readonly AddressEntry[], group: CallerGroup, seen: string): { name: string } | null {
  const address = readAddress(seen)
  return address && narrowestOf(readOf(entries).filter((one) => one.for.includes(group)), address)
}

/** Where whoever reads the page is, as the list sees a person in a browser. */
export function youIn({ entries, anywhere, you }: Pick<AddressList, 'entries' | 'anywhere' | 'you'>): You {
  if (you === null || !readAddress(you)) return { kind: 'unknown' }
  const found = entryFor(entries, 'people', you)
  if (found) return { kind: 'inside', at: you, name: found.name }
  return { kind: anywhere.includes('people') ? 'anywhere' : 'outside', at: you }
}

/** What to put into the list for an address that was seen. The end of one of version 6 changes every day, its network does not. */
export function rangeFor(seen: string): string {
  const address = readAddress(seen)
  return address?.version === 6 ? rangeOf(address, 64).text : seen
}

export interface Fault {
  /** Which line, from 1. */
  line: number
  text: string
  problem: RangeProblem | 'long_name' | 'odd_name'
}
export interface TypedEntries {
  entries: Array<{ range: Range; name: string }>
  faults: Fault[]
  /** Some lines bring no name, and the field for it is empty. */
  needsName: boolean
}

const AROUND = /^[\s,;#"'“”()–-]+|[\s,;#"'“”()–-]+$/g

/**
 * One range to a line, as people have them in a file or a table: a name may stand behind it or in front, with or without a comma. `name` is for
 * the lines without one.
 */
export function readLines(text: string, name: string): TypedEntries {
  const found = new Map<string, { range: Range; name: string }>()
  const faults: Fault[] = []
  let needsName = false
  const fallback = name.trim()
  for (const [i, line] of text.split(/\r\n?|\n/).entries()) {
    if (line.replace(AROUND, '') === '') continue
    const parts = line.split(/[\s,;]+/).map((part) => part.replace(AROUND, '')).filter(Boolean)
    const read = parts.map((part) => ({ part, range: readRange(part) }))
    const good = read.find((one) => typeof one.range !== 'string')
    if (!good) {
      const near = read.find((one) => one.range !== 'not_an_address')
      faults.push({ line: i + 1, text: line.trim(), problem: (near?.range as RangeProblem | undefined) ?? 'not_an_address' })
      continue
    }
    const at = line.indexOf(good.part)
    const own = `${line.slice(0, at).replace(AROUND, '')} ${line.slice(at + good.part.length).replace(AROUND, '')}`.trim()
    const its = own || fallback
    if (its === '') needsName = true
    else if ([...its].length > ADDRESS_LIST_LIMITS.nameChars) faults.push({ line: i + 1, text: line.trim(), problem: 'long_name' })
    else if (!noBidiControls(its) || !isOneLine(its)) faults.push({ line: i + 1, text: line.trim(), problem: 'odd_name' })
    const range = good.range as Range
    if (!found.has(range.text)) found.set(range.text, { range, name: its })
  }
  return { entries: [...found.values()], faults, needsName }
}

const FAULT_KEYS: Record<Fault['problem'], string> = {
  not_an_address: 'web.settings.addresses.fault.notAnAddress',
  prefix: 'web.settings.addresses.fault.prefix',
  everything: 'web.settings.addresses.fault.everything',
  long_name: 'web.settings.addresses.fault.longName',
  odd_name: 'web.settings.addresses.fault.oddName',
}
export const faultWords = ({ problem }: Pick<Fault, 'problem'>, t: TFunction): string => t(FAULT_KEYS[problem], { max: ADDRESS_LIST_LIMITS.nameChars })

/** What of the entries has the text: its range, its name, or for whom it is. An address finds the ranges that have it. */
export function matching(entries: readonly AddressEntry[], text: string, t: TFunction, locale = activeLanguage()): readonly AddressEntry[] {
  const needle = lowerCase(text.trim(), locale)
  if (needle === '') return entries
  const address = readAddress(needle)
  return entries.filter((one) => {
    if (one.range.includes(needle) || lowerCase(one.name, locale).includes(needle) || one.for.some((group) => lowerCase(groupName(group, t), locale).includes(needle))) return true
    if (!address) return false
    const range = readRange(one.range)
    return typeof range !== 'string' && narrowestOf([{ range }], address) !== null
  })
}

/** "a phone, Safari", "Chrome on Windows", "curl/8.5.0": what the program says that it is, in few words; null when it says nothing. */
export function deviceWords(userAgent: string | null, t: TFunction): string | null {
  const { browser, os } = summariseUserAgent(userAgent)
  if (os === 'iOS' || os === 'Android') return browser ? t('web.settings.addresses.phoneWith', { browser }) : t('web.settings.addresses.phone')
  if (browser && os) return t('web.account.sessions.browserOn', { browser, os })
  // a program names itself first
  return browser ?? os ?? (userAgent?.trim() ? shortName(userAgent.trim().split(/\s/)[0]!, 60) : null)
}

/** Who came: the person, or the token with its name. */
export function callerWords({ group, person, token }: Pick<AddressRefusal, 'group' | 'person' | 'token'>, t: TFunction): string {
  const name = person && shortName(person.name || t('web.settings.addresses.unnamed'), 60)
  if (group === 'people') return name ?? t('web.settings.addresses.unnamed')
  const called = token && shortName(token, 60)
  if (!called) return name ? t('web.settings.addresses.tokenOf', { name }) : startSentence(groupName(group, t))
  return group === 'tokens' && name ? t('web.settings.addresses.tokenNamedOf', { token: called, name }) : t('web.settings.addresses.tokenNamed', { token: called })
}

/** Today the hour alone. */
export function whenWords(at: string, now: number, locale: string): string {
  const [then, today] = [new Date(at), new Date(now)]
  return then.toDateString() === today.toDateString() ? dateTimeFormat(locale, { timeStyle: 'short' }).format(then) : formatShortDateTime(at, locale) ?? ''
}
