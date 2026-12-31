/**
 * DFT-3: what each side says, as cards beside one another: the place, the sentence with the words that differ marked, who wrote it and
 * when. The one that stands alone is orange, and says so in words too. Pressing a card opens its place beside the page.
 */
import { useTranslation } from 'react-i18next'
import { CodeXml, FileText, Network, type LucideIcon } from 'lucide-react'
import type { Difference, DifferencePlace, DifferencePlaceKind } from '@nexgile/platform-client'
import type { WordRange } from '@nexgile/spec-model/difference-words'
import { formatDate } from '../../format'
import { useShellPath } from '../../shell/router'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { SPECS_LINK } from '../components/specs-styles'
import { knowledgeFileHref } from '../paths'
import { isAfterMerge, placeWords, shownOf, sidesOf, type SideView } from './model'

export const DIFFERENCE_PLACE = 'difference-place'
/** The place of a side in the side sheet: `?sheet=difference-place:12/3`. */
export const placeSheet = (number: number, position: number): SheetRef => ({ kind: DIFFERENCE_PLACE, id: `${number}/${position}` })

export const SIDE_ICONS: Readonly<Record<DifferencePlaceKind, LucideIcon>> = { requirement: FileText, design: Network, code: CodeXml }
export const SIDE_TITLES: Readonly<Record<DifferencePlaceKind, string>> = { requirement: 'specs.differences.sides.requirement', design: 'specs.differences.sides.design', code: 'specs.differences.sides.code' }

const TONES = { good: 'bg-accent-tint text-accent', wait: 'bg-info/15 text-info', neutral: 'bg-foreground/[0.06] text-secondary' } as const

/** The text with the words that differ. The line under them is there for who does not see the colour. */
export function MarkedWords({ says, marks }: { says: string; marks: readonly WordRange[] }) {
  const parts: Array<{ text: string; isMarked: boolean }> = []
  let at = 0
  for (const { from, to } of marks) {
    if (from > at) parts.push({ text: says.slice(at, from), isMarked: false })
    parts.push({ text: says.slice(from, to), isMarked: true })
    at = to
  }
  if (at < says.length) parts.push({ text: says.slice(at), isMarked: false })
  return (
    <>
      {parts.map((part, i) =>
        part.isMarked ? <mark key={i} className="rounded-sm bg-info/20 px-0.5 text-inherit underline decoration-info decoration-2 underline-offset-4" data-difference-word="">{part.text}</mark> : <span key={i}>{part.text}</span>,
      )}
    </>
  )
}

