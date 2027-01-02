/**
 * `/o/<slug>/settings/setup` (docs/cloud/setup.md): what is left to set up, in any order, for owners and administrators.
 * The company sign-in, the Git host and the limits can be handed over to colleagues, who get an email with a link that opens
 * that step and nothing else for 7 days: the panel shows what the email will say before it is sent, and the link after. Under
 * the step are those who have it, and, until it is done, those whose days are over: whoever is done says so with a note.
 * With the name of a step after `#` the panel is about that one: a page that needs somebody else for it leads here.
 */
import { Check, CircleCheck, Clock, HandHelping, Mail } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { SETUP_HANDOVER_COLLEAGUES, SETUP_HANDOVER_DAYS, type OrgSetup, type SetupHandover } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { formatDate } from '../../format'
import { SETUP_ICONS } from '../../home/SetupList'
import { handedWords, handoverState, hasRoom, isOpen, SETUP_STEPS, setupSteps, type SetupStep } from '../../home/setup-steps'
import { Notice, PrimaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ASK_KEYS } from '../../setup-step/words'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { reasonOf } from '../../shell/errors'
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

/** A colleague does their step while this page is open: whoever asked them looks here for the tick (QAL-1). */
const REFRESH_MS = 30_000
const WAITS_REFRESH_MS = 5_000

type Handable = SetupStep & { handStep: NonNullable<SetupStep['handStep']> }
const isHandable = (step: SetupStep): step is Handable => step.handStep !== null && !step.done && hasRoom(step, serverNow())
const DAY_MS = 86_400_000
/** 7 more days count from now, so they are offered once a day of the first ones is over. */
const mayExtend = (handover: SetupHandover, now: number) => Date.parse(handover.expiresAt) - now < (SETUP_HANDOVER_DAYS - 1) * DAY_MS

export default function SetupPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, refresh } = useLoaded<OrgSetup>(org.orgId, () => platform.call('orgs.setup.get', { params: { orgId: org.orgId } }))
  const usesAi = useFlag('cloud.ai', org.orgId)
  const isWaited = state.status === 'ready' && setupSteps(state.data, { personal: org.personal, who: org, usesAi }).some(step => !step.done && step.handovers.some(one => isOpen(one, serverNow())))
  usePeriodicRefresh(refresh, isWaited ? WAITS_REFRESH_MS : REFRESH_MS)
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
  step: SetupStep
  handover: SetupHandover
  url: string
  emailed: boolean
  /** 7 more days, not the first ones. */
  again?: true
}

/** A colleague of a step, and what is asked about them. */
interface Asked {
  what: 'extend' | 'takeBack'
  step: SetupStep
  handover: SetupHandover
}

