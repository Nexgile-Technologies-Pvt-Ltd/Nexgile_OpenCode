/**
 * `/o/:orgSlug/settings/:page` (WEB-07 step 1): the organisation settings frame. On wide screens a navigation on the
 * left, under 768 px a page picker above the page; both list the pages the person's role may see
 * (`allowedPages`) in named groups. The page itself loads the first time it shows.
 *
 * - A registered page the role may not see (a direct URL): who can open it (`notAllowedKey`), never the page.
 * - A page another issue builds and has not registered yet (`PENDING_PAGES`, for example `usage` for WEB-18): WEB-01's
 *   placeholder naming that issue.
 * - A page of a feature that is off by default (`flag`) while it is off: that it is turned off for now (`FlagGate`).
 * - Anything else: the not-found page.
 * - The return link sits below the scrolling sidebar, or below the mobile page picker (`WayBack.tsx`).
 * - The page of a step of the setup that was handed to them (docs/cloud/setup.md): that page (`HandedStep.tsx`), for
 *   somebody who is no member without the navigation, because nothing else of the settings is theirs.
 */
import { Suspense, useEffect, useId, useMemo, useRef, type ComponentType, type LazyExoticComponent } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyCode } from '@nexgile/ui/lazy-part'
import {
  Activity, AppWindow, Blocks, BookOpen, Boxes, Cable, ChartColumn, ClipboardList, CloudCog, CreditCard, Database, DatabaseZap, FileLock2, GitBranch, GitPullRequest,
  Globe, Group, KeyRound, Languages, Laptop, ListChecks, LockKeyhole, Mail, MapPin, MessageSquareWarning, MessagesSquare, MonitorPlay, Package, PackageOpen, PanelsTopLeft, Scale, Server, Settings2, Share2, ShieldCheck, Sparkles, SquareTerminal, TrendingUp,
  UserRoundCog, UserRoundPlus, Users, Zap, type LucideIcon,
} from 'lucide-react'
import { SettingsTableSkeleton } from './components/SettingsLoading'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import PlaceholderPage from '../shell/PlaceholderPage'
import { addRouteParts } from '../shell/platform'
import { ROUTE_PARTS } from '../shell/route-parts'
import { nameProps } from '../shell/display'
import { FlagGate } from '../shell/FlagGate'
import { useFlag, useFlagsWait, useSetFlag, useSetFlags } from '../shell/flags'
import { navigateShell } from '../shell/router'
import { useKnownSession } from '../shell/session'
import type { ShellPageProps } from '../shell/routes'
import { spaceName } from '../shell/spaces'
import { useShellTitle } from '../shell/titles'
import { useFillsFromAbove } from '../shell/use-fills-from-above'
import { UsesNoAiPage } from '../shell/UsesNoAiPage'
import { HandedStep } from '../setup-step/HandedStep'
import { useGroupsOn } from '../studio/gaps'
import { useHandedStep } from '../setup-step/use-handed-step'
import { WayBack } from './components/WayBack'
import { ScrollDialogBodyContext } from './components/SettingsDialog'
import { SettingsColumn, SettingsPageHeading, UnderHeading } from './components/SettingsPageHeading'
import { KeptInCode } from './kept-in-code/KeptInCode'
import { orgSettingsRegistry } from './pages'
import { notAllowedKey, pageAllowed, PENDING_PAGES, settingsGroups, settingsPath, type OrgSettingsPageDef } from './registry'

// before the first call of one: each page calls a few of them
addRouteParts(ROUTE_PARTS)

const loaded = new Map<string, LazyExoticComponent<ComponentType>>()

/** The sign in front of each page's name; a page without one would look like General. */
export const pageIcons: Record<string, LucideIcon> = {
  setup: ListChecks, general: Settings2, languages: Languages, data: Database, members: Users, guests: UserRoundPlus, groups: Group, roles: UserRoundCog, workspaces: Boxes, environments: Package, machines: Server, databases: DatabaseZap,
  git: GitBranch, secrets: LockKeyhole, ai: Sparkles, network: Globe, plugins: Blocks,
  sso: ShieldCheck, 'api-tokens': KeyRound, usage: ChartColumn, benefit: TrendingUp, billing: CreditCard,
  audit: ClipboardList, activity: Activity, knowledge: BookOpen, connections: Cable, 'unread-files': FileLock2, automations: Zap,
  'chat-programs': MessagesSquare, 'new-parts': PackageOpen, 'mail-designs': Mail,
  'automatic-review': GitPullRequest, 'rule-sets': Scale, 'message-rules': MessageSquareWarning, 'sign-in-data': MapPin, 'cloud-sign-in': CloudCog, previews: MonitorPlay, 'published-pages': PanelsTopLeft,
  'shared-chats': Share2, 'own-computers': Laptop, 'browser-sign-ins': AppWindow, ssh: SquareTerminal,
}

