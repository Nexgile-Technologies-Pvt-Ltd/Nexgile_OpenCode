/**
 * Add secret and Replace value (WEB-07 step 6), for the organisation's Secrets page and a workspace's Secrets tab
 * (`scope`). The state and the calls are in `secret-form.ts`, the rules in `secret-rules.ts`.
 *
 * - Add: Name (upper-cased as the person types, the rule stated, a warning for a name an AI connection sets), Value,
 *   "Give to every workspace in this organisation" (organisation scope, off by default), optional Expires. New
 *   secrets are `kind: 'env'`. The `PUT` carries `If-None-Match: *`: a name that exists (412) shows
 *   `web.settings.secrets.nameExists` under Name, keeps the typed value and reads the table again.
 * - "Also for builds" (MCH-3): an `env` secret of the organisation, only where environments are built ahead (`cloud.environments`).
 * - Replace value: the name is fixed and the kind kept; it asks first (`web.settings.secrets.replaceConfirm`) and
 *   sends nothing until confirmed.
 * - The value field is a `type="password"` input, or a `textarea` with "Multi-line value" (PEM keys), with no
 *   autocomplete, spelling or capitals. The value lives only in this dialog's state and is emptied when it saves or
 *   closes; it is never put in a URL, browser storage, `console` or a crash report.
 * - Failures: 402 shows the scope's limit, 429 the wait (Save stays disabled until then), 403 `notAllowed`, a 404 on
 *   a workspace's tab closes the tab (`onWorkspaceGone`); anything else keeps the dialog open with the typed value and
 *   names the `requestId`.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useReducer, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SecretKind, SecretMeta } from '@nexgile/platform-client'
import { useErrorSummary } from '../../pages/error-summary'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { SettingsDialog } from '../components/SettingsDialog'
import { useCountdown } from '../components/use-countdown'
import { reportSettingsProblem } from '../settings-crash'
import { initialSecretForm, saveSecret, secretFormChecks, secretFormReducer, submitIntent, type SecretFormMode } from './secret-form'
import { firstExpiryDay, NEW_SECRET_KIND, type FieldProblem, type SecretScope } from './secret-rules'

export interface SecretDialogProps {
  scope: SecretScope
  /** Replace value of this row; absent: Add secret. */
  replacing?: SecretMeta | null
  /** The names in the loaded list: Add refuses them before sending. */
  taken: readonly string[]
  onSaved(secret: SecretMeta, mode: SecretFormMode): void
  /** Add found the name taken (412): the table reads again, so the row shows. */
  onNameTaken(): void
  /** A 404 on a workspace's tab: the workspace was deleted. */
  onWorkspaceGone?(): void
  onClose(): void
}

export const SECRET_KIND_KEYS: Readonly<Record<SecretKind, string>> = {
  env: 'web.settings.secrets.kind.env',
  git_token: 'web.settings.secrets.kind.git_token',
  provider_key: 'web.settings.secrets.kind.provider_key',
  mcp_secret: 'web.settings.secrets.kind.mcp_secret',
  webhook_secret: 'web.settings.secrets.kind.webhook_secret',
}