function Setup({ setup, onChange }: { setup: OrgSetup; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const usesAi = useFlag('cloud.ai', org.orgId)
  const steps = setupSteps(setup, { personal: org.personal, who: org, usesAi })
  const done = steps.filter(step => step.done).length
  const [chosen, setChosen] = useState<SetupStep['id'] | null>(() => SETUP_STEPS.find(id => window.location.hash === `#${id}`) ?? null)
  const [sent, setSent] = useState<Sent | null>(null)
  const [asked, setAsked] = useState<Asked | null>(null)
  const handable = steps.filter(isHandable)
  /** One step was handed over: the page asks for no other one by itself after that. */
  const [isAskedEnough, setAskedEnough] = useState(false)
  // by itself the panel is about a step that nobody has yet
  const step = handable.find(one => one.id === chosen) ?? (isAskedEnough ? undefined : handable.find(one => one.handovers.length === 0))
  const panelId = useId()
  const emailRef = useRef<HTMLInputElement>(null)
  const isSentHere = useRef(chosen !== null && step?.id === chosen)
  useEffect(() => {
    if (isSentHere.current) emailRef.current?.focus()
  }, [])

  async function takeBack(handover: SetupHandover) {
    try {
      await platform.call('orgs.setup.handovers.revoke', { params: { orgId: org.orgId, handoverId: handover.id } })
    } catch (error) {
      // gone already: nothing is left to take back
      if (!settingsProblem(error).gone) throw error
    }
    setSent(was => (was?.handover.id === handover.id ? null : was))
    setAsked(null)
    onChange()
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <SettingsPageHeading title={t('web.setup.heading', { org: org.name })}>{t('web.setup.line')}</SettingsPageHeading>
        <div className="flex w-full max-w-56 flex-col gap-2" data-setup-done={done}>
          <p className="text-label-sm font-semibold">{t('web.home.setup.progress', { done, total: steps.length })}</p>
          <div className="flex gap-1" aria-hidden="true">
            {steps.map((one, index) => <span key={one.id} className={`h-1.5 flex-1 rounded-full ${index < done ? 'bg-accent' : 'bg-fill-selected'}`} />)}
          </div>
        </div>
      </div>
      {/* Beside each other where the page has room for both, also in a larger text */}
      <div className="@container">
        <div className={`grid items-start gap-6 ${step || sent ? '@min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(19rem,32%)]' : ''}`}>
          <div className="flex min-w-0 flex-col rounded-lg border border-border bg-raised shadow-lift-1">
            <ul className="flex flex-col divide-y divide-border px-4 sm:px-6">
              {steps.map(one => (
                <StepRow
                  key={one.id}
                  step={one}
                  panelId={step || sent ? panelId : undefined}
                  isChosen={!sent && one.id === step?.id}
                  onHandOver={isHandable(one)
                    ? () => {
                        setSent(null)
                        setChosen(one.id)
                        requestAnimationFrame(() => emailRef.current?.focus())
                      }
                    : undefined}
                  onAsk={(what, handover) => {
                    // over for them already: only the line goes
                    if (what === 'takeBack' && ['finished', 'unopened', 'unfinished'].includes(handoverState(handover, serverNow()))) return void takeBack(handover).catch(() => onChange())
                    setAsked({ what, step: one, handover })
                  }}
                />
              ))}
            </ul>
            {!org.personal && <p className="rounded-b-lg border-t border-border bg-sunken px-4 py-3 text-label-sm text-secondary sm:px-6">{t('web.setup.studio')}</p>}
          </div>
          {sent
            ? (
              <SentPanel
                id={panelId}
                sent={sent}
                isDone={steps.some(one => one.id === sent.step.id && one.done)}
                onDone={() => {
                  setSent(null)
                  setChosen(null)
                  setAskedEnough(true)
                  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-setup-step="${sent.step.id}"] a`)?.focus())
                }}
              />
            )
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
      {asked?.what === 'takeBack' && (
        <ConfirmDialog
          title={t('web.setup.takeBack.title', { step: t(asked.step.name) })}
          description={t('web.setup.takeBack.description', { email: asked.handover.email })}
          confirmLabel={t('web.setup.takeBack.confirm')}
          busyLabel={t('web.setup.takeBack.busy')}
          onClose={() => setAsked(null)}
          onConfirm={() => takeBack(asked.handover)}
        />
      )}
      {asked?.what === 'extend' && (
        <ConfirmDialog
          title={t('web.setup.extend.title', { count: SETUP_HANDOVER_DAYS, step: t(asked.step.name) })}
          description={t('web.setup.extend.description', { email: asked.handover.email })}
          confirmLabel={t('web.setup.extend.action', { count: SETUP_HANDOVER_DAYS })}
          busyLabel={t('web.setup.extend.busy')}
          describe={handoverProblem}
          onClose={() => setAsked(null)}
          onConfirm={async () => {
            const made = await platform.call('orgs.setup.handovers.extend', { params: { orgId: org.orgId, handoverId: asked.handover.id } })
            setSent({ step: asked.step, ...made, again: true })
            setAsked(null)
            onChange()
          }}
        />
      )}
    </>
  )
}

const QUIET = 'inline-flex min-h-9 items-center rounded-md px-3 text-label-sm font-semibold text-accent hover:bg-fill-hover pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-accent'

function StepRow({ step, panelId, isChosen, onHandOver, onAsk }: { step: SetupStep; panelId: string | undefined; isChosen: boolean; onHandOver?: () => void; onAsk(what: Asked['what'], handover: SetupHandover): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const Icon = step.done ? Check : SETUP_ICONS[step.id]
  const name = t(step.name)
  const giveKey = step.handovers.length > 0 ? 'web.setup.addColleague' : 'web.setup.handOver'
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-3 py-5" data-setup-step={step.id} data-done={step.done || undefined}>
      <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-lg ${step.done ? 'bg-accent-solid text-on-accent' : 'bg-accent-tint text-accent'}`}>
        <Icon className="size-4.5" strokeWidth={step.done ? 2.5 : 1.75} />
      </span>
      <div className="min-w-0 flex-1 basis-44">
        <h2 className="text-label-lg font-semibold">{name}{step.done && <span className="sr-only"> {t('web.home.setup.done')}</span>}</h2>
        <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">{t(step.state.key, step.state.values)}</p>
      </div>
      <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">
        {onHandOver && (
          <button type="button" className={`${QUIET} ${isChosen ? 'bg-accent-tint' : ''}`} aria-pressed={isChosen} aria-controls={panelId} aria-label={t('web.home.setup.openOf', { action: t(giveKey), name })} onClick={onHandOver} data-hand-over="">
            {t(giveKey)}
          </button>
        )}
        <ShellLink
          href={settingsPath(org.slug, step.page, step.part)}
          aria-label={t('web.home.setup.openOf', { action: t(step.action), name })}
          className="inline-flex min-h-9 min-w-24 items-center justify-center rounded-md border border-border bg-raised px-3 text-label-sm font-semibold text-foreground no-underline hover:bg-fill-hover pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-accent"
        >
          {t(step.action)}
        </ShellLink>
      </div>
      {step.handovers.length > 0 && (
        <ul aria-label={t('web.setup.handed.list', { step: name })} className="flex basis-full flex-col gap-3 sm:ps-14">
          {step.handovers.map(handover => <ColleagueRow key={handover.id} handover={handover} stepName={name} isDone={step.done} onAsk={what => onAsk(what, handover)} />)}
        </ul>
      )}
    </li>
  )
}

const STATE_ICONS = { sent: Mail, opened: HandHelping, finished: CircleCheck, unopened: Clock, unfinished: Clock } as const

/** One colleague of a step: how far they are, what they wrote, and what whoever handed it over can do now. */
function ColleagueRow({ handover, stepName, isDone, onAsk }: { handover: SetupHandover; stepName: string; isDone: boolean; onAsk(what: Asked['what']): void }) {
  const { t } = useTranslation()
  const now = serverNow()
  const state = handoverState(handover, now)
  const Icon = STATE_ICONS[state]
  const words = handedWords(handover, now, isDone)
  const button = (what: Asked['what'], label: string) => (
    <button type="button" className={QUIET} aria-label={t('web.setup.handed.of', { action: label, email: handover.email, step: stepName })} onClick={() => onAsk(what)} {...{ [what === 'extend' ? 'data-extend' : 'data-take-back']: '' }}>
      {label}
    </button>
  )
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-sunken px-3 py-2" data-handover={state}>
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${state === 'finished' ? 'text-accent' : 'text-secondary'}`} strokeWidth={1.75} />
      <div className="min-w-0 flex-1 basis-56 text-label-sm [overflow-wrap:anywhere]">
        <p className={words.key === 'web.setup.handed.notArrived' ? 'text-destructive' : undefined}>{t(words.key, words.values)}</p>
        {handover.note && <blockquote className="mt-1 whitespace-pre-line border-s-2 border-border ps-3 text-secondary">{handover.note}</blockquote>}
      </div>
      <div className="ms-4 flex flex-wrap items-center gap-1">
        {!isDone && mayExtend(handover, now) && button('extend', t('web.setup.extend.action', { count: SETUP_HANDOVER_DAYS }))}
        {button('takeBack', t(state === 'sent' || state === 'opened' ? 'web.setup.takeBack.action' : 'web.setup.remove'))}
      </div>
    </li>
  )
}

/** The words for a refusal: as many colleagues have the step as may. */
function handoverProblem(failure: unknown): MembersProblem {
  return reasonOf(failure) === 'too_many_colleagues' ? { key: 'web.setup.full', values: { max: SETUP_HANDOVER_COLLEAGUES } } : membersProblem(failure)
}

const PANEL = 'flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-6'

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
      setProblem(handoverProblem(failure))
      setBusy(false)
    }
  }

  return (
    <section id={id} aria-labelledby={`${id}-title`} className={PANEL} data-hand-over-panel={step.handStep}>
      <div className="flex flex-col gap-0.5">
        <p className="text-label-sm text-secondary">{t('web.setup.panel.eyebrow')}</p>
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('web.setup.panel.title', { step: t(step.name) })}</h2>
      </div>
      <figure className="flex flex-col gap-2 rounded-md bg-sunken p-4 text-label-sm" aria-label={t('web.setup.panel.preview')} data-hand-over-preview="">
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

/** `isDone`: the step is done meanwhile, so nobody needs its link any more. */
function SentPanel({ id, sent, isDone, onDone }: { id: string; sent: Sent; isDone: boolean; onDone(): void }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const values = { email: sent.handover.email, date: formatDate(sent.handover.expiresAt) }
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={PANEL} data-hand-over-sent={sent.handover.id}>
      <div className="flex flex-col gap-0.5">
        <p className="text-label-sm text-secondary">{t('web.setup.panel.eyebrow')}</p>
        <h2 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label-lg font-semibold outline-none">{isDone ? t('web.setup.sent.doneTitle', { step: t(sent.step.name) }) : sent.again ? t('web.setup.extend.sent', { count: SETUP_HANDOVER_DAYS, step: t(sent.step.name) }) : t('web.setup.sent.title', { step: t(sent.step.name) })}</h2>
      </div>
      <p className="text-label empty:hidden" role="status" data-press-result="" data-hand-over-done={isDone || undefined}>{isDone && t('web.setup.sent.done')}</p>
      {!isDone && (sent.emailed
        ? <p className="text-label [overflow-wrap:anywhere]">{t('web.setup.sent.emailed', values)}</p>
        : <Notice tone="info">{t('web.setup.sent.notEmailed', values)}</Notice>)}
      {!isDone && <TextField id={`${id}-link`} readOnly value={sent.url} label={t('web.setup.sent.link')} hint={t('web.setup.sent.once')} onFocus={event => event.currentTarget.select()} className="bg-raised font-mono" data-setup-link="" />}
      <div className="flex flex-wrap items-center gap-2">
        {!isDone && <CopyLinkButton url={() => sent.url} failedKey="web.settings.members.copyFailed" />}
        <PrimaryButton onClick={onDone}>{t('web.settings.members.done')}</PrimaryButton>
      </div>
    </section>
  )
}
