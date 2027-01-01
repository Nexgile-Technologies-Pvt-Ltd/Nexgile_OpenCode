/**
 * The organisation's **Pause all automations**, `/o/:orgSlug/settings/automations` (SAG-04 steps 6 and 8, a WEB-07
 * settings page): every member sees whether the organisation's automations run; Owners and Admins pause them (asked
 * once more inline, no browser dialog: new runs are skipped and queued or running ones canceled within a minute) and
 * resume them. While paused, every project's Automations pages show the banner, which links here.
 *
 * Below it: the ready agent that looks into alarms (AUT-6, LookIntoAlerts.tsx), and which tickets start the agent, for each project of a tracker that Specs follows (DOR-7, TicketStarts.tsx).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CirclePause, CirclePlay, Pause, Play, Zap } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useTranslation } from 'react-i18next'
import type { AutomationsPause } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { SettingsGuide } from '../../settings/components/SettingsGuide'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { LookIntoAlerts } from './LookIntoAlerts'
import { pauseWords } from './model'
import { TICKET_AGENTS_FLAG } from './ticket-starts-model'
import { TicketStarts } from './TicketStarts'

export interface OrgAutomationsViewProps {
  pause: AutomationsPause
  canPause: boolean
  confirming: boolean
  busy: boolean
  /** Runs Pause all canceled, once pressed. */
  canceled: number | null
  problem: SpecsProblem | null
  onAskPause(): void
  onPause(): void
  onCancel(): void
  onResume(): void
}

