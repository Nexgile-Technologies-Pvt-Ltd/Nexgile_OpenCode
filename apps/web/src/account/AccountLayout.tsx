/**
 * `/account` and `/account/:tab` (WEB-15 step 1): the person's own settings, one tab each. The tab list is
 * `ACCOUNT_TABS`, one array, so later issues each add one entry (HND-06 `connected-apps`, OPS-07 `privacy`).
 *
 * - "Profile and sessions" (`/account`, also `/account/profile`) is WEB-03's page, unchanged; "Notifications" and
 *   "API tokens" are WEB-15's; "Connected apps" (`/account/connected-apps`, the person's OAuth grants) is HND-06's;
 *   "Git accounts" (`/account/git-accounts`, the person's own GitHub account) is BRN-4's;
 *   "Deputies" (`/account/deputies`, who stands in for the person while they are away) is SGN-8's;
 *   "Usage" (`/account/usage`, what the person used of the budgets in money) is CTL-1's, while `cloud.person_budgets` is on in one of
 *   the person's spaces; "Terminal" (`/account/terminal`, how to get the program and sign it in) is CLI-1's, behind `cloud.terminal_program` in
 *   the same way; "Secrets" (`/account/secrets`, the person's own, which only their commands get) is CTL-8's, behind `cloud.personal_secrets`; "Data and privacy" (`/account/privacy`) is OPS-07's. The API tokens tab shows only while platform-client's
 *   `ROUTES` has PLT-14's `me.apiTokens.list`, and Connected apps while it has `me.oauthGrants.list`; without the
 *   route the tab's path is the not-found page, as any unknown tab.
 * - From 768 px the tabs are an ARIA `tablist` (arrow keys, Home and End move between them); below, a select.
 * - Each tab is its own path, so a tab is a link someone can keep. The tab the keyboard moved to keeps the focus,
 *   whether the page stays mounted (`/account/<tab>` to another tab) or mounts again (from `/account`: the shell keys
 *   its boundary on the route pattern); a page opened any other way puts it on its heading.
 */
import { Suspense, useEffect, useRef, type ComponentType, type KeyboardEvent, type LazyExoticComponent } from 'react'
import { useTranslation } from 'react-i18next'
import { PERSONAL_SECRETS_FLAG, ROUTES, TERMINAL_PROGRAM_FLAG } from '@nexgile/platform-client'
import { Bell, ChevronDown, Gauge, GitBranch, KeyRound, LockKeyhole, Plug, ShieldCheck, SquareTerminal, UserRound, UserRoundCheck, type LucideIcon } from 'lucide-react'
import { lazyCode } from '@nexgile/ui/lazy-part'
import { useFlagInAny } from '../shell/flags'
import { useKnownSession } from '../shell/session'
import { SettingsTableSkeleton } from '../settings/components/SettingsLoading'
import { ScrollDialogBodyContext } from '../settings/components/SettingsDialog'
import NotFoundPage from '../shell/NotFoundPage'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { useShellTitle } from '../shell/titles'

/** The switches that tabs stand behind. */
type TabFlag = 'cloud.person_budgets' | typeof PERSONAL_SECRETS_FLAG | typeof TERMINAL_PROGRAM_FLAG

export interface AccountTab {
  /** The path's last part (`/account/<id>`); `profile` is `/account`. */
  id: string
  labelKey: string
  icon?: LucideIcon
  load: () => Promise<{ default: ComponentType }>
  /** Shown only while this answers true (a tab whose routes the platform does not have yet). */
  available?: () => boolean
  /** Shown only while this flag, which is off by default, is on in one of the person's spaces. */
  flag?: TabFlag
}

/** Whether platform-client's route table has a route id (a feature whose server part is merged). */
export function hasRoute(id: string, routes: object = ROUTES): boolean {
  return Object.hasOwn(routes, id)
}

export const ACCOUNT_TABS: AccountTab[] = [
  { id: 'profile', labelKey: 'web.account.tabs.profile', icon: UserRound, load: () => import('./ProfileTab') },
  { id: 'notifications', labelKey: 'web.account.tabs.notifications', icon: Bell, load: () => import('./NotificationPreferencesTab') },
  // CTL-1: what the person used of the budgets in money, and what is left
  { id: 'usage', labelKey: 'web.account.tabs.usage', icon: Gauge, load: () => import('./UsageTab'), flag: 'cloud.person_budgets' },
  // SGN-8: who stands in for the person, and for whom they do
  { id: 'deputies', labelKey: 'web.account.tabs.deputies', icon: UserRoundCheck, load: () => import('./DeputiesTab'), available: () => hasRoute('specs.deputies.list') },
  // CTL-8: passwords and keys that only the person's own commands get
  { id: 'secrets', labelKey: 'web.account.tabs.secrets', icon: LockKeyhole, load: () => import('./SecretsTab'), flag: PERSONAL_SECRETS_FLAG },
  { id: 'api-tokens', labelKey: 'web.account.tabs.apiTokens', icon: KeyRound, load: () => import('./tokens/ApiTokensTab'), available: () => hasRoute('me.apiTokens.list') },
  // HND-06: the OAuth apps the person allowed (MCP clients, the desktop app)
  { id: 'connected-apps', labelKey: 'web.account.tabs.connectedApps', icon: Plug, load: () => import('./ConnectedApps'), available: () => hasRoute('me.oauthGrants.list') },
  // CLI-1: the agent in a terminal of one's own computer
  { id: 'terminal', labelKey: 'web.account.tabs.terminal', icon: SquareTerminal, load: () => import('./TerminalTab'), flag: TERMINAL_PROGRAM_FLAG },
  // BRN-4: the person's own GitHub account, which agents read with where the organisation asks for it
  { id: 'git-accounts', labelKey: 'web.account.tabs.gitAccounts', icon: GitBranch, load: () => import('./GitAccountsTab'), available: () => hasRoute('me.gitIdentities.list') },
  // OPS-07: Download my data, the error-report switch and Delete account
  { id: 'privacy', labelKey: 'web.account.tabs.privacy', icon: ShieldCheck, load: () => import('./PrivacyTab') },
]

