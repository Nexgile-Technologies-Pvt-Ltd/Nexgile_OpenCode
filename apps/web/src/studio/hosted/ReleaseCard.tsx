/** "From the release to the first answer" (HST-2): the release that somebody sent to the trial, in four steps, what one opens there, and what comes after the trial. */
import { useId, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, ExternalLink, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { StudioTrialLook, StudioTrialRelease } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { SaidHere } from '../changes/parts'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { studioPath, studioProjectPath, studioRuntimesPath } from '../paths'
import { queryOf } from '../release/place'
import { studioProblem } from '../studio-errors'
import { canTryAgain, systemsOf, type Way, type WayStepWords, wayOf, waysOf, wayWords } from './release-words'
import { enterHref } from './TrialCard'

const LINK = 'font-medium text-accent hover:text-foreground'
const HOW = {
  done: { icon: Check, word: 'studio.trial.how.done', look: 'text-success' },
  now: { icon: LoaderCircle, word: 'studio.trial.how.now', look: 'text-accent animate-spin motion-reduce:animate-none' },
  next: { icon: Circle, word: 'studio.trial.how.next', look: 'text-tertiary' },
  failed: { icon: TriangleAlert, word: 'studio.trial.how.failed', look: 'text-destructive' },
  yours: { icon: null, word: 'studio.trial.how.yours', look: '' },
} as const

function Step({ step, title, more, how, number }: WayStepWords & { number: number }) {
  const { t } = useTranslation()
  const { icon: Icon, word, look } = HOW[how]
  return (
    <li className="flex min-w-0 items-start gap-2 border-t border-border py-2.5 first:border-t-0 first:pt-0 last:pb-0" data-way-step={step} data-how={how}>
      {Icon ? <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} /> : <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">{formatNumber(number)}</span>}
      <div className="min-w-0 flex-1">
        <p className={`font-medium wrap-anywhere ${how === 'next' ? 'text-secondary' : ''}`}>{title}<span className="sr-only"> ({t(word)})</span></p>
        {more.map((line, i) => <p key={i} dir="auto" className={`text-label-sm wrap-anywhere ${how === 'failed' && i === 0 ? '' : 'text-secondary'}`}>{line}</p>)}
      </div>
    </li>
  )
}

function Open({ way, ways, orgId, isFirst }: { way: Way; ways: readonly Way[]; orgId: string; isFirst: boolean }) {
  const { t } = useTranslation()
  return (
    <a href={enterHref(orgId, way.to)} target="_blank" rel="noopener" className={`${isFirst ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} h-auto min-h-10 max-w-full gap-2 py-2 whitespace-normal`} data-way={way.kind} data-way-id={way.id}>
      <ExternalLink aria-hidden="true" className="size-4 shrink-0" /><span dir="auto" className="min-w-0 wrap-anywhere">{wayWords(t, way, ways)}</span><span className="sr-only"> {t('studio.trial.newTab')}</span>
    </a>
  )
}

/** So many stand there at once. */
const FIRST = 2
/** More than these are drawn once somebody opens them: with a thousand the page took three times as long to show the first. */
const DRAWN_AT_ONCE = 50

/** What has to be there in a Runtime of the company. */
function After({ release: { plan, projectId, releaseId }, orgSlug }: { release: StudioTrialRelease; orgSlug: string }) {
  const { t } = useTranslation()
  const lists = [['systems', plan.systems.map(({ title }) => title)], ['models', plan.models], ['roles', plan.roles]] as const
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-label-sm" data-way-after="">
      <p className="text-secondary">{t('studio.trial.way.after')}</p>
      {lists.some(([, names]) => names.length > 0) && (
        <details>
          <summary className={SUMMARY}>{t('studio.trial.way.after.needs')}</summary>
          <dl className="mt-2 flex min-w-0 flex-col gap-2 px-1">
            {lists.map(([kind, names]) => names.length > 0 && (
              <div key={kind} className="min-w-0" data-way-needs={kind}>
                <dt className="font-medium">{t(NEEDS[kind])}</dt>
                {names.map((name, i) => <dd key={`${i} ${name}`} dir="auto" className="text-secondary wrap-anywhere">{name}</dd>)}
              </div>
            ))}
          </dl>
        </details>
      )}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        <ShellLink href={studioRuntimesPath(orgSlug)} className={`${LINK} min-h-6`} data-way-runtimes="">{t('studio.trial.way.after.runtimes')}</ShellLink>
        <ShellLink href={studioProjectPath(orgSlug, projectId, 'releases', queryOf({ release: releaseId }))} className={`${LINK} min-h-6`} data-way-release="">{t('studio.trial.way.after.release')}</ShellLink>
      </p>
    </div>
  )
}
const NEEDS = { systems: 'studio.trial.way.after.systems', models: 'studio.trial.way.after.models', roles: 'studio.trial.way.after.roles' } as const