function PageIcon({ id }: { id: string }) {
  const Icon = pageIcons[id] ?? Settings2
  return <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
}

function pageComponent(def: OrgSettingsPageDef): LazyExoticComponent<ComponentType> {
  let component = loaded.get(def.id)
  if (!component) {
    component = lazyCode(def.load)
    loaded.set(def.id, component)
  }
  return component
}

/** A page the person's role may not see. */
export function NotAllowedPage({ def }: { def: OrgSettingsPageDef }) {
  const { t } = useTranslation()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.notAllowedTitle')}>{t(notAllowedKey(def))}</SettingsPageHeading>
    </SettingsColumn>
  )
}

export default function OrgSettingsPage({ params }: ShellPageProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const pageId = params.page ?? ''
  const usesAi = useFlag('cloud.ai', org.orgId)
  const hasStudio = useSetFlag('studio.enabled', org.orgId)
  const groupsOn = useGroupsOn(org.orgId)
  const isSetOn = useSetFlags(org.orgId)
  const isOwnInstallation = !!useKnownSession().session?.isSingleOrg
  const pages = useMemo(() => orgSettingsRegistry.allowedPages(org, org.personal).filter(page => page.under === undefined && (usesAi || !page.aboutAgents) && (hasStudio || !page.ofStudio) && (page.gap === undefined || groupsOn.has(page.gap)) && (page.flag === undefined || [page.flag, ...(page.flagOr ?? [])].some(isSetOn) || (isOwnInstallation && page.ofOwnInstallation))), [org, usesAi, hasStudio, groupsOn, isSetOn, isOwnInstallation])
  const groups = useMemo(() => settingsGroups(pages), [pages])
  const id = useId()
  const def = orgSettingsRegistry.page(pageId)
  /** The page that the navigation marks: this one, or the one that it is opened from. */
  const navId = def?.under ?? pageId
  const activeLink = useRef<HTMLAnchorElement>(null)
  const area = useFillsFromAbove()
  // The pages behind a switch come among the others with the answer: until then nobody reads a list in which the next press would hit another one
  const list = useFillsFromAbove()
  const isListWaiting = useFlagsWait(org.orgId)
  useEffect(() => {
    activeLink.current?.scrollIntoView({ block: 'nearest' })
  }, [navId, pages])
  // WEB-12: the page's name in the tab's title (a page the role may not see is named too; an unknown one is the
  // not-found page, which sets its own)
  useShellTitle(def ? 'web.titles.settings' : null, def ? { page: t(def.titleKey) } : undefined)

  const handed = useHandedStep(org, pageId)
  const loading = <SettingsColumn><SettingsTableSkeleton /></SettingsColumn>

  let content
  if (def && handed.status === 'handed') {
    const Page = pageComponent(def)
    content = <HandedStep handover={handed.handover}><Page /></HandedStep>
  } else if (def && handed.status === 'loading') {
    content = loading
  } else if (def?.aboutAgents && !usesAi) {
    content = <UsesNoAiPage text={t('web.noAi.page')} />
  } else if (def && pageAllowed(def, org, org.personal)) {
    const Page = pageComponent(def)
    content = <UnderHeading.Provider value={<KeptInCode page={def.id} />}>{def.flag && !def.ownGate && !(isOwnInstallation && def.ofOwnInstallation) ? <FlagGate flag={def.flag} or={def.flagOr} offByDefault><Page /></FlagGate> : <Page />}</UnderHeading.Provider>
  } else if (def) {
    content = <NotAllowedPage def={def} />
  } else if (Object.hasOwn(PENDING_PAGES, pageId)) {
    const pattern = `/o/:orgSlug/settings/${pageId}`
    content = <PlaceholderPage params={params} pattern={pattern} owner={PENDING_PAGES[pageId]!} />
  } else {
    content = <NotFoundPage />
  }

  if (org.handedStep) {
    return (
      <div ref={area} className="min-h-full" data-org-settings="" data-settings-content="">
        <ScrollDialogBodyContext.Provider value={true}><Suspense fallback={loading}>{content}</Suspense></ScrollDialogBodyContext.Provider>
      </div>
    )
  }

  const go = (id: string) => navigateShell(settingsPath(org.slug, id), { byLink: true })
  // ADR 0014: a personal space is not an organisation, and its settings do not say it is (`SpaceWording`)
  const navLabel = t('web.settings.navLabel')
  const name = spaceName(org, t)

  return (
    <div className="flex min-h-full flex-col md:grid md:h-full md:grid-cols-[15rem_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)_auto] md:overflow-hidden" data-org-settings="">
      <aside className="hidden min-h-0 overflow-y-auto overscroll-y-contain border-r border-border bg-navigator px-3 py-5 md:block">
        <nav ref={list} aria-label={navLabel} className="flex flex-col gap-4">
          <div className="flex items-center gap-3 px-2">
            <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-solid text-label-lg font-semibold uppercase text-on-accent">
              {Array.from(name)[0]}
            </span>
            <div className="min-w-0">
              <p className="truncate text-label font-semibold" {...nameProps(name, 40)} />
              <span className="block text-caption text-tertiary">{navLabel}</span>
            </div>
          </div>
          {isListWaiting && <div className="-mb-4" data-answer-waits="" />}
          {groups.map(group => (
            <div key={group.id} className="flex flex-col gap-1" data-settings-group={group.id}>
              <p id={`${id}-${group.id}`} className="px-3 text-label-sm font-medium text-tertiary">{t(group.titleKey)}</p>
              <ul aria-labelledby={`${id}-${group.id}`} className="flex flex-col gap-0.5">
                {group.pages.map(page => (
                  <li key={page.id}>
                    <a
                      ref={page.id === navId ? activeLink : undefined}
                      href={settingsPath(org.slug, page.id)}
                      aria-current={page.id === pageId ? 'page' : page.id === navId ? 'true' : undefined}
                      data-settings-nav={page.id}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                        event.preventDefault()
                        go(page.id)
                      }}
                      className={`flex items-center gap-3 rounded-md px-3 py-1.5 text-label no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${page.id === navId ? 'bg-accent-tint font-semibold text-accent' : 'text-secondary hover:bg-fill-hover hover:text-foreground'}`}
                    >
                      <PageIcon id={page.id} />
                      {t(page.titleKey)}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      {/* Below 768 px the navigation is this list of the pages at the top (WEB-12: still a navigation landmark) */}
      <nav aria-label={navLabel} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-navigator px-4 py-3 md:hidden">
        <label htmlFor="settings-page-picker" className="text-label-sm font-medium">{t('web.settings.pickerLabel')}</label>
        <select
          id="settings-page-picker"
          value={pages.some(page => page.id === navId) ? navId : ''}
          onChange={event => go(event.target.value)}
          className="h-10 min-w-0 flex-1 basis-40 rounded-md border border-[color:var(--border-control)] bg-raised px-2 text-label-sm"
        >
          {!pages.some(page => page.id === navId) && <option value="" disabled>{t('web.settings.pickerChoose')}</option>}
          {groups.map(group => (
            <optgroup key={group.id} label={t(group.titleKey)}>
              {group.pages.map(page => <option key={page.id} value={page.id}>{t(page.titleKey)}</option>)}
            </optgroup>
          ))}
        </select>
      </nav>
      <WayBack orgSlug={org.slug} />
      {/* Start each page at the top while preserving the sidebar's scroll position. */}
      <div key={pageId} ref={area} data-settings-content="" className="min-w-0 flex-1 md:col-start-2 md:row-span-2 md:row-start-1 md:overflow-y-auto md:overscroll-y-contain">
        <ScrollDialogBodyContext.Provider value={true}>
          <Suspense fallback={loading}>{content}</Suspense>
        </ScrollDialogBodyContext.Provider>
      </div>
    </div>
  )
}
