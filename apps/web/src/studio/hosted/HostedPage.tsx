/**
 * "Try it hosted by Nexgile", `/o/:orgSlug/studio/runtimes/trial` (HST-1, docs/agents/trial-runtime.md): a Runtime that Nexgile runs for a first
 * try, and beside it the release that somebody sent there (HST-2). Every member sees it. Who makes projects asks for it and opens it; who asked for it, or an Owner or Admin, ends it. Operators of Nexgile
 * see the trials of all organisations below, also where the switch of the organisation is off; for everybody else there is then no such page.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { StudioTrialLook, StudioTrialRelease } from '@nexgile/platform-client'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { STUDIO_PAGE } from '../layout'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { studioRuntimesPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { OperatorsCard, type Trials, useTrials } from './OperatorsCard'
import { ReleaseCard } from './ReleaseCard'
import { TrialCard } from './TrialCard'

const FLAG = 'studio.gaps.hst'
/** While something is under way, and otherwise. */
const LOOK_MS = { moving: 1_000, still: 15_000 }
const isMoving = (look: StudioTrialLook | null): boolean => ['making', 'waking', 'ending'].includes(look?.trial?.state ?? '') || look?.release?.state === 'waiting'

export interface HostedViewProps {
  look: StudioTrialLook | null
  /** Why the page could not be read. */
  error: unknown
  client: StudioClient
  orgId: string
  orgSlug: string
  now: number
  /** Null: whoever looks is no operator. */
  trials: Trials | null
  onRetry(): void
  /** What an action answered. */
  onChanged(look: StudioTrialLook): void
}

export function HostedView({ look, error, client, orgId, orgSlug, now, trials, onRetry, onChanged }: HostedViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.trial.title')
  const card = useRef<HTMLHeadingElement>(null)
  const way = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState<'ask' | 'wake' | 'send' | null>(null)
  /** Why the last press did nothing, on the card where it was. */
  const [refused, setRefused] = useState<{ on: 'trial' | 'release'; error: unknown } | null>(null)
  const [ends, setEnds] = useState<string | null>(null)
  const press = usePress()
  const once = useOnce()
  const params = { orgId }
  const act = async (what: 'ask' | 'wake' | 'send', change: () => Promise<void>) => {
    if (busy) return
    const now = press()
    setBusy(what)
    setRefused(null)
    try {
      await change()
      // the button is gone
      now.focus((what === 'send' ? way : card).current)
    } catch (error) {
      setRefused({ on: what === 'send' ? 'release' : 'trial', error })
      now.failed(error)
      onRetry()
    }
    setBusy(null)
  }
  const ask = () => act('ask', async () => onChanged(await once('ask', (idempotencyKey) => client.call('studio.trial.create', { params, body: {} }, { idempotencyKey }))))
  const wake = () => act('wake', async () => onChanged(await client.call('studio.trial.wake', { params, body: {} })))
  const send = ({ projectId, releaseId }: StudioTrialRelease) => act('send', async () => {
    const { sent } = await once(releaseId, (idempotencyKey) => client.call('studio.trial.send', { params: { ...params, projectId, releaseId }, body: {} }, { idempotencyKey }))
    onChanged({ ...look!, release: sent })
  })
  const why = (on: 'trial' | 'release') => (refused?.on === on ? refused.error : null)
  return (
    <div className={STUDIO_PAGE} data-studio-hosted="" data-ready={look || trials?.list ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioRuntimesPath(orgSlug)} className={PROJECT_BACK}>
          <ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.runtimes.title')}
        </ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.trial.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.trial.intro')}</p>
        </div>
      </header>
      <div className={look ? 'grid min-w-0 max-w-7xl items-start gap-4 xl:grid-cols-[minmax(0,13fr)_minmax(0,7fr)]' : 'max-w-5xl min-w-0'}>
        <div className="flex min-w-0 flex-col gap-4">
          {error !== null && <Problem error={error} onRetry={onRetry} />}
          {!look && !trials && error === null && <LoadingRows label={t('studio.trial.loading')} />}
          {look && <TrialCard look={look} orgId={orgId} orgSlug={orgSlug} now={now} heading={card} busy={busy === 'send' ? null : busy} refused={why('trial')} onAsk={() => void ask()} onWake={() => void wake()} onEnd={() => { setRefused(null); setEnds(look.trial!.id) }} />}
          {look && <p className="rounded-xl border border-info/40 bg-info-tint px-4 py-3 text-label wrap-anywhere sm:px-5" data-trial-made-up=""><strong className="font-semibold">{t('studio.trial.madeUp.title')}</strong> {t('studio.trial.madeUp.text')}</p>}
          {trials && <OperatorsCard client={client} trials={trials} />}
        </div>
        {look && <ReleaseCard look={look} orgId={orgId} orgSlug={orgSlug} heading={way} busy={busy === 'send'} refused={why('release')} onAgain={(release) => void send(release)} />}
      </div>
      {ends !== null && (
        <ConfirmDialog
          name="studio-trial-end" title={t('studio.trial.end.title')} description={<p>{t('studio.trial.end.text')}</p>} confirmLabel={t('studio.trial.end.do')} busyLabel={t('studio.runtimes.busy')} danger describe={studioProblem} onClose={() => setEnds(null)}
          onConfirm={async () => {
            const now = press()
            onChanged(await now.watch(client.call('studio.trial.end', { params, body: { trialId: ends } })))
            setEnds(null)
            requestAnimationFrame(() => now.focus(card.current))
          }}
        />
      )}
    </div>
  )
}

function Hosted({ client, isOn }: { client: StudioClient; isOn: boolean }) {
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.trial.get', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useRead(isOn ? read : null)
  // What was read last stays while it is read again, and when that fails
  const [kept, setKept] = useState<{ look: StudioTrialLook | null; error: unknown; at: number }>({ look: null, error: null, at: 0 })
  useEffect(() => {
    if (isOn && !reading) setKept((last) => ({ look: value ?? last.look, error, at: serverNow() }))
  }, [isOn, reading, value, error])
  usePeriodicRefresh(() => {
    if (isOn && !reading) again()
  }, isMoving(kept.look) ? LOOK_MS.moving : LOOK_MS.still)
  const switchedOff = kept.error !== null && studioProblem(kept.error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(orgId)
  }, [switchedOff, orgId])
  // With the switch off nobody said whether they are an operator: their own list says it
  const trials = useTrials(client, isOn ? kept.look?.may.operate === true : true)
  const isNobody = !isOn && statusOf(trials.error) === 404
  if (switchedOff || isNobody) return <FeatureDisabledPage flag={FLAG} />
  return (
    <HostedView
      {...kept} client={client} orgId={orgId} orgSlug={slug} now={kept.at} onRetry={again}
      trials={(isOn ? kept.look?.may.operate : trials.list !== null || trials.error !== null) ? trials : null}
      onChanged={(look) => {
        setKept({ look, error: null, at: serverNow() })
        // an answer that is still on its way is older than this one
        again()
      }}
    />
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function HostedPage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const state = useFlagOffByDefault(FLAG, orgId)
  if (state === 'wait') return <LoadingRows className="p-4 sm:p-8" label={t('studio.trial.loading')} />
  return <Hosted key={`${orgId} ${state}`} client={client} isOn={state === 'on'} />
}