/** `isInside`: the cards stand in a sheet themselves, so a place is one step further. */
export function SideCards({ difference: d, isInside = false }: { difference: Difference; isInside?: boolean }) {
  const { t } = useTranslation()
  const sides = sidesOf(d)
  return (
    <section aria-label={t('specs.differences.sides.label')} className="@container min-w-0">
      <ul className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 ${sides.length === 2 ? '@xl:grid-cols-[repeat(2,minmax(0,1fr))]' : '@3xl:grid-cols-[repeat(3,minmax(0,1fr))]'}`} data-difference-sides={sides.length}>
        {sides.map((side, i) => (
          <SideCard key={side.place.position ?? `none-${i}`} side={side} d={d} isInside={isInside} />
        ))}
      </ul>
    </section>
  )
}

function SideCard({ side, d, isInside }: { side: SideView; d: Difference; isInside: boolean }) {
  const { t } = useTranslation()
  const { place, marks, isAlone, chips } = side
  const Icon = SIDE_ICONS[place.kind]
  const opens = place.readable && !(place.gone && !place.says) && place.position !== null
  const at = whereOf(place, t)
  return (
    <li
      className={`relative flex min-w-0 flex-col gap-2 rounded-xl border p-4 shadow-lift-1 has-[a[data-difference-open]:focus-visible]:ring-2 has-[a[data-difference-open]:focus-visible]:ring-accent ${isAlone ? 'border-info/60 bg-info-tint' : 'border-border bg-raised'} ${opens ? 'hover:border-foreground/30' : ''}`}
      data-difference-side={place.kind}
      data-difference-alone={isAlone ? '' : undefined}
    >
      <div className="flex min-h-6 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-2 text-label font-semibold">
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {t(SIDE_TITLES[place.kind])}
        </h3>
        {chips.map((chip) => (
          <span key={chip.key} className={`inline-flex min-w-0 items-center rounded-md border border-transparent px-2 py-0.5 text-label-sm font-medium wrap-anywhere ${TONES[chip.tone]}`} data-difference-chip={chip.tone}>
            {t(chip.key, chip.values)}
          </span>
        ))}
      </div>
      {at && (
        <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70" data-difference-at="">
          {opens ? (
            // the whole card is the link: its words are the place, and what it does is said to who does not see the card
            <SheetLink sheet={placeSheet(d.number, place.position!)} isInside={isInside} className="no-underline outline-none after:absolute after:inset-0 after:rounded-xl hover:underline" data-difference-open={place.position!}>
              <span className="sr-only">{t('specs.differences.sides.open')} </span>
              {at}
            </SheetLink>
          ) : (
            at
          )}
        </p>
      )}
      <Said place={place} marks={marks} />
      {place.named && <Named named={place.named} />}
      <By place={place} d={d} />
    </li>
  )
}

function whereOf(place: DifferencePlace, t: (key: string, values?: Record<string, unknown>) => string): string | null {
  if (place.code) {
    const { path, lineFrom: from, lineTo: to } = place.code
    return t(to > from ? 'specs.differences.sides.lines' : 'specs.differences.sides.line', { path, from, to })
  }
  return placeWords(place) || null
}

function Said({ place, marks }: { place: DifferencePlace; marks: readonly WordRange[] }) {
  const { t } = useTranslation()
  const said = (key: string) => <p className="text-label text-foreground/80" data-difference-says="nothing">{t(key)}</p>
  if (!place.readable) return said(place.kind === 'code' ? 'specs.differences.sides.hiddenCode' : 'specs.differences.sides.hidden')
  if (place.says === null) return said(place.gone ? 'specs.differences.sides.gone' : `specs.differences.sides.silent.${place.kind}`)
  const shown = shownOf(place, marks)
  const words = (
    <>
      {shown.isCutBefore && '… '}
      <MarkedWords says={shown.says} marks={shown.marks} />
      {shown.isCutAfter && ' …'}
    </>
  )
  const isCode = place.kind === 'code'
  return (
    <>
      <p
        dir={isCode ? 'ltr' : 'auto'}
        className={`min-w-0 wrap-anywhere ${isCode ? 'font-mono text-label whitespace-pre-wrap' : 'text-copy-lg whitespace-pre-line'} ${place.gone ? 'text-foreground/70' : ''}`}
        data-difference-says={isCode ? 'code' : 'text'}
      >
        {words}
      </p>
      {place.gone && said('specs.differences.sides.gone')}
      {!place.gone && place.code?.unread && <p className="text-label-sm text-foreground/80" data-difference-unread={place.code.unread.why}>{t('specs.differences.sides.unread')}</p>}
    </>
  )
}

/** The words that the passage comes from, such as the meeting that decided it: the code may not know of them yet. */
function Named({ named: { name, quote, at, fileId } }: { named: NonNullable<DifferencePlace['named']> }) {
  const { t } = useTranslation()
  const href = knowledgeFileHref(useShellPath(), fileId ?? '')
  return (
    <figure className="flex min-w-0 flex-col gap-1 text-label-sm" data-difference-named="">
      <p>{t('specs.differences.sides.comesFrom')}</p>
      <blockquote dir="auto" className="line-clamp-4 min-w-0 border-s-2 border-border ps-2 whitespace-pre-line wrap-anywhere">{quote}</blockquote>
      <figcaption className="min-w-0 wrap-anywhere text-foreground/70">
        {name && <>{fileId && href ? <ShellLink href={href} className={`relative z-[1] ${SPECS_LINK}`}><span dir="auto">{name}</span></ShellLink> : <span dir="auto">{name}</span>}, </>}
        {t('specs.rules.why.namedOn', { date: formatDate(at) })}
      </figcaption>
    </figure>
  )
}

/** "Written by Adam Admin, 9 Dec 2026", the pull request that the code came with, or the commit that changed it with its author's own words. */
function By({ place, d }: { place: DifferencePlace; d: Difference }) {
  const { t } = useTranslation()
  const pr = d.pullRequest
  if (!place.readable) return null
  const date = place.since && formatDate(place.since)
  const line = 'mt-auto pt-1 text-label-sm wrap-anywhere text-foreground/70'
  // a commit after the merge gave the lines other words: then the pull request no longer says whose they are
  const change = place.code?.change
  // the same when a commit ended the difference: it is named below, and a merge that was taken back did not bring the lines of now
  const isEndedByCommit = d.ended?.why === 'agree' && !!d.ended.commit
  if (place.kind === 'code' && pr && !isEndedByCommit && !(change && isAfterMerge(place, pr))) {
    const words = t('specs.differences.sides.pullRequest', { number: pr.number })
    const name = place.by?.name ?? pr.author
    return (
      <p className={line} data-difference-by="">
        {pr.url ? <a href={pr.url} target="_blank" rel="noopener noreferrer nofollow" className={`relative z-[1] ${SPECS_LINK}`}>{words}<span className="sr-only"> {t('specs.sources.newTab')}</span></a> : words}
        {name && ` ${t('specs.differences.sides.byName', { name })}`}
        {pr.title && t('specs.differences.sides.prTitle', { title: pr.title })}
      </p>
    )
  }
  const name = place.by?.name
  if (change) {
    const words = change.words ? t('specs.differences.sides.commitWords', { words: change.words }) : t('specs.differences.sides.commit', { commit: change.commit.slice(0, 7) })
    return (
      <p className={line} data-difference-by="" data-difference-change={change.commit}>
        {name && date ? t('specs.differences.sides.changedByOn', { name, date }) : name ? t('specs.differences.sides.changedBy', { name }) : date ? t('specs.differences.sides.changedOn', { date }) : t('specs.differences.sides.changed')}{' '}
        {change.url ? <a href={change.url} target="_blank" rel="noopener noreferrer nofollow" className={`relative z-[1] ${SPECS_LINK}`}><span dir="auto">{words}</span><span className="sr-only"> {t('specs.sources.newTab')}</span></a> : <span dir="auto">{words}</span>}
      </p>
    )
  }
  if (!name && !date) return null
  return (
    <p className={line} data-difference-by="">
      {name && date ? t('specs.differences.sides.writtenByOn', { name, date }) : name ? t('specs.differences.sides.writtenBy', { name }) : t('specs.differences.sides.since', { date })}
    </p>
  )
}
