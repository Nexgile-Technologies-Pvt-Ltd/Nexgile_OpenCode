/**
 * The "Feedback form" tab of a project's settings (SAG-05 step 6, people who may triage): whether the public form is
 * on, whether people may send without signing in, whether the people who wrote are told by itself that it is live (FDB-3),
 * the intro text it shows, and its link with Copy and **Rotate link**.
 * Rotating replaces the link at once: the old one answers "not found" from then on (for a link that attracts spam).
 * The switches save when changed and go back if the save fails; the intro saves with its button.
 *
 * It is a part of the page Connect (`connect/OtherWays.tsx`, `isPart`), and the tab leads there.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { checkFormIntro, FEEDBACK_LIMITS, type FeedbackFormSettings as FormSettings, type SpecProjectDetail } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { writtenMeanwhile } from '../../shell/opened'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useStable } from '../../shell/use-stable'
import { copyText } from '../components/copy-text'
import { SkeletonRows } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { dropSecondClick } from '../../settings/components/second-click'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { publicFormPath } from '../paths'
import { feedbackProblem, fieldProblem, type FeedbackProblem } from './model'
import { FeedbackProblemNotice, TEXTAREA } from './parts'

export interface FormSettingsViewProps {
  orgId: string
  settings: FormSettings
  /** The web app's origin, for the link people are sent. */
  origin: string
  intro: string
  /** Somebody else saved another intro while this person was writing one. */
  isIntroOfBoth?: boolean
  busy?: string | null
  problem?: FeedbackProblem | null
  saved?: boolean
  /** What came of the button that copies the link; `byHand`: the browser keeps the clipboard to itself, and the link is marked. */
  copied?: 'yes' | 'byHand' | null
  confirmRotate?: boolean
  /** BTN-3: it stands under a heading of its own already. */
  isPart?: boolean
  onSwitch(change: { enabled?: boolean; allowAnonymous?: boolean; tellByItself?: boolean }): void
  onIntro(intro: string): void
  onSaveIntro(): void
  /** With the field that shows the link: it is marked where the browser does not copy. */
  onCopy(field: HTMLInputElement | null): void
  onRotate(): void
  onConfirmRotate(on: boolean): void
}

/** What a finger presses is as large as one. */
const FINGER = 'pointer-coarse:min-h-11'

function Switch({ id, on, label, hint, disabled, onChange, name }: { id: string; on: boolean; label: string; hint: string; disabled: boolean; onChange(on: boolean): void; name: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          disabled={disabled}
          onClick={() => onChange(!on)}
          data-form-setting={name}
          className="group inline-flex shrink-0 items-center focus-visible:outline-none disabled:opacity-60 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          <span aria-hidden="true" className={`inline-flex h-5 w-9 items-center rounded-full border transition-colors group-focus-visible:ring-2 group-focus-visible:ring-accent ${on ? 'border-accent-solid bg-accent-solid' : 'border-[color:var(--border-control)]'}`}>
            <span className={`inline-block size-3.5 rounded-full shadow transition-transform ${on ? 'translate-x-4 bg-background' : 'translate-x-0.5 bg-[color:var(--border-control)]'}`} />
          </span>
        </button>
        <span id={`${id}-label`} className="text-label-sm font-medium">{label}</span>
      </div>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
    </div>
  )
}

