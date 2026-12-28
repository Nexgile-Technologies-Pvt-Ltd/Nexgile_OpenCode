/**
 * "The assistant proposes" (CNX-12): what could do a sentence of the person that needs a system which the project does not have. It stands
 * under the answer of the assistant, and beside the page where a service of their own is taken in. The person chooses.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, Sparkles } from 'lucide-react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioFit, StudioNeed } from '@nexgile/platform-client'
import { CARD, SECTION_TITLE } from '../layout'
import { standingOf, type Standing } from './standing'

export interface Proposed {
  need: StudioNeed
  fit: StudioFit
  standing: Standing
  title: string
  /** The look of its button or link: the best one stands out. */
  look: string
}
export interface ProposalsProps {
  needs: readonly StudioNeed[]
  files: PackageFiles
  /** The button or the link of one that can be used. */
  use(one: Proposed): ReactNode
  /** The way to a service of the person's own. */
  own: ReactNode
  more?: ReactNode
  className?: string
}

const SMALL = 'inline-flex shrink-0 items-center justify-center rounded-md px-3 py-1 text-label-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const STANDS_OUT = `${SMALL} bg-accent-solid text-on-accent`
export const SMALL_BUTTON = `${SMALL} border border-border bg-background text-foreground hover:bg-foreground/5`

export const titleOfFit = (fit: StudioFit): string => (fit.kind === 'entry' ? fit.title : `${fit.name}: ${fit.title}`)

export function Proposals({ needs, files, use, own, more, className = CARD }: ProposalsProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={className} data-proposals={needs.length}>
      <h2 id={id} className={`${SECTION_TITLE} flex min-w-0 items-center gap-2`}>
        <Sparkles aria-hidden="true" className="size-4 shrink-0 text-accent" />{t('studio.proposals.title')}
      </h2>
      {needs.map((need, at) => (
        // Two sentences can be the same
        <div key={at} className="flex min-w-0 flex-col gap-1 text-label-sm" data-proposal-need={need.fits.length}>
          <p dir="auto" className="wrap-anywhere">{t(need.fits.length === 0 ? 'studio.proposals.nothing' : 'studio.proposals.fits', { sentence: need.sentence })}</p>
          {need.fits.length > 0 && (
            <ul role="list" className="flex min-w-0 flex-col">
              {need.fits.map((fit, place) => {
                const standing = standingOf(files, fit)
                const title = titleOfFit(fit)
                return (
                  <li key={fit.kind === 'entry' ? fit.entry : `${fit.app}/${fit.does}/${fit.id}`} className={LINE} data-proposal={fit.kind === 'entry' ? fit.entry : `${fit.app}/${fit.does}/${fit.id}`} data-standing={standing.is}>
                    <span className="min-w-0 flex-1 basis-36 wrap-anywhere">
                      <span dir="auto" className="block font-medium">{title}</span>
                      <span className="flex items-start gap-1.5 text-secondary">
                        {standing.is === 'there' && <CircleCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[color:var(--success-text)]" />}{t(`studio.proposals.is.${standing.is}`)}
                      </span>
                    </span>
                    {standing.is !== 'gone' && use({ need, fit, standing, title, look: place === 0 ? STANDS_OUT : SMALL_BUTTON })}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ))}
      <div className={`${LINE} text-label-sm`} data-proposal="own">
        <span className="min-w-0 flex-1 basis-36 wrap-anywhere"><span className="block font-medium">{t('studio.proposals.own.title')}</span><span className="block text-secondary">{t('studio.proposals.own.about')}</span></span>
        {own}
      </div>
      {more}
    </section>
  )
}
const LINE = 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border py-2'
