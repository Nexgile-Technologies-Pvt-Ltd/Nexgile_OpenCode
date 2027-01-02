/**
 * The first row of a project's home (SHL-2): five numbers in one card, each with its words, a line in grey and a thin bar. A
 * whole cell is a link to the list that its number counts (`stages.ts`). A part that the project does not use says so, and one
 * that could not be counted offers to try again beside the others. Below them stand how complete the pages of the features are (DPH-6)
 * and the way to Results (SHL-5).
 */
import { useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChartLine, FileText, FlaskConical, ListChecks, ListTodo, MessageSquareText, Network, type LucideIcon } from 'lucide-react'
import type { ProjectDepth, ProjectStage, ProjectStages } from '@nexgile/platform-client'
import { OpenPagesContext } from '../areas/places'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { HomePlace } from './home-model'
import { projectDepthWords } from '../depth/words'
import { featuresPath, resultsPath } from '../paths'
import { stageCells, type StageCell } from './stages'

const ICONS: Record<ProjectStage, LucideIcon> = { requirements: FileText, designs: Network, work: ListTodo, tests: FlaskConical, feedback: MessageSquareText }

/** The lines every cell has, filled or not, so that the cells of a row are equally high and nothing moves when the numbers come. */
function Lines({ cell, first, note }: { cell: StageCell; first: ReactNode; note: ReactNode }) {
  const { t } = useTranslation()
  const Icon = ICONS[cell.stage]
  return (
    <>
      <span className="flex min-w-0 items-center gap-2 text-label-sm font-medium">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 wrap-anywhere">{t(cell.title)}</span>
      </span>
      <span className="flex min-h-7 min-w-0 flex-wrap items-baseline gap-x-1.5">{first}</span>
      <span className="min-h-5 min-w-0 text-label-sm text-foreground/70 wrap-anywhere">{note}</span>
      {/* at the foot of the cell, so that the bars stay on one line when the words of one cell need two */}
      <span aria-hidden="true" className="mt-auto block h-2.5 w-full shrink-0 pt-1">
        {cell.bar !== null && (
          <span className="block h-1.5 overflow-hidden rounded-full bg-foreground/10" data-stage-bar={cell.bar}>
            <span className="block h-full rounded-full bg-accent" style={{ width: `${cell.bar}%` }} />
          </span>
        )}
      </span>
    </>
  )
}

const CELL = 'flex h-full min-w-0 flex-col gap-1 px-4 py-3.5'

function Cell({ cell, retrying, onRetry }: { cell: StageCell; retrying: boolean; onRetry(): void }) {
  const { t } = useTranslation()
  if (cell.state === 'loading')
    return (
      <div className={CELL}>
        <Lines cell={cell} first={<span aria-hidden="true" className="h-5 w-24 max-w-full self-center rounded bg-foreground/10 motion-safe:animate-pulse" />} note={<span aria-hidden="true" className="inline-block h-3 w-32 max-w-full rounded bg-foreground/[0.06] motion-safe:animate-pulse" />} />
      </div>
    )
  if (cell.state === 'failed')
    return (
      <div className={CELL}>
        <Lines
          cell={cell}
          first={<span className="text-label font-medium">{t('specs.project.stages.failed')}</span>}
          note={(
            <button type="button" onClick={onRetry} disabled={retrying} aria-disabled={retrying} className="-my-1.5 min-h-8 rounded-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60" data-stage-retry={cell.stage}>
              {t(retrying ? 'specs.project.stages.counting' : 'specs.project.stages.retry')}
              <span className="sr-only"> {t(cell.title)}</span>
            </button>
          )}
        />
      </div>
    )
  const lines = (
    <Lines
      cell={cell}
      first={
        cell.state === 'unused' ? (
          <span className="text-label text-muted-foreground">{t('specs.project.stages.unused')}</span>
        ) : (
          <>
            <strong className="text-2xl leading-7 font-semibold tracking-tight tabular-nums" data-stage-number="">{cell.number}</strong>
            {cell.words && <span className="min-w-0 text-label-sm font-medium" data-stage-words="">{t(cell.words.key, cell.words.values)}</span>}
          </>
        )
      }
      note={cell.note && <span data-stage-note="">{t(cell.note.key, cell.note.values)}</span>}
    />
  )
  if (cell.href === null) return <div className={CELL}>{lines}</div>
  return (
    <ShellLink href={cell.href} className={`${CELL} no-underline hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`} data-stage-link={cell.stage}>
      {lines}
    </ShellLink>
  )
}

/** A line below the numbers that leads to the page which says more. */
function FootLink({ href, icon: Icon, title, children, ...data }: { href: string; icon: LucideIcon; title: string; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <ShellLink href={href} className="flex min-w-0 items-center gap-2 border-t border-border bg-raised px-4 py-2 text-label-sm no-underline hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent pointer-coarse:min-h-11" {...data}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 wrap-anywhere"><span className="font-medium">{title}</span><span className="text-foreground/70">: {children}</span></span>
    </ShellLink>
  )
}

export interface StagesRowProps {
  /** Null while they are read for the first time. */
  stages: ProjectStages | null
  place: HomePlace
  /** The numbers are being read again. */
  retrying: boolean
  onRetry(): void
  /** SHL-5: the person sees the whole project, and it is no programme. */
  hasResults?: boolean
  /** DPH-6: how complete the pages of the features are. Undefined: it is not said here; null: not known yet. */
  depth?: ProjectDepth | null | undefined
}

export function StagesRow({ stages, place, retrying, onRetry, hasResults = false, depth }: StagesRowProps) {
  const { t } = useTranslation()
  const pages = useContext(OpenPagesContext)
  return (
    <section aria-label={t('specs.project.stages.label')} aria-busy={stages === null} className={`${SPECS_PANEL} min-w-0 overflow-hidden`} data-answer-waits={depth === null ? '' : undefined} data-stages={stages === null ? 'loading' : 'ready'}>
      {stages === null && <p role="status" className="sr-only">{t('specs.project.stages.counting')}</p>}
      {/* the lines between the cells are the gaps; the last cells of a narrow page grow, so that no gap is left open */}
      <ul className="flex min-w-0 flex-wrap gap-px bg-border" data-answer-waits={stages === null ? '' : undefined}>
        {stageCells(stages, place, pages).map((cell) => (
          <li key={cell.stage} className="min-w-0 grow basis-40 bg-raised" data-stage={cell.stage} data-stage-state={cell.state}>
            <Cell cell={cell} retrying={retrying} onRetry={onRetry} />
          </li>
        ))}
      </ul>
      {depth !== undefined && (pages === null || pages.has('features')) && (
        <FootLink href={`${featuresPath(place.orgSlug, place.projectKey)}${depth && depth.open > 0 ? '?only=open' : ''}`} icon={ListChecks} title={t('specs.project.depth.title')} data-depth-link={depth ? String(depth.open) : 'loading'}>
          {depth ? projectDepthWords(depth, t) : <span aria-hidden="true" className="inline-block h-3 w-48 max-w-full rounded bg-foreground/[0.06] align-middle motion-safe:animate-pulse" />}
        </FootLink>
      )}
      {hasResults && <FootLink href={resultsPath(place.orgSlug, place.projectKey)} icon={ChartLine} title={t('specs.results.title')} data-results-link="">{t('specs.results.linkSays')}</FootLink>}
    </section>
  )
}
