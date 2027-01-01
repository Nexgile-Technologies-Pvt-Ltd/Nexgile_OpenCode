/** What a knowledge base reads by itself, in words, and what somebody writes about a website (KBS-6, #1999). For a place in a document system see `document-systems.ts`. Pure. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { visible } from '../ui/outside.ts'
import { momentIn, sinceIn } from '../ui/time.ts'
import { whyUnreadable } from './words.ts'

export type Source = Answer<'knowledge_bases.sources'>['sources'][number]
export type Website = NonNullable<Source['website']>
export type WebsiteSource = Source & { website: Website }
/** A place in a document system, such as a folder of SharePoint. */
export type SystemSource = Source & { system: NonNullable<Source['system']> }
export const isWebsite = (source: Source): source is WebsiteSource => source.website !== null
export const isOfSystem = (source: Source): source is SystemSource => source.system !== null
export type Reading = NonNullable<Source['last']>
export type Report = Answer<'knowledge_bases.source_pages'>
export type TriedPage = Answer<'knowledge_bases.try_page'>
export type NoBrowser = Answer<'knowledge_bases.sources'>['noBrowser']
export type ReportedPage = Report['pages'][number]
export type PageGroup = ReportedPage['group']
type T = Pick<Texts, 't' | 'language'>

/** As `packages/agent-runtime/src/knowledge-sources` has them. `scripts/__tests__/sources-page.test.ts` holds both against each other. */
export const LIMITS = { sources: 20, starts: 10, patterns: 50, deepest: 20, pages: 10_000, title: 200, pattern: 500, address: 1_000, selector: 500, places: 10 } as const
export const USUAL = { depth: 4, most: 2_000, repeats: '0 2 * * *' } as const

// --- How often ------------------------------------------------------------------------------------------------------------------------------

/** What the page offers, the usual one second. A person who wants something else says a day and a time. */
export const REPEATS = ['0 * * * *', '0 2 * * *', '0 2 * * 1', '0 2 1 * *', null] as const
/** A day of a schedule: every day, from Monday to Friday, one day of the week as cron counts them, or the first day of the month. */
export const DAYS = ['*', '1-5', '1', '2', '3', '4', '5', '6', '0', 'first'] as const
export type Day = (typeof DAYS)[number]

/** `30 6 * * 1` for Monday at `06:30`. Null: that is no time. */
export function cronOf(day: Day, time: string): string | null {
  const [, hour, minute] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time) ?? []
  if (hour === undefined || minute === undefined) return null
  return `${Number(minute)} ${Number(hour)} ${day === 'first' ? '1 * *' : `* * ${day}`}`
}
/** The other way round. Null: it says more than one day and one time, as a program may write it. */
export function dayAndTime(cron: string): { day: Day; time: string } | null {
  const [, minute, hour, ofMonth, ofWeek] = /^(\d{1,2}) (\d{1,2}) (\*|1) \* (\*|1-5|[0-7])$/.exec(cron) ?? []
  if (ofMonth === undefined || (ofMonth === '1' && ofWeek !== '*')) return null
  const two = (number: string | undefined): string => number!.padStart(2, '0')
  return { day: ofMonth === '1' ? 'first' : ofWeek === '7' ? '0' : (ofWeek as Day), time: `${two(hour)}:${two(minute)}` }
}

/** `Every night at 02:00`, `Mondays at 06:30`, or the five fields when words would be wrong. */
export function repeatText({ t, language }: T, cron: string | null): string {
  if (cron === null) return t('bases.sources.repeats.never')
  const hourly = /^(\d{1,2}) \* \* \* \*$/.exec(cron)
  if (hourly) return t('bases.sources.repeats.hour')
  const known = dayAndTime(cron)
  if (known === null) return t('bases.sources.repeats.cron', { cron })
  const { day, time } = known
  if (day === '*') return t(time < '05:00' ? 'bases.sources.repeats.night' : 'bases.sources.repeats.day', { time })
  if (day === '1-5' || day === 'first') return t(day === 'first' ? 'bases.sources.repeats.month' : 'bases.sources.repeats.work', { time })
  return t('bases.sources.repeats.week', { day: dayName({ language }, day), time })
}
/** `Monday`, for the number that a schedule has for it. The 4th of January 1970 was a Sunday. */
export const dayName = ({ language }: Pick<Texts, 'language'>, day: string): string => new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { weekday: 'long', timeZone: 'UTC' }).format((3 + Number(day)) * 86_400_000)

