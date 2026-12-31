/**
 * "Runtime hosted by Nexgile", `/o/:orgSlug/studio/runtimes/hosted` (RDY-6, docs/agents/hosted-runtime.md): a Runtime for real work with machines, a database, files and keys of its own, in a region
 * that the customer chooses. It is another kind than the trial (`../HostedPage.tsx`), which has a page of its own. Everybody who sees Studio sees how it is; an Owner orders and ends it, and Owners and Admins
 * say how people come in and what it reaches.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import type { StudioHosted, StudioHostedLook } from '@nexgile/platform-client'
import { DangerButton, Notice, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { Problem, SaidHere } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { STUDIO_PAGE } from '../../layout'
import { focusLater } from '../../meanwhile'
import { studioHostedMovePath, studioRuntimesPath } from '../../paths'
import { studioProblem } from '../../studio-errors'
import { CopiesColumn } from '../copies/CopiesColumn'
import { TAG } from '../TrialCard'
import { WatchColumn } from '../watch/WatchColumn'
import { AddAddressDialog, AddressDialog, DomainDialog, KeyDialog, RenewDialog, SignInDialog, SizeDialog } from './dialogs'
import { EndDialog, EndedCard, type GoTo, LeavingCard, StayDialog } from './EndCard'
import { OrderCard } from './OrderCard'
import { HostedSettingsDialog } from './settings-text'
import { StepsCard } from './StepsCard'
import { type HostedDialog, WhereCard } from './WhereCard'
import { PROBLEMS, STATES, stepsOf, STOPS, THEIRS } from './words'

const FLAG = 'studio.gaps.hst'
/** While we work on it, while somebody of the customer has something to do, and otherwise. */
const LOOK_MS = { moving: 1_000, waits: 5_000, still: 15_000 }

export function lookAgainAfter(hosted: StudioHosted | null): number {
  if (!hosted || hosted.state === 'ended' || hosted.state === 'stopped') return LOOK_MS.still
  if (hosted.takesOver || hosted.state === 'changing' || hosted.state === 'ending' || (hosted.state === 'leaving' && !hosted.leaving?.export) || hosted.domain?.state === 'certificate') return LOOK_MS.moving
  const steps = stepsOf(hosted)
  return hosted.state === 'leaving' ? LOOK_MS.still : steps.some(({ how }) => how === 'ours') ? LOOK_MS.moving : hosted.domain?.state === 'waiting' || steps.some(({ how }) => how !== 'done') ? LOOK_MS.waits : LOOK_MS.still
}

/** What stands in its way, above everything else. */
function Trouble({ hosted, mayManage, onOpen }: { hosted: StudioHosted; mayManage: boolean; onOpen(dialog: HostedDialog): void }) {
  const { t } = useTranslation()
  const { state, stopped, problem, takesOver } = hosted
  const text = stopped ? STOPS[stopped] : state === 'ending' && !problem ? 'studio.hosted.endingText' : state === 'changing' && !problem ? 'studio.hosted.changingText' : problem ? PROBLEMS[problem] : takesOver ? 'studio.hosted.takesOverText' : null
  return (
    <SaidHere>
      {text && (
        <Notice tone={stopped || (problem && THEIRS.has(problem)) ? 'error' : 'info'}>
          <span className="block" data-hosted-trouble={stopped ?? problem ?? (takesOver ? 'takes_over' : state)}>{t(text)}</span>
          {!stopped && problem === 'settings' && mayManage && <SecondaryButton onClick={() => onOpen('settings')} className="mt-2" data-hosted-action="repair">{t('studio.hosted.settings.open')}</SecondaryButton>}
        </Notice>
      )}
    </SaidHere>
  )
}

export interface RealHostedViewProps {
  look: StudioHostedLook | null
  /** Why the page could not be read. */
  error: unknown
  client: StudioClient
  orgId: string
  orgSlug: string
  onRetry(): void
  /** What an action answered. */
  onLook(look: StudioHostedLook): void
  goTo?: GoTo
}

