/** Small pieces that the pages of the review share (ONT-6). */
import { useId, type ReactNode } from 'react'
import { Blocks, Box, Calculator, CircleHelp, Eye, Gavel, GitCompareArrows, Link2, MessageCircleQuestionMark, Split, TriangleAlert, UserRoundCheck, UsersRound, WholeWord, Zap, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { partOfId } from '@nexgile/agent-spec/tables'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import type { ChangeLine } from './entry-changes'
import { kindWord } from './entry-words'
import type { MapItem, MapKind } from './map-entry'
import { useMapText } from './map-text'
import { mapProblem } from './map-words'

export const KIND_ICON: Readonly<Record<MapKind, LucideIcon>> = { action: Zap, rule: Gavel, variant: Split, link: Link2, read: Eye, object: Box, number: Calculator, example: MessageCircleQuestionMark, thing: Blocks, word: WholeWord, match: GitCompareArrows }

export const LABEL = 'text-label-sm font-medium text-secondary'
export const FIELD = 'min-w-0 rounded-lg border border-border bg-background px-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive'
export const LINK = 'font-medium text-accent hover:text-foreground'
/** A link that stands by itself, and not in the middle of a sentence: on a phone it is as high as a thumb. */
export const LINK_ALONE = `${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`

/** The kind, the risk when there is one to look at, and the state when the list holds more than one. */
export function Marks({ item, withState = true, isWithOthers = false }: { item: MapItem; withState?: boolean; /** Whoever looks has approved it, and somebody else has to do so too. */ isWithOthers?: boolean }) {
  const t = useMapText()
  const Icon = KIND_ICON[item.kind]
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">
      <span className="inline-flex items-center gap-1 font-medium"><Icon aria-hidden="true" className="size-4 shrink-0" />{item.kind === 'variant' ? t('studio.map.variantOf', { rule: written(partOfId(item.id)?.rule ?? item.id) }) : kindWord(t, item.kind)}</span>
      {item.risk === 'high' && <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t('studio.map.risk.high')}</span>}
      {item.alone === 'guess' && <span className="inline-flex items-center gap-1"><CircleHelp aria-hidden="true" className="size-4 shrink-0" />{t('studio.map.alone.guess')}</span>}
      {item.alone === 'access' && <span className="inline-flex items-center gap-1" data-alone="access"><UsersRound aria-hidden="true" className="size-4 shrink-0" />{t('studio.map.alone.access')}</span>}
      {withState && <span className="rounded-full border border-border bg-sunken px-2 py-0.5 font-medium" data-map-state={item.state}>{t(`studio.map.state.${item.state}`)}</span>}
      {isWithOthers && <span className="inline-flex items-center gap-1" data-with-others=""><UserRoundCheck aria-hidden="true" className="size-4 shrink-0" />{t('studio.map.withOthers')}</span>}
    </span>
  )
}

export function Section({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-entry-part={name}>
      <h3 id={id} className="border-b border-border pb-2.5 text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** A refused decision as a notice in the page, and a lost connection as everywhere else. With `onRetry`, for what could not be read, the reason stays too. */
export function Problem({ error, onRetry, reading = false, problemOf = mapProblem }: { error: unknown; onRetry?: () => void; reading?: boolean; /** The words for what only this page is refused. */ problemOf?: typeof mapProblem }) {
  const t = useMapText()
  if (error === null) return null
  const problem = problemOf(t, error)
  const isRefused = 'text' in problem
  if (!isRefused && problem.silent) return null
  if (!onRetry) return isRefused ? <Notice>{problem.text}</Notice> : <RequestError problem={problem} />
  return (
    <div className="flex flex-col items-start gap-2">
      <Notice>{isRefused ? problem.text : t(problem.key, problem.values)}</Notice>
      <SecondaryButton onClick={onRetry} disabled={reading}>{t('common.retry')}</SecondaryButton>
    </div>
  )
}

/** What changed, one line for each. */
export function Changes({ lines }: { lines: readonly ChangeLine[] }) {
  const t = useMapText()
  if (lines.length === 0) return <p>{t('studio.map.changes.none')}</p>
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-2" data-map-changes={lines.length}>
      {lines.map((line, index) => (
        <li key={index} dir="auto" className="min-w-0 wrap-anywhere">
          {line.form === 'sentence' ? (
            <>
              {line.inside.length > 0 && <span className="block text-label-sm text-secondary" data-inside=""><bdi>{line.inside.join(' › ')}</bdi></span>}
              {line.risk === 'riskier' && <TriangleAlert aria-label={t('studio.map.changes.riskier')} role="img" className="me-1 inline size-4 text-destructive" />}
              {line.sentence.pieces.map(({ text, value }, piece) => (value ? <strong key={piece} className="font-semibold">{text}</strong> : <span key={piece}>{text}</span>))}
              {line.sentence.below && <Below below={line.sentence.below} />}
            </>
          ) : (
            <>
              <span className={LABEL}>{line.label}</span>
              <Sides before={line.before} after={line.after} />
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

function Below({ below }: { below: NonNullable<Extract<ChangeLine, { form: 'sentence' }>['sentence']['below']> }) {
  return <Sides before={below.before ?? null} after={below.after ?? null} isData={below.form === 'data'} />
}

function Sides({ before, after, isData = false }: { before: string | null; after: string | null; isData?: boolean }) {
  const t = useMapText()
  const box = `mt-1 block min-w-0 border-s-2 ps-2 whitespace-pre-wrap wrap-anywhere ${isData ? 'font-mono text-label-sm' : ''}`
  return (
    <>
      {before !== null && <span className={`${box} border-[color:var(--border-control)] text-secondary`}><span className="sr-only">{t('studio.map.changes.before')} </span><del className="no-underline">{before}</del></span>}
      {after !== null && <span className={`${box} border-accent`}><span className="sr-only">{t('studio.map.changes.after')} </span><ins className="no-underline">{after}</ins></span>}
    </>
  )
}
