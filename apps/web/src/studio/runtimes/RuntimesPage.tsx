/**
 * The connected Runtimes, `/o/:orgSlug/studio/runtimes` (STU-12, docs/agents/connect-studio.md): each with its areas, its last contact, its
 * version and what is wrong there. Every member sees them. Owners and Admins connect one, and take a key back at once.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../server-clock'
import { LoadingRows } from '../../shell/LoadingState'
import { STUDIO_PAGE } from '../layout'
import { guideAddress } from '@nexgile/agent-spec/guides'
import { ArrowLeft, Cable, ExternalLink } from 'lucide-react'
import { memberAllows, type StudioRuntime, type StudioRuntimeList } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { LINK, Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useGap } from '../gaps'
import { studioHostedPath, studioPath, studioTrialPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { ConnectDialog, RuntimeDialog, type RuntimeAction } from './dialogs'
import { RuntimeCard } from './RuntimeCard'
import { WhatIsSent } from './WhatIsSent'

/** A Runtime asks about every half minute. */
const REFRESH_MS = 15_000

export interface RuntimesViewProps {
  list: StudioRuntimeList | null
  error: unknown
  client: StudioClient
  orgId: string
  orgSlug: string
  mayManage: boolean
  /** Nexgile runs one for a first try (HST-1). */
  offersTrial: boolean
  /** Nexgile runs one for real work (RDY-6), or offers to. */
  offersHosted?: boolean
  /** The list of everything that a Runtime sends here (FIN-3), behind its switch. */
  whatIsSent?: 'wait' | 'on' | 'off'
  now: number
  onRetry(): void
  onConnect(): void
  onAction(runtime: StudioRuntime, action: RuntimeAction): void
}

export function RuntimesView({ list, error, client, orgId, orgSlug, mayManage, offersTrial, offersHosted = false, whatIsSent = 'off', now, onRetry, onConnect, onAction }: RuntimesViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.runtimes.title')
  const connect = mayManage && <PrimaryButton onClick={onConnect} className={HEADER_ACTION} data-connect-runtime=""><Cable className="size-4" aria-hidden="true" />{t('studio.runtimes.connect')}</PrimaryButton>
  const link = 'inline-flex min-h-10 items-center text-label font-medium text-accent hover:text-foreground'
  const byUs = (offersTrial || offersHosted) && (
    <>
      {offersHosted && <ShellLink href={studioHostedPath(orgSlug)} className={link} data-hosted-link="">{t('studio.hosted.title')}</ShellLink>}
      {offersTrial && <ShellLink href={studioTrialPath(orgSlug)} className={link} data-trial-link="">{t('studio.trial.title')}</ShellLink>}
    </>
  )
  return (
    <div className={STUDIO_PAGE} data-studio-runtimes={list?.runtimes.length} data-ready={list ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}>
          <ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}
        </ShellLink>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 sm:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 basis-96 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.runtimes.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.runtimes.intro')}</p>
          </div>
          {list && list.runtimes.length > 0 && (connect || byUs) && <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">{byUs}{connect}</div>}
        </div>
        {whatIsSent !== 'off' && <div className="mt-4" data-answer-waits={whatIsSent === 'wait' ? '' : undefined}>{whatIsSent === 'on' && <WhatIsSent />}</div>}
      </header>
      {error !== null && <Problem error={error} onRetry={onRetry} />}
      {!list && error === null && <LoadingRows label={t('studio.runtimes.loading')} />}
      {list && list.runtimes.length === 0 && (
        <section aria-labelledby="studio-no-runtimes" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-6 text-center shadow-lift-1 sm:px-8 sm:py-10">
          <span className="grid size-14 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Cable aria-hidden="true" className="size-7" strokeWidth={1.75} /></span>
          <h2 id="studio-no-runtimes" className="text-label-lg font-semibold">{t('studio.runtimes.emptyTitle')}</h2>
          <p className="max-w-md text-label text-muted-foreground">{mayManage ? t('studio.runtimes.emptyManage') : t('studio.runtimes.emptyView')}</p>
          {mayManage && <a href={guideAddress('install')} target="_blank" rel="noreferrer noopener" className={`${LINK} inline-flex items-center gap-1`} data-how-to-install="">{t('studio.runtimes.emptyHow')}<ExternalLink aria-hidden="true" className="size-3.5" /></a>}
          {connect}
          {byUs && <p className="flex max-w-md flex-col items-center text-label text-muted-foreground">{t('studio.runtimes.noServer')}{byUs}</p>}
        </section>
      )}
      {list && list.runtimes.length > 0 && (
        <ul role="list" className="grid min-w-0 items-start gap-4 xl:grid-cols-2" aria-label={t('studio.runtimes.title')}>
          {list.runtimes.map((runtime) => <RuntimeCard key={runtime.id} runtime={runtime} client={client} orgId={orgId} orgSlug={orgSlug} mayManage={mayManage} now={now} onAction={(action) => onAction(runtime, action)} onPlaced={onRetry} />)}
        </ul>
      )}
    </div>
  )
}

