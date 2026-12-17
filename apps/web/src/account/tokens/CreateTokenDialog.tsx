/**
 * "Create token" (WEB-15 step 9), exported for WEB-18's service tokens page: Name, Expiry (7, 30, 90, 180 or 366
 * days, or a date), and the scopes by area with their descriptions; a scope above the person's role is disabled with
 * "Your role does not allow this". The rules and the words for each refusal are in `token-form.ts`.
 *
 * WEB-18 passes its Role select as `children` (shown under Name, with its own refusal), the token's role as `role`,
 * its own `create` and `describe`, and `usage` for a plan limit's link.
 *
 * One request per press, without `Idempotency-Key` (PLT-14 refuses it: the answer holds the token). A refusal keeps
 * what was typed; `name_taken` shows under Name. `reauth_required` says why, and the session sends the person to sign
 * in again and back to this page, where they create the token again.
 */
import { useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiTokenScope, OrgRole } from '@nexgile/platform-client'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { spaceWording } from '../../shell/space-wording'
import {
  createTokenBody,
  EXPIRY_DAY_CHOICES,
  expiryDateBounds,
  initialTokenForm,
  scopeAllowed,
  scopeGroups,
  TOKEN_NAME_MAX,
  tokenFormProblems,
  tokenProblem,
  type CreatedToken,
  type TokenFormProblems,
  type TokenFormValues,
  type TokenProblem,
} from './token-form'

export interface CreateTokenBody {
  name: string
  scopes: ApiTokenScope[]
  expiresInDays: number
}

export interface CreateTokenDialogProps {
  orgId: string
  /**
   * The space the token is for, when the dialog is not on one of that space's own pages (the account page): its
   * sentences then read as that space's (ADR 0014). On a space's page `SpaceWording` already does that.
   */
  space?: { personal?: boolean }
  /** The person's role there (WEB-18: the token's own role): scopes above it are disabled. */
  role: OrgRole
  /** What a disabled scope says (default: "Your role does not allow this."). */
  scopeNotAllowed?: string
  /** Sends the create; the default makes the person's own token (`me.apiTokens.create`). */
  create?(body: CreateTokenBody): Promise<CreatedToken>
  onCreated(created: CreatedToken): void
  onClose(): void
  /** The dialog's title (default: "Create a personal token"). */
  title?: ReactNode
  /** More fields, under Name (WEB-18: a service token's role), given the refusal shown so a field can show its own. */
  children?: ReactNode | ((problem: TokenProblem | null) => ReactNode)
  /** The words for a refusal (default: `tokenProblem`; WEB-18's service tokens add their own). */
  describe?(error: unknown): TokenProblem
  /** Where a refusal with `usageLink` links to (WEB-18: the organisation's usage page). */
  usage?: { href: string; label: string; onClick?(event: MouseEvent<HTMLAnchorElement>): void }
}

