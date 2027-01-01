/**
 * How each answer over several sources was made (#2471): what was asked where, how many rows came and how long it took, whose rows they are, what found no partner, and the version of each
 * entry of the map. It says how many rows there were and holds none of them. The statements are there for who may read the values of the run.
 */
import { SourcesAsked } from '@nexgile/ui/figures'
import { type ReactNode, useId, useMemo, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { sizeOf } from '../../ui/size.ts'
import { acrossOf, type AnswerAcross, type PartOfAnswer, stagesOf, type TryOfAnswer } from '../across.ts'
import { tagOf } from '../lengths.ts'
import { sourcesWords } from '../sources-words.ts'
import type { Times } from '../times.ts'
import { nameIn, type RunEventView } from '../types.ts'
import { runLinePath } from '../ways.ts'
import { whyNoAnswer } from '../why-no-answer.ts'
import { placeOf, type Words } from '../words.ts'
import { AcrossPicture } from './AcrossPicture.tsx'

/** An agent can ask all day long. */
const FIRST = 3
const LINK = 'inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11'
const KINDS: Readonly<Record<string, TextKey>> = { thing: 'runs.across.kind.thing', object: 'runs.across.kind.object', link: 'runs.across.kind.link', number: 'runs.across.kind.number', match: 'runs.across.kind.match' }

export interface AcrossSourcesProps {
  area: string
  run: string
  events: readonly RunEventView[]
  isGoing: boolean
  words: Words
  times: Times
  /** All of them, and every entry of the map, for paper. */
  isPrint: boolean
}

export function AcrossSources({ events, isGoing, isPrint, ...rest }: AcrossSourcesProps) {
  const { t } = useTexts()
  const id = useId()
  const [isWhole, setWhole] = useState(false)
  const all = useMemo(() => acrossOf(events, isGoing), [events, isGoing])
  if (all.length === 0) return null
  if (all.length === 1) return <div className="mb-6"><OneAnswer {...rest} isPrint={isPrint} answer={all[0]!} title={t('runs.across')} level={2} /></div>
  const shown = isWhole || isPrint ? all : all.slice(0, FIRST)
  return (
    <section aria-labelledby={id} className="mb-6 space-y-3">
      <h2 id={id} className="text-title">{t('runs.across.all', { count: all.length })}</h2>
      {shown.map((answer) => <OneAnswer key={answer.requestKey} {...rest} isPrint={isPrint} answer={answer} title={nameOf(rest.words, answer) ?? t('runs.across')} level={3} />)}
      {shown.length < all.length && <Button onClick={() => setWhole(true)}>{t('runs.across.showAll', { count: all.length })}</Button>}
    </section>
  )
}

/** As they were asked, and those last that give no row of the answer. */
const inOrder = (parts: readonly PartOfAnswer[]): PartOfAnswer[] => stagesOf(parts).flat().sort((a, b) => Number(a.onlyFor !== null) - Number(b.onlyFor !== null))

const nameOf = ({ names }: Words, { tool }: AnswerAcross): string | null => tool && visible(nameIn(names.tools, `${tool.kind}:${tool.id}`) ?? tool.id)

function OneAnswer({ area, run, words, times, isPrint, answer, title, level }: Omit<AcrossSourcesProps, 'events' | 'isGoing'> & { answer: AnswerAcross; title: string; level: 2 | 3 }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const H = level === 2 ? 'h2' : 'h3'
  const { tries } = answer
  const last = tries.at(-1)!
  const before = tries.slice(0, -1)
  const titleOf = ({ connection }: Pick<PartOfAnswer, 'connection'>): string => nameIn(words.names.connections ?? {}, connection) ?? connection
  const step = answer.step === null ? null : visible(words.names.steps[placeOf(answer.step).id]?.title ?? answer.step)
  const about = [level === 2 ? nameOf(words, answer) : null, answer.agent && visible(nameIn(words.names.agents, answer.agent) ?? answer.agent), step, times.moment(last.at)].filter((one) => one !== null)
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3`} data-across={answer.requestKey}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <H id={id} className="min-w-0 font-semibold wrap-anywhere">{title}</H>
        <MapVersion map={last.map} times={times} />
      </div>
      <p className="text-label text-secondary wrap-anywhere">
        {[...new Set(about)].join(' · ')} · <Link to={runLinePath(area, run, last.event, 'events')} className={`${LINK} print:hidden`}>{t('runs.across.inRecord')}</Link>
      </p>
      <End of={last} words={words} />
      {last.parts.length > 0 && (
        <>
          <SourcesAsked isNumbered label={t('figures.how.sources.label')} sources={inOrder(last.parts).map((part) => lineOf(part))} together={last.together} count={last.rows} words={{ ...sourcesWords(texts), ...(togetherBy() && { together: togetherBy()! }) }} />
          <AcrossPicture of={last} titleOf={titleOf} />
        </>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap gap-2">{marks()}</div>
        {last.parts.length > 0 && <p className="text-label text-secondary">{t('runs.across.notKept')}</p>}
      </div>
      <Partners of={last} words={words} />
      <NoStatements parts={last.parts} where={runLinePath(area, run, last.event, 'events')} />
      {before.length > 0 && (
        <div className="text-label">
          <p>{t('runs.across.before', { count: before.length })}</p>
          <ul className="list-disc ps-5">{before.map((one) => <li key={one.event} className="wrap-anywhere">{times.moment(one.at)}: {whyOf(words, one)}</li>)}</ul>
        </div>
      )}
      <Entries of={last} times={times} isOpen={isPrint} />
    </section>
  )

  function lineOf(part: PartOfAnswer) {
    const more = [
      ...(part.onlyFor === null ? [] : [t(part.onlyFor === 'count' ? 'runs.across.onlyCounted' : 'runs.across.onlyMatched')]),
      ...((part.times ?? 0) > 1 ? [t('runs.across.times', { count: part.times! })] : []),
      ...(part.partly.length > 0 && last.person !== null ? [t('runs.across.rowsOf', { who: words.person(last.person) })] : []),
    ]
    return { part: part.id, connection: { title: titleOf(part) }, title: part.title ?? part.tables.join(', '), sql: part.statement?.sql ?? null, values: part.statement?.values ?? null, rows: part.rows, readBytes: part.readBytes, times: part.times, keys: part.keys, ms: part.ms, more }
  }
  /** By the links and the things of the map whose keys bring the rows together, and by the matches that find those without a common key. */
  function togetherBy(): string | null {
    const by = (last.map ?? []).filter(({ entry }) => /^(?:link|thing|match)\//.test(entry)).map(({ title: name }) => words.quoted(name))
    return by.length === 0 ? null : t('runs.across.togetherBy', { names: words.list(by) })
  }
  function marks(): ReactNode {
    const all = last.partners ?? []
    return (
      <>
        {all.length > 0 && all.every(({ level: one }) => one === 'none') && <Pill tone="good">{t('runs.across.matched')}</Pill>}
        {last.person !== null && last.parts.some(({ partly }) => partly.length > 0) && <Pill tone="info">{t('runs.across.someRows')}</Pill>}
      </>
    )
  }
}

/** `3 of 41 entries`: the newest of them says how old the map was. */
function MapVersion({ map, times }: { map: TryOfAnswer['map']; times: Times }) {
  const { t } = useTexts()
  if (map === null || map.length === 0) return null
  const newest = map.flatMap(({ from }) => (from === null ? [] : [from])).sort().at(-1)
  return <Pill tone="info">{newest === undefined ? t('runs.across.map.own') : t('runs.across.map', { at: times.date(newest) })}</Pill>
}

const whyOf = (words: Words, { end, code }: TryOfAnswer): string => (code === null ? words.t(end === 'done' ? 'runs.across.done' : 'runs.across.stopped') : whyNoAnswer(words, code))

/** What found no partner, for each two things that belong together: how many of how many, and what became of them. */
function Partners({ of: { partners }, words }: { of: TryOfAnswer; words: Words }) {
  const { t, language } = useTexts()
  const number = new Intl.NumberFormat(tagOf(language))
  const percent = new Intl.NumberFormat(tagOf(language), { style: 'percent', maximumFractionDigits: 1 })
  /** Never 0 % where one is missing, nor 100 % where one is there. */
  const shareOf = (share: number, isOneThere: boolean): string =>
    share > 0 && share < 0.1 ? `< ${percent.format(0.001)}` : share > 99 && isOneThere ? `> ${percent.format(0.99)}` : percent.format(share / 100)
  const told = (partners ?? []).filter(({ level }) => level !== 'none')
  if (told.length === 0) return null
  return (
    <ul className="space-y-1 text-label" data-across-partners="">
      {told.map(({ kind, of, partner, rows, without, keys, share, level, why }, at) => {
        const names = { of: words.quoted(of.title), partner: words.quoted(partner.title) }
        const isMuch = level === 'beside' || level === 'no_number'
        return (
          <li key={at} className="wrap-anywhere" data-level={level}>
            {isMuch && <><Pill tone="bad">{t(level === 'beside' ? 'runs.across.partners.beside' : 'runs.across.partners.noNumber')}</Pill> </>}
            {why !== null || without === null || rows === null || share === null ? t(`runs.across.partners.notCounted.${why ?? 'rights'}`, names) : t(kind === 'lost' ? 'runs.across.partners.lost' : 'runs.across.partners.empty', { ...names, count: without, without: number.format(without), rows: number.format(rows), share: shareOf(share, without < rows) })}
            {keys !== null && without !== null && keys > 0 && keys < without && ` ${t('runs.across.partners.keys', { count: keys, number: number.format(keys) })}`}
          </li>
        )
      })}
    </ul>
  )
}

/** What the table does not say: there is no answer yet, or there will be none. */
function End({ of, words }: { of: TryOfAnswer; words: Words }) {
  const { t } = useTexts()
  if (of.end === 'done') return null
  return (
    <p className="text-label wrap-anywhere" data-across-end={of.end}>
      {of.end === 'going' ? t('runs.across.going') : of.end === 'stopped' ? t('runs.across.stopped') : t(of.parts.every(({ times }) => times === 0) ? 'runs.across.refused' : 'runs.across.noAnswer', { why: whyOf(words, of) })}
    </p>
  )
}

/** Why a statement is not there, for who would look for it. */
function NoStatements({ parts, where }: { parts: readonly PartOfAnswer[]; where: string }) {
  const { t, language } = useTexts()
  const hidden = parts.map(({ values }) => values).find((values) => values !== 'shown')
  if (hidden === undefined) return null
  return (
    <p className="text-label text-secondary">
      {t('runs.across.noStatements')} {hidden === 'too_large' ? <Link to={where} className={LINK}>{t('runs.across.inRecord')}</Link> : t(`runs.values.${hidden}`, { size: sizeOf(language, 0) })}
    </p>
  )
}

/** Each entry with the version that counted, so that somebody can look up months later what it said. */
function Entries({ of: { map }, times, isOpen }: { of: TryOfAnswer; times: Times; isOpen: boolean }) {
  const { t } = useTexts()
  if (map === null) return <p className="text-label text-secondary">{t('runs.across.noMap')}</p>
  if (map.length === 0) return null
  return (
    <details open={isOpen || undefined} className="text-label" data-across-entries="">
      <summary className="min-h-6 cursor-pointer pointer-coarse:min-h-11">{t('runs.across.entries', { count: map.length })}</summary>
      <ul className="mt-1 space-y-1">
        {map.map(({ entry, title, from }) => {
          const kind = KINDS[entry.slice(0, entry.indexOf('/'))]
          return (
            <li key={entry} className="wrap-anywhere" data-entry={entry}>
              <bdi className="font-medium">{visible(title)}</bdi>{kind && ` (${t(kind)})`}: <span className="text-secondary">{from === null ? t('runs.across.entry.own') : t('runs.across.entry.from', { at: times.moment(from) })}</span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
