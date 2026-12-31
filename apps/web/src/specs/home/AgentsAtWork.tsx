/**
 * "Agents at work" on a project's home (SHL-4): a line for each thing that agents do in the project now, and for what ended in the last
 * day. Press a line to open its run. Without any the box is one line about the next automation, or not there at all.
 */
import { useId, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, CirclePause, CircleSlash, Clock, LoaderCircle, type LucideIcon } from 'lucide-react'
import { AGENT_WORK_LIMITS, type AgentsAtWork, type AgentWork, type AgentWorkState } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { useKeptRoom } from '../components/kept-room'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION, SPECS_PANEL } from '../components/specs-styles'
import { belowWords, idleWords, knownWork, partsText, retryHref, sideWords, workHref, workParts, WORK_KIND_KEYS, writtenShare, type WorkPart } from './agents-at-work'
import type { HomePlace } from './home-model'
import type { AgentsAtWorkState } from './use-agents-at-work'

/** A line of its own is as high as a thumb on a phone. */
const THUMB = 'max-sm:min-h-11 pointer-coarse:min-h-11'

const STATE_ICONS: Readonly<Record<AgentWorkState, { icon: LucideIcon; look: string }>> = {
  needs_you: { icon: CirclePause, look: 'text-info' },
  running: { icon: LoaderCircle, look: 'text-accent motion-safe:animate-spin' },
  waits: { icon: Clock, look: 'text-muted-foreground' },
  done: { icon: CircleCheck, look: 'text-success' },
  failed: { icon: CircleAlert, look: 'text-destructive' },
  stopped: { icon: CircleSlash, look: 'text-muted-foreground' },
}

export interface AgentsAtWorkProps extends Omit<AgentsAtWorkState, 'work'> {
  /** Null while the home is read for the first time. */
  work: AgentsAtWork | null
  place: HomePlace
  now: number
  locale: string
}

export function AgentsAtWorkView({ work, place, now, locale, isWhole, isReading, problem, showAll, showFirst, retry }: AgentsAtWorkProps) {
  const { t } = useTranslation()
  const id = useId()
  const all = knownWork(work?.items ?? [])
  const shown = isWhole ? all : all.slice(0, AGENT_WORK_LIMITS.shown)
  // what this page has no words for is in nobody's number
  const total = work ? work.total - (work.items.length - all.length) : 0
  const more = total - shown.length
  const isActive = work !== null && work.active > 0
  const idle = work && !isActive && work.missing.length === 0 ? idleWords(work.automations, now, t, locale) : null
  const box = useRef<HTMLElement>(null)
  useKeptRoom(box, isWhole ? null : `atWork:${place.orgSlug}/${place.projectKey}`, work === null)
  if (work && shown.length === 0 && idle === null && work.missing.length === 0) return null
  return (
    <section ref={box} aria-labelledby={`${id}-heading`} aria-busy={work === null} className={`${SPECS_PANEL} flex min-w-0 flex-col p-4 sm:px-5`} data-agents-at-work={work ? total : ''}>
      <h2 id={`${id}-heading`} tabIndex={-1} className="pb-2 text-label-lg font-semibold">{t('specs.project.atWork.heading')}</h2>
      {work === null && <SkeletonRows rows={3} label={t('specs.project.atWork.loading')} />}
      {shown.length > 0 && (
        <ul id={`${id}-list`} aria-labelledby={`${id}-heading`} className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {shown.map((entry) => <Line key={entry.id} work={entry} place={place} now={now} locale={locale} />)}
        </ul>
      )}
      {idle && <p className={`min-w-0 text-label-sm wrap-anywhere ${shown.length > 0 ? 'border-t border-border pt-3' : ''}`} data-agents-idle="">{idle}</p>}
      {work && work.missing.length > 0 && (
        <p className="min-w-0 border-t border-border pt-3 text-label-sm wrap-anywhere" data-agents-missing={work.missing.join(' ')}>
          {t('specs.project.waits.missing', { kinds: formatList(work.missing.map((kind) => t(WORK_KIND_KEYS[kind])), { locale }) })}
        </p>
      )}
      {problem && <div className="pt-2"><SpecsProblemNotice problem={problem} onRetry={retry} /></div>}
      {(more > 0 || isWhole) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 border-t border-border pt-3 text-label-sm">
          {isWhole && !isReading && more > 0 && !problem && <span className="text-foreground/70">{t('specs.project.atWork.notShown', { count: more, n: formatNumber(more, { locale }) })}</span>}
          <button
            type="button"
            aria-expanded={isWhole}
            aria-controls={shown.length > 0 ? `${id}-list` : undefined}
            aria-busy={isReading}
            onClick={isWhole ? showFirst : showAll}
            className={`${SPECS_LINK_ACTION} ${THUMB} font-medium text-accent`}
            data-agents-more={isWhole ? '' : more}
          >
            {isWhole ? t('specs.project.atWork.fewer') : t('specs.project.atWork.more', { count: more, n: formatNumber(more, { locale }) })}
          </button>
        </div>
      )}
    </section>
  )
}

