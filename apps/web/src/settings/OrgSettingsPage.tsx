/**
 * `/o/:orgSlug/settings/:page` (WEB-07 step 1): the organisation settings frame. On wide screens a navigation on the
 * left, under 768 px a page picker above the page; both list the pages the person's role may see
 * (`allowedPages`, in `order`). The page itself loads the first time it shows.
 *
 * - A registered page the role may not see (a direct URL): `web.settings.notAllowed`, never the page.
 * - A page another issue builds and has not registered yet (`PENDING_PAGES`, for example `usage` for WEB-18): WEB-01's
 *   placeholder naming that issue.
 * - Anything else: the not-found page.
 */
import { lazy, Suspense, useMemo, type ComponentType, type LazyExoticComponent } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingScreen } from '../shell/LoadingScreen'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import PlaceholderPage from '../shell/PlaceholderPage'
import { nameProps } from '../shell/display'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { spaceName } from '../shell/spaces'
import { useShellTitle } from '../shell/titles'
import { SettingsColumn, SettingsPageHeading } from './components/SettingsPageHeading'
import { orgSettingsRegistry } from './pages'
import { pageAllowed, PENDING_PAGES, settingsPath, type OrgSettingsPageDef } from './registry'

const loaded = new Map<string, LazyExoticComponent<ComponentType>>()

function pageComponent(def: OrgSettingsPageDef): LazyExoticComponent<ComponentType> {
  let component = loaded.get(def.id)
  if (!component) {
    component = lazy(def.load)
    loaded.set(def.id, component)
  }
  return component
}

/** A page the person's role may not see. */
export function NotAllowedPage() {
  const { t } = useTranslation()
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.notAllowedTitle')}>{t('web.settings.notAllowed')}</SettingsPageHeading>
    </SettingsColumn>
  )
}

export default function OrgSettingsPage({ params }: ShellPageProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const pageId = params.page ?? ''
  const pages = useMemo(() => orgSettingsRegistry.allowedPages(org.role, org.personal), [org.role, org.personal])
  const def = orgSettingsRegistry.page(pageId)
  // WEB-12: the page's name in the tab's title (a page the role may not see is named too; an unknown one is the
  // not-found page, which sets its own)
  useShellTitle(def ? 'web.titles.settings' : null, def ? { page: t(def.titleKey) } : undefined)

  let content
  if (def && pageAllowed(def, org.role, org.personal)) {
    const Page = pageComponent(def)
    content = <Page />
  } else if (def) {
    content = <NotAllowedPage />
  } else if (Object.hasOwn(PENDING_PAGES, pageId)) {
    const pattern = `/o/:orgSlug/settings/${pageId}`
    content = <PlaceholderPage params={params} pattern={pattern} owner={PENDING_PAGES[pageId]!} />
  } else {
    content = <NotFoundPage />
  }

  const go = (id: string) => navigateShell(settingsPath(org.slug, id))
  // ADR 0014: a personal space is not an organisation, and its settings do not say it is
  const navLabel = t(org.personal ? 'web.settings.navLabelPersonal' : 'web.settings.navLabel')

  return (
    <div className="flex min-h-full flex-col md:flex-row" data-org-settings="">
      <aside className="hidden w-56 shrink-0 border-r border-border/50 px-3 py-6 md:block">
        <nav aria-label={navLabel} className="flex flex-col gap-1">
          <p className="truncate px-2 pb-2 text-label-sm text-foreground/60" {...nameProps(spaceName(org, t), 40)} />
          <ul className="flex flex-col gap-0.5">
            {pages.map(page => (
              <li key={page.id}>
                <a
                  href={settingsPath(org.slug, page.id)}
                  aria-current={page.id === pageId ? 'page' : undefined}
                  data-settings-nav={page.id}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                    event.preventDefault()
                    go(page.id)
                  }}
                  className={`block rounded-md px-2 py-1.5 text-label no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${page.id === pageId ? 'bg-foreground/[0.06] font-medium text-foreground' : 'text-foreground/80 hover:bg-foreground/5'}`}
                >
                  {t(page.titleKey)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      {/* Below 768 px the navigation is this list of the pages at the top (WEB-12: still a navigation landmark) */}
      <nav aria-label={navLabel} className="border-b border-border/50 px-4 py-3 md:hidden">
        <label htmlFor="settings-page-picker" className="mr-2 text-label-sm font-medium">{t('web.settings.pickerLabel')}</label>
        <select
          id="settings-page-picker"
          value={pages.some(page => page.id === pageId) ? pageId : ''}
          onChange={event => go(event.target.value)}
          className="h-9 rounded-md border border-border bg-background px-2 text-label-sm"
        >
          {!pages.some(page => page.id === pageId) && <option value="" disabled>{t('web.settings.pickerChoose')}</option>}
          {pages.map(page => <option key={page.id} value={page.id}>{t(page.titleKey)}</option>)}
        </select>
      </nav>
      <div className="min-w-0 flex-1">
        <Suspense fallback={<LoadingScreen />}>{content}</Suspense>
      </div>
    </div>
  )
}