export interface ReleaseCardProps {
  look: StudioTrialLook
  orgId: string
  orgSlug: string
  heading: RefObject<HTMLHeadingElement>
  busy: boolean
  /** Why the last press did nothing. */
  refused: unknown
  onAgain(release: StudioTrialRelease): void
}

export function ReleaseCard({ look: { trial, release, may }, orgId, orgSlug, heading, busy, refused, onAgain }: ReleaseCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isMoreDrawn, setIsMoreDrawn] = useState(false)
  const problem = refused === null ? null : studioProblem(refused)
  const title = <h2 id={id} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.trial.way.title')}</h2>
  if (!release || !trial) {
    return (
      <section aria-labelledby={id} className={`${CARD} self-start text-label`} data-way-of="none">
        {title}
        <p>{t('studio.trial.way.none')}</p>
        <p className="text-secondary">{t(may.use ? 'studio.trial.way.none.how' : 'studio.trial.way.none.who')}</p>
        <ShellLink href={studioPath(orgSlug)} className={`${LINK} w-fit`}>{t('studio.trial.way.none.projects')}</ShellLink>
      </section>
    )
  }
  const steps = wayOf(t, release, trial.state, may.use)
  const ways = waysOf(release)
  const isReady = steps.at(-1)!.how === 'yours' && may.use && trial.state !== 'ending'
  const { leftOut } = systemsOf(release.plan)
  return (
    <section aria-labelledby={id} className={`${CARD} self-start text-label`} data-way-of={release.releaseId} data-way-state={release.state}>
      <div className="min-w-0">
        {title}
        <ShellLink href={studioProjectPath(orgSlug, release.projectId, 'releases', queryOf({ release: release.releaseId }))} className={LINK}><span dir="auto" className="wrap-anywhere">{release.projectTitle}</span></ShellLink>
      </div>
      <ol role="list" aria-label={t('studio.trial.way.title')} className="flex min-w-0 flex-col">{steps.map((one, i) => <Step key={one.step} {...one} number={i + 1} />)}</ol>
      <SaidHere>{release.state !== 'waiting' && <span className="sr-only">{t(steps.at(-1)!.how !== 'next' ? 'studio.trial.way.said.ready' : 'studio.trial.way.said.stopped')}</span>}</SaidHere>
      {release.isTakenBack && <Notice><span data-way-taken-back="">{t('studio.trial.way.takenBack')}</span></Notice>}
      {release.isReplaced && <Notice tone="info"><span data-way-replaced="">{t('studio.trial.way.replaced')}</span></Notice>}
      {isReady && leftOut.length > 0 && <p className="text-label-sm text-secondary" data-way-left-out="">{t('studio.trial.try.leftOut.then', { count: leftOut.length })}</p>}
      {problem && !problem.silent && <RequestError problem={problem} />}
      {canTryAgain(release) && may.use && <PrimaryButton onClick={() => onAgain(release)} disabled={busy} className="min-h-10 w-fit" data-way-again="">{t(busy ? 'studio.runtimes.busy' : 'studio.trial.try.again')}</PrimaryButton>}
      {isReady && ways.length > 0 && (
        <div role="group" aria-label={t('studio.trial.way.ready')} className="flex min-w-0 flex-wrap gap-2">{ways.slice(0, FIRST).map((way, i) => <Open key={`${way.kind} ${way.id}`} way={way} ways={ways} orgId={orgId} isFirst={i === 0} />)}</div>
      )}
      {isReady && ways.length > FIRST && (
        <details data-way-more="" onToggle={(event) => event.currentTarget.open && setIsMoreDrawn(true)}>
          <summary className={SUMMARY}>{t('studio.trial.way.more', { count: ways.length - FIRST, number: formatNumber(ways.length - FIRST) })}</summary>
          {(isMoreDrawn || ways.length <= DRAWN_AT_ONCE) && <div className="mt-2 flex min-w-0 flex-wrap gap-2">{ways.slice(FIRST).map((way) => <Open key={`${way.kind} ${way.id}`} way={way} ways={ways} orgId={orgId} isFirst={false} />)}</div>}
        </details>
      )}
      <After release={release} orgSlug={orgSlug} />
    </section>
  )
}
