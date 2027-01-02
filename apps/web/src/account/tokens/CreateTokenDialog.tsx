/**
 * "Create token" (WEB-15 step 9), exported for WEB-18's service tokens page: Name, Expiry (7, 30, 90, 180 or 366
 * days, or a date), and the scopes by area with their descriptions; a scope above the person's role is disabled with
 * "Your role does not allow this". The rules and the words for each refusal are in `token-form.ts`.
 *
 * With `company_map:ask` (USE-9) the numbers that the token may ask are chosen under the scopes (`NumberChoice`).
 *
 * WEB-18 passes its Role select as `children` (shown under Name, with its own refusal), the token's role as `role`,
 * its own `create` and `describe`, and `usage` for a plan limit's link.
 *
 * One request per press, without `Idempotency-Key` (PLT-14 refuses it: the answer holds the token). A refusal keeps
 * what was typed; `name_taken` shows under Name. `reauth_required` says why, and the session sends the person to sign
 * in again and back to this page, where they create the token again.
 */
import { lazy, Suspense, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { API_TOKEN_SCOPES, ASK_NUMBERS_SCOPE, type ApiTokenNumberChoice, type ApiTokenScope, type ApiTokenScopeInfo, type MemberStanding } from '@nexgile/platform-client'
import { KeyRound, LockKeyhole } from 'lucide-react'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { useSetFlag } from '../../shell/flags'
import { wasMaybeDone } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { spaceWording } from '../../shell/space-wording'
import {
  createTokenBody,
  DEFAULT_EXPIRY_DAYS,
  expiryDateBounds,
  expiryDayChoices,
  initialTokenForm,
  offeredScopes,
  scopeAllowed,
  scopeGroups,
  TOKEN_NAME_MAX,
  tokenFormProblems,
  tokenProblem,
  unseenToken,
  withScopes,
  type CreatedToken,
  type TokenFormProblems,
  type TokenFormValues,
  type TokenProblem,
} from './token-form'

/** The numbers of the company map (USE-9): loaded with the permission for them. */
const NumberChoice = lazy(() => import('./NumberChoice'))

export interface CreateTokenBody {
  name: string
  scopes: ApiTokenScope[]
  expiresInDays: number
  numbers?: ApiTokenNumberChoice[]
}

export interface CreateTokenDialogProps {
  orgId: string
  /**
   * The space the token is for, when the dialog is not on one of that space's own pages (the account page): its
   * sentences then read as that space's (ADR 0014). On a space's page `SpaceWording` already does that.
   */
  space?: { personal?: boolean }
  /** The person's role there, with their extra rights (WEB-18: the token's own role): scopes above it are disabled. */
  who: MemberStanding
  /** The scopes to choose from (default: all of them); a guest is offered those that reach something of their project. */
  scopes?: readonly ApiTokenScopeInfo[]
  /** The scopes that are ticked at first (default: none). One above the role stays without a tick. */
  chosen?: readonly ApiTokenScope[]
  /** What the person typed here before a sign-in again or a reload (OPN-1): the form begins with it. */
  typed?: TokenFormValues | null
  /** Each change, for a page that keeps what was typed. */
  onTyped?(values: TokenFormValues): void
  /** What a disabled scope says (default: "Your role does not allow this."). */
  scopeNotAllowed?: string
  /** Sends the create; the default makes the person's own token (`me.apiTokens.create`). */
  create?(body: CreateTokenBody): Promise<CreatedToken>
  onCreated(created: CreatedToken): void
  /** Nobody answered, and the token may have been made all the same: a list of them is read again. */
  onMaybeCreated?(): void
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

export const TOKEN_FIELD = 'h-10 w-full min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background px-3 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function CreateTokenDialog({ orgId, space, who, scopes = API_TOKEN_SCOPES, chosen = [], typed, onTyped, scopeNotAllowed, create, onCreated, onMaybeCreated, onClose, title, children, describe = tokenProblem, usage }: CreateTokenDialogProps) {
  const { t } = useTranslation()
  const wording = space ? spaceWording(space) : {}
  const id = useId()
  // OPN-1: Studio takes tokens only once both are on
  const studioOn = useSetFlag('studio.enabled', orgId)
  const studioTokens = useSetFlag('studio.gaps.opn', orgId)
  const studio = studioOn && studioTokens
  const machines = useSetFlag('cloud.own_machines', orgId)
  const threads = useSetFlag('cloud.start_outside', orgId)
  const settings = useSetFlag('cloud.settings_api', orgId)
  const map = useSetFlag('cloud.company_map', orgId)
  const [values, setValues] = useState<TokenFormValues>(() => typed ?? { ...initialTokenForm(), scopes: [...chosen] })
  const change = (next: Partial<TokenFormValues>) => {
    const changed = { ...values, ...next }
    setValues(changed)
    onTyped?.(changed)
  }
  const [checks, setChecks] = useState<TokenFormProblems>({})
  const [problem, setProblem] = useState<TokenProblem | null>(null)
  // what was missing or refused is about another choice now
  const chooseNumbers = (numbers: NonNullable<TokenFormValues['numbers']>) => {
    change({ numbers })
    setChecks(({ numbers: _, ...others }) => others)
    if (problem?.field === 'numbers') setProblem(null)
  }
  const [busy, setBusy] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const sending = useRef(false)
  /** The name of a token that may have been made although nobody answered. */
  const lost = useRef<string | null>(null)
  const bounds = expiryDateBounds(new Date(serverNow()))

  useEffect(() => {
    nameInput.current?.focus()
  }, [])

  const send = create ?? ((body: CreateTokenBody) => platform.call('me.apiTokens.create', { params: { orgId }, body }))

  async function submit() {
    if (sending.current) return
    const now = new Date(serverNow())
    const found = tokenFormProblems(values, who, now)
    setChecks(found)
    setProblem(null)
    const body = createTokenBody(values, who, now)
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
      const found = unseenToken(describe(error), body.name, lost.current)
      if (wasMaybeDone(error)) {
        lost.current = body.name
        onMaybeCreated?.()
      }
      setProblem(found)
      setBusy(false)
      if (found.field) errors.show(true)
    } finally {
      sending.current = false
    }
  }

  const fieldProblem = (field: 'name' | 'scopes' | 'expiry' | 'numbers') => (problem?.field === field ? t(problem.key, { ...problem.values, ...wording }) : checks[field] ? t(checks[field]!, { max: TOKEN_NAME_MAX }) : null)
  const nameError = fieldProblem('name')
  const scopesError = fieldProblem('scopes')
  const expiryError = fieldProblem('expiry')
  const numbersError = fieldProblem('numbers')
  const dayChoices = expiryDayChoices(values.scopes)
  const expiryValue = values.expiry.kind === 'days' ? String(values.expiry.days) : 'date'
  const groups = scopeGroups(offeredScopes(scopes, { studio, machines, threads, settings, map }))
  const available = groups.flatMap(group => group.scopes).filter(info => scopeAllowed(info, who))
  const firstScope = available[0]
  const selected = available.filter(info => values.scopes.includes(info.scope)).length
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('web.apiTokens.create.name'), message: nameError },
    { id: values.expiry.kind === 'date' ? `${id}-expiry-date` : `${id}-expiry`, label: t('web.apiTokens.create.expiry'), message: expiryError },
    { id: `${id}-scope-${firstScope?.scope ?? ''}`, label: t('web.apiTokens.create.scopes'), message: scopesError },
    { id: `${id}-numbers`, label: t('web.apiTokens.numbers.legend'), message: numbersError },
  ])
  const asksNumbers = available.some(({ scope }) => scope === ASK_NUMBERS_SCOPE) && values.scopes.includes(ASK_NUMBERS_SCOPE)

  return (
    <SettingsDialog
      name="create-token"
      wide="lg"
      scrollBody
      title={(
        <span className="flex items-center gap-3 text-base sm:text-lg">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><KeyRound className="size-4" /></span>
          <span>{title ?? t('web.apiTokens.create.title')}</span>
        </span>
      )}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} className="min-h-10 rounded-lg">{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} className="min-h-10 rounded-lg" data-create-token-submit="">
            {busy ? t('web.apiTokens.create.creating') : t('web.apiTokens.create.submit')}
          </PrimaryButton>
        </>
      }
    >
      {errors.summary}
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        <div className={children ? 'sm:col-span-2' : undefined}>
          <TextField
            ref={nameInput}
            id={`${id}-name`}
            label={t('web.apiTokens.create.name')}
            placeholder={t('web.apiTokens.create.nameHint')}
            value={values.name}
            // maxLength counts UTF-16 units: room for TOKEN_NAME_MAX emoji (two each) and a few more, so the error shows
            maxLength={TOKEN_NAME_MAX * 2 + 20}
            autoComplete="off"
            spellCheck={false}
            error={nameError}
            onChange={event => change({ name: event.target.value })}
            className="min-h-10 w-full min-w-0 rounded-lg"
            data-create-token-name=""
          />
        </div>
        {typeof children === 'function' ? children(problem) : children}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-expiry`} className="text-label-sm font-medium">{t('web.apiTokens.create.expiry')}</label>
          <div className="flex min-w-0 flex-col gap-2">
            <select
              id={`${id}-expiry`}
              value={expiryValue}
              onChange={event => {
                const next = event.target.value
                change({ expiry: next === 'date' ? { kind: 'date', date: values.expiry.kind === 'date' ? values.expiry.date : '' } : { kind: 'days', days: Number(next) } })
              }}
              aria-invalid={expiryError && values.expiry.kind === 'days' ? true : undefined}
              aria-describedby={expiryError ? `${id}-expiry-error` : undefined}
              data-create-token-expiry=""
              className={TOKEN_FIELD}
            >
              {dayChoices.map(days => (
                <option key={days} value={String(days)}>{t('web.apiTokens.create.days', { count: days })}</option>
              ))}
              {dayChoices.includes(DEFAULT_EXPIRY_DAYS) && <option value="date">{t('web.apiTokens.create.onDate')}</option>}
            </select>
            {values.expiry.kind === 'date' && (
              <input
                id={`${id}-expiry-date`}
                type="date"
                aria-label={t('web.apiTokens.create.date')}
                min={bounds.min}
                max={bounds.max}
                value={values.expiry.date}
                onChange={event => change({ expiry: { kind: 'date', date: event.target.value } })}
                aria-invalid={expiryError ? true : undefined}
                aria-describedby={expiryError ? `${id}-expiry-error` : undefined}
                data-create-token-date=""
                className={TOKEN_FIELD}
              />
            )}
          </div>
          {expiryError && <p id={`${id}-expiry-error`} className="text-label-sm text-destructive">{expiryError}</p>}
        </div>
      </div>

      <fieldset className="min-w-0" aria-describedby={scopesError ? `${id}-scopes-error` : undefined}>
        <legend className="mb-3 w-full pt-1">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-label font-semibold">{t('web.apiTokens.create.scopes')}</span>
            <span className="text-label-sm tabular-nums text-secondary">{t('web.apiTokens.create.selected', { count: selected })}</span>
          </span>
        </legend>
        {scopesError && <p id={`${id}-scopes-error`} className="mb-2 text-label-sm text-destructive">{scopesError}</p>}
        <div className="divide-y divide-border rounded-lg border border-border">
          {groups.map(group => {
            const headingId = `${id}-scopes-${group.area}`
            return (
              <div key={group.area} role="group" aria-labelledby={headingId} className="grid grid-cols-1 gap-1 p-2 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3">
                <p id={headingId} className="px-2 pt-2 text-label-sm font-semibold wrap-anywhere">{t(`web.apiTokens.areas.${group.area}`, wording)}</p>
                <div className="flex min-w-0 flex-col gap-1">
                  {group.scopes.map(info => {
                    const allowed = scopeAllowed(info, who)
                    const box = `${id}-scope-${info.scope}`
                    return (
                      <label
                        key={info.scope}
                        htmlFor={box}
                        className={`flex min-w-0 items-start gap-2.5 rounded-md p-2 text-label-sm has-[:checked]:bg-accent-tint ${allowed ? 'cursor-pointer hover:bg-fill-hover' : 'cursor-not-allowed text-secondary'}`}
                        data-create-token-scope={info.scope}
                      >
                        <input
                          id={box}
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0 accent-accent-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                          disabled={!allowed}
                          checked={allowed && values.scopes.includes(info.scope)}
                          aria-labelledby={`${box}-name`}
                          aria-describedby={allowed ? `${box}-description` : `${box}-description ${box}-locked`}
                          onChange={event => change(withScopes(values, event.target.checked ? [...values.scopes, info.scope] : values.scopes.filter(s => s !== info.scope), new Date(serverNow())))}
                        />
                        <span className="min-w-0 flex-1 wrap-anywhere">
                          <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                            <code id={`${box}-name`} className="font-mono font-medium">{info.scope}</code>
                            {!allowed && (
                              <span id={`${box}-locked`} className="inline-flex items-center gap-1 text-caption" data-scope-not-allowed="">
                                <LockKeyhole aria-hidden="true" className="size-3 shrink-0" />
                                {scopeNotAllowed ?? t('web.apiTokens.create.roleNotAllowed')}
                              </span>
                            )}
                          </span>
                          <span id={`${box}-description`} className="mt-1 block text-secondary">{t(info.descriptionKey, wording)}</span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </fieldset>

      {asksNumbers && (
        <Suspense fallback={<SettingsTableSkeleton />}>
          <NumberChoice orgId={orgId} fieldId={`${id}-numbers`} chosen={values.numbers ?? []} onChoose={chooseNumbers} error={numbersError} busy={busy} />
        </Suspense>
      )}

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
