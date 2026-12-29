/**
 * Pieces every Automations page shows (SAG-04 step 8): the banner while the organisation's automations are paused
 * (on every Automations page, with a link to the organisation setting for those who may resume), an automation's
 * state, and a run's status with its reason.
 */
import { useTranslation } from 'react-i18next'
import type { Automation, AutomationRun, AutomationsPause } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { mayTakeOver, pauseWords, pendingWords, runReasonWords, runStatusTone, RUN_STATUS_KEYS, stateWords, timeIsPast, type StateTone } from './model'

const TONES: Record<StateTone, string> = {
  good: 'border-success/40 text-success',
  muted: 'border-border text-foreground/70',
  attention: 'border-accent/50 bg-accent/10 text-foreground',
}

/** A link that looks like the page's buttons (`page-parts`). */
export const LINK_BUTTON = 'inline-flex items-center justify-center rounded-md px-4 py-1.5 text-label font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background'

/** The organisation's settings page of Pause all. */
export function orgAutomationsSettingsPath(orgSlug: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/settings/automations`
}

/** Shown on every Automations page while the organisation's automations are paused. */
export function PauseBanner({ pause, orgSlug }: { pause: AutomationsPause; orgSlug: string }) {
  const { t, i18n } = useTranslation()
  const words = pauseWords(pause, i18n.language || 'en', t('specs.automations.person.deleted'))
  if (!words) return null
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-label-sm" data-automations-paused="">
      <span>{t(words.key, words.values)}</span>
      <ShellLink href={orgAutomationsSettingsPath(orgSlug)} className="underline underline-offset-2" data-automations-paused-settings="">
        {t('specs.automations.banner.settings')}
      </ShellLink>
    </div>
  )
}

export function StateBadge({ automation }: { automation: Pick<Automation, 'state' | 'pausedReason'> }) {
  const { t } = useTranslation()
  const words = stateWords(automation)
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES[words.tone]}`} data-automation-state={automation.state}>
      {t(words.key)}
    </span>
  )
}

/** In a list: whether it is on, and "Its time is past" in the place of "On" when nothing starts it any more. */
export function StateInList({ automation }: { automation: Automation }) {
  const { t } = useTranslation()
  if (!timeIsPast(automation)) return <StateBadge automation={automation} />
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES.attention}`} title={t('specs.automations.list.timePast')} data-automation-over="">{t('specs.automations.detail.timePast')}</span>
}

/** In a list: who is asked to press Take over. */
export function PendingBadge({ automation, me }: { automation: Automation; me: string | null }) {
  const { t } = useTranslation()
  const deleted = t('specs.automations.person.deleted')
  const isMe = mayTakeOver(automation, me)
  const words = pendingWords(automation, isMe, deleted)
  if (!words) return null
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES.attention}`} title={t(words.key, words.values)} data-automation-pending={automation.pendingRunAs?.userId}>
      {isMe ? t('specs.automations.list.waitsForYou') : t('specs.automations.list.waitsFor', { person: automation.pendingRunAs?.name ?? deleted })}
    </span>
  )
}

export function RunStatusBadge({ status, asks = false }: { status: AutomationRun['status']; asks?: boolean }) {
  const { t } = useTranslation()
  const isAsking = asks && status === 'running'
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES[runStatusTone(isAsking ? 'waiting' : status)]}`} data-run-status={status} data-run-asks={isAsking || undefined}>
      {t(isAsking ? 'specs.automations.runStatus.asks' : RUN_STATUS_KEYS[status])}
    </span>
  )
}

/** AUTO-3: a run a person started with Test on a real record. */
export function TestRunBadge() {
  const { t } = useTranslation()
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-accent/50 bg-accent/10 px-2 py-0.5 text-label-sm text-foreground" data-run-test="">
      {t('specs.automations.run.testBadge')}
    </span>
  )
}

/** Why a run ended as it did, or nothing. */
export function RunReason({ run }: { run: Pick<AutomationRun, 'status' | 'skippedReason' | 'errorCode' | 'webhookStatus'> & { threadRef?: AutomationRun['threadRef'] } }) {
  const { t } = useTranslation()
  const words = runReasonWords(run)
  if (!words) return null
  return (
    <span className="text-foreground/70" data-run-reason={run.skippedReason ?? run.errorCode ?? ''}>
      {t(words.key, words.values)}
    </span>
  )
}
