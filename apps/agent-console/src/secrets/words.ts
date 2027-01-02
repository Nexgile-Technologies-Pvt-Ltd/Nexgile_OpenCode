/** What the pages say about the secrets of an area, and where the places are that use one. */
import type { Answer } from '../api/client.ts'
import { placeTitle } from '../boxes/places.ts'
import { pageServiceTitle } from '../files/page-services.ts'
import { plainWord, type TextKey, type Texts } from '../i18n/index.ts'
import { type AreaOfMe, isHere, maySee, type ConsolePage } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { pathTo } from '../event-addresses/asked.ts'
import { visible } from '../ui/outside.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { agoIn, dateIn } from '../ui/time.ts'

export type SecretToSee = Answer<'secrets.list'>['secrets'][number]
export type OneSecret = Answer<'secrets.get'>
export type Use = SecretToSee['uses'][number]
export type Tested = NonNullable<NonNullable<SecretToSee['next']>['tested']>
export type Look = Tested['places'][number]
export type PlaceKind = NonNullable<SecretToSee['place']>['kind']
type Who = NonNullable<SecretToSee['value']>['by']
export type HistoryEvent = Answer<'secrets.history'>['events'][number]

/** What people call it, or else its short name. */
export const titleOf = ({ title, name }: Pick<SecretToSee, 'title' | 'name'>): string => visible(title ?? name)

/** Where it lies. A key of steps was mostly made here, and nobody has typed it. */
export const liesWhere = (t: Texts['t'], { place, purposes }: Pick<SecretToSee, 'purposes'> & { place: { kind: PlaceKind } }): string => (place.kind === 'stored' && purposes !== null && !purposes.includes('files') ? t('secrets.place.here') : t(`secrets.place.${place.kind}`))

const ROLES = ['builder', 'approver', 'operator', 'auditor', 'administrator'] as const
/** A role of the Runtime by its name, and one of a package, such as `finance-lead`, read as words. */
export function roleWord(t: Texts['t'], role: string): string {
  const own = ROLES.find((one) => one === role)
  return own ? t(`role.${own}`) : visible(role.replaceAll('-', ' '))
}

/** `Connection “shop”`, and of one of its secrets which one: `Channel “Slack”: botToken`. */
export function useWords(t: Texts['t'], { of, title, part }: Pick<Use, 'of' | 'title' | 'part'>): string {
  const name = t(`secrets.use.${of}`, { name: visible(title) })
  if (part === null) return name
  return t('secrets.use.part', { use: name, part: part === 'events' ? t('secrets.use.events') : visible(part) })
}

/** `2 connections, 1 worker` */
export function countWords(t: Texts['t'], uses: readonly Use[]): string {
  const counts = new Map<Use['of'], Set<string>>()
  // a channel that signs in with it in two ways is one channel
  for (const { of, id } of uses) counts.set(of, (counts.get(of) ?? new Set()).add(id.split('#')[0]!))
  return [...counts].map(([of, all]) => t(`secrets.uses.${of}`, { count: all.size })).join(', ')
}

type Needs = Pick<ConsolePage, 'needs' | 'feature'>
/** Where the page of a place is, and who may open it. */
const PAGES: Readonly<Partial<Record<Use['of'], Needs & { at(area: string, page: string): string }>>> = {
  connection: { needs: 'connections.get', feature: 'connections', at: (area, page) => areaPath(area, 'connections', 'all', page) },
  worker: { needs: 'connections.get', feature: 'connections', at: (area, page) => areaPath(area, 'connections', 'all', page) },
  site: { needs: 'connections.get', feature: 'connections', at: (area, page) => areaPath(area, 'connections', 'all', page) },
  mcp: { needs: 'connections.get', feature: 'mcp', at: (area, page) => areaPath(area, 'connections', page) },
  other_agent: { needs: 'connections.get', feature: 'a2a', at: (area, page) => areaPath(area, 'connections', 'a2a', page) },
  model: { needs: 'models.list', feature: 'models', at: (area) => areaPath(area, 'models') },
  channel: { needs: 'channels.get', feature: 'channels', at: (area, page) => `${areaPath(area, 'channels')}?${new URLSearchParams({ open: page })}` },
  event_address: { needs: 'event_addresses.get', feature: 'event_addresses', at: (area, page) => pathTo(area, { open: { kind: 'address', address: page, event: '' } }) },
  report: { needs: 'usage.planned', feature: 'usage', at: (area) => areaPath(area, 'cost') },
  memory: { needs: 'memory.service', feature: 'memory', at: (area) => areaPath(area, 'memory', 'where') },
  outside_place: { needs: 'outside_places.get', feature: ['sealed_box', 'computers'], at: (area) => areaPath(area, 'sealed-box') },
}
/** Null: it has no page, or none that this person may open. */
export function pageOf(area: Pick<AreaOfMe, 'id' | 'roles' | 'features'>, { of, page }: Pick<Use, 'of' | 'page'>): string | null {
  const known = PAGES[of]
  return known && page !== null && isHere(known, area) && maySee(known, area.roles) ? known.at(area.id, page) : null
}

