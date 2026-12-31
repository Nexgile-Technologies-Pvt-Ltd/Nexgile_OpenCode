/** How a source of a document system hears of what is new there, in words, and what came in from it (KNW-7, #2161). Pure. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { lengthIn } from '../runs/lengths.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { visible } from '../ui/outside.ts'
import { agoIn, clockIn, dayOf, momentIn } from '../ui/time.ts'
import { LOOK_MINUTES, senderOf } from './notices.ts'
import { systemCalled } from './systems.ts'
import { CHANGED, PROBLEM_WHYS, type SystemSource } from './sources.ts'

type T = Pick<Texts, 't' | 'language'>
export type News = NonNullable<SystemSource['news']>
export type CameIn = Answer<'knowledge_bases.source_news'>['news'][number]

/** Why no notices arrive. `off`, `paused` and `no_notices` are no trouble, and have words of their own. */
export const NEWS_WHYS = {
  no_address: 'bases.sources.news.why.noAddress', not_reached: 'bases.sources.news.why.notReached', rights_missing: 'bases.sources.news.why.rightsMissing', taken: 'bases.sources.news.why.taken', refused: 'bases.sources.news.why.refused',
  connection: 'bases.sources.news.why.connection', no_answer: 'bases.sources.news.why.noAnswer', ended: 'bases.sources.news.why.ended', lost: 'bases.sources.news.why.lost',
} as const satisfies Record<string, TextKey>
/** What a system says itself, where more than its word helps. */
const SAYINGS: Readonly<Record<string, TextKey>> = { 'push.webhookUrlUnauthorized': 'bases.sources.news.why.notYours' }

export function whyNoNews({ t }: Pick<Texts, 't'>, kind: string, { why, aboutWhy, message }: Pick<News, 'why' | 'aboutWhy' | 'message'>): string | null {
  if (why === null || !Object.hasOwn(NEWS_WHYS, why)) return ['off', 'paused', 'no_notices', null].includes(why) || message === null ? null : visible(message)
  const said = t(NEWS_WHYS[why as keyof typeof NEWS_WHYS], { system: senderOf(kind) })
  if (aboutWhy === null) return said
  const known = Object.hasOwn(PROBLEM_WHYS, aboutWhy) ? PROBLEM_WHYS[aboutWhy as keyof typeof PROBLEM_WHYS] : Object.hasOwn(SAYINGS, aboutWhy) ? SAYINGS[aboutWhy] : undefined
  return `${said} ${known ? t(known) : t('bases.sources.news.says', { word: visible(aboutWhy) })}`
}

/** Two words for how it stands. */
export function newsPill({ t }: Pick<Texts, 't'>, { state, why }: Pick<News, 'state' | 'why'>): { tone: PillTone; text: string } {
  if (state === 'arrive') return { tone: 'good', text: t('bases.sources.news.arrive') }
  if (state === 'asked') return { tone: 'none', text: t('bases.sources.news.asked') }
  if (state === 'off') return { tone: 'none', text: t(why === 'paused' ? 'bases.sources.news.paused' : 'bases.sources.news.off') }
  // nothing is lost without them, only slower: somebody can do something about it, and nobody has to
  return why === 'no_notices' ? { tone: 'none', text: t('bases.sources.news.every', { minutes: LOOK_MINUTES }) } : { tone: 'info', text: t('bases.sources.news.none') }
}

/** `09:14` of today, and `28 Dec, 09:14` of another day, by the clock of the area. */
export const whenIn = (language: Texts['language'], at: string, now: number, timeZone: string): string =>
  dayOf(Date.parse(at), timeZone) === dayOf(now, timeZone) ? clockIn(language, Date.parse(at), timeZone) : momentIn(language, Date.parse(at), timeZone)

const changesIn = (pages: CameIn['pages']): number => CHANGED.reduce((sum, group) => sum + (pages?.[group] ?? 0), 0)
/** `Last look 2 minutes ago, 1 page.` Null: nobody has looked yet. */
export function lastLook(texts: T, { kind, news, last }: Pick<SystemSource, 'kind' | 'news' | 'last'>, now: number): string | null {
  const { t, language } = texts
  if (!news?.lookedAt) return null
  const ago = agoIn(language, now - Date.parse(news.lookedAt))
  // the reading that this look has begun
  const count = last?.because === 'look' && Date.parse(last.begunAt) >= Date.parse(news.lookedAt) ? changesIn(last.pages) : 0
  return count === 0 ? t('bases.sources.news.look.nothing', { ago }) : t(systemCalled(kind).isOfPages ? 'bases.sources.news.look.pages' : 'bases.sources.news.look.files', { ago, count })
}

/** What one reading brought: `“Returns 2027” was changed`, `“Price list” and 3 others`, `12 notices, one reading`. The parts stand below each other. */
export function whatCameIn({ t }: Pick<Texts, 't'>, { title, what, pages, heard, rights, groups }: Pick<CameIn, 'title' | 'what' | 'pages' | 'heard' | 'rights' | 'groups'>): string[] {
  const count = changesIn(pages)
  const way = what === 'remove' ? 'gone' : pages?.new === 1 ? 'new' : 'changed'
  const name = title === null ? null : visible(title)
  return [
    count > 1 ? (name === null ? t('bases.sources.news.what.several', { count }) : t('bases.sources.news.what.more', { title: name, count: count - 1 }))
      : count === 1 || what !== null ? (name === null ? t(`bases.sources.news.what.one.${way}`) : t(`bases.sources.news.what.${way}`, { title: name }))
        : null,
    rights > 0 ? t('bases.sources.news.what.rights', { count: rights }) : null,
    groups > 0 ? t('bases.sources.news.what.groups', { count: groups }) : null,
    heard > 1 ? t('bases.sources.news.what.joined', { count: heard }) : null,
  ].filter((one) => one !== null)
}
/** `1 min 50 s`. Null: nobody knows when it was changed there. */
export const untilFound = (language: Texts['language'], { foundAfterMs }: Pick<CameIn, 'foundAfterMs'>): string | null => (foundAfterMs === null ? null : lengthIn(language, Math.max(1, Math.round(foundAfterMs / 1000)) * 1000))
