/**
 * `/o/<slug>/settings/setup` (docs/cloud/setup.md): what is left to set up, in any order, for owners and administrators.
 * The company sign-in, the Git host and the limits can be handed over to a colleague, who gets an email with a link that
 * opens that step and nothing else for 7 days: the panel shows what the email will say before it is sent, and the link after.
 */
import { Check } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { SETUP_HANDOVER_DAYS, type OrgSetup, type SetupHandover } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { formatDate } from '../../format'
import { SETUP_ICONS } from '../../home/SetupList'
import { setupSteps, type SetupStep } from '../../home/setup-steps'
import { Notice, PrimaryButton, TextField } from '../../pages/page-parts'
import { ASK_KEYS } from '../../setup-step/words'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { settingsPath } from '../registry'
import { settingsProblem } from '../settings-errors'
import { checkInviteEmail, membersProblem, type MembersProblem } from './members-model'

/** A colleague does their step while this page is open. */
const REFRESH_MS = 30_000

type Handable = SetupStep & { handStep: NonNullable<SetupStep['handStep']> }
const isHandable = (step: SetupStep): step is Handable => step.handStep !== null && !step.done && step.handover === null

export default function SetupPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, refresh } = useLoaded<OrgSetup>(org.orgId, () => platform.call('orgs.setup.get', { params: { orgId: org.orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  return (
    <SettingsColumn>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && (
        <LoadFailed error={state.error} onRetry={reload} />
      )}
      {state.status === 'ready' && <Setup setup={state.data} onChange={refresh} />}
    </SettingsColumn>
  )
}

interface Sent {
  step: Handable
  handover: SetupHandover
  url: string
  emailed: boolean
}

function Setup({ setup, onChange }: { setup: OrgSetup; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const steps = setupSteps(setup, org)
  const done = steps.filter(step => step.done).length
  const [chosen, setChosen] = useState<SetupStep['id'] | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)
  const [takingBack, setTakingBack] = useState<SetupStep | null>(null)
  const handable = steps.filter(isHandable)
  const step = handable.find(one => one.id === chosen) ?? handable[0]
  const panelId = useId()
  const emailRef = useRef<HTMLInputElement>(null)
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <SettingsPageHeading title={t('web.setup.heading', { org: org.name })}>{t('web.setup.line')}</SettingsPageHeading>
        <div className="flex w-full max-w-56 flex-col gap-2" data-setup-done={done}>
          <p className="text-label-sm font-semibold">{t('web.home.setup.progress', { done, total: steps.length })}</p>
          <div className="flex gap-1" aria-hidden="true">
            {steps.map((one, index) => <span key={one.id} className={`h-1.5 flex-1 rounded-full ${index < done ? 'bg-accent-solid' : 'bg-fill-selected'}`} />)}
          </div>
        </div>
      </div>
      {/* Beside each other where the page has room for both, also in a larger text */}
      <div className="@container">
        <div className={`grid items-start gap-x-10 gap-y-6 ${step || sent ? '@min-[50rem]:grid-cols-[minmax(0,1fr)_23rem]' : ''}`}>
          <div className="flex min-w-0 flex-col gap-4">
            <ul className="flex flex-col divide-y divide-border border-y border-border">
              {steps.map(one => (
                <StepRow
                  key={one.id}
                  step={one}
                  panelId={panelId}
                  isChosen={!sent && one.id === step?.id}
                  onHandOver={isHandable(one)
                    ? () => {
                        setSent(null)
                        setChosen(one.id)
                        requestAnimationFrame(() => emailRef.current?.focus())
                      }
                    : undefined}
                  onTakeBack={one.handover ? () => setTakingBack(one) : undefined}
                />
              ))}
            </ul>
            {!org.personal && <p className="text-label-sm text-secondary">{t('web.setup.studio')}</p>}
          </div>
          {sent
            ? <SentPanel id={panelId} sent={sent} onDone={() => setSent(null)} />
            : step && (
              <HandOverPanel
                key={step.id}
                id={panelId}
                step={step}
                emailRef={emailRef}
                onSent={(result) => {
                  setSent(result)
                  onChange()
                }}
              />
            )}
        </div>
      </div>
      {takingBack?.handover && (
        <ConfirmDialog
          title={t('web.setup.takeBack.title', { step: t(takingBack.name) })}
          description={t('web.setup.takeBack.description', { email: takingBack.handover.email })}
          confirmLabel={t('web.setup.takeBack.confirm')}
          busyLabel={t('web.setup.takeBack.busy')}
          onClose={() => setTakingBack(null)}
          onConfirm={async () => {
            try {
              await platform.call('orgs.setup.handovers.revoke', { params: { orgId: org.orgId, handoverId: takingBack.handover!.id } })
            } catch (error) {
              // over already: nothing is left to take back
              if (!settingsProblem(error).gone) throw error
            }
            setSent(was => (was?.handover.id === takingBack.handover?.id ? null : was))
            setTakingBack(null)
            onChange()
          }}
        />
      )}
    </>
  )
}

function StepRow({ step, panelId, isChosen, onHandOver, onTakeBack }: { step: SetupStep; panelId: string; isChosen: boolean; onHandOver?: () => void; onTakeBack?: () => void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const Icon = step.done ? Check : SETUP_ICONS[step.id]
  const name = t(step.name)
  const quiet = 'inline-flex min-h-10 items-center rounded-md px-3 text-label font-semibold text-accent hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-accent'
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4" data-setup-step={step.id} data-done={step.done || undefined} data-handed={step.handover ? (step.handover.acceptedAt ? 'opened' : 'sent') : undefined}>
      <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full ${step.done ? 'bg-accent-solid text-on-accent' : 'bg-sunken text-secondary'}`}>
        <Icon className="size-4.5" strokeWidth={step.done ? 2.5 : 1.75} />
      </span>
      <div className="min-w-0 flex-1 basis-52">
        <h2 className="text-label-lg font-semibold">{name}{step.done && <span className="sr-only"> {t('web.home.setup.done')}</span>}</h2>
        <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">{t(step.state.key, step.state.values)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:ps-14">
        {onHandOver && (
          <button type="button" className={`${quiet} ${isChosen ? 'bg-accent-tint' : ''}`} aria-pressed={isChosen} aria-controls={panelId} aria-label={t('web.home.setup.openOf', { action: t('web.setup.handOver'), name })} onClick={onHandOver} data-hand-over="">
            {t('web.setup.handOver')}
          </button>
        )}
        {onTakeBack && (
          <button type="button" className={quiet} aria-label={t('web.home.setup.openOf', { action: t('web.setup.takeBack.action'), name })} onClick={onTakeBack} data-take-back="">
            {t('web.setup.takeBack.action')}
          </button>
        )}
        <ShellLink
          href={settingsPath(org.slug, step.page, step.part)}
          aria-label={t('web.home.setup.openOf', { action: t(step.action), name })}
          className="inline-flex min-h-10 items-center justify-center rounded-md border border-border bg-raised px-4 text-label font-semibold text-foreground no-underline hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-accent"
        >
          {t(step.action)}
        </ShellLink>
      </div>
    </li>
  )
}

const PANEL = 'flex min-w-0 flex-col gap-4 rounded-xl bg-sunken p-5 sm:p-6'

function HandOverPanel({ id, step, emailRef, onSent }: { id: string; step: Handable; emailRef: RefObject<HTMLInputElement>; onSent(sent: Sent): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const me = useSession().session?.user
  const field = useId()
  const [email, setEmail] = useState('')
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const ask = ASK_KEYS[step.handStep]
  const fault = asked ? checkInviteEmail(email) : undefined
  const error = fault ? t(fault === 'required' ? 'web.settings.members.emailRequired' : 'web.settings.members.emailInvalid') : problem?.field === 'email' ? t(problem.key, problem.values) : null

  async function send(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setAsked(true)
    setProblem(null)
    if (checkInviteEmail(email)) return emailRef.current?.focus()
    setBusy(true)
    try {
      const made = await platform.call('orgs.setup.handovers.create', { params: { orgId: org.orgId }, body: { step: step.handStep, email: email.trim() } })
      onSent({ step, ...made })
    } catch (failure) {
      setProblem(membersProblem(failure))
      setBusy(false)
    }
  }

  return (
    <section id={id} aria-labelledby={`${id}-title`} className={PANEL} data-hand-over-panel={step.handStep}>
      <div className="flex flex-col gap-0.5">
        <p className="text-label-sm text-secondary">{t('web.setup.panel.eyebrow')}</p>
        <h2 id={`${id}-title`} className="text-title font-semibold">{t('web.setup.panel.title', { step: t(step.name) })}</h2>
      </div>
      <figure className="flex flex-col gap-2 rounded-lg bg-raised p-4 text-label-sm" aria-label={t('web.setup.panel.preview')} data-hand-over-preview="">
        <p className="font-semibold [overflow-wrap:anywhere]">{t(me?.displayName ? ask.named : ask.anonymous, { name: me?.displayName, orgName: org.name })}</p>
        <p>{t(ask.body, { orgName: org.name })}</p>
        <p className="text-secondary">{t('web.setup.panel.only', { count: SETUP_HANDOVER_DAYS })}</p>
      </figure>
      <form noValidate onSubmit={event => void send(event)} className="flex flex-col gap-3">
        <TextField ref={emailRef} id={field} type="email" autoComplete="off" spellCheck={false} label={t('web.setup.panel.email')} value={email} error={error} onChange={event => setEmail(event.target.value)} className="h-11 bg-raised" />
        {problem && !problem.field && <ProblemNotice problem={problem} />}
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} className="min-h-11 w-full">{t(busy ? 'web.setup.panel.sending' : 'web.setup.panel.send')}</PrimaryButton>
      </form>
    </section>
  )
}

function SentPanel({ id, sent, onDone }: { id: string; sent: Sent; onDone(): void }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const values = { email: sent.handover.email, date: formatDate(sent.handover.expiresAt) }
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={PANEL} data-hand-over-sent={sent.handover.id}>
      <div className="flex flex-col gap-0.5">
        <p className="text-label-sm text-secondary">{t('web.setup.panel.eyebrow')}</p>
        <h2 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-title font-semibold outline-none">{t('web.setup.sent.title', { step: t(sent.step.name) })}</h2>
      </div>
      {sent.emailed
        ? <p className="text-label [overflow-wrap:anywhere]">{t('web.setup.sent.emailed', values)}</p>
        : <Notice tone="info">{t('web.setup.sent.notEmailed', values)}</Notice>}
      <TextField id={`${id}-link`} readOnly value={sent.url} label={t('web.setup.sent.link')} hint={t('web.setup.sent.once')} onFocus={event => event.currentTarget.select()} className="bg-raised font-mono" data-setup-link="" />
      <div className="flex flex-wrap items-center gap-2">
        <CopyLinkButton url={() => sent.url} failedKey="web.settings.members.copyFailed" />
        <PrimaryButton onClick={onDone}>{t('web.settings.members.done')}</PrimaryButton>
      </div>
    </section>
  )
}
