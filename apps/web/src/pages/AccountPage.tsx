/**
 * `/account` (WEB-03 step 10; WEB-15's `AccountLayout` shows it as its first tab, "Profile and sessions"):
 * the person's name and email (with whether it is verified), where they are signed in
 * (`me.sessions.list`: when, last used, browser and system, the network's prefix, "This session"),
 * "Sign out of this session" on every other row, "Sign out of all other sessions" after a
 * confirmation, and "Sign out". Name and email are changed at the Nexgile account (decision D4):
 * the link shows when the build sets `NEXGILE_WEB_PUBLIC_ACCOUNT_URL`.
 */
import { dateTimeFormat } from '../format'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { SessionListItem } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { Check, LogOut, Monitor, MonitorSmartphone, UserRound } from 'lucide-react'
import { SettingsCard } from '../settings/components/SettingsCard'
import { SettingsTableSkeleton } from '../settings/components/SettingsLoading'
import { nameProps } from '../shell/display'
import { isHandledBySession, requestIdOf } from '../shell/errors'
import { useOwnTranslation } from '../shell/own-installation'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { useChatsHere } from '../shell/chats-here'
import { sessionStore, useSession } from '../shell/session'
import { RequestError } from '../notifications/RequestError'
import { DangerButton, Notice, PageColumn, SecondaryButton } from './page-parts'
import { publicUrl } from './SignUpPage'
import { NameForm } from './NameForm'
import { LanguageForm } from '../languages/LanguageForm'
import { WorkAreaForm } from './WorkAreaForm'
import { summariseUserAgent } from './user-agent'

type SessionsState = { status: 'loading' } | { status: 'done'; items: SessionListItem[] } | { status: 'failed'; requestId?: string }

export interface AccountPageProps {
  /** Inside WEB-15's account layout, which draws the column and the heading. */
  embedded?: boolean
}

