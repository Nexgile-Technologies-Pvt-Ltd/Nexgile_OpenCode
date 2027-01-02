/**
 * `/account/api-tokens` (WEB-15 step 9): the person's own API tokens (PLT-14), for scripts and other tools that use
 * the public REST API without a browser session.
 *
 * - An organisation choice (a token belongs to one; also one whose guest the person is, with a role on a project), kept in
 *   the address so that signing in again comes back to it, then a table of the person's tokens there, the soonest to
 *   expire first: name, the display prefix (`ngp_AbCd`), scopes, created, expires ("Expires soon" within 7 days),
 *   last used and state. Revoked tokens are not listed.
 * - "Create token" opens `CreateTokenDialog`; the `201` answer's token is shown once in `TokenRevealDialog` and is
 *   dropped from this component's state when that dialog closes.
 * - "Numbers" (USE-9) shows what a token with `company_map:ask` may ask, and changes it (`TokenNumbersDialog`).
 * - "Revoke" asks first, then calls `me.apiTokens.revoke`; the row goes.
 */
import { dateTimeFormat } from '../../format'
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ASK_NUMBERS_SCOPE, type ApiToken } from '@nexgile/platform-client'
import { KeyRound, Plus } from 'lucide-react'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListEmpty } from '../../settings/components/SettingsList'
import { useGuestOrgs } from '../../guest/orgs'
import { isHandledBySession } from '../../shell/errors'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { everySpaceWording, spaceWording } from '../../shell/space-wording'
import { spaceName } from '../../shell/spaces'
import { CreateTokenDialog } from './CreateTokenDialog'
import { TokenRevealDialog } from './TokenRevealDialog'
import { addressWithPlace, chosenPlace, expiresSoon, loadMyTokens, revokeMyToken, tokenPlaces, tokenProblem, tokensOf, type CreatedToken, type TokenProblem } from './token-form'

/** The numbers that a token may ask (USE-9): loaded when somebody opens them. */
const TokenNumbersDialog = lazy(() => import('./TokenNumbersDialog'))

type ListState = { status: 'loading' } | { status: 'ready'; items: ApiToken[] } | { status: 'failed'; problem: TokenProblem }