const LOOKS: Readonly<Record<Look['state'], { tone: PillTone; words: TextKey }>> = {
  works: { tone: 'good', words: 'secrets.look.works' },
  refused: { tone: 'bad', words: 'secrets.look.refused' },
  no_answer: { tone: 'bad', words: 'secrets.look.noAnswer' },
  cannot_try: { tone: 'none', words: 'secrets.look.cannotTry' },
}
/** A page that was opened before the Runtime was replaced can meet a state that it does not know: its own word stands there. */
export const lookWords = (t: Texts['t'], state: Look['state']): { tone: PillTone; text: string } =>
  (Object.hasOwn(LOOKS, state) ? { tone: LOOKS[state].tone, text: t(LOOKS[state].words) } : { tone: 'none', text: plainWord(state) })

/** The places that have not taken the new value yet: the one before stays for them. */
export function missingOf({ uses, next }: Pick<SecretToSee, 'uses' | 'next'>): Use[] {
  const states = new Map(next?.tested?.places.map(({ id, state }) => [id, state]))
  return uses.filter(({ id }) => states.get(id) !== 'works' && states.get(id) !== 'cannot_try')
}

export function whoWords(t: Texts['t'], { kind, name }: Who): string {
  if (kind === 'person') return visible(name ?? t('shell.somebody'))
  if (kind === 'system') return t('secrets.who.system')
  return name === null ? t('secrets.who.program') : t('secrets.who.key', { name: visible(name) })
}

/** How long the one before goes on: `24 hours`, `7 days`. */
export const keepWords = (t: Texts['t'], hours: number): string => (hours === 0 ? t('secrets.keep.not') : hours < 48 ? t('secrets.keep.hours', { count: hours }) : t('secrets.keep.days', { count: Math.round(hours / 24) }))

/** Within so many days somebody has to do something, and from the second number on at once. */
const [SOON, AT_ONCE] = [30, 1]
/** `in 6 days`, or null when there is time. */
export function untilWords({ language, t }: Texts, days: number | null): { words: string; tone: PillTone } | null {
  if (days === null || days > SOON) return null
  if (days < 0) return { words: t('secrets.until.over', { count: -days }), tone: 'bad' }
  return { words: new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(days, 'day'), tone: days <= AT_ONCE ? 'bad' : 'info' }
}

const DAY = 86_400_000
export function usedWords({ language, t }: Texts, usedAt: string | null, now: number, timeZone: string): string {
  if (usedAt === null) return t('secrets.used.never')
  const [at, ago] = [Date.parse(usedAt), now - Date.parse(usedAt)]
  return ago < 90_000 ? t('secrets.used.now') : ago < DAY ? agoIn(language, ago) : dateIn(language, at, timeZone)
}

/** `connections.shop` in the history of a secret: what it was made out of. The place may be gone by now, so its page is not asked. */
export function fromWords(t: Texts['t'], from: string): string {
  const [setting = '', part = null] = from.split('#')
  const at = setting.indexOf('.')
  const of = ({ connections: 'connection', modelConnections: 'model', channels: 'channel', eventAddresses: 'event_address', memoryServices: 'memory', pageServices: 'page_service', outsidePlaces: 'outside_place' } as const)[setting.slice(0, at)]
  const titled = of === 'page_service' ? pageServiceTitle : of === 'outside_place' ? placeTitle : (name: string) => name
  return of ? useWords(t, { of, title: titled(setting.slice(at + 1)), part: part === 'key' ? null : part }) : visible(from)
}
