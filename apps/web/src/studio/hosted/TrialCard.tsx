/** The trial Runtime of an organisation (HST-1): what one would be, how far it is while it is made, and what was deleted at its end. */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Circle, ExternalLink, LoaderCircle, Moon, Play, Trash2 } from 'lucide-react'
import { STUDIO_TRIAL_LIMITS, type StudioTrial, type StudioTrialLook } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { DangerButton, Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { SaidHere } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { studioRuntimesPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { dollars, endOf, isUsedUp, longDate, PARTS, PROBLEMS, type StepWords, stepsOf, tagOf } from './trial-words'

export const TAG = 'inline-flex max-w-full shrink-0 items-center rounded-full border px-2.5 py-0.5 text-label-sm font-medium'

/** Into the Console of the trial. The service makes the address, with a code that works once. */
export const enterHref = (orgId: string, to = '/areas/trial'): string => `/api/v1/orgs/${encodeURIComponent(orgId)}/studio/trial/enter?${new URLSearchParams({ to })}`

const HOW = {
  done: { icon: Check, word: 'studio.trial.how.done', look: 'text-success' },
  now: { icon: LoaderCircle, word: 'studio.trial.how.now', look: 'text-accent animate-spin motion-reduce:animate-none' },
  next: { icon: Circle, word: 'studio.trial.how.next', look: 'text-tertiary' },
} as const

function Step({ step, text, how }: StepWords) {
  const { t } = useTranslation()
  const { icon: Icon, word, look } = HOW[how]
  return (
    <li className="flex min-w-0 items-start gap-2" data-trial-step={step} data-how={how}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} />
      <span className={`min-w-0 wrap-anywhere ${how === 'next' ? 'text-secondary' : ''}`}>{text}<span className="sr-only"> ({t(word)})</span></span>
    </li>
  )
}

function Fact({ name, label, value, more }: { name: string; label: string; value: string; more?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1" data-trial-fact={name}>
      <dt className="text-label-sm font-medium">{label}</dt>
      <dd className="min-w-0 rounded-lg border border-border bg-sunken px-3 py-2 wrap-anywhere">{value}{more && <span className="block text-label-sm text-secondary">{more}</span>}</dd>
    </div>
  )
}

/** What is there until its last day. */
function Now({ trial, idleMinutes, now }: { trial: StudioTrial; idleMinutes: number; now: number }) {
  const { t } = useTranslation()
  const { state, problem, place, endsAt, limitUsd, spentUsd, askedBy, createdAt } = trial
  const isLast = Date.parse(endsAt) - now < STUDIO_TRIAL_LIMITS.tellDays * 86_400_000
  return (
    <>
      {state === 'ending' ? <p>{t('studio.trial.ending')}</p> : (
        <ol role="list" aria-label={t('studio.trial.steps')} className="flex min-w-0 flex-col gap-2">{stepsOf(t, trial).map((one) => <Step key={one.step} {...one} />)}</ol>
      )}
      {state === 'making' && <p className="text-label-sm text-secondary">{t('studio.trial.making')}</p>}
      {state === 'waking' && <p className="text-label-sm text-secondary">{t('studio.trial.waking')}</p>}
      {problem && <Notice tone="info"><span data-trial-problem={problem}>{t(PROBLEMS[problem])}</span></Notice>}
      {state !== 'ending' && (
        <>
          <dl className="grid min-w-0 gap-3 sm:grid-cols-3">
            <Fact name="place" label={t('studio.trial.place')} value={place} />
            <Fact name="ends" label={t('studio.trial.until')} value={longDate(endsAt)} more={isLast && t('studio.trial.endsSoon')} />
            <Fact name="limit" label={t('studio.trial.limit')} value={t('studio.trial.limitValue', { amount: dollars(limitUsd) })} more={Number(spentUsd) > 0 && t('studio.trial.spent', { amount: dollars(spentUsd) })} />
          </dl>
          {isUsedUp(trial) && <Notice><span data-trial-used-up="">{t('studio.trial.usedUp')}</span></Notice>}
          <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
            {(state === 'ready' || state === 'sleeping') && <p>{t('studio.trial.sleeps', { count: idleMinutes })}</p>}
            <p dir="auto">{t('studio.trial.askedBy', { name: askedBy?.name || t('studio.changes.maker.nobody'), date: formatDate(createdAt) })}</p>
          </div>
        </>
      )}
    </>
  )
}

/** The last one, which is over: the proof that nothing of it is left. */
function Ended({ trial }: { trial: StudioTrial }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-trial-ended={trial.ended?.why}>
      <p dir="auto">{endOf(t, trial)}</p>
      {trial.deleted && (
        <>
          <h3 id={id} className="text-label-sm font-semibold">{t('studio.trial.deleted')}</h3>
          <ul role="list" aria-labelledby={id} className="flex min-w-0 flex-col gap-1 text-label-sm">
            {trial.deleted.parts.map(({ part, goneAt }) => (
              <li key={part} className="flex min-w-0 items-start gap-2" data-trial-deleted={part}>
                <Trash2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                <span className="min-w-0 wrap-anywhere">{t(PARTS[part])} <span className="text-secondary">{t('studio.trial.goneAt', { time: formatDateTime(goneAt) })}</span></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

/** What a new one would be, and the button that asks for it. */
function Offer({ look: { trial, offer, may }, orgSlug, busy, onAsk }: { look: StudioTrialLook; orgSlug: string; busy: boolean; onAsk(): void }) {
  const { t } = useTranslation()
  const { place, days, limitUsd, idleMinutes, left } = offer
  if (left === 0) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-2" data-trial-offer="0">
        <p>{t('studio.trial.offer.none', { count: STUDIO_TRIAL_LIMITS.perOrganization })}</p>
        <ShellLink href={studioRuntimesPath(orgSlug)} className="font-medium text-accent hover:text-foreground">{t('studio.runtimes.title')}</ShellLink>
      </div>
    )
  }
  return (
    <div className={`flex min-w-0 flex-col items-start gap-3 ${trial ? 'border-t border-border pt-3' : ''}`} data-trial-offer={left}>
      <p>{t('studio.trial.offer.text', { count: days, place, amount: dollars(limitUsd) })}</p>
      <p className="text-label-sm text-secondary">{t('studio.trial.sleeps', { count: idleMinutes })} {trial && t('studio.trial.offer.left', { count: left, formatted: formatNumber(left) })}</p>
      {may.use ? (
        <PrimaryButton onClick={onAsk} disabled={busy} className="min-h-10 gap-2" data-trial-action="ask"><Play aria-hidden="true" className="size-4" />{busy ? t('studio.runtimes.busy') : t(trial ? 'studio.trial.offer.another' : 'studio.trial.offer.ask')}</PrimaryButton>
      ) : <p className="text-label-sm" data-trial-who="">{t('studio.trial.offer.who')}</p>}
    </div>
  )
}

export interface TrialCardProps {
  look: StudioTrialLook
  orgId: string
  orgSlug: string
  now: number
  heading: RefObject<HTMLHeadingElement>
  /** What is under way. */
  busy: 'ask' | 'wake' | null
  /** Why the last press did nothing. */
  refused: unknown
  onAsk(): void
  onWake(): void
  onEnd(): void
}

export function TrialCard({ look, orgId, orgSlug, now, heading, busy, refused, onAsk, onWake, onEnd }: TrialCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { trial, offer, may } = look
  const isThere = trial !== null && trial.state !== 'ended'
  const canOpen = isThere && trial.readyAt !== null && trial.state !== 'ending'
  const tag = trial && tagOf(t, trial, now)
  const problem = refused === null ? null : studioProblem(refused)
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-trial={trial?.state ?? 'none'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={id} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('studio.trial.card')}</h2>
        <SaidHere>{tag && <span className={`${TAG} ${tag.look}`} data-trial-state={trial!.state}>{tag.text}</span>}</SaidHere>
      </div>
      {isThere ? <Now trial={trial} idleMinutes={offer.idleMinutes} now={now} /> : (
        <>
          {trial && <Ended trial={trial} />}
          <Offer look={look} orgSlug={orgSlug} busy={busy === 'ask'} onAsk={onAsk} />
        </>
      )}
      {problem && !problem.silent && <RequestError problem={problem} />}
      {isThere && ((canOpen && may.use) || may.end) && (
        <div role="group" aria-label={t('studio.trial.card')} className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-3">
          {canOpen && may.use && (
            <a href={enterHref(orgId)} target="_blank" rel="noopener" className={`${PRIMARY_BUTTON_CLASS} min-h-10 gap-2`} data-trial-action="open">
              <ExternalLink aria-hidden="true" className="size-4" />{t('studio.trial.open')}<span className="sr-only"> {t('studio.trial.newTab')}</span>
            </a>
          )}
          {trial.state === 'sleeping' && may.use && <SecondaryButton onClick={onWake} disabled={busy === 'wake'} className="min-h-10 gap-2" data-trial-action="wake"><Moon aria-hidden="true" className="size-4" />{busy === 'wake' ? t('studio.runtimes.busy') : t('studio.trial.wakeUp')}</SecondaryButton>}
          {may.end && <DangerButton onClick={onEnd} className="min-h-10" data-trial-action="end">{t('studio.trial.end.button')}</DangerButton>}
        </div>
      )}
      {isThere && !may.use && <p className="text-label-sm text-secondary" data-trial-who="">{t('studio.trial.whoOpens')}</p>}
    </section>
  )
}