export function RealHostedView({ look, error, client, orgId, orgSlug, onRetry, onLook, goTo }: RealHostedViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.hosted.title')
  const title = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<HostedDialog | { address: string } | null>(null)
  const hosted = look && look.hosted?.state !== 'ended' ? look.hosted : null
  const over = look?.hosted?.state === 'ended' ? look.hosted : null
  const close = () => setDialog(null)
  const common = hosted && { client, orgId, hosted, onLook, onClose: close }
  // where the page goes on when the button that was pressed is gone
  const andGoOn = (next: StudioHostedLook) => {
    const focus = focusLater()
    onLook(next)
    requestAnimationFrame(() => focus(title.current?.querySelector('h1')))
  }
  const open = dialog !== null && common
  const [mayOrder, mayManage] = [look?.may.order === true, look?.may.manage === true]
  const isDone = hosted !== null && stepsOf(hosted).every(({ how }) => how === 'done')
  const showsSteps = hosted !== null && !isDone && (hosted.state === 'making' || hosted.state === 'ready' || hosted.state === 'changing')
  const hasTwoCards = showsSteps || hosted?.state === 'leaving'
  const hasWorked = hosted !== null && hosted.readyAt !== null
  return (
    <div className={STUDIO_PAGE} data-studio-real-hosted={look ? (look.hosted?.state ?? 'none') : undefined} data-ready={look ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioRuntimesPath(orgSlug)} className={PROJECT_BACK}>
          <ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.runtimes.title')}
        </ShellLink>
        <div ref={title} className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 max-w-5xl flex-1 basis-80 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.hosted.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.hosted.intro')}</p>
          </div>
          {hosted && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SaidHere><span className={`${TAG} ${STATES[hosted.state].look}`} data-hosted-state={hosted.state}>{t(STATES[hosted.state].word)}</span></SaidHere>
              {hosted.state === 'ready' && (
                <a href={hosted.address} target="_blank" rel="noopener" className={`${PRIMARY_BUTTON_CLASS} min-h-10 gap-2`} data-hosted-action="open">
                  <ExternalLink aria-hidden="true" className="size-4" />{t('studio.hosted.open')}<span className="sr-only"> {t('studio.trial.newTab')}</span>
                </a>
              )}
              {mayOrder && hasWorked && (hosted.state === 'ready' || hosted.state === 'changing') && <ShellLink href={studioHostedMovePath(orgSlug)} className={`${SECONDARY_BUTTON_CLASS} min-h-10`} data-hosted-action="move">{t('studio.hosted.leave.button')}</ShellLink>}
              {mayOrder && !hasWorked && hosted.state !== 'ending' && <SecondaryButton onClick={() => setDialog('end')} className="min-h-10" data-hosted-action="cancel">{t('studio.hosted.end.cancel')}</SecondaryButton>}
              {mayOrder && hasWorked && hosted.state === 'stopped' && <DangerButton onClick={() => setDialog('end')} className="min-h-10" data-hosted-action="end">{t('studio.hosted.end.button')}</DangerButton>}
            </div>
          )}
        </div>
      </header>
      {error !== null && <Problem error={error} onRetry={onRetry} />}
      {!look && error === null && <LoadingRows label={t('studio.hosted.loading')} />}
      {hosted && <Trouble hosted={hosted} mayManage={mayManage} onOpen={setDialog} />}
      {hosted && (
        <div className={`grid min-w-0 items-start gap-4 ${hasWorked ? 'lg:grid-cols-2 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)]' : hasTwoCards ? 'lg:grid-cols-2' : 'max-w-3xl'}`}>
          <div className={hasWorked ? 'flex min-w-0 flex-col gap-4' : 'contents'}>
            {hosted.state === 'leaving' && <LeavingCard client={client} orgId={orgId} hosted={hosted} may={look!.may} onOpen={setDialog} goTo={goTo} />}
            {showsSteps && <StepsCard hosted={hosted} orgSlug={orgSlug} mayManage={mayManage} onSignIn={() => setDialog('signIn')} />}
            <WhereCard hosted={hosted} offer={look!.offer} may={look!.may} onOpen={setDialog} onAddress={(address) => setDialog({ address })} />
          </div>
          {hasWorked && <CopiesColumn client={client} orgId={orgId} orgSlug={orgSlug} hosted={hosted} may={look!.may} onMoved={onRetry} />}
          {hasWorked && <WatchColumn client={client} orgId={orgId} orgSlug={orgSlug} hosted={hosted} may={look!.may} />}
        </div>
      )}
      {look && !hosted && (
        <div className="flex min-w-0 max-w-3xl flex-col gap-4">
          {over && <EndedCard hosted={over} />}
          <OrderCard client={client} orgId={orgId} look={look} onOrdered={andGoOn} />
        </div>
      )}
      {open && typeof dialog === 'object' && <AddressDialog {...open} address={dialog.address} mayChange={mayManage && hosted!.state !== 'leaving' && hosted!.state !== 'ending'} />}
      {open && dialog === 'size' && <SizeDialog {...open} />}
      {open && dialog === 'key' && <KeyDialog {...open} offer={look!.offer} />}
      {open && dialog === 'renew' && <RenewDialog {...open} />}
      {open && dialog === 'signIn' && <SignInDialog {...open} />}
      {open && dialog === 'address' && <AddAddressDialog {...open} />}
      {open && dialog === 'domain' && <DomainDialog {...open} />}
      {open && dialog === 'settings' && <HostedSettingsDialog client={client} orgId={orgId} hosted={open.hosted} onSaved={onRetry} onClose={close} />}
      {open && dialog === 'stay' && <StayDialog {...open} onLook={andGoOn} />}
      {open && dialog === 'end' && <EndDialog {...open} onLook={andGoOn} orgSlug={orgSlug} />}
    </div>
  )
}

function RealHosted({ client }: { client: StudioClient }) {
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.hosted.get', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useRead(read)
  // What was read last stays while it is read again, and when that fails
  const [kept, setKept] = useState<{ look: StudioHostedLook | null; error: unknown }>({ look: null, error: null })
  useEffect(() => {
    if (!reading) setKept((last) => ({ look: value ?? last.look, error }))
  }, [reading, value, error])
  usePeriodicRefresh(() => {
    if (!reading) again()
  }, lookAgainAfter(kept.look?.hosted ?? null))
  // also when this installation runs none for the organisation
  const switchedOff = kept.error !== null && studioProblem(kept.error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(orgId)
  }, [switchedOff, orgId])
  if (switchedOff) return <FeatureDisabledPage flag={FLAG} />
  return (
    <RealHostedView
      {...kept} client={client} orgId={orgId} orgSlug={slug} onRetry={again}
      onLook={(look) => {
        setKept({ look, error: null })
        // an answer that is still on its way is older than this one
        again()
      }}
    />
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function RealHostedPage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const state = useFlagOffByDefault(FLAG, orgId)
  if (state === 'wait') return <LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.loading')} />
  if (state !== 'on') return <FeatureDisabledPage flag={FLAG} />
  return <RealHosted key={orgId} client={client} />
}
