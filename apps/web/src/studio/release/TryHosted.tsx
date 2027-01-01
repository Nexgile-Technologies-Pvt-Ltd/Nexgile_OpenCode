/**
 * "Try it hosted by Nexgile" at a release that was signed (HST-2, docs/agents/trial-runtime.md): what the release finds in the trial and what it goes without, before anything is
 * pressed. One press makes or wakes the trial and sends the release there. The page of the trial then shows each step, and opens the chat or the form.
 */
import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioTrialOffer } from '@nexgile/platform-client'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlagOffByDefault } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { statusOf } from '../../shell/errors'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { canTryAgain, OBSTACLES, problemWords, refusedNow, systemsOf } from '../hosted/release-words'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioRuntimesPath, studioTrialPath } from '../paths'
import { useKept } from '../tests/use-kept'
import { Part, Refused, useStep } from './parts'

/** While it is on its way, and otherwise: a colleague can send it too. */
const LOOK_MS = { moving: 2_000, still: 30_000 }

interface TryHostedProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  releaseId: string
  orgSlug: string
  isPersonal: boolean
}

/** What it finds there. Everything that the trial cannot give is said here, and what happens instead. */
function Finds({ plan, orgSlug }: { plan: StudioTrialOffer['plan']; orgSlug: string }) {
  const { t } = useTranslation()
  const { madeUp, leftOut, madeUpNames, leftOutNames } = systemsOf(plan)
  if (plan.obstacles.length > 0) {
    return (
      <Notice tone="info">
        <span className="block font-medium">{t('studio.trial.try.cannot')}</span>
        <ul role="list" className="mt-1 flex list-disc flex-col gap-1 ps-5">{plan.obstacles.map((one) => <li key={one} data-try-obstacle={one}>{t(OBSTACLES[one])}</li>)}</ul>
        <span className="mt-1 block">{t('studio.trial.try.cannot.instead')} <ShellLink href={studioRuntimesPath(orgSlug)} className="underline underline-offset-2">{t('studio.runtimes.title')}</ShellLink></span>
      </Notice>
    )
  }
  return (
    <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5">
      {madeUp.length > 0 && <li dir="auto" className="wrap-anywhere" data-try-made-up={madeUp.length}>{t('studio.trial.try.madeUp', { count: madeUp.length, names: madeUpNames })}</li>}
      {leftOut.length > 0 && <li dir="auto" className="wrap-anywhere" data-try-left-out={leftOut.length}>{t('studio.trial.try.leftOut', { count: leftOut.length, names: leftOutNames })} {t('studio.trial.try.leftOut.then', { count: leftOut.length })}</li>}
      {madeUp.length + leftOut.length === 0 && <li data-try-nothing="">{t('studio.trial.try.nothing')}</li>}
    </ul>
  )
}

/** What the press does first. */
function first({ trial, replaces }: StudioTrialOffer): Array<{ key: string; name: string; version?: string }> {
  return [
    ...(trial === null ? [{ key: 'studio.trial.try.makes', name: 'makes' }] : trial.state === 'sleeping' ? [{ key: 'studio.trial.try.wakes', name: 'wakes' }] : []),
    ...(replaces === null ? [] : [{ key: 'studio.trial.try.replaces', name: 'replaces', version: replaces }]),
  ]
}

export function TryHostedView({ offer, orgSlug, isPersonal, busy, refused, onSend }: { offer: StudioTrialOffer; orgSlug: string; isPersonal: boolean; busy: boolean; refused: unknown; onSend(): void }) {
  const { t } = useTranslation()
  const { plan, sent, refusal, maySend } = offer
  const isSent = sent !== null && !(sent.state === 'active' && sent.isReplaced)
  const isAgain = sent !== null && canTryAgain(sent)
  // what cannot be sent is told to whoever could: nobody else can do anything about it
  if (!maySend && !sent) return null
  const now = refusedNow(t, refusal)
  const mayPress = maySend && refusal === null && (!isSent || isAgain)
  const problem = sent && problemWords(t, sent)
  return (
    <Part title={t('studio.trial.title')} name="trial">
      <p>{t('studio.trial.try.about')}</p>
      <Finds plan={plan} orgSlug={orgSlug} />
      <SaidHere isResult>
        {isSent && (
          <p data-try-sent={sent.state}>
            {t(sent.state === 'active' ? 'studio.trial.try.sent.active' : sent.state === 'waiting' ? 'studio.trial.try.sent.waiting' : 'studio.trial.try.sent.failed')}{problem && <span dir="auto" className="wrap-anywhere" data-try-problem={sent.problem}> {problem}</span>}
          </p>
        )}
      </SaidHere>
      {mayPress && first(offer).map(({ key, name, version }) => <p key={key} data-try-first={name}>{t(key, { version })}</p>)}
      {mayPress && !isPersonal && <p className="text-label-sm text-secondary" data-try-seen="">{t('studio.trial.try.seen')}</p>}
      {maySend && now !== null && !(isSent && sent.state === 'active') && <Notice tone="info"><span data-try-refused={refusal}>{now}</span></Notice>}
      <Refused error={refused} />
      {(mayPress || sent) && <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {mayPress && <PrimaryButton onClick={onSend} disabled={busy} className="min-h-10" data-try-hosted="">{t(busy ? 'studio.trial.try.sending' : isAgain ? 'studio.trial.try.again' : 'studio.trial.try.press')}</PrimaryButton>}
        {sent && <ShellLink href={studioTrialPath(orgSlug)} className={LINK} data-try-open="">{t('studio.trial.try.open')}</ShellLink>}
      </div>}
    </Part>
  )
}

function Offered({ client, params, releaseId, orgSlug, isPersonal }: TryHostedProps) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const read = useCallback((signal: AbortSignal) => client.call('studio.trial.release', { params: { orgId, projectId, releaseId } }, { signal }), [client, orgId, projectId, releaseId])
  const { value: offer, error, reading, again } = useKept(read)
  const once = useOnce()
  const { busy, error: refused, run } = useStep(again)
  usePeriodicRefresh(() => {
    if (!reading && busy === null) again()
  }, offer?.sent?.state === 'waiting' ? LOOK_MS.moving : LOOK_MS.still)
  useEffect(() => {
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [again])
  if (!offer) {
    // the switch went off in the meantime, or the release is gone: the rest of the page says it
    if (error !== null && [403, 404].includes(statusOf(error) ?? 0)) return null
    return <Part title={t('studio.trial.title')} name="trial">{error === null ? <Reading text={t('studio.trial.try.reading')} /> : <Problem error={error} onRetry={again} />}</Part>
  }
  return (
    <TryHostedView
      offer={offer} orgSlug={orgSlug} isPersonal={isPersonal} busy={busy !== null} refused={refused}
      onSend={() => void run('send', async (press) => {
        await once({ sent: offer.sent?.askedAt ?? null }, (idempotencyKey) => client.call('studio.trial.send', { params: { orgId, projectId, releaseId }, body: {} }, { idempotencyKey }))
        // whoever went on to something else in the meantime stays there
        if (press.isThere()) navigateShell(studioTrialPath(orgSlug))
      })}
    />
  )
}

export function TryHosted(props: TryHostedProps) {
  return useFlagOffByDefault('studio.gaps.hst', props.params.orgId) === 'on' ? <Offered key={props.releaseId} {...props} /> : null
}
