/**
 * OLD-4: what the code does and what the old handbook says, beside each other: with the lines of code, and with the chapter, the page and
 * the year of the handbook, the kind of the difference and what the handbook says nothing about.
 */
import { useTranslation } from 'react-i18next'
import type { OldSpecDifference, OldSpecDifferenceKind, OldSpecHandbookSide, OldSpecTodaySide } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { CodeTodayNote } from '../components/CodeTodayNote'
import { ShellLink } from '../components/parts'
import { knowledgeFilePath } from '../paths'
import { codeHost } from '../sources/model'
import { KIND_CHIP_KEYS, placeOf, quoteWords } from './differences-model'
import { DocumentName, LINK, type Place } from './parts'

const CARD = 'flex min-w-0 flex-col gap-1.5 rounded-lg border p-3 text-label-sm'
const TITLE = 'font-medium'
const WORDS = 'min-w-0 wrap-anywhere'

/** The kind of a difference beside a text; `same`: there is none. */
export function KindChip({ kind }: { kind: OldSpecDifferenceKind | 'same' }) {
  const { t } = useTranslation()
  return <span className={`w-fit max-w-full rounded px-1.5 py-0.5 text-label-sm font-medium wrap-anywhere ${kind === 'same' ? 'bg-accent-tint text-foreground' : 'bg-info-tint text-info'}`} data-old-difference-kind={kind}>{t(KIND_CHIP_KEYS[kind])}</span>
}