export function FormSettingsView(props: FormSettingsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const { settings } = props
  const link = `${props.origin}${publicFormPath(props.orgId, settings.token)}`
  const introError = props.problem?.field === 'intro' ? t(props.problem.key, props.problem.values) : null
  const busy = Boolean(props.busy)
  return (
    <div className="grid min-w-0 gap-5 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-feedback-form-settings="">
      <div className="col-span-full">
        {props.isPart ? <p className="text-label-sm">{t('specs.feedback.formSettings.description')}</p> : <ProjectSettingsHeading title={t('specs.feedback.formSettings.title')} description={t('specs.feedback.formSettings.description')} />}
      </div>
      <div className="col-span-full grid gap-3 @xl:grid-cols-2">
        <Switch id={`${id}-enabled`} name="enabled" on={settings.enabled} label={t('specs.feedback.formSettings.enabled')} hint={t(settings.enabled ? 'specs.feedback.formSettings.enabledOn' : 'specs.feedback.formSettings.enabledOff')} disabled={busy} onChange={(on) => props.onSwitch({ enabled: on })} />
        <Switch id={`${id}-anonymous`} name="allowAnonymous" on={settings.allowAnonymous} label={t('specs.feedback.formSettings.anonymous')} hint={t('specs.feedback.formSettings.anonymousHint')} disabled={busy} onChange={(on) => props.onSwitch({ allowAnonymous: on })} />
        <Switch id={`${id}-tell`} name="tellByItself" on={settings.tellByItself} label={t('specs.feedback.formSettings.tellByItself')} hint={`${t('specs.feedback.formSettings.tellByItselfHint')}${settings.toldBefore || settings.tellByItself ? '' : ` ${t('specs.feedback.formSettings.tellByItselfNotYet')}`}`} disabled={busy || (!settings.toldBefore && !settings.tellByItself)} onChange={(on) => props.onSwitch({ tellByItself: on })} />
      </div>
      <div className={`${PROJECT_SETTINGS_SECTION} col-span-full flex flex-col gap-2`}>
        <label htmlFor={`${id}-intro`} className="text-label-sm font-medium">{t('specs.feedback.formSettings.intro')}</label>
        <textarea
          id={`${id}-intro`}
          rows={4}
          maxLength={FEEDBACK_LIMITS.formIntroChars + 100}
          value={props.intro}
          // the answer takes its place: what is added meanwhile would go with it
          readOnly={props.busy === 'intro'}
          aria-invalid={introError ? true : undefined}
          aria-describedby={`${id}-intro-hint${introError ? ` ${id}-intro-error` : ''}`}
          onChange={(event) => props.onIntro(event.target.value)}
          className={`${TEXTAREA} ${introError ? 'border-destructive' : 'border-border'}`}
          data-form-intro=""
        />
        <p id={`${id}-intro-hint`} className="text-label-sm text-foreground/70">{t('specs.feedback.formSettings.introHint')}</p>
        {introError && <p id={`${id}-intro-error`} className="text-label-sm text-destructive">{introError}</p>}
        {props.isIntroOfBoth && props.intro !== (settings.intro ?? '') && <BothChanged fields={[[t('specs.feedback.formSettings.intro'), settings.intro ?? '']]} />}
        <PrimaryButton onClick={props.onSaveIntro} disabled={busy || props.intro === (settings.intro ?? '')} className={`self-start ${FINGER}`} data-form-intro-save="">
          {props.busy === 'intro' ? t('specs.feedback.formSettings.saving') : t('specs.feedback.formSettings.saveIntro')}
        </PrimaryButton>
      </div>
      <div className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-2`}>
        <label htmlFor={`${id}-link`} className="text-label-sm font-medium">{t('specs.feedback.formSettings.link')}</label>
        <div className="flex flex-wrap gap-2">
          <input ref={field} id={`${id}-link`} readOnly value={link} className="h-9 min-w-0 flex-1 basis-40 pointer-coarse:h-11 rounded-lg border border-border bg-background px-3 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onFocus={(event) => event.target.select()} data-form-link="" />
          <SecondaryButton onClick={() => props.onCopy(field.current)} className={FINGER} data-form-copy="">{props.copied === 'yes' ? t('specs.feedback.formSettings.copied') : t('specs.feedback.formSettings.copy')}</SecondaryButton>
        </div>
        <p role="status" data-press-result="" className={props.copied === 'byHand' ? 'text-label-sm text-foreground/70' : 'sr-only'} data-form-copied={props.copied ?? undefined}>
          {props.copied === 'byHand' ? t('specs.feedback.connect.copy.byHand') : props.copied ? t('specs.feedback.formSettings.copied') : ''}
        </p>
        {!settings.enabled && <p className="text-label-sm text-foreground/70">{t('specs.feedback.formSettings.offNote')}</p>}
      </div>
      <div className={`${PROJECT_SETTINGS_SECTION} flex flex-col items-start gap-2`} data-form-rotate="">
        <h3 className="text-label font-semibold">{t('specs.feedback.formSettings.rotate')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.feedback.formSettings.rotateHint')}</p>
        {props.confirmRotate ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('specs.feedback.formSettings.rotateConfirm')}>
            <DangerButton onClick={props.onRotate} disabled={busy} className={FINGER} data-form-rotate-confirm="">{props.busy === 'rotate' ? t('specs.feedback.formSettings.rotating') : t('specs.feedback.formSettings.rotateConfirm')}</DangerButton>
            <SecondaryButton onClick={() => props.onConfirmRotate(false)} disabled={busy} className={FINGER}>{t('specs.feedback.new.cancel')}</SecondaryButton>
          </div>
        ) : (
          <SecondaryButton onClick={() => props.onConfirmRotate(true)} disabled={busy} className={`self-start ${FINGER}`} data-form-rotate-start="">{t('specs.feedback.formSettings.rotate')}</SecondaryButton>
        )}
      </div>
      <div className="col-span-full empty:-mt-5" aria-live="polite">
        {props.saved && <Notice tone="info">{t('specs.feedback.formSettings.saved')}</Notice>}
        <FeedbackProblemNotice problem={props.problem && props.problem.field !== 'intro' ? props.problem : null} />
      </div>
    </div>
  )
}

export function FeedbackFormSettings({ org, project, client, onNotAllowed: tellNotAllowed, onChanged, isPart = false }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void; /** What the server has now. */ onChanged?(settings: FormSettings): void; isPart?: boolean }) {
  const onNotAllowed = useStable(tellNotAllowed)
  const [settings, setSettings] = useState<FormSettings | null>(null)
  const order = useAnswerOrder()
  const [loadProblem, setLoadProblem] = useState<FeedbackProblem | null>(null)
  const [intro, setIntro] = useState('')
  const [isIntroOfBoth, setIntroOfBoth] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'byHand' | null>(null)
  const [confirmRotate, setConfirmRotate] = useState(false)
  const params = { orgId: org.orgId, projectId: project.id }
  useUnsavedSettings(settings !== null && intro !== (settings.intro ?? '') && busy !== 'intro')

  const load = useCallback(async () => {
    const counts = order.ask()
    setLoadProblem(null)
    try {
      const answer = await client.call('specs.feedback.form', { params: { orgId: org.orgId, projectId: project.id } })
      if (!counts()) return
      setSettings(answer)
      setIntro(answer.intro ?? '')
    } catch (error) {
      const found = feedbackProblem(error)
      if (found.notAllowed) onNotAllowed()
      setLoadProblem(found)
    }
  }, [client, onNotAllowed, order, org.orgId, project.id])

  useEffect(() => {
    void load()
  }, [load])

  // somebody else changed it: the switches and the link follow, and an intro that this person is writing stays
  useChangedSettings(org.orgId, project.id, ['specs.feedback.form_changed', 'specs.feedback.form_rotated'], () => {
    const before = settings
    // the first answer is still on its way, and can be from before the change
    if (!before) return void load()
    const counts = order.ask()
    client.call('specs.feedback.form', { params }).then(
      (now) => {
        if (!counts()) return
        setSettings(now)
        onChanged?.(now)
        followIntro(before, now)
        // the link that was copied is not the one of the form any more
        if (now.token !== before.token) setCopied(null)
      },
      () => {
        // what is on the screen stays
      },
    )
  })

  if (!settings) return loadProblem ? <FeedbackProblemNotice problem={loadProblem} onRetry={() => void load()} /> : <SkeletonRows rows={3} />

  /** The intro of `now` comes into the field, unless this person is writing another one: then the form says what somebody else wrote. */
  function followIntro(before: FormSettings, now: FormSettings) {
    const was = before.intro ?? ''
    const theirs = now.intro ?? ''
    setIntro((mine) => (mine === was ? theirs : mine))
    if (intro !== was && theirs !== was) setIntroOfBoth(true)
  }

  async function save(what: string, call: () => Promise<FormSettings>, before?: FormSettings) {
    setBusy(what)
    setProblem(null)
    setSaved(false)
    try {
      const answer = await call()
      order.changed()
      setSettings(answer)
      onChanged?.(answer)
      if (what === 'intro') {
        setIntro(answer.intro ?? '')
        setIntroOfBoth(false)
      } else if (settings) followIntro(settings, answer)
      setSaved(true)
    } catch (error) {
      if (before) setSettings(before)
      const now = writtenMeanwhile(error)
      if (now && settings) {
        dropSecondClick(window)
        setSettings({ ...settings, ...now })
        setIntroOfBoth(true)
      }
      const found: FeedbackProblem = reasonOf(error) === 'not_told_before' ? { key: 'specs.feedback.formSettings.tellByItselfStopped' } : now ? CHANGED_MEANWHILE : feedbackProblem(error)
      if (found.notAllowed) onNotAllowed()
      setProblem(found.field ? { ...found, field: 'intro' } : found)
    } finally {
      setBusy(null)
    }
  }

  const current = settings
  return (
    <FormSettingsView
      orgId={org.orgId}
      settings={current}
      origin={typeof window === 'undefined' ? '' : window.location.origin}
      intro={intro}
      isIntroOfBoth={isIntroOfBoth}
      busy={busy}
      problem={problem}
      saved={saved}
      copied={copied}
      confirmRotate={confirmRotate}
      isPart={isPart}
      onSwitch={(change) => {
        setSettings({ ...current, ...change })
        void save('switch', () => client.call('specs.feedback.updateForm', { params, body: change }), current)
      }}
      onIntro={(next) => {
        setIntro(next)
        setSaved(false)
        if (problem?.field === 'intro') setProblem(null)
      }}
      onSaveIntro={() => {
        const found = checkFormIntro(intro)
        if (found) return setProblem({ ...fieldProblem(found), field: 'intro' })
        void save('intro', () => client.call('specs.feedback.updateForm', { params, body: { intro: intro.trim() ? intro : null, was: { intro: current.intro } } }))
      }}
      onCopy={(field) => {
        const link = `${window.location.origin}${publicFormPath(org.orgId, current.token)}`
        Promise.resolve()
          .then(() => copyText(link))
          .then(() => setCopied('yes'), () => {
            field?.focus()
            field?.select()
            setCopied('byHand')
          })
      }}
      onRotate={() => {
        setConfirmRotate(false)
        setCopied(null)
        void save('rotate', () => client.call('specs.feedback.rotateForm', { params }))
      }}
      onConfirmRotate={setConfirmRotate}
    />
  )
}
