/**
 * `/account/api-tokens` (WEB-15 step 9): the person's own API tokens (PLT-14), for scripts and other tools that use
 * the public REST API without a browser session.
 *
 * - An organisation choice (a token belongs to one), then a table of the person's tokens there, the soonest to
 *   expire first: name, the display prefix (`ngp_AbCd`), scopes, created, expires ("Expires soon" within 7 days),
 *   last used and state. Revoked tokens are not listed.
 * - "Create token" opens `CreateTokenDialog`; the `201` answer's token is shown once in `TokenRevealDialog` and is
 *   dropped from this component's state when that dialog closes.
 * - "Revoke" asks first, then calls `me.apiTokens.revoke`; the row goes.
 */
import { dateTimeFormat } from '../../format'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiToken } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { isHandledBySession } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { everySpaceWording, spaceWording } from '../../shell/space-wording'
import { spaceName } from '../../shell/spaces'
import { CreateTokenDialog } from './CreateTokenDialog'
import { TokenRevealDialog } from './TokenRevealDialog'
import { expiresSoon, loadMyTokens, revokeMyToken, tokenProblem, tokensOf, type CreatedToken, type TokenProblem } from './token-form'

type ListState = { status: 'loading' } | { status: 'ready'; items: ApiToken[] } | { status: 'failed'; problem: TokenProblem }

export default function ApiTokensTab() {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const memberships = session?.memberships ?? []
  const [chosen, setChosen] = useState<string | null>(() => session?.currentOrgId ?? null)
  const org = memberships.find(m => m.orgId === chosen) ?? memberships[0] ?? null
  const [list, setList] = useState<ListState>({ status: 'loading' })
  const [creating, setCreating] = useState(false)
  const [revealed, setRevealed] = useState<CreatedToken | null>(null)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)
  const [revokeBusy, setRevokeBusy] = useState(false)
  const [revokeProblem, setRevokeProblem] = useState<TokenProblem | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)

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

  const now = new Date()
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

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4" data-api-tokens="">
      <h2 id={`${id}-heading`} className="text-label font-semibold">{t('web.apiTokens.heading')}</h2>
      <p className="text-label-sm text-foreground/70">{t('web.apiTokens.intro', everySpaceWording(memberships))}</p>

      <div className="flex flex-wrap items-end gap-3">
        {memberships.length > 1 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-label-sm font-medium">{t('web.apiTokens.organisation', everySpaceWording(memberships))}</span>
            <select
              value={org?.orgId ?? ''}
              onChange={event => setChosen(event.target.value)}
              data-api-tokens-org=""
              className="h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {memberships.map(m => (
                <option key={m.orgId} value={m.orgId}>{spaceName(m, t)}</option>
              ))}
            </select>
          </label>
        )}
        {org && (
          <PrimaryButton ref={createButton} onClick={() => setCreating(true)} className="ml-auto" data-api-tokens-create="">
            {t('web.apiTokens.create.open')}
          </PrimaryButton>
        )}
      </div>

      {!org && <p className="text-label-sm text-foreground/70">{t('web.apiTokens.noOrganisation')}</p>}
      {list.status === 'loading' && <p role="status" className="text-label-sm text-foreground/60">{t('web.notifications.loading')}</p>}
      {list.status === 'failed' && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
          <span className="flex-1">{t(list.problem.key, { ...list.problem.values, ...spaceWording(org) })}</span>
          <SecondaryButton onClick={() => void load()}>{t('web.notifications.retry')}</SecondaryButton>
        </div>
      )}

      {org && list.status === 'ready' && rows.length === 0 && (
        <p className="rounded-md border border-border px-4 py-6 text-center text-label-sm text-foreground/70" data-api-tokens-empty="">{t('web.apiTokens.list.empty', { ...spaceWording(org), org: spaceName(org, t) })}</p>
      )}

      {org && rows.length > 0 && (
        // WEB-12: a wide table scrolls inside its own region, which the keyboard reaches
        <div className="relative overflow-x-auto" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
          <table className="w-full border-collapse text-left text-label-sm" data-api-tokens-table="">
            <caption id={`${id}-caption`} className="sr-only">{t('web.apiTokens.list.caption', { ...spaceWording(org), org: spaceName(org, t) })}</caption>
            <thead>
              <tr className="border-b border-border text-foreground/70">
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.apiTokens.list.name')}</th>
                <th scope="col" className="hidden py-1.5 pr-3 font-medium md:table-cell">{t('web.apiTokens.list.scopes')}</th>
                <th scope="col" className="hidden py-1.5 pr-3 font-medium md:table-cell">{t('web.apiTokens.list.created')}</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.apiTokens.list.expires')}</th>
                <th scope="col" className="hidden py-1.5 pr-3 font-medium md:table-cell">{t('web.apiTokens.list.lastUsed')}</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">{t('web.apiTokens.list.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(token => (
                <tr key={token.id} className="border-b border-border/60 align-top" data-api-token={token.id} data-api-token-state={token.state}>
                  <th scope="row" className="py-2 pr-3 font-normal">
                    <span className="block font-medium text-foreground" data-api-token-name="">{token.name}</span>
                    <code className="block font-mono text-foreground/70" data-api-token-prefix="">{token.displayPrefix}</code>
                    {token.state === 'expired' && <span className="block text-destructive">{t('web.apiTokens.list.expired')}</span>}
                    <span className="block text-foreground/60 md:hidden">{token.scopes.join(', ')}</span>
                  </th>
                  <td className="hidden py-2 pr-3 md:table-cell">
                    <span className="font-mono text-foreground/80">{token.scopes.join(', ')}</span>
                  </td>
                  <td className="hidden py-2 pr-3 md:table-cell">{day(token.createdAt)}</td>
                  <td className="py-2 pr-3">
                    <span className="block">{day(token.expiresAt)}</span>
                    {expiresSoon(token, now) && (
                      <span className="mt-0.5 inline-block rounded bg-destructive/10 px-1.5 text-destructive" data-api-token-soon="">{t('web.apiTokens.list.expiresSoon')}</span>
                    )}
                  </td>
                  <td className="hidden py-2 pr-3 md:table-cell">{day(token.lastUsedAt)}</td>
                  <td className="py-2 text-right">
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && org && <CreateTokenDialog orgId={org.orgId} role={org.role} space={org} onCreated={created} onClose={() => setCreating(false)} />}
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
    </section>
  )
}
