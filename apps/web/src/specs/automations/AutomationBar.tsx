/**
 * The page of one automation and the page of one of its runs: what stands in the page's bar, beside the form
 * and in the dialog that asks before an automation is deleted (docs/specs/automations.md#the-page-of-one-automation).
 *
 * The bar says whether it is on and when it runs next, and holds **Run now** and **Turn on** or **Turn off**; its menu holds the
 * runs, the test, the way back to all automations and **Delete**. The panel **In short** stands beside the form, so the page
 * begins with what the automation does.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, FlaskConical, List, Play, Power, Trash2, UserRound, Zap } from 'lucide-react'
import type { Automation, AutomationRun, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatRelative } from '../../format'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { PageBar, type PageBarState } from '../components/PageBar'
import { SPECS_SECTION } from '../components/specs-styles'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { automationPath, automationRunsPath, automationsPath } from '../paths'
import { automationProblem, isTurnedOn, RUN_STATUS_KEYS, stateWords, timeIsPast, type StateTone } from './model'

const BAR_TONES: Record<StateTone, NonNullable<PageBarState['tone']>> = { good: 'good', muted: 'neutral', attention: 'wait' }

/** The fact beside the state: when it runs next, or that its one time is over. One that waits for an event has none. */
export function nextRunWords(a: Pick<Automation, 'state' | 'nextRunAt' | 'triggers' | 'trigger'>, now: number, locale: string): { key: string; values?: Record<string, string> } | null {
  if (a.nextRunAt && a.state === 'active') return { key: 'specs.automations.list.nextRun', values: { when: formatRelative(a.nextRunAt, now, { locale }) } }
  return timeIsPast(a) ? { key: 'specs.automations.detail.timePast' } : null
}

export interface AutomationBarProps {
  org: CurrentOrg
  project: SpecProjectDetail
  title: string
  /** Null on the page of a new one, and until it is read. */
  automation: Automation | null
  /** It is being read. */
  waits: boolean
  canManage: boolean
  busy: boolean
  now: number
  onToggle(): void
  onRunNow(): void
  onDelete(): void
}

/**
 * The test stands beside the form, or below it where the page is narrow: a press on its entry leads there, once the menu is gone.
 * On a phone that is a sheet which holds the focus until then.
 */
function goToTest(): void {
  const until = performance.now() + 2_000
  const go = () => {
    if (document.querySelector('[data-page-bar-entries]') && performance.now() < until) return void requestAnimationFrame(go)
    const test = document.querySelector<HTMLElement>('[data-automation-test]')
    test?.scrollIntoView({ block: 'nearest' })
    test?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  }
  requestAnimationFrame(go)
}

export function AutomationBar({ org, project, title, automation: a, waits, canManage, busy, now, onToggle, onRunNow, onDelete }: AutomationBarProps) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [search, agent] = useSearchAndAgent(org, project)
  const state = a && stateWords(a)
  const next = a && nextRunWords(a, now, i18n.language || 'en')
  const manages = a !== null && canManage
  // a paused automation is still enabled: Turn on ends the pause
  const isOn = a !== null && isTurnedOn(a)
  return (
    <PageBar
      title={title}
      headingRef={heading}
      state={a && state && {
        label: t(state.key),
        control: <span data-automation-state={a.state}>{t(state.key)}</span>,
        tone: BAR_TONES[state.tone],
      }}
      fact={next && t(next.key, next.values)}
      waits={waits}
      actions={
        manages
          ? [
              { id: 'run', label: t('specs.automations.detail.runNow'), icon: Play, busy, data: { 'data-automation-run-now': '' }, onSelect: onRunNow },
              { id: 'toggle', label: t(isOn ? 'specs.automations.detail.turnOff' : 'specs.automations.detail.turnOn'), icon: Power, primary: !isOn, busy, data: { 'data-automation-toggle': isOn ? 'off' : 'on' }, onSelect: onToggle },
            ]
          : [search, agent]
      }
      menu={[
        {
          id: 'goTo',
          label: t('specs.automations.home.goTo'),
          entries: [
            a && { id: 'runs', label: t('specs.automations.detail.itsRuns'), icon: List, href: automationRunsPath(org.slug, project.key, { automationId: a.id }) },
            manages && { id: 'test', label: t('specs.automations.detail.goToTest'), icon: FlaskConical, data: { 'data-automation-go-to-test': '' }, onSelect: goToTest },
            { id: 'all', label: t('specs.automations.back'), icon: Zap, href: automationsPath(org.slug, project.key), data: { 'data-automations-back': '' } },
            manages && search,
            manages && agent,
          ],
        },
        { id: 'delete', entries: [manages && { id: 'delete', label: t('specs.automations.detail.deleteYes'), icon: Trash2, danger: true, busy, data: { 'data-automation-delete': '' }, onSelect: onDelete }] },
      ]}
    />
  )
}