export function OrgAutomationsView(p: OrgAutomationsViewProps) {
  const { t, i18n } = useTranslation()
  const words = pauseWords(p.pause, i18n.language || 'en', t('specs.automations.person.deleted'))
  // Each step takes the button that was pressed away: whoever works with the keyboard goes on at the next one
  const panel = useRef<HTMLDivElement>(null)
  const step = p.pause ? 'paused' : p.confirming ? 'confirming' : 'running'
  const shown = useRef(step)
  useEffect(() => {
    // while it works the next button cannot take the focus yet
    if (p.busy || shown.current === step) return
    shown.current = step
    if (isFocusLost()) panel.current?.querySelector<HTMLElement>('[data-org-automations-step]')?.focus()
  }, [step, p.busy])
  return (
    <div ref={panel} data-org-automations={p.pause ? 'paused' : 'running'}>
      <SettingsCard
        id="settings-automation-status"
        icon={Zap}
        accent
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('specs.automations.org.status')}
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label-sm font-medium ${p.pause ? 'bg-fill-selected text-secondary' : 'bg-success-tint text-success'}`}>
              {p.pause ? <CirclePause aria-hidden="true" className="size-4" /> : <CirclePlay aria-hidden="true" className="size-4" />}
              {t(p.pause ? 'specs.automations.org.pausedLabel' : 'specs.automations.org.activeLabel')}
            </span>
          </span>
        }
        action={p.canPause && (p.pause ? (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" disabled={p.busy} onClick={p.onResume} data-org-automations-resume="" data-org-automations-step="">
            <Play className="size-4" aria-hidden="true" />
            {t('specs.automations.org.resume')}
          </PrimaryButton>
        ) : !p.confirming && (
          <DangerButton className="min-h-9 gap-2 max-sm:w-full" disabled={p.busy} onClick={p.onAskPause} data-org-automations-pause="" data-org-automations-step="">
            <Pause className="size-4" aria-hidden="true" />
            {t('specs.automations.org.pause')}
          </DangerButton>
        ))}
        footer={!p.pause && !p.confirming && <p className="text-label-sm leading-relaxed text-secondary">{t('specs.automations.org.pauseHint')}</p>}
      >
        <p role="status" className="text-label-sm font-medium" data-org-automations-state="">
          {words ? t(words.key, words.values) : t('specs.automations.org.running')}
        </p>
        {p.canceled !== null && p.pause && (
          <p className="text-label-sm text-secondary" data-org-automations-canceled={p.canceled}>
            {t('specs.automations.org.canceled', { count: p.canceled })}
          </p>
        )}
        <SpecsProblemNotice problem={p.problem} />
        {!p.canPause && (
          <p className="text-label-sm text-secondary" data-org-automations-readonly="">{t('specs.automations.org.adminsOnly')}</p>
        )}
        {p.canPause && !p.pause && p.confirming && (
          <Notice tone="info">
            <span
              className="flex flex-col gap-2"
              role="group"
              aria-label={t('specs.automations.org.confirm')}
              onKeyDown={event => {
                if (event.key === 'Escape' && !p.busy) p.onCancel()
              }}
            >
              <span>{t('specs.automations.org.confirm')}</span>
              <span className="flex flex-wrap gap-2">
                <DangerButton disabled={p.busy} onClick={p.onPause} data-org-automations-pause-confirm="">
                  {t('specs.automations.org.pauseYes')}
                </DangerButton>
                <SecondaryButton disabled={p.busy} onClick={p.onCancel} data-org-automations-step="">
                  {t('common.cancel')}
                </SecondaryButton>
              </span>
            </span>
          </Notice>
        )}
      </SettingsCard>
    </div>
  )
}

type Loaded = { status: 'loading' } | { status: 'ready'; pause: AutomationsPause; canPause: boolean } | { status: 'error'; error: unknown }

export function OrgAutomationsPanel({ orgId, client }: { orgId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [canceled, setCanceled] = useState<number | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)

  const load = useCallback(async () => {
    try {
      const answer = await client.call('specs.automations.pauseState', { params: { orgId } })
      setLoaded({ status: 'ready', pause: answer.orgPause, canPause: answer.canPause })
    } catch (error) {
      setLoaded({ status: 'error', error })
    }
  }, [client, orgId])
  useEffect(() => {
    void load()
  }, [load])

  const act = async (op: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await op()
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  if (loaded.status === 'loading') return <SkeletonRows rows={2} label={t('specs.automations.loading')} />
  if (loaded.status === 'error') return <SpecsProblemNotice problem={specsProblem(loaded.error)} onRetry={() => void load()} />
  return (
    <OrgAutomationsView
      pause={loaded.pause}
      canPause={loaded.canPause}
      confirming={confirming}
      busy={busy}
      canceled={canceled}
      problem={problem}
      onAskPause={() => setConfirming(true)}
      onCancel={() => setConfirming(false)}
      onPause={() =>
        void act(async () => {
          const answer = await client.call('specs.automations.pauseAll', { params: { orgId } })
          setConfirming(false)
          setCanceled(answer.canceledRuns)
          setLoaded({ status: 'ready', pause: answer.orgPause, canPause: loaded.canPause })
        })
      }
      onResume={() =>
        void act(async () => {
          const answer = await client.call('specs.automations.resumeAll', { params: { orgId } })
          setCanceled(null)
          setLoaded({ status: 'ready', pause: answer.orgPause, canPause: loaded.canPause })
        })
      }
    />
  )
}

export default function OrgAutomationsPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  // all are off by default: nothing of it shows before the platform said that they are on
  const [hasAgents, canStart, hasIncidents] = [useSetFlag(TICKET_AGENTS_FLAG, org.orgId), useSetFlag('cloud.start_outside', org.orgId), useSetFlag('cloud.incident_agent', org.orgId)]
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('specs.automations.org.title')}>{t('specs.automations.org.intro')} <SettingsGuide guide="automations" section="what-an-owner-or-admin-decides" /></SettingsPageHeading>
      <OrgAutomationsPanel key={org.orgId} orgId={org.orgId} client={platform} />
      {hasIncidents && <LookIntoAlerts key={`alerts:${org.orgId}`} orgId={org.orgId} orgSlug={org.slug} client={platform} />}
      {hasAgents && canStart && <TicketStarts key={`tickets:${org.orgId}`} orgId={org.orgId} orgSlug={org.slug} client={platform} />}
    </SettingsColumn>
  )
}
