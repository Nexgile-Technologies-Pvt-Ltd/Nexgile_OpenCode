/** What Studio says about the sentences of an answer and their sources (SAF-5, docs/agents/sources-of-answers.md), without React. */
import type { TFunction } from 'i18next'
import { isEnough, percentOf, type SentenceLine } from '@nexgile/agent-spec/claims'
import type { TrySentences } from '@nexgile/agent-spec/studio-link'
import type { StudioTriedSentences } from '@nexgile/platform-client'
import { formatPercent } from '../../format'

/** A part of the text in its order. `nothing`: it claims nothing, or stands between two sentences. */
export interface ShownPiece {
  text: string
  is: SentenceLine['is']
  /** What of it no source says. */
  missing: readonly string[]
  /** What the sources say instead. */
  says: string
  /** The passages that say it, or that say something else about it. `quote`: null when it is somebody's conversation, which only they read. */
  by: ReadonlyArray<{ name: string; quote: string | null }>
}

/** What a page says below the sentences. */
export function shareLine(t: TFunction, { claims, held, percent, least }: Pick<StudioTriedSentences, 'claims' | 'held' | 'percent' | 'least'>, end: string): string {
  if (claims === 0) return t('studio.sentences.end.nothing')
  return t(`studio.sentences.end.${isEnough({ claims, held }, least) ? 'enough' : end}`, { percent: formatPercent(percent), least: formatPercent(Number(least) * 100) })
}

const placed = (t: TFunction, title: string, place: string): string => (title === '' || place === '' ? title || place : t('studio.sentences.place', { title, place }))

// ── a text that somebody tries ───────────────────────────────────────────────

export const piecesOfTried = (t: TFunction, { pieces, passages }: StudioTriedSentences): ShownPiece[] =>
  pieces.map(({ by, ...piece }) => ({
    ...piece,
    by: by.flatMap((at) => {
      const passage = passages[at]
      return passage ? [{ name: placed(t, passage.title, passage.place) || t('studio.sentences.read'), quote: passage.quote }] : []
    }),
  }))

export type SentencesEnd = 'nothing' | 'enough' | 'under' | 'open'
/** `open`: it hangs on sentences that nobody has compared. With the numbers and the days alone it can be sure already that too few have a source. */
export function endOfTried({ claims, held, unknown, least }: Pick<StudioTriedSentences, 'claims' | 'held' | 'unknown' | 'least'>): SentencesEnd {
  if (claims === 0) return 'nothing'
  if (isEnough({ claims, held }, least)) return 'enough'
  return isEnough({ claims, held: held + unknown }, least) ? 'open' : 'under'
}

const WITHOUT: ReadonlySet<string> = new Set(['not_here', 'no_part', 'no_model', 'refused_by_rules', 'checks_away', 'too_slow'])
/** Why the meaning of some sentences was not compared. */
export const withoutLine = (t: TFunction, why: string): string => t(`studio.sentences.without.${WITHOUT.has(why) ? why : 'other'}`)

/** What follows with these rules, and why some sentences were not compared. */
export function triedLines(t: TFunction, tried: StudioTriedSentences): string[] {
  const { claims, held, unknown, below, without } = tried
  const end = endOfTried(tried)
  const most = held + unknown
  return [
    // too few have a source, whatever a model says about the others
    ...(end === 'open' ? [] : [end === 'under' && unknown > 0 ? shareLine(t, { ...tried, held: most, percent: percentOf({ claims, held: most }, tried.least) }, `most.${below}`) : shareLine(t, tried, below)]),
    ...(without !== null && unknown > 0 ? [withoutLine(t, without)] : []),
  ]
}

// ── a step of a try ──────────────────────────────────────────────────────────

const OWN: Readonly<Record<string, string>> = { input: 'input', person: 'person', earlier: 'earlier', memory: 'memory' }
/** The Runtime names these in English, because they have no name of their own. In a conversation the title is empty. */
const INSTRUCTIONS = 'The instructions of the agent'

/** "Refund rules, page 3" */
export function sourceName(t: TFunction, { kind, title, place }: { kind: string; title: string; place: string }): string {
  const own = OWN[kind] ?? (kind === 'package' && (title === INSTRUCTIONS || title === '') ? 'package' : null)
  const name = own === null ? title : t(`studio.sentences.source.${own}`)
  const [, what, number] = /^(Page|Line) (\d+)$/.exec(place) ?? []
  const where = what === undefined ? place : t(what === 'Page' ? 'studio.sentences.page' : 'studio.sentences.line', { number })
  return placed(t, name, where)
}

const BECAME: Readonly<Record<string, string>> = { enough: 'enough', said: 'say_so', again: 'again', asks: 'person', let_go: 'letGo', taken_out: 'takenOut', stopped: 'stopped' }
export const becameLines = (t: TFunction, view: Pick<TrySentences, 'claims' | 'held' | 'percent' | 'least' | 'became' | 'without'>): string[] => [
  view.became === 'taken_out' && view.claims > 0 ? t('studio.sentences.end.takenOut', { percent: formatPercent(view.percent) }) : shareLine(t, view, BECAME[view.became] ?? 'other'),
  ...(view.without !== null && view.held < view.claims ? [withoutLine(t, view.without)] : []),
]

/** Each text of the answer with its sentences, in their order. */
export function groupsOfTry(t: TFunction, { lines }: Pick<TrySentences, 'lines'>): Array<{ field: string; pieces: ShownPiece[] }> {
  return [...Map.groupBy(lines, ({ field }) => field)].map(([field, own]) => ({
    field,
    pieces: own.flatMap(({ text, is, missing, says, by }, at): ShownPiece[] => [
      ...(at === 0 ? [] : [{ text: ' ', is: 'nothing' as const, missing: [], says: '', by: [] }]),
      // the Runtime sends no words of a conversation that is somebody's own
      { text, is, missing, says, by: by.map((one) => ({ name: sourceName(t, one), quote: one.quote || null })) },
    ]),
  }))
}