/** What Nexgile runs for this organisation. The switch is one for both kinds, and an installation can have a place for one of them, for both or for none. */
function useByUs(client: StudioClient, orgId: string): { trial: boolean; hosted: boolean } {
  const isOn = useGap('hst', orgId)
  const trial = useCallback((signal: AbortSignal) => client.call('studio.trial.get', { params: { orgId } }, { signal }), [client, orgId])
  const hosted = useCallback((signal: AbortSignal) => client.call('studio.hosted.get', { params: { orgId } }, { signal }), [client, orgId])
  const [one, other] = [useRead(isOn ? trial : null), useRead(isOn ? hosted : null)]
  // Nobody knows whether it is offered: the way there stays, and its page says what there is
  const isUnknown = (error: unknown) => error !== null && studioProblem(error).switchedOff !== true
  return { trial: one.value !== null || isUnknown(one.error), hosted: other.value !== null ? other.value.hosted !== null || other.value.offer.regions.length > 0 : isUnknown(other.error) }
}

function Runtimes({ client }: { client: StudioClient }) {
  const org = useCurrentOrg()
  const { trial: offersTrial, hosted: offersHosted } = useByUs(client, org.orgId)
  const whatIsSent = useFlagOffByDefault('studio.gaps.org', org.orgId)
  const read = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId: org.orgId } }, { signal }), [client, org.orgId])
  const { value, error, reading, again } = useRead(read)
  // What was read last stays while the list is read again, and when that fails
  const [kept, setKept] = useState<{ list: StudioRuntimeList | null; error: unknown; at: number }>({ list: null, error: null, at: 0 })
  useEffect(() => {
    if (!reading) setKept((last) => ({ list: value ?? last.list, error, at: serverNow() }))
  }, [reading, value, error])
  usePeriodicRefresh(() => {
    if (!reading) again()
  }, REFRESH_MS)
  const switchedOff = kept.error !== null && studioProblem(kept.error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(org.orgId)
  }, [switchedOff, org.orgId])
  // The Runtime as it was when the dialog opened. When somebody removes it meanwhile, the dialog's button says so
  const [open, setOpen] = useState<{ action: RuntimeAction; runtime: StudioRuntime } | 'connect' | null>(null)
  if (switchedOff) return <FeatureDisabledPage flag="studio.enabled" />
  const common = { client, orgId: org.orgId, onChanged: again, onClose: () => setOpen(null) }
  return (
    <>
      <RuntimesView
        {...kept} {...common} orgSlug={org.slug} mayManage={memberAllows(org, 'studio.runtime.manage')} offersTrial={offersTrial} offersHosted={offersHosted} whatIsSent={whatIsSent} now={kept.at} onRetry={again}
        onConnect={() => setOpen('connect')} onAction={(runtime, action) => setOpen({ runtime, action })}
      />
      {open === 'connect' && <ConnectDialog {...common} runtimes={kept.list?.runtimes ?? []} />}
      {typeof open === 'object' && open && <RuntimeDialog {...common} {...open} />}
    </>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function RuntimesPage({ client = platform }: { client?: StudioClient }) {
  return <Runtimes key={useCurrentOrg().orgId} client={client} />
}