const INPUT_CLASS = 'rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function SecretDialog({ scope, replacing = null, taken, onSaved, onNameTaken, onWorkspaceGone, onClose }: SecretDialogProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const mode: SecretFormMode = replacing ? 'replace' : 'add'
  const kind = replacing?.kind ?? NEW_SECRET_KIND
  const builtAhead = useSetFlag('cloud.environments', org.orgId)
  const offersBuilds = builtAhead && scope.kind === 'org' && kind === 'env'
  const [state, dispatch] = useReducer(secretFormReducer, replacing, initialSecretForm)
  const running = useRef(false)
  const wait = useCountdown()
  const now = new Date(serverNow())
  const checks = secretFormChecks(state, { mode, kind, taken, now })
  const busy = state.step === 'saving'
  const canSave = checks.valid && !busy && wait.left === 0

  function close() {
    if (busy) return
    dispatch({ type: 'reset' })
    onClose()
  }

  function submit() {
    const intent = submitIntent(state, checks, mode)
    if (intent === 'show-problems') {
      dispatch({ type: 'touch', field: 'all' })
      errors.show(true)
    }
    else if (intent === 'confirm' && canSave) dispatch({ type: 'confirm' })
    else if (intent === 'save') void save()
  }

  async function save() {
    if (running.current || wait.left > 0) return
    running.current = true
    dispatch({ type: 'saving' })
    const outcome = await saveSecret(
      { client: platform, orgId: org.orgId, report: error => reportSettingsProblem(error, 'secrets') },
      { scope, mode, name: state.name, kind, value: state.value, share: state.share, ...(offersBuilds ? { forBuilds: state.forBuilds } : {}), expires: state.expires },
    )
    running.current = false
    if (outcome.ok) {
      dispatch({ type: 'reset' })
      onSaved(outcome.secret, mode)
      return
    }
    const { problem } = outcome
    if (problem.gone && scope.kind === 'workspace') {
      dispatch({ type: 'reset' })
      onWorkspaceGone?.()
      return
    }
    dispatch({ type: 'failed', problem })
    if (problem.field || problem.fieldProblems) errors.show(true)
    if (problem.retryAfterSeconds) wait.hold(problem.retryAfterSeconds)
    if (problem.field === 'name' && problem.key === 'web.settings.secrets.nameExists') onNameTaken()
  }

  const dialogProblem = state.problem && !state.problem.field && !state.problem.fieldProblems ? state.problem : null
  const words = (problem: FieldProblem | null) => (problem ? t(problem.key, problem.values) : null)
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('web.settings.secrets.name'), message: mode === 'add' ? words(checks.name) : null },
    { id: `${id}-value`, label: t('web.settings.secrets.value'), message: words(checks.value) },
    { id: `${id}-expires`, label: t('web.settings.secrets.expires'), message: words(checks.expires) },
  ])

  const actions = state.step === 'confirm'
    ? (
      <>
        <SecondaryButton onClick={() => dispatch({ type: 'back' })}>{t('web.settings.secrets.back')}</SecondaryButton>
        <DangerButton type="submit">{t('web.settings.secrets.replaceValue')}</DangerButton>
      </>
    )
    : (
      <>
        {/* The press keeps the focus in the field: leaving an empty field shows its message, which on a narrow window
            moves Cancel down between the press and the release, and the click would then miss it */}
        <SecondaryButton onClick={close} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={!canSave} aria-disabled={!canSave}>
          {busy ? t('web.settings.secrets.saving') : wait.left > 0 ? t('web.settings.secrets.saveIn', { seconds: wait.left }) : t('web.settings.secrets.save')}
        </PrimaryButton>
      </>
    )

  return (
    <SettingsDialog
      name={mode === 'add' ? 'add-secret' : 'replace-secret'}
      wide
      title={mode === 'add' ? t('web.settings.secrets.addTitle') : t('web.settings.secrets.replaceTitle', { name: state.name })}
      description={<p>{mode === 'add' ? t('web.settings.secrets.addDescription') : t('web.settings.secrets.replaceDescription')}</p>}
      busy={busy}
      onClose={close}
      onSubmit={submit}
      actions={actions}
    >
      {state.step === 'confirm' ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-secret-replace-confirm="">
          {t('web.settings.secrets.replaceConfirm', { name: state.name })}
        </p>
      ) : (
        <>
          {errors.summary}
          {mode === 'add' ? (
            <Field
              id={`${id}-name`}
              label={t('web.settings.secrets.name')}
              hint={t('web.settings.secrets.nameHint')}
              warning={checks.providerWarning ? t('web.settings.secrets.providerVariable') : null}
              error={words(checks.name)}
            >
              {described => (
                <input
                  id={`${id}-name`}
                  value={state.name}
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="characters"
                  aria-invalid={checks.name ? true : undefined}
                  aria-describedby={described}
                  data-secret-field="name"
                  onChange={event => dispatch({ type: 'name', text: event.target.value, kind })}
                  onBlur={() => dispatch({ type: 'touch', field: 'name' })}
                  className={`h-9 font-mono ${INPUT_CLASS} ${checks.name ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
                />
              )}
            </Field>
          ) : (
            <div className="flex flex-col gap-0.5 text-label-sm">
              <span className="font-medium">{t('web.settings.secrets.name')}</span>
              <span className="break-all font-mono" data-secret-fixed-name="">{state.name}</span>
              <span className="text-foreground/65">{t(SECRET_KIND_KEYS[kind])}</span>
            </div>
          )}

          <Field id={`${id}-value`} label={t('web.settings.secrets.value')} hint={t('web.settings.secrets.valueHint')} error={words(checks.value)}>
            {described => {
              const common = {
                id: `${id}-value`,
                value: state.value,
                disabled: busy,
                autoComplete: 'off',
                spellCheck: false,
                autoCapitalize: 'off',
                'aria-invalid': checks.value ? true : undefined,
                'aria-describedby': described,
                'data-secret-field': 'value',
                'data-is-secret': '',
                onBlur: () => dispatch({ type: 'touch', field: 'value' }),
              } as const
              const border = checks.value ? 'border-destructive' : 'border-[color:var(--border-control)]'
              return state.multiline
                ? <textarea {...common} rows={6} onChange={event => dispatch({ type: 'value', value: event.target.value })} className={`py-2 font-mono ${INPUT_CLASS} ${border}`} />
                : <input {...common} type="password" {...KEY_FIELD} onChange={event => dispatch({ type: 'value', value: event.target.value })} className={`h-9 font-mono ${INPUT_CLASS} ${border}`} />
            }}
          </Field>
          {/* Like Cancel, keep the target still until the click completes when blur would insert a field error. */}
          <label className="flex cursor-pointer items-center gap-2 text-label-sm" onMouseDown={event => event.preventDefault()}>
            <SettingsSwitch checked={state.multiline} disabled={busy} onChange={event => dispatch({ type: 'multiline', on: event.target.checked })} data-secret-field="multiline" />
            {t('web.settings.secrets.multiline')}
          </label>

          {scope.kind === 'org' && (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-sunken p-3">
              <label className="flex cursor-pointer items-center gap-2 text-label-sm" onMouseDown={event => event.preventDefault()}>
                <SettingsSwitch
                  checked={state.share}
                  disabled={busy}
                  aria-describedby={`${id}-share-hint`}
                  onChange={event => dispatch({ type: 'share', on: event.target.checked })}
                  data-secret-field="share"
                />
                {t('web.settings.secrets.share')}
              </label>
              <p id={`${id}-share-hint`} className="text-label-sm text-foreground/65">{t('web.settings.secrets.shareHint')}</p>
            </div>
          )}
          {offersBuilds && (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-sunken p-3">
              <label className="flex cursor-pointer items-center gap-2 text-label-sm" onMouseDown={event => event.preventDefault()}>
                <SettingsSwitch
                  checked={state.forBuilds}
                  disabled={busy}
                  aria-describedby={`${id}-builds-hint`}
                  onChange={event => dispatch({ type: 'forBuilds', on: event.target.checked })}
                  data-secret-field="for-builds"
                />
                {t('web.settings.secrets.forBuilds')}
              </label>
              <p id={`${id}-builds-hint`} className="text-label-sm text-foreground/65">{t('web.settings.secrets.forBuildsHint')}</p>
            </div>
          )}

          <Field id={`${id}-expires`} label={t('web.settings.secrets.expires')} hint={t('web.settings.secrets.expiresHint')} error={words(checks.expires)}>
            {described => (
              <input
                id={`${id}-expires`}
                type="date"
                value={state.expires}
                min={firstExpiryDay(now)}
                disabled={busy}
                aria-invalid={checks.expires ? true : undefined}
                aria-describedby={described}
                data-secret-field="expires"
                onChange={event => dispatch({ type: 'expires', date: event.target.value })}
                onBlur={() => dispatch({ type: 'touch', field: 'expires' })}
                className={`h-9 w-fit ${INPUT_CLASS} ${checks.expires ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
              />
            )}
          </Field>
        </>
      )}
      <ProblemNotice problem={dialogProblem} />
    </SettingsDialog>
  )
}

/** A labelled control with its hint, warning and error linked by `aria-describedby`. */
function Field({ id, label, hint, warning = null, error, children }: {
  id: string
  label: string
  hint: string
  warning?: string | null
  error: string | null
  children(describedBy: string): ReactNode
}) {
  const described = [`${id}-hint`, warning ? `${id}-warning` : null, error ? `${id}-error` : null].filter(Boolean).join(' ')
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children(described)}
      <p id={`${id}-hint`} className="text-label-sm text-foreground/65">{hint}</p>
      {warning && <p id={`${id}-warning`} role="status" className="text-label-sm text-foreground" data-secret-warning="">{warning}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-secret-error="">{error}</p>}
    </div>
  )
}
