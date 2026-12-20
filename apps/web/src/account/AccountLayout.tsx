/**
 * `/account` and `/account/:tab` (WEB-15 step 1): the person's own settings, one tab each. The tab list is
 * `ACCOUNT_TABS`, one array, so later issues each add one entry (HND-06 `connected-apps`, OPS-07 `privacy`).
 *
 * - "Profile and sessions" (`/account`, also `/account/profile`) is WEB-03's page, unchanged; "Notifications" and
 *   "API tokens" are WEB-15's; "Connected apps" (`/account/connected-apps`, the person's OAuth grants) is HND-06's;
 *   "Git accounts" (`/account/git-accounts`, the person's own GitHub account) is BRN-4's;
 *   "Data and privacy" (`/account/privacy`) is OPS-07's. The API tokens tab shows only while platform-client's
 *   `ROUTES` has PLT-14's `me.apiTokens.list`, and Connected apps while it has `me.oauthGrants.list`; without the
 *   route the tab's path is the not-found page, as any unknown tab.
 * - From 768 px the tabs are an ARIA `tablist` (arrow keys, Home and End move between them); below, a select.
 * - Each tab is its own path, so a tab is a link someone can keep. The tab the keyboard moved to keeps the focus,
 *   whether the page stays mounted (`/account/<tab>` to another tab) or mounts again (from `/account`: the shell keys
 *   its boundary on the route pattern); a page opened any other way puts it on its heading.
 */
import { lazy, Suspense, useEffect, useRef, type ComponentType, type KeyboardEvent, type LazyExoticComponent } from 'react'
import { useTranslation } from 'react-i18next'
import { ROUTES } from '@nexgile/platform-client'
import { PageColumn } from '../pages/page-parts'
import NotFoundPage from '../shell/NotFoundPage'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { useShellTitle } from '../shell/titles'

export interface AccountTab {
  /** The path's last part (`/account/<id>`); `profile` is `/account`. */
  id: string
  labelKey: string
  load: () => Promise<{ default: ComponentType }>
  /** Shown only while this answers true (a tab whose routes the platform does not have yet). */
  available?: () => boolean
}

/** Whether platform-client's route table has a route id (a feature whose server part is merged). */
export function hasRoute(id: string, routes: object = ROUTES): boolean {
  return Object.hasOwn(routes, id)
}

export const ACCOUNT_TABS: AccountTab[] = [
  { id: 'profile', labelKey: 'web.account.tabs.profile', load: () => import('./ProfileTab') },
  { id: 'notifications', labelKey: 'web.account.tabs.notifications', load: () => import('./NotificationPreferencesTab') },
  { id: 'api-tokens', labelKey: 'web.account.tabs.apiTokens', load: () => import('./tokens/ApiTokensTab'), available: () => hasRoute('me.apiTokens.list') },
  // HND-06: the OAuth apps the person allowed (MCP clients, the desktop app)
  { id: 'connected-apps', labelKey: 'web.account.tabs.connectedApps', load: () => import('./ConnectedApps'), available: () => hasRoute('me.oauthGrants.list') },
  // BRN-4: the person's own GitHub account, which agents read with where the organisation asks for it
  { id: 'git-accounts', labelKey: 'web.account.tabs.gitAccounts', load: () => import('./GitAccountsTab'), available: () => hasRoute('me.gitIdentities.list') },
  // OPS-07: Download my data, the error-report switch and Delete account
  { id: 'privacy', labelKey: 'web.account.tabs.privacy', load: () => import('./PrivacyTab') },
]

export const DEFAULT_ACCOUNT_TAB = 'profile'

/** The tabs shown now. */
export function visibleAccountTabs(tabs: readonly AccountTab[] = ACCOUNT_TABS): AccountTab[] {
  return tabs.filter(tab => !tab.available || tab.available())
}

/** The tab of a `:tab` value (none: the default), or null for a tab that does not exist or is not shown. */
export function accountTabOf(param: string | undefined, tabs: readonly AccountTab[] = ACCOUNT_TABS): AccountTab | null {
  return visibleAccountTabs(tabs).find(tab => tab.id === (param || DEFAULT_ACCOUNT_TAB)) ?? null
}

export function accountTabPath(id: string): string {
  return id === DEFAULT_ACCOUNT_TAB ? '/account' : `/account/${id}`
}

const loaded = new Map<string, LazyExoticComponent<ComponentType>>()
function tabComponent(tab: AccountTab): LazyExoticComponent<ComponentType> {
  let component = loaded.get(tab.id)
  if (!component) {
    component = lazy(tab.load)
    loaded.set(tab.id, component)
  }
  return component
}

/** The tab the keyboard moved to, focused once the page shows it. */
let focusTab: string | null = null

export default function AccountLayout({ params }: ShellPageProps) {
  const { t } = useTranslation()
  const tabs = visibleAccountTabs()
  const active = accountTabOf(params.tab)
  // WEB-12: the tab's name in the tab's title; an unknown tab is the not-found page, which sets its own
  useShellTitle(active ? 'web.titles.account' : null, active ? { tab: t(active.labelKey) } : undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const tabRefs = useRef(new Map<string, HTMLButtonElement>())
  const mounted = useRef(false)

  // After each move to a tab: the tab the keyboard chose, else (first showing only) the heading
  useEffect(() => {
    const target = focusTab ? tabRefs.current.get(focusTab) : null
    focusTab = null
    if (target) target.focus({ preventScroll: true })
    else if (!mounted.current) heading.current?.focus({ preventScroll: true })
    mounted.current = true
  }, [active?.id])

  if (!active) return <NotFoundPage />
  const Tab = tabComponent(active)

  const open = (id: string, fromKeyboard = false) => {
    if (id === active.id) return
    if (fromKeyboard) focusTab = id
    navigateShell(accountTabPath(id))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
    if (next === null) return
    event.preventDefault()
    open(tabs[next]!.id, true)
  }

  return (
    <PageColumn wide>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.account.title')}</h1>

      <div role="tablist" aria-label={t('web.account.tabs.label')} className="hidden gap-1 border-b border-border md:flex" data-account-tabs="">
        {tabs.map((tab, index) => {
          const selected = tab.id === active.id
          return (
            <button
              key={tab.id}
              ref={element => {
                if (element) tabRefs.current.set(tab.id, element)
                else tabRefs.current.delete(tab.id)
              }}
              type="button"
              role="tab"
              id={`account-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls="account-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => open(tab.id)}
              onKeyDown={event => onKeyDown(event, index)}
              data-account-tab={tab.id}
              className={`-mb-px border-b-2 px-3 py-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'border-accent font-medium text-foreground' : 'border-transparent text-foreground/70 hover:text-foreground'}`}
            >
              {t(tab.labelKey)}
            </button>
          )
        })}
      </div>

      <label className="flex flex-col gap-1.5 md:hidden">
        <span className="text-label-sm font-medium">{t('web.account.tabs.label')}</span>
        <select
          value={active.id}
          onChange={event => open(event.target.value)}
          data-account-tab-select=""
          className="h-9 rounded-md border border-border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {tabs.map(tab => (
            <option key={tab.id} value={tab.id}>{t(tab.labelKey)}</option>
          ))}
        </select>
      </label>

      <div role="tabpanel" id="account-panel" aria-labelledby={`account-tab-${active.id}`} className="flex flex-col gap-4" data-account-panel={active.id}>
        <Suspense fallback={<p role="status" className="text-label-sm text-foreground/60">{t('web.notifications.loading')}</p>}>
          <Tab />
        </Suspense>
      </div>
    </PageColumn>
  )
}