const FIELD = 'h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function CreateTokenDialog({ orgId, space, role, scopeNotAllowed, create, onCreated, onClose, title, children, describe = tokenProblem, usage }: CreateTokenDialogProps) {
  const { t } = useTranslation()
  const wording = space ? spaceWording(space) : {}
  const id = useId()
  const [values, setValues] = useState<TokenFormValues>(initialTokenForm)
  const [checks, setChecks] = useState<TokenFormProblems>({})
  const [problem, setProblem] = useState<TokenProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const bounds = expiryDateBounds(new Date())

  const send = create ?? ((body: CreateTokenBody) => platform.call('me.apiTokens.create', { params: { orgId }, body }))

  async function submit() {
    if (sending.current) return
    const now = new Date()
    const found = tokenFormProblems(values, role, now)
    setChecks(found)
    setProblem(null)
    const body = createTokenBody(values, role, now)
    if (!body) {
      // WEB-12: the summary, and the first field in error takes the focus
      errors.show(true)
      return
    }
    sending.current = true
    setBusy(true)
    try {
      const created = await send(body)
      onCreated(created)
    } catch (error) {
      const found = describe(error)
      setProblem(found)
      setBusy(false)
      if (found.field) errors.show(true)
    } finally {
      sending.current = false
    }
  }

  const fieldProblem = (field: 'name' | 'scopes' | 'expiry') => (problem?.field === field ? t(problem.key, { ...problem.values, ...wording }) : checks[field] ? t(checks[field]!, { max: TOKEN_NAME_MAX }) : null)
  const nameError = fieldProblem('name')
  const scopesError = fieldProblem('scopes')
  const expiryError = fieldProblem('expiry')
  const expiryValue = values.expiry.kind === 'days' ? String(values.expiry.days) : 'date'
  const firstScope = scopeGroups().flatMap(group => group.scopes).find(info => scopeAllowed(info, role))
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('web.apiTokens.create.name'), message: nameError },
    { id: values.expiry.kind === 'date' ? `${id}-expiry-date` : `${id}-expiry`, label: t('web.apiTokens.create.expiry'), message: expiryError },
    { id: `${id}-scope-${firstScope?.scope ?? ''}`, label: t('web.apiTokens.create.scopes'), message: scopesError },
  ])

  return (
    <SettingsDialog
      name="create-token"
      wide
      title={title ?? t('web.apiTokens.create.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-create-token-submit="">
            {busy ? t('web.apiTokens.create.creating') : t('web.apiTokens.create.submit')}
          </PrimaryButton>
        </>
      }
    >
      {errors.summary}
      <TextField
        id={`${id}-name`}
        label={t('web.apiTokens.create.name')}
        hint={t('web.apiTokens.create.nameHint')}
        value={values.name}
        // maxLength counts UTF-16 units: room for TOKEN_NAME_MAX emoji (two each) and a few more, so the error shows
        maxLength={TOKEN_NAME_MAX * 2 + 20}
        autoComplete="off"
        spellCheck={false}
        error={nameError}
        onChange={event => setValues(v => ({ ...v, name: event.target.value }))}
        data-create-token-name=""
      />
      {typeof children === 'function' ? children(problem) : children}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-expiry`} className="text-label-sm font-medium">{t('web.apiTokens.create.expiry')}</label>
        <div className="flex flex-wrap gap-2">
          <select
            id={`${id}-expiry`}
            value={expiryValue}
            onChange={event => {
              const next = event.target.value
              setValues(v => ({ ...v, expiry: next === 'date' ? { kind: 'date', date: v.expiry.kind === 'date' ? v.expiry.date : '' } : { kind: 'days', days: Number(next) } }))
            }}
            aria-invalid={expiryError && values.expiry.kind === 'days' ? true : undefined}
            aria-describedby={expiryError ? `${id}-expiry-error` : undefined}
            data-create-token-expiry=""
            className={FIELD}
          >
            {EXPIRY_DAY_CHOICES.map(days => (
              <option key={days} value={String(days)}>{t('web.apiTokens.create.days', { count: days })}</option>
            ))}
            <option value="date">{t('web.apiTokens.create.onDate')}</option>
          </select>
          {values.expiry.kind === 'date' && (
            <input
              id={`${id}-expiry-date`}
              type="date"
              aria-label={t('web.apiTokens.create.date')}
              min={bounds.min}
              max={bounds.max}
              value={values.expiry.date}
              onChange={event => setValues(v => ({ ...v, expiry: { kind: 'date', date: event.target.value } }))}
              aria-invalid={expiryError ? true : undefined}
              aria-describedby={expiryError ? `${id}-expiry-error` : undefined}
              data-create-token-date=""
              className={FIELD}
            />
          )}
        </div>
        {expiryError && <p id={`${id}-expiry-error`} className="text-label-sm text-destructive">{expiryError}</p>}
      </div>

      <fieldset className="flex flex-col gap-2" aria-describedby={scopesError ? `${id}-scopes-error` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('web.apiTokens.create.scopes')}</legend>
        {scopeGroups().map(group => (
          <div key={group.area} className="flex flex-col gap-1">
            <p className="text-label-sm font-semibold text-foreground/70">{t(`web.apiTokens.areas.${group.area}`, wording)}</p>
            {group.scopes.map(info => {
              const allowed = scopeAllowed(info, role)
              const box = `${id}-scope-${info.scope}`
              return (
                <div key={info.scope} className="flex items-start gap-2" data-create-token-scope={info.scope}>
                  <input
                    id={box}
                    type="checkbox"
                    className="mt-1"
                    disabled={!allowed}
                    checked={allowed && values.scopes.includes(info.scope)}
                    aria-describedby={`${box}-description`}
                    onChange={event => setValues(v => ({ ...v, scopes: event.target.checked ? [...v.scopes, info.scope] : v.scopes.filter(s => s !== info.scope) }))}
                  />
                  <label htmlFor={box} className={`flex flex-col text-label-sm ${allowed ? '' : 'opacity-60'}`}>
                    <code className="font-mono">{info.scope}</code>
                    <span id={`${box}-description`} className="text-foreground/70">
                      {t(info.descriptionKey, wording)}
                      {!allowed && <span className="block" data-scope-not-allowed="">{scopeNotAllowed ?? t('web.apiTokens.create.roleNotAllowed')}</span>}
                    </span>
                  </label>
                </div>
              )
            })}
          </div>
        ))}
        {scopesError && <p id={`${id}-scopes-error`} className="text-label-sm text-destructive">{scopesError}</p>}
      </fieldset>

      {problem && !problem.field && (
        <Notice>
          <span data-create-token-problem={problem.key}>{t(problem.key, { ...problem.values, ...wording })}</span>
          {problem.usageLink && usage && (
            <>
              {' '}
              <a href={usage.href} onClick={usage.onClick} className="font-medium underline" data-create-token-usage="">{usage.label}</a>
            </>
          )}
        </Notice>
      )}
    </SettingsDialog>
  )
}

export default CreateTokenDialog