function Line({ work, place, now, locale }: { work: AgentWork; place: HomePlace; now: number; locale: string }) {
  const { t } = useTranslation()
  const { icon: Icon, look } = STATE_ICONS[work.state]
  const parts = workParts(work, t, locale)
  // The pull request stands at the end, behind the words that lead to the run; the comma between them is of neither link
  const pullRequest = parts.findIndex((part) => part.is === 'pullRequest')
  const at = pullRequest > 1 && parts[pullRequest - 1]!.is === 'plain' ? pullRequest - 1 : pullRequest
  const [own, behind] = at < 0 ? [parts, []] : [parts.slice(0, at), parts.slice(at)]
  const href = workHref(work, place)
  const below = belowWords(work, t, locale)
  const again = retryHref(work, place)
  const share = writtenShare(work)
  // "Built SHOP-1" leaves out what SHOP-1 is, which the name of the link still says
  const whole = work.kind === 'cloud_run' && work.item ? `${work.item.key} ${work.item.title}` : undefined
  return (
    <li className={`relative flex min-w-0 items-start gap-2.5 py-2 ${THUMB}`} data-work={work.id} data-work-kind={work.kind} data-work-state={work.state}>
      <Icon aria-hidden="true" className={`mt-1 size-4 shrink-0 ${look}`} />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="min-w-0 max-w-full text-label wrap-anywhere" data-work-words="">
          {href === null
            ? <Words parts={own} />
            : (
                <ShellLink
                  href={href}
                  title={whole}
                  className="inline-block max-w-full rounded-sm py-0.5 no-underline underline-offset-2 hover:underline after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent"
                  data-work-open=""
                >
                  <Words parts={own} />
                </ShellLink>
              )}
          {behind.map((part, i) => part.is === 'pullRequest'
            ? (
                <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className={`${SPECS_LINK} relative z-[1] inline-block py-0.5 hover:text-accent`} data-work-pull-request="">
                  {part.text}<span className="sr-only"> {t('specs.project.atWork.newTab')}</span>
                </a>
              )
            : <span key={i}>{part.text}</span>)}
        </p>
        <span className="min-w-0 text-label-sm text-muted-foreground tabular-nums wrap-anywhere" data-work-side="">{sideWords(work, t, now, locale)}</span>
        {(below || again) && (
          <p className="min-w-0 basis-full text-label-sm text-foreground/70 wrap-anywhere" data-work-below="">
            {below}
            {again && (
              <>
                {below && ' '}
                <ShellLink href={again} aria-label={t('specs.project.atWork.tryAgainOf', { name: partsText(own) })} className={`${SPECS_LINK} relative z-[1] font-medium text-accent max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-work-again="">
                  {t('specs.project.atWork.tryAgain')}
                </ShellLink>
              </>
            )}
          </p>
        )}
        {/* the words of the line say it already */}
        {share !== null && <span aria-hidden="true" className="mt-1 block h-1.5 basis-full overflow-hidden rounded-full bg-foreground/10" data-work-share={share}><span className="block h-full rounded-full bg-accent-solid" style={{ width: `${share}%` }} /></span>}
      </div>
    </li>
  )
}

const Words = ({ parts }: { parts: readonly WorkPart[] }): ReactNode =>
  parts.map((part, i) => (part.is === 'name' ? <strong key={i} className="font-semibold" {...nameProps(part.text, 300)} /> : <span key={i}>{part.text}</span>))