export default function ApiTokensTab() {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const memberships = session?.memberships ?? []
  const guests = useGuestOrgs(session !== null)
  const places = tokenPlaces(memberships, guests.items)
  const [search, setSearch] = useState(() => window.location.search)
  const org = chosenPlace(places, search, session?.currentOrgId)
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [creating, setCreating] = useState(false)
  const [revealed, setRevealed] = useState<CreatedToken | null>(null)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)
  const [revokeBusy, setRevokeBusy] = useState(false)
  const [revokeProblem, setRevokeProblem] = useState<TokenProblem | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const mapOn = useSetFlag('cloud.company_map', org?.orgId ?? null)
  const [numbersOf, setNumbersOf] = useState<ApiToken | null>(null)

  /** Puts the place into the address: with a choice, and before a token is asked for. */
  const choose = (orgId: string) => {
    window.history.replaceState(window.history.state, '', addressWithPlace(window.location, places.length > 1 ? orgId : null))
    setSearch(window.location.search)
  }

  const load = useCallback(async () => {
    setList({ status: 'loading' })
    try {
      setList({ status: 'ready', items: await loadMyTokens(platform) })
    } catch (error) {
      if (!isHandledBySession(error)) setList({ status: 'failed', problem: tokenProblem(error) })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const date = dateTimeFormat(i18n.language || 'en', { dateStyle: 'medium' })
  const day = (iso: string | null) => (iso ? date.format(new Date(iso)) : t('web.apiTokens.list.never'))

  const now = new Date(serverNow())
  const rows = org && list.status === 'ready' ? tokensOf(list.items, org.orgId) : []

  const created = (answer: CreatedToken) => {
    setCreating(false)
    setRevealed(answer)
    setList(current => (current.status === 'ready' ? { status: 'ready', items: [...current.items.filter(item => item.id !== answer.apiToken.id), answer.apiToken] } : current))
  }

  const closeReveal = () => {
    // The token leaves this component's state with the dialog
    setRevealed(null)
    createButton.current?.focus()
    void load()
  }

  async function revoke() {
    if (!revoking || revokeBusy) return
    setRevokeBusy(true)
    setRevokeProblem(null)
    try {
      await revokeMyToken(platform, revoking)
      const gone = revoking.id
      setRevoking(null)
      setList(current => (current.status === 'ready' ? { status: 'ready', items: current.items.filter(item => item.id !== gone) } : current))
    } catch (error) {
      if (!isHandledBySession(error)) setRevokeProblem(tokenProblem(error))
    } finally {
      setRevokeBusy(false)
    }
  }

  const toolbar = org && (
    <div className="flex min-w-0 flex-wrap items-end gap-3">
      {places.length > 1 && (
        <label className="flex min-w-0 max-w-full flex-col gap-1.5 sm:min-w-44">
          <span className="text-label-sm font-medium">{t('web.apiTokens.organisation', everySpaceWording(memberships))}</span>
          <select
            value={org.orgId}
            onChange={event => choose(event.target.value)}
            data-api-tokens-org=""
            className="min-h-10 min-w-0 max-w-full rounded-lg border border-[color:var(--border-control)] bg-background px-3 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {places.map(p => (
              <option key={p.orgId} value={p.orgId}>{spaceName(p, t)}</option>
            ))}
          </select>
        </label>
      )}
      <PrimaryButton
        ref={createButton}
        onClick={() => {
          choose(org.orgId)
          setCreating(true)
        }}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg"
        data-api-tokens-create=""
      >
        <Plus aria-hidden="true" className="size-4 shrink-0" />
        {t('web.apiTokens.create.open')}
      </PrimaryButton>
    </div>
  )

  return (
    <div data-api-tokens="">
      <SettingsCard id={`${id}-heading`} title={t('web.apiTokens.heading')} subtitle={t('web.apiTokens.intro', everySpaceWording(memberships))} icon={KeyRound} toolbar={toolbar}>
        {!org && guests.status !== 'unknown' && <p className="text-label-sm text-foreground/70">{t('web.apiTokens.noOrganisation')}</p>}
        {list.status === 'loading' && <SettingsTableSkeleton />}
        {list.status === 'failed' && (
          <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
            <span className="flex-1">{t(list.problem.key, { ...list.problem.values, ...spaceWording(org) })}</span>
            <SecondaryButton onClick={() => void load()}>{t('web.notifications.retry')}</SecondaryButton>
          </div>
        )}

        {org && list.status === 'ready' && rows.length === 0 && (
          <div data-api-tokens-empty="">
            <ListEmpty icon={KeyRound} title={t('web.apiTokens.list.empty', { ...spaceWording(org), org: spaceName(org, t) })} />
          </div>
        )}

        {org && rows.length > 0 && (
          // WEB-12: a wide table scrolls inside its own region, which the keyboard reaches
          <div className="relative overflow-x-auto rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
            <table className="w-full border-collapse text-left text-label-sm" data-api-tokens-table="">
              <caption id={`${id}-caption`} className="sr-only">{t('web.apiTokens.list.caption', { ...spaceWording(org), org: spaceName(org, t) })}</caption>
              <thead className="bg-sunken">
                <tr className="border-b border-border text-muted-foreground">
                  <th scope="col" className="px-3 py-2.5 font-medium">{t('web.apiTokens.list.name')}</th>
                  <th scope="col" className="hidden py-1.5 pr-3 font-medium lg:table-cell">{t('web.apiTokens.list.scopes')}</th>
                  <th scope="col" className="hidden py-1.5 pr-3 font-medium md:table-cell">{t('web.apiTokens.list.created')}</th>
                  <th scope="col" className="hidden py-1.5 pr-3 font-medium md:table-cell">{t('web.apiTokens.list.expires')}</th>
                  <th scope="col" className="hidden py-1.5 pr-3 font-medium md:table-cell">{t('web.apiTokens.list.lastUsed')}</th>
                  <th scope="col" className="py-1.5 font-medium"><span className="sr-only">{t('web.apiTokens.list.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(token => (
                  <tr key={token.id} className="border-b border-border/60 align-middle last:border-0 hover:bg-fill-hover focus-within:bg-fill-hover" data-api-token={token.id} data-api-token-state={token.state}>
                    <th scope="row" className="px-3 py-3 font-normal md:min-w-36">
                      <span className="block font-medium wrap-anywhere text-foreground" data-api-token-name="">{token.name}</span>
                      <code className="block font-mono text-foreground/70" data-api-token-prefix="">{token.displayPrefix}</code>
                      {token.state === 'expired' && <span className="block text-destructive">{t('web.apiTokens.list.expired')}</span>}
                      {expiresSoon(token, now) && (
                        <span className="mt-0.5 inline-block rounded bg-destructive-tint px-1.5 text-destructive" data-api-token-soon="">{t('web.apiTokens.list.expiresSoon')}</span>
                      )}
                      <span className="mt-1 block text-muted-foreground md:hidden">{t('web.apiTokens.list.expires')} {day(token.expiresAt)}</span>
                      <details className="mt-1 lg:hidden">
                        <summary className="cursor-pointer rounded-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.apiTokens.list.scopes')}</summary>
                        <span className="block font-mono text-caption wrap-anywhere text-muted-foreground">{token.scopes.join(', ')}</span>
                      </details>
                    </th>
                    <td className="hidden py-2 pr-3 lg:table-cell">
                      <span className="font-mono wrap-anywhere text-foreground/80">{token.scopes.join(', ')}</span>
                    </td>
                    <td className="hidden py-2 pr-3 whitespace-nowrap md:table-cell">{day(token.createdAt)}</td>
                    <td className="hidden py-2 pr-3 whitespace-nowrap md:table-cell">{day(token.expiresAt)}</td>
                    <td className="hidden py-2 pr-3 whitespace-nowrap md:table-cell">{day(token.lastUsedAt)}</td>
                    <td className="py-2 pe-3 text-end">
                      <span className="inline-flex flex-wrap justify-end gap-2">
                      {mapOn && token.state === 'active' && token.scopes.includes(ASK_NUMBERS_SCOPE) && (
                        <SecondaryButton onClick={() => setNumbersOf(token)} aria-label={t('web.apiTokens.numbers.actionOf', { name: token.name })} data-api-token-numbers="">{t('web.apiTokens.numbers.action')}</SecondaryButton>
                      )}
                      <SecondaryButton
                        onClick={() => {
                          setRevokeProblem(null)
                          setRevoking(token)
                        }}
                        aria-label={t('web.apiTokens.revoke.actionOf', { name: token.name })}
                        data-api-token-revoke=""
                      >
                        {t('web.apiTokens.revoke.action')}
                      </SecondaryButton>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      </SettingsCard>

      {creating && org && <CreateTokenDialog orgId={org.orgId} who={org} scopes={org.scopes} space={org} onCreated={created} onMaybeCreated={() => void load()} onClose={() => setCreating(false)} />}
      {numbersOf && org && <Suspense fallback={null}><TokenNumbersDialog orgId={org.orgId} token={numbersOf} onClose={(isTokenGone) => { setNumbersOf(null); if (isTokenGone) void load() }} /></Suspense>}
      {revealed && <TokenRevealDialog token={revealed.token} name={revealed.apiToken.name} onClose={closeReveal} />}
      {revoking && (
        <SettingsDialog
          name="revoke-token"
          title={t('web.apiTokens.revoke.title', { name: revoking.name })}
          description={<p>{t('web.apiTokens.revoke.body')}</p>}
          busy={revokeBusy}
          onClose={() => setRevoking(null)}
          onSubmit={() => void revoke()}
          actions={
            <>
              <SecondaryButton onClick={() => setRevoking(null)} disabled={revokeBusy}>{t('cloud.common.cancel')}</SecondaryButton>
              <DangerButton type="submit" disabled={revokeBusy} aria-busy={revokeBusy} data-revoke-token-confirm="">
                {revokeBusy ? t('web.apiTokens.revoke.busy') : t('web.apiTokens.revoke.confirm')}
              </DangerButton>
            </>
          }
        >
          {revokeProblem && <Notice>{t(revokeProblem.key, revokeProblem.values)}</Notice>}
        </SettingsDialog>
      )}
    </div>
  )
}