// --- Which pages ----------------------------------------------------------------------------------------------------------------------------

/** What stands before a page that is left out. Several, because people write the one that they are used to. */
const NOT = /^(?:not|nicht|ohne|except|without|[-!])$/i
/** `/guides/*, not /guides/old/*` */
export const takenText = ({ t }: Pick<Texts, 't'>, { take, leave }: Pick<Website, 'take' | 'leave'>): string => [...take, ...leave.map((one) => t('bases.sources.take.not', { pages: one }))].join(', ')
/** The other way round. A comma can stand in an address too, so only one with another page behind it parts two of them. */
export function takenOf(text: string): Pick<Website, 'take' | 'leave'> {
  const [take, leave] = [new Set<string>(), new Set<string>()]
  let isLeft = false
  for (const one of text.split(/\s+|[,;](?=\s|$|[/*!-]|https?:)/)) {
    if (one === '') continue
    if (NOT.test(one)) isLeft = true
    else {
      const page = one.replace(/^[-!]/, '')
      ;(isLeft || page !== one ? leave : take).add(page)
      isLeft = false
    }
  }
  // "not" with nothing behind it is a mistake, and no page is written so
  if (isLeft) leave.add('')
  return { take: [...take], leave: [...leave] }
}
const isPattern = (text: string): boolean => text.length <= LIMITS.pattern && /^(?:\/|\*|https?:\/\/[^/\s]+\/)\S*$/.test(text)
/** One address in each line. */
export const linesOf = (text: string): string[] => [...new Set(text.split('\n').map((one) => one.trim()).filter((one) => one !== ''))]
/** The address of a site as the Runtime writes it: a name with a dot in it needs no "https://". Null: it is none. */
export function addressIn(text: string): string | null {
  const isWhole = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+(?:\/|$)/.test(text)
  const url = URL.parse(isWhole ? text : `https://${text}`)
  if (!url || text.length > LIMITS.address || !/^https?:$/.test(url.protocol) || url.username !== '') return null
  return url.hostname.includes('.') || url.hostname === 'localhost' || url.hostname.startsWith('[') ? url.href : null
}

// --- What somebody writes ---------------------------------------------------------------------------------------------------------------------

export interface WrittenSource {
  /** One address in each line. */
  start: string
  title: string
  taken: string
  depth: string
  most: string
  /** Null: only when somebody asks for it. */
  repeats: string | null
  files: boolean
  /** Empty: none signs in. */
  connection: string
  read: WayToRead
  /** An element as a style sheet names it. Empty: none. */
  waitsFor: string
  leavesOut: string
  /** One host in each line. */
  places: string
}
export type WayToRead = Website['read']
/** As people choose them: the one of before first. */
export const WAYS_TO_READ = ['plain', 'browser', 'auto'] as const satisfies WayToRead[]
export type FieldName = keyof WrittenSource
export type WrongSource = Partial<Record<FieldName, TextKey>>

const numberText = ({ language }: Pick<Texts, 'language'>, number: number): string => new Intl.NumberFormat(language).format(number)
/** `2,000` and `2.000` are both two thousand: nobody has half a page. Null: no whole number. */
export function numberOf(text: string): number | null {
  const digits = text.replace(/(?<=\d)[.,'’\s](?=\d{3}(?!\d))/g, '').trim()
  return /^\d{1,9}$/.test(digits) ? Number(digits) : null
}

export const newSource = (texts: T): WrittenSource => ({ start: '', title: '', taken: '', depth: String(USUAL.depth), most: numberText(texts, USUAL.most), repeats: USUAL.repeats, files: false, connection: '', read: 'plain', waitsFor: '', leavesOut: '', places: '' })
export const writtenOf = (texts: T, { title, repeats, website: { start, take, leave, depth, most, files, connection, read, waitsFor, leavesOut, places } }: Pick<WebsiteSource, 'title' | 'repeats' | 'website'>): WrittenSource => ({
  start: start.join('\n'), title, taken: takenText(texts, { take, leave }), depth: String(depth), most: numberText(texts, most), repeats, files, connection: connection ?? '',
  read, waitsFor: waitsFor ?? '', leavesOut: leavesOut ?? '', places: places.join('\n'),
})

/** Whether a style sheet could say this. Only a browser knows it, and without one the Runtime says it. */
function isSelector(text: string): boolean {
  if (text.trim() === '' || !('document' in globalThis)) return true
  try {
    document.createDocumentFragment().querySelector(text)
    return true
  } catch {
    return false
  }
}
/** `cdn.example.com`, also of `https://cdn.example.com/app.js`. Null: no host of the internet. */
const placeIn = (text: string): string | null => {
  const url = URL.parse(/^https?:/i.test(text) ? text : `https://${text}`)
  return url && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ? url.host : null
}

/** `isNew`: the name of a new one can be left out. */
export function wrongSource({ start, title, taken, depth, most, repeats, waitsFor, leavesOut, places }: WrittenSource, { isNew }: { isNew: boolean }): WrongSource {
  const wrong: WrongSource = {}
  const starts = linesOf(start)
  if (starts.length === 0) wrong.start = 'bases.sources.wrong.none'
  else if (starts.length > LIMITS.starts) wrong.start = 'bases.sources.wrong.starts'
  else if (starts.some((one) => addressIn(one) === null)) wrong.start = 'bases.sources.wrong.address'
  if (title.trim() === '' && !isNew) wrong.title = 'bases.sources.wrong.title'
  const { take, leave } = takenOf(taken)
  if (![...take, ...leave].every(isPattern)) wrong.taken = 'bases.sources.wrong.pages'
  else if (take.length > LIMITS.patterns || leave.length > LIMITS.patterns) wrong.taken = 'bases.sources.wrong.patterns'
  const isFrom = (least: number, last: number, text: string): boolean => ((number) => number !== null && number >= least && number <= last)(numberOf(text))
  if (!isFrom(0, LIMITS.deepest, depth)) wrong.depth = 'bases.sources.wrong.depth'
  if (!isFrom(1, LIMITS.pages, most)) wrong.most = 'bases.sources.wrong.most'
  if (repeats === '') wrong.repeats = 'bases.sources.wrong.time'
  if (!isSelector(waitsFor)) wrong.waitsFor = 'bases.sources.wrong.element'
  if (!isSelector(leavesOut)) wrong.leavesOut = 'bases.sources.wrong.element'
  const hosts = linesOf(places)
  if (hosts.length > LIMITS.places) wrong.places = 'bases.sources.wrong.places'
  else if (hosts.some((one) => placeIn(one) === null)) wrong.places = 'bases.sources.wrong.place'
  return wrong
}

type Given = Pick<Source, 'repeats' | 'title'> & { website: Website }
/** What the Runtime gets. Only for something that is not wrong. */
export function givenOf({ start, title, taken, depth, most, repeats, files, connection, read, waitsFor, leavesOut, places }: WrittenSource): Given {
  return {
    title: title.trim(), repeats,
    website: { start: linesOf(start), ...takenOf(taken), depth: numberOf(depth)!, most: numberOf(most)!, files, connection: connection === '' ? null : connection, read, waitsFor: waitsFor.trim() || null, leavesOut: leavesOut.trim() || null, places: [...new Set(linesOf(places).map((one) => placeIn(one) ?? one))] },
  }
}
/** Only what is another one than before. Null: nothing. */
export function changedSource(before: WebsiteSource, written: WrittenSource): { title?: string; repeats?: string | null; website?: Partial<Website> } | null {
  const now = givenOf(written)
  const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)
  const website = Object.fromEntries(Object.entries(now.website).filter(([name, value]) => !isSame(value, before.website[name as keyof Website]))) as Partial<Website>
  const all = { ...(now.title !== before.title && { title: now.title }), ...(now.repeats !== before.repeats && { repeats: now.repeats }), ...(Object.keys(website).length > 0 && { website }) }
  return Object.keys(all).length > 0 ? all : null
}
/** Other pages than before: the site is read at once, and what it does not take any more goes. */
export const readsAnew = (changed: ReturnType<typeof changedSource>): boolean => changed?.website !== undefined

// --- How it stands ----------------------------------------------------------------------------------------------------------------------------

/** `https://help.example.com`, without the "/" that nobody says. */
export const siteOf = ({ website: { start } }: Pick<WebsiteSource, 'website'>): string => (start[0] ?? '').replace(/\/$/, '')

/** What its owner has called it. The Runtime calls it like its host when nobody says a name, and then its address says more. */
export function nameOf({ title, website }: Pick<Source, 'title' | 'website'>): string {
  const site = website && siteOf({ website })
  return site !== null && title === site.replace(/^https?:\/\//, '') ? site : title
}

/** `today, 09:40`, as it stands in the middle of a sentence. In German the sentence begins with it. */
const since = ({ language }: T, at: string, now: number, timeZone: string): string => {
  const said = sinceIn(language, Date.parse(at), now, timeZone)
  return language === 'en' ? said.charAt(0).toLowerCase() + said.slice(1) : said
}

/**
 * A site that was read to its end, and nothing of it is there: its first page does not open (`start`), or no page is one that shall be taken (`taken`).
 * Null: something of it is there, or something else says why not, such as a robots.txt. An empty folder of a document system is nothing to look at.
 */
export function whyNothing({ website, last, open, documents }: Pick<Source, 'open' | 'last' | 'website' | 'documents'>): 'start' | 'taken' | null {
  if (!website || open || last?.state !== 'done' || !last.pages || documents > 0) return null
  const { pages } = last
  const count = (...groups: PageGroup[]): number => groups.reduce((sum, group) => sum + (pages[group] ?? 0), 0)
  if (count('new', 'changed', 'same', 'double') > 0) return null
  return count('missing', 'broken', 'unreadable') > 0 ? 'start' : count('left_out') > 0 ? 'taken' : null
}

export function stateOfSource(texts: T, source: Pick<Source, 'open' | 'last' | 'pausedAt' | 'pausedBy' | 'website' | 'documents'>, now: number, timeZone: string): { tone: PillTone; text: string } {
  const { t, language } = texts
  const { open, last, pausedAt, pausedBy } = source
  if (open?.restsUntil && Date.parse(open.restsUntil) > now) return { tone: 'info', text: t('bases.sources.state.rests', { at: momentIn(language, Date.parse(open.restsUntil), timeZone) }) }
  if (open) return { tone: 'info', text: t(open.asked === 0 ? 'bases.sources.state.begins' : 'bases.sources.state.reads', { count: open.asked, known: open.known }) }
  if (pausedAt) return { tone: 'none', text: t('bases.sources.state.paused', { who: visible(pausedBy?.name ?? pausedBy?.id ?? '') }) }
  if (!last?.endedAt) return { tone: 'none', text: t('bases.sources.state.new') }
  if (whyNothing(source) !== null) return { tone: 'bad', text: t('bases.sources.state.nothing', { at: since(texts, last.endedAt, now, timeZone) }) }
  const { state } = last
  return { tone: ENDED[state === 'open' ? 'stopped' : state], text: t(`bases.sources.state.${state === 'open' ? 'stopped' : state}`, { at: since(texts, last.endedAt, now, timeZone) }) }
}
const ENDED: Record<Exclude<Reading['state'], 'open'>, PillTone> = { done: 'good', in_part: 'info', failed: 'bad', stopped: 'none' }

/** The groups whose pages are other ones than the last time. */
export const CHANGED = ['new', 'changed', 'gone'] as const satisfies PageGroup[]
/** In the order of a report: what is new first, then what is missing, and at last what nobody has to look at. */
export const GROUPS = ['new', 'changed', 'gone', 'missing', 'broken', 'unreadable', 'closed', 'left_out', 'double', 'moved', 'same'] as const satisfies PageGroup[]
export const GROUP_TONES: Record<PageGroup, PillTone> = { new: 'good', changed: 'info', same: 'none', double: 'none', moved: 'none', missing: 'bad', gone: 'bad', closed: 'none', broken: 'bad', unreadable: 'bad', left_out: 'none' }

/** The numbers on the card of a source. Those that are zero say nothing. */
export function countsOf({ last }: Pick<Source, 'last'>): Array<{ of: 'changed' | 'new' | 'gone' | 'closed' | 'unread' | 'missing' | 'marked'; groups: PageGroup[]; count: number; tone: PillTone }> {
  if (!last?.pages) return []
  const count = (...groups: PageGroup[]): number => groups.reduce((sum, group) => sum + (last.pages![group] ?? 0), 0)
  const all = ([['changed', ['changed'], 'info'], ['new', ['new'], 'good'], ['gone', ['gone'], 'bad'], ['missing', ['missing'], 'bad'], ['unread', ['broken', 'unreadable'], 'bad'], ['closed', ['closed'], 'none']] as const).map(([of, groups, tone]) => ({ of, groups: [...groups], count: count(...groups), tone }))
  return [...all, { of: 'marked' as const, groups: [], count: last.marked, tone: 'bad' as const }].filter((one) => one.count > 0)
}

/** Why a page stands where it does. */
export const PAGE_WHYS = {
  robots: 'bases.sources.why.robots', ai_input: 'bases.sources.why.aiInput', robots_away: 'bases.sources.why.robotsAway', noindex: 'bases.sources.why.noindex', sign_in: 'bases.sources.why.signIn', forbidden: 'bases.sources.why.forbidden', not_found: 'bases.sources.why.notFound', status: 'bases.sources.why.status',
  other_site: 'bases.sources.why.otherSite', loop: 'bases.sources.why.loop', timeout: 'bases.sources.why.timeout', no_host: 'bases.sources.why.noHost', host_inside: 'bases.sources.why.hostInside', host_never: 'bases.sources.why.hostNever', certificate: 'bases.sources.why.certificate',
  elsewhere: 'bases.sources.why.elsewhere', blocked: 'bases.sources.why.blocked', not_published: 'bases.sources.why.notPublished', being_edited: 'bases.sources.why.beingEdited', too_many_rows: 'bases.sources.why.tooManyRows',
  export_too_large: 'bases.sources.why.exportTooLarge', unsupported_type: 'bases.sources.why.unsupportedType', empty_file: 'bases.sources.why.emptyFile',
  proxy: 'bases.sources.why.proxy', host_refused: 'bases.sources.why.hostRefused', connection: 'bases.sources.why.connection', too_large: 'bases.sources.why.tooLarge', type: 'bases.sources.why.type', busy: 'bases.sources.why.busy', scripts: 'bases.sources.why.scripts', pictures: 'bases.sources.why.pictures', empty: 'bases.sources.why.empty', unreadable: 'bases.sources.why.unreadable',
  settings: 'bases.sources.why.settings', person: 'bases.sources.why.person', most: 'bases.sources.why.most', refused: 'bases.sources.why.refused', of_others: 'bases.sources.why.ofOthers', leads_out: 'bases.sources.why.leadsOut', next_time: 'bases.sources.why.nextTime',
  missing: 'bases.sources.why.missing', heavy: 'bases.sources.why.heavy', page_broke: 'bases.sources.why.pageBroke', no_browser: 'bases.sources.why.noBrowser', places: 'bases.sources.why.places', is_file: 'bases.sources.why.isFile', browser_busy: 'bases.sources.why.browserBusy',
} as const satisfies Record<string, TextKey>
/** Where a file of a document system has another sentence than a page of a website. */
export const FILE_WHYS = {
  status: 'bases.sources.why.there.status', connection: 'bases.sources.why.there.connection', not_found: 'bases.sources.why.there.notFound', too_large: 'bases.sources.why.there.tooLarge', type: 'bases.sources.why.there.type',
  scripts: 'bases.sources.why.empty', pictures: 'bases.sources.why.there.pictures', most: 'bases.sources.why.there.most',
} as const satisfies Partial<Record<keyof typeof PAGE_WHYS, TextKey>>
export const READING_WHYS = {
  no_answer: 'bases.sources.ended.noAnswer', busy: 'bases.sources.ended.busy', too_long: 'bases.sources.ended.tooLong', connection: 'bases.sources.ended.connection', no_room: 'bases.sources.ended.noRoom', refused: 'bases.sources.ended.refused', place_gone: 'bases.sources.ended.placeGone', changed: 'bases.sources.ended.changed', paused: 'bases.sources.ended.paused',
  no_browser: 'bases.sources.ended.noBrowser', program: 'bases.sources.ended.program',
} as const satisfies Record<string, TextKey>

/** Why no page can be opened in a browser here. */
export const NO_BROWSER_WHYS = { no_service: 'bases.sources.noBrowser.noService', switched_off: 'bases.sources.noBrowser.switchedOff', no_readers: 'bases.sources.noBrowser.noReaders', away: 'bases.sources.noBrowser.away' } as const satisfies Record<NonNullable<NoBrowser>['why'], TextKey>
/** Where a document system has another sentence than a website. */
export const SYSTEM_ENDED = { no_answer: 'bases.sources.ended.there.noAnswer', busy: 'bases.sources.ended.there.busy', connection: 'bases.sources.ended.there.connection' } as const satisfies Partial<Record<keyof typeof READING_WHYS, TextKey>>
/** What is wrong with the connection to a document system, beside `refused` and `no_answer`. */
export const PROBLEM_WHYS = {
  unreachable: 'bases.sources.problem.unreachable', address_unknown: 'bases.sources.problem.addressUnknown', address_invalid: 'bases.sources.problem.addressInvalid', not_trusted: 'bases.sources.problem.notTrusted', too_many_requests: 'bases.sources.problem.tooManyRequests',
  credential_refused: 'bases.sources.problem.credentialRefused', rights_missing: 'bases.sources.problem.rightsMissing', policy_blocked: 'bases.sources.problem.policyBlocked', api_disabled: 'bases.sources.problem.apiDisabled', not_confluence: 'bases.sources.problem.notConfluence',
  version_too_old: 'bases.sources.problem.versionTooOld', personal_token: 'bases.sources.problem.personalToken', places_closed: 'bases.sources.problem.placesClosed', no_secret: 'bases.sources.problem.noSecret', held: 'bases.sources.problem.held',
} as const satisfies Record<string, TextKey>
const keyOf = (words: Readonly<Record<string, TextKey>>, why: string): TextKey | undefined => (Object.hasOwn(words, why) ? words[why] : undefined)

/** The other codes are those of the readers of files: what a file behind a link has. `isThere`: it is a file or a page of a document system. */
export function whyOfPage(texts: T, why: string | null, isThere = false): string | null {
  if (why === null) return null
  const key = (isThere ? keyOf(FILE_WHYS, why) : undefined) ?? keyOf(PAGE_WHYS, why)
  return key ? texts.t(key) : whyUnreadable(texts, why)
}
export function whyOfReading(texts: T, { why, aboutWhy, message }: Pick<Reading, 'why' | 'aboutWhy' | 'message'>, isThere = false): string | null {
  const { t } = texts
  const key = why === null ? undefined : ((isThere ? keyOf(SYSTEM_ENDED, why) : undefined) ?? keyOf(READING_WHYS, why))
  if (key === undefined) return message && visible(message)
  const said = t(key)
  if (aboutWhy === null) return said
  const problem = keyOf(PROBLEM_WHYS, aboutWhy)
  if (problem) return `${said} ${t(problem)}`
  const missing = why === 'no_browser' ? keyOf(NO_BROWSER_WHYS, aboutWhy) : undefined
  if (missing) return `${said} ${t(missing)}`
  if (why !== 'no_answer') return said
  return `${said} ${/^\d+$/.test(aboutWhy) ? t('bases.sources.ended.says', { status: aboutWhy }) : whyOfPage(texts, aboutWhy, isThere)}`
}

// --- How a page was read ------------------------------------------------------------------------------------------------------------------------

type How = NonNullable<ReportedPage['how']>
/** `3.4 s` */
export const tookText = ({ t, language }: T, { ms }: Pick<How, 'ms'>): string => t('bases.sources.took', { seconds: new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.max(0.1, ms / 1000)) })
/** Why a second way was tried, in a few words for a table (`short`), or as a sentence. Null: none was, or the source always takes this one. */
export function secondWayText({ t }: Pick<Texts, 't'>, { why, words = 0 }: Pick<How, 'why' | 'words'>, isShort = true): string | null {
  switch (why) {
    case 'empty':
    case 'few':
      return t(isShort ? 'bases.sources.second.words' : 'bases.sources.second.words.long', { count: words })
    case 'awaited':
      return t(isShort ? 'bases.sources.second.awaited' : 'bases.sources.second.awaited.long')
    case 'route':
      return t(isShort ? 'bases.sources.second.route' : 'bases.sources.second.route.long')
    default:
      return null
  }
}
/** What a group is called. A file that is locked may well have a text. */
export const groupName = ({ t }: Pick<Texts, 't'>, group: PageGroup, isThere = false): string => t(isThere && group === 'unreadable' ? 'bases.sources.group.notRead' : `bases.sources.group.${group}`)