export const DEFAULT_ACCOUNT_TAB = 'profile'

const noFlag = (): boolean => false

/** The tabs shown now. */
export function visibleAccountTabs(tabs: readonly AccountTab[] = ACCOUNT_TABS, isOn: (flag: TabFlag) => boolean = noFlag): AccountTab[] {
  return tabs.filter(tab => (!tab.available || tab.available()) && (!tab.flag || isOn(tab.flag)))
}

/** The tab of a `:tab` value (none: the default), or null for a tab that does not exist or is not shown. */
export function accountTabOf(param: string | undefined, tabs: readonly AccountTab[] = ACCOUNT_TABS, isOn: (flag: TabFlag) => boolean = noFlag): AccountTab | null {
  return visibleAccountTabs(tabs, isOn).find(tab => tab.id === (param || DEFAULT_ACCOUNT_TAB)) ?? null
}

export function accountTabPath(id: string): string {
  return id === DEFAULT_ACCOUNT_TAB ? '/account' : `/account/${id}`
}

const loaded = new Map<string, LazyExoticComponent<ComponentType>>()
function tabComponent(tab: AccountTab): LazyExoticComponent<ComponentType> {
  let component = loaded.get(tab.id)
  if (!component) {
    component = lazyCode(tab.load)
    loaded.set(tab.id, component)
  }
  return component
}

/** The tab the keyboard moved to, focused once the page shows it. */
let focusTab: string | null = null

export default function AccountLayout({ params }: ShellPageProps) {
  const { t } = useTranslation()
  const spaces = useKnownSession().session?.memberships.filter(m => !m.suspended).map(m => m.orgId) ?? []
  const flags: Record<TabFlag, 'wait' | 'on' | 'off'> = {
    'cloud.person_budgets': useFlagInAny('cloud.person_budgets', spaces),
    [PERSONAL_SECRETS_FLAG]: useFlagInAny(PERSONAL_SECRETS_FLAG, spaces),
    [TERMINAL_PROGRAM_FLAG]: useFlagInAny(TERMINAL_PROGRAM_FLAG, spaces),
  }
  const isOn = (flag: TabFlag) => flags[flag] === 'on'
  const tabs = visibleAccountTabs(ACCOUNT_TABS, isOn)
  const active = accountTabOf(params.tab, ACCOUNT_TABS, isOn)
  // Its address, opened before the platform said whether the switch is on
  const waits = !active && ACCOUNT_TABS.some(tab => tab.id === params.tab && tab.flag && flags[tab.flag] === 'wait')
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

  if (waits) return <div className="px-4 pt-3 sm:px-8 sm:pt-6"><SettingsTableSkeleton /></div>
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
    <div className="flex w-full min-w-0 max-w-full flex-col gap-4 px-4 pt-3 pb-6 font-sans text-foreground sm:gap-5 sm:px-8 sm:pt-6 sm:pb-10">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none sm:text-3xl">{t('web.account.title')}</h1>

      <div role="tablist" aria-label={t('web.account.tabs.label')} className="hidden flex-wrap gap-1 rounded-xl border border-border bg-sunken p-1 md:flex" data-account-tabs="">
        {tabs.map((tab, index) => {
          const selected = tab.id === active.id
          const Icon = tab.icon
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
              className={`flex min-h-10 min-w-min flex-1 basis-[22%] items-center justify-center gap-2 rounded-lg xl:basis-0 px-2 py-2 text-label-sm leading-tight font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset lg:px-3 ${selected ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
            >
              {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
              <span className="min-w-min wrap-break-word">{t(tab.labelKey)}</span>
            </button>
          )
        })}
      </div>

      <label className="flex flex-col gap-1.5 rounded-xl border border-border bg-sunken p-3 md:hidden">
        <span className="text-label-sm font-medium">{t('web.account.tabs.label')}</span>
        <span className="relative">
          <select
            value={active.id}
            onChange={event => open(event.target.value)}
            data-account-tab-select=""
            className="min-h-11 w-full appearance-none rounded-lg border border-[color:var(--border-control)] bg-raised ps-3 pe-9 text-label-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {tabs.map(tab => (
              <option key={tab.id} value={tab.id}>{t(tab.labelKey)}</option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </span>
      </label>

      <div role="tabpanel" id="account-panel" aria-labelledby={`account-tab-${active.id}`} className="flex min-w-0 flex-col gap-4 sm:gap-5 [&_h2]:text-balance" data-account-panel={active.id}>
        <Suspense fallback={
          <div className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-6" data-account-loading={active.id}>
            <div className="flex items-center gap-3">
              {active.icon && <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><active.icon aria-hidden="true" className="size-5" /></span>}
              <h2 className="text-label-lg font-semibold">{t(active.labelKey)}</h2>
            </div>
            <SettingsTableSkeleton />
          </div>
        }>
          <ScrollDialogBodyContext.Provider value={true}>
            <Tab />
          </ScrollDialogBodyContext.Provider>
        </Suspense>
      </div>
    </div>
  )
}