function CodeLines({ places }: { places: OldSpecTodaySide['places'] }) {
  const { t } = useTranslation()
  if (places.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-0.5" aria-label={t('specs.oldSpecs.difference.lines')} data-old-difference-lines={places.length}>
      {places.map((c) => {
        const place = `${c.path}, ${c.to > c.from ? t('specs.sources.code.lines', { from: c.from, to: c.to }) : t('specs.sources.code.line', { line: c.from })}`
        const host = c.url === null ? null : codeHost(c.url)
        return (
          <li key={`${c.repository}:${c.path}:${c.from}:${c.to}`} className="min-w-0 break-all">
            {c.url === null || !/^https?:\/\//.test(c.url) ? <bdi className="font-mono">{place}</bdi> : (
              <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className={`${LINK} font-mono`}>
                <bdi>{place}</bdi>
                <span className="sr-only"> {host === null ? t('specs.sources.code.openHere') : t('specs.sources.code.openOn', { host })} {t('specs.sources.newTab')}</span>
              </a>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const TODAY_KEYS = { rule: 'specs.oldSpecs.difference.inCode', code: 'specs.oldSpecs.difference.inCode', none: 'specs.oldSpecs.difference.inCode', passage: 'specs.oldSpecs.difference.inDocument' } as const satisfies Record<OldSpecTodaySide['side'], string>

/** What a person does about a rule that has other words by now, and that the comparison does not come to again as it is. */
const STUCK_KEYS = { no_code: 'specs.oldSpecs.difference.changedNoCode', gone: 'specs.oldSpecs.difference.changedGone' } as const satisfies Record<NonNullable<OldSpecTodaySide['stuck']>, string>

export function CodeSide({ today, at }: { today: OldSpecTodaySide; at: Place }) {
  const { t } = useTranslation()
  return (
    <div className={`${CARD} border-border bg-sunken`} data-old-difference-today={today.side}>
      {/* a rule that the code does not do today is not "in the code" */}
      <p className={TITLE}>{t(today.codeToday ? 'specs.oldSpecs.difference.inDocument' : TODAY_KEYS[today.side])}</p>
      {today.text !== null && <blockquote className={`${WORDS} whitespace-pre-wrap`} dir="auto" data-old-difference-says="">{today.text}</blockquote>}
      {today.side === 'none' && <p className={WORDS}>{t('specs.oldSpecs.difference.nowhere')}</p>}
      {today.side === 'code' && today.text === null && <p className={WORDS}>{t('specs.oldSpecs.difference.codeOnly')}</p>}
      {today.codeToday && <CodeTodayNote today={today.codeToday} at={at} />}
      <CodeLines places={today.places} />
      {(today.side === 'rule' || today.side === 'passage') && (
        <p className={`${WORDS} text-foreground/70`}>
          {today.document ? <DocumentName document={today.document} at={at} /> : t('specs.oldSpecs.finding.documentGone')}
          {today.heading && <> <span aria-hidden="true">·</span> <span dir="auto">{today.heading}</span></>}
        </p>
      )}
      {today.changed && <p className={`${WORDS} font-medium`} data-old-difference-changed="">{t(today.stuck ? STUCK_KEYS[today.stuck] : 'specs.oldSpecs.difference.changed')}</p>}
    </div>
  )
}

/** Files of one statement that are named at once; the others open on request. */
const FILES_AT_ONCE = 2

function HandbookFiles({ files, at }: { files: OldSpecHandbookSide['files']; at: Place }) {
  const { t, i18n } = useTranslation()
  const line = (f: OldSpecHandbookSide['files'][number], i: number) => {
    const place = placeOf(f, t)
    return (
      // two parts of one file can say the same
      <li key={`${f.id} ${i}`} className={WORDS} data-old-difference-file={f.id}>
        {place !== '' && <span className="block" dir="auto" data-old-difference-place="">{place}</span>}
        <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, f.id)} className={LINK}><bdi>{f.name}</bdi></ShellLink>
      </li>
    )
  }
  const rest = files.slice(FILES_AT_ONCE)
  return (
    <>
      <ul role="list" className="flex min-w-0 flex-col gap-1 text-foreground/70" aria-label={t('specs.oldSpecs.finding.files')}>{files.slice(0, FILES_AT_ONCE).map(line)}</ul>
      {rest.length > 0 && (
        <details className="min-w-0 text-foreground/70">
          <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.oldSpecs.finding.moreFiles', { count: rest.length, number: formatNumber(rest.length, { locale: i18n.language || 'en' }) })}</summary>
          <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1">{rest.map((f, i) => line(f, i + FILES_AT_ONCE))}</ul>
        </details>
      )}
    </>
  )
}

export function HandbookSide({ handbook, kind, at }: { /** Null: no old file speaks of it. */ handbook: OldSpecHandbookSide | null; kind: OldSpecDifferenceKind | 'same'; at: Place }) {
  const { t } = useTranslation()
  return (
    <div className={`${CARD} ${kind === 'same' ? 'border-border bg-accent-tint' : 'border-info/40 bg-info-tint'}`} data-old-difference-handbook={handbook === null ? 'none' : handbook.hidden ? 'hidden' : 'said'}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className={TITLE}>{t('specs.oldSpecs.difference.inHandbook')}</p>
        <KindChip kind={kind} />
      </div>
      {handbook === null && <p className={WORDS}>{t('specs.oldSpecs.difference.silentAll')}</p>}
      {handbook?.hidden && <p className={WORDS}>{t('specs.oldSpecs.difference.hidden')}</p>}
      {handbook !== null && !handbook.hidden && (
        <>
          <blockquote className={`${WORDS} whitespace-pre-wrap`} dir="auto" data-old-difference-quote="">{quoteWords(handbook.quote ?? '')}</blockquote>
          <HandbookFiles files={handbook.files} at={at} />
          {handbook.silent !== null && <p className={`${WORDS} text-foreground/70`} data-old-difference-silent="">{t('specs.oldSpecs.difference.silent', { what: handbook.silent })}</p>}
        </>
      )}
    </div>
  )
}

/** Both sides beside each other, on a narrow page under each other. */
export function TwoSides({ difference: d, at }: { difference: Pick<OldSpecDifference, 'today' | 'handbook' | 'kind'>; at: Place }) {
  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 gap-3 @xl:grid-cols-2">
        <CodeSide today={d.today} at={at} />
        <HandbookSide handbook={d.handbook} kind={d.kind} at={at} />
      </div>
    </div>
  )
}