export default function AccountPage({ embedded = false }: AccountPageProps) {
  const { t, i18n } = useOwnTranslation()
  const heading = usePageHeadingFocus()
  const { session } = useSession()
  const [sessions, setSessions] = useState<SessionsState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'info'; text: string } | { tone: 'error'; requestId?: string } | null>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const othersRef = useRef<HTMLButtonElement>(null)
  const accountUrl = publicUrl(import.meta.env.NEXGILE_WEB_PUBLIC_ACCOUNT_URL)

  const dateTime = dateTimeFormat(i18n.language || 'en', { dateStyle: 'medium', timeStyle: 'short' })
  const when = useCallback((iso: string) => {
    try {
      return dateTime.format(new Date(iso))
    } catch {
      return iso
    }
  }, [dateTime])

  useEffect(() => {
    let cancelled = false
    setSessions({ status: 'loading' })
    platform.call('me.sessions.list', {}).then(
      ({ items }) => {
        if (!cancelled) setSessions({ status: 'done', items })
      },
      (error: unknown) => {
        // A 401 signs the tab out or in again: the page shows nothing of its own
        if (cancelled || isHandledBySession(error)) return
        const requestId = requestIdOf(error)
        setSessions(requestId ? { status: 'failed', requestId } : { status: 'failed' })
      },
    )
    return () => {
      cancelled = true
    }
  }, [round])

  useEffect(() => {
    if (confirming) confirmRef.current?.focus()
  }, [confirming])

  async function revoke(item: SessionListItem) {
    if (busy) return
    setBusy(item.id)
    setNotice(null)
    try {
      await platform.call('me.sessions.revoke', { params: { sessionId: item.id } })
      setSessions(was => (was.status === 'done' ? { status: 'done', items: was.items.filter(s => s.id !== item.id) } : was))
      setNotice({ tone: 'info', text: t('web.account.sessions.revokedOne') })
    } catch (error) {
      if (isHandledBySession(error)) return
      const requestId = requestIdOf(error)
      setNotice({ tone: 'error', requestId })
    } finally {
      setBusy(null)
    }
  }

  async function revokeOthers() {
    if (busy) return
    setBusy('others')
    setNotice(null)
    try {
      const { revoked } = await platform.call('me.sessions.revokeOthers', {})
      setConfirming(false)
      setNotice({ tone: 'info', text: t('web.account.sessions.revokedOthers', { count: revoked }) })
      setRound(n => n + 1)
      focusSoon(() => othersRef.current)
    } catch (error) {
      if (isHandledBySession(error)) return
      const requestId = requestIdOf(error)
      setNotice({ tone: 'error', requestId })
    } finally {
      setBusy(null)
    }
  }

  const user = session?.user
  const hasChatsHere = useChatsHere(user?.id)
  const items = sessions.status === 'done' ? sessions.items : []
  const Column = embedded ? EmbeddedColumn : PageColumn
  return (
    <Column wide>
      {!embedded && <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.account.title')}</h1>}

      <SettingsCard id="account-profile" title={t('web.account.profile.heading')} icon={UserRound}>
        <div className="grid min-w-0 gap-4 lg:grid-cols-2 lg:items-start lg:gap-6">
          <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 rounded-lg border border-border bg-sunken p-3 text-label-sm sm:p-4">
            <dt className="text-muted-foreground">{t('web.account.profile.name')}</dt>
            <dd className="min-w-0 font-medium wrap-anywhere" data-account-name="">{user?.displayName ? <span {...nameProps(user.displayName)} /> : <span className="text-muted-foreground">{t('web.account.profile.noName')}</span>}</dd>
            <dt className="text-muted-foreground">{t('web.account.profile.email')}</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0 wrap-anywhere" data-account-email="">{user?.email ?? t('web.account.profile.noEmail')}</span>
              {user?.email && (
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium ${user.emailVerified ? 'bg-accent-tint text-accent' : 'bg-destructive-tint text-destructive'}`} data-email-verified={user.emailVerified ? 'true' : 'false'}>
                  {user.emailVerified && <Check aria-hidden="true" className="size-3" />}
                  {user.emailVerified ? t('web.account.profile.verified') : t('web.account.profile.notVerified')}
                </span>
              )}
            </dd>
          </dl>
          <div className="min-w-0">
            <NameForm initial={user?.displayName ?? ''} label={t('web.account.name.label')} hint={t('web.account.name.hint')} />
          </div>
        </div>
        {user && <WorkAreaForm initial={user.workArea ?? null} />}
        {session?.languages && <LanguageForm languages={session.languages} currentOrgId={session.currentOrgId} />}
        {accountUrl && (
          <p className="text-label-sm text-foreground/70">
            {t('web.account.profile.changeAtAccount')}{' '}
            <a href={accountUrl} rel="noopener noreferrer" className="text-accent underline-offset-4 hover:underline">{t('web.account.profile.accountLink')}</a>
          </p>
        )}
      </SettingsCard>

      <SettingsCard id="account-sessions" title={t('web.account.sessions.heading')} icon={MonitorSmartphone}>
        {notice?.tone === 'info' && <Notice tone="info">{notice.text}</Notice>}
        {notice?.tone === 'error' && (
          <RequestError problem={notice.requestId
            ? { key: 'web.common.unexpectedWithId', values: { requestId: notice.requestId } }
            : { key: 'web.common.unexpected' }} />
        )}
        {sessions.status === 'loading' && <SettingsTableSkeleton />}
        {sessions.status === 'failed' && (
          <div className="flex flex-col items-start gap-2">
            <Notice>{sessions.requestId ? t('web.common.unexpectedWithId', { requestId: sessions.requestId }) : t('web.common.unexpected')}</Notice>
            <SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.shell.retry')}</SecondaryButton>
          </div>
        )}
        {sessions.status === 'done' && (
          <ul className="flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-lg border border-border" aria-label={t('web.account.sessions.heading')} data-sessions="">
            {items.map(item => {
              const agent = summariseUserAgent(item.userAgent)
              const device = agent.browser && agent.os
                ? t('web.account.sessions.browserOn', { browser: agent.browser, os: agent.os })
                : agent.browser ?? agent.os ?? t('web.account.sessions.unknownDevice')
              return (
                <li key={item.id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 p-3 data-[current=true]:bg-accent-tint/60 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:px-4" data-session-id={item.id} data-current={item.current ? 'true' : undefined}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-muted-foreground"><Monitor aria-hidden="true" className="size-4" /></span>
                  <div id={`session-${item.id}`} className="flex min-w-0 flex-col gap-0.5 text-label-sm">
                    <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {device}
                      {item.current && <span className="rounded-full bg-accent-tint px-2 py-0.5 text-caption text-accent">{t('web.account.sessions.thisSession')}</span>}
                    </span>
                    <span className="wrap-anywhere text-muted-foreground">
                      {t('web.account.sessions.signedIn', { when: when(item.createdAt) })}
                      {' · '}
                      {t('web.account.sessions.lastSeen', { when: when(item.lastSeenAt) })}
                      {item.ipPrefix ? <>{' · '}{t('web.account.sessions.network', { prefix: item.ipPrefix })}</> : null}
                    </span>
                  </div>
                  {!item.current && (
                    <SecondaryButton aria-describedby={`session-${item.id}`} onClick={() => void revoke(item)} disabled={busy !== null} className="col-start-2 justify-self-start sm:col-start-3 sm:justify-self-end">
                      {t('web.account.sessions.revoke')}
                    </SecondaryButton>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {confirming ? (
          <div role="group" aria-labelledby="account-confirm-others" className="flex flex-col gap-2 rounded-md border border-destructive/40 p-3">
            <p id="account-confirm-others" className="text-label-sm text-foreground">{t('web.account.sessions.confirmOthers')}</p>
            <div className="flex flex-wrap gap-2">
              <DangerButton ref={confirmRef} onClick={() => void revokeOthers()} disabled={busy !== null}>{t('web.account.sessions.confirmOthersAction')}</DangerButton>
              <SecondaryButton onClick={() => { setConfirming(false); focusSoon(() => othersRef.current) }}>{t('web.account.sessions.cancel')}</SecondaryButton>
            </div>
          </div>
        ) : (
          <div className="flex justify-end">
            <SecondaryButton className="min-h-9 max-sm:w-full" ref={othersRef} onClick={() => setConfirming(true)} disabled={busy !== null}>{t('web.account.sessions.revokeOthers')}</SecondaryButton>
          </div>
        )}
      </SettingsCard>

      <SettingsCard id="account-sign-out" title={t('web.signOut.heading')} icon={LogOut} action={<DangerButton className="min-h-9 max-sm:w-full" onClick={() => void sessionStore.signOut()}>{t('web.signOut.action')}</DangerButton>}>
        {hasChatsHere ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-64 text-secondary">{t('web.signOut.chats.description')}</p>
            <DangerButton className="min-h-9 max-sm:w-full" onClick={() => void sessionStore.signOut({ forgetsChats: true })}>{t('web.signOut.chats.action')}</DangerButton>
          </div>
        ) : null}
      </SettingsCard>
    </Column>
  )
}

/** The page's sections inside the account layout's column. */
function EmbeddedColumn({ children }: { children: ReactNode; wide?: boolean }) {
  return <div className="flex min-w-0 flex-col gap-4 sm:gap-6">{children}</div>
}