/** Beside the form: what starts it, in full, and whom it runs as. The state and the next run stand in the bar. */
export function AutomationInShort({ automation: a, triggers, count }: { automation: Automation; triggers: string; count: number }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={SPECS_SECTION} data-automation-controls="">
      <h2 id={id} className="text-label-lg font-semibold">{t('specs.automations.detail.inShort')}</h2>
      <p className="flex min-w-0 items-start gap-2 text-label-sm">
        <CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />
        <span className="min-w-0 break-words" data-automation-summary="" data-automation-triggers={count}>{triggers}</span>
      </p>
      <p className="flex min-w-0 items-start gap-2 text-label-sm">
        <UserRound aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />
        <span className="min-w-0 break-words" data-automation-run-as="">
          {a.runAs ? t('specs.automations.detail.runAs', { person: a.runAs.name ?? t('specs.automations.person.deleted') }) : t('specs.automations.runAs.nobody')}
        </span>
      </p>
      {timeIsPast(a) && <p className="text-label-sm text-foreground/75" data-automation-over="">{t('specs.automations.list.timePast')}</p>}
    </section>
  )
}

/** `onDelete` throws when it is refused: the dialog stays and says why. */
export function DeleteAutomationDialog({ name, onDelete, onClose }: { name: string; onDelete(): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="delete-automation"
      title={t('specs.automations.detail.deleteConfirm', { name })}
      description={<p>{t('specs.automations.detail.deleteText')}</p>}
      confirmLabel={t('specs.automations.detail.deleteYes')}
      busyLabel={t('specs.automations.detail.deleting')}
      danger
      describe={automationProblem}
      onConfirm={onDelete}
      onClose={onClose}
    />
  )
}

const RUN_TONES: Record<AutomationRun['status'], NonNullable<PageBarState['tone']>> = {
  queued: 'neutral',
  running: 'accent',
  waiting: 'wait',
  succeeded: 'good',
  failed: 'bad',
  skipped: 'neutral',
  canceled: 'neutral',
}

/** `run` is null until it is read. */
export function AutomationRunBar({ org, project, title, run, automation, now }: { org: CurrentOrg; project: SpecProjectDetail; title: string; run: AutomationRun | null; automation: Pick<Automation, 'id' | 'name'> | null; now: number }) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const [search, agent] = useSearchAndAgent(org, project)
  const status = run && t(RUN_STATUS_KEYS[run.status])
  return (
    <PageBar
      title={title}
      headingRef={heading}
      state={run && status ? { label: status, control: <span data-run-status={run.status}>{status}</span>, tone: RUN_TONES[run.status] } : null}
      fact={run && (relativeTime(run.createdAt, now, i18n.language || 'en') ?? null)}
      actions={[
        automation && { id: 'automation', label: t('specs.automations.runsPage.openAutomation'), icon: Zap, href: automationPath(org.slug, project.key, automation.id), data: { 'data-run-back': '' } },
        agent,
      ]}
      menu={[
        {
          id: 'goTo',
          label: t('specs.automations.home.goTo'),
          entries: [
            automation && { id: 'runs', label: t('specs.automations.detail.itsRuns'), icon: List, href: automationRunsPath(org.slug, project.key, { automationId: automation.id }) },
            { id: 'all', label: t('specs.automations.back'), icon: Zap, href: automationsPath(org.slug, project.key) },
            search,
          ],
        },
      ]}
    />
  )
}
