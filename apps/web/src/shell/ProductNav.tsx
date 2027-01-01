/**
 * The way from page to page: the first page of the current organisation, and its products by its feature flags.
 * Inside the web app Cowork uses the existing agents routes. Coming back to a product opens the page it was left at,
 * while the tab is open; inside a product its link opens the product's first page. On a phone the links are at the bottom, in reach of the thumb (shell-header.css).
 */
import { Bot, FileText, House, MessagesSquare, Waypoints } from 'lucide-react'
import { useEffect, useRef, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { canCreateWorkspace, coworkPath } from '../cloud/agents/agents-model'
import { useProductFlags, useSetFlag } from './flags'
import { orgSlugOfPath, productAreaOf, type ProductArea } from './product-area'
import { currentPath, matchPattern, navigateShell, useShellPath, useShellSearch, workspaceReturnUrl } from './router'
import { warmProduct } from './routes'
import { useKnownSession, type Membership, type SessionSnapshot } from './session'
import { isSlowLine } from './slow-line'

export function ProductNav() {
  const target = productNavTarget(useShellPath(), useKnownSession())
  return target ? <ProductNavFor key={target.userId + '/' + target.org.orgId} {...target} /> : null
}

/**
 * What the switch shows for the page at `path`: the page's organisation when the person is signed in and belongs to
 * it, and the page's product; null on every other page (signed out, outside `/o/…`, an organisation not theirs).
 */
export function productNavTarget(path: string, snap: SessionSnapshot): { org: Membership; userId: string; area: ProductArea | null } | null {
  const slug = orgSlugOfPath(path)
  if (slug === null || snap.state !== 'signed-in' || !snap.session) return null
  const org = snap.session.memberships.find(m => m.slug === slug && !m.suspended)
  return org ? { org, userId: snap.session.user.id, area: productAreaOf(path) } : null
}

/** The page that the person opened comes first. On a slow line it is not there after this, and all of it is for the page. */
const WARM_AFTER_MS = 2_000

function ProductNavFor({ org, area, userId }: { org: Membership; area: ProductArea | null; userId: string }) {
  const { pending, specsOn, studioOn, mapOn, aiOn } = useProductFlags(org.orgId)
  const direct = useSetFlag('cloud.cowork.direct', org.orgId) && canCreateWorkspace(org)
  const path = useShellPath()
  const search = useShellSearch()
  // In-memory only. A new member or organisation starts with fresh links.
  const screens = useRef<Partial<Record<ProductArea, string>>>({})
  useEffect(() => {
    if (area === 'specs' || area === 'studio' || area === 'map') screens.current[area] = path + search
  }, [area, path, search])
  useEffect(() => {
    if (!area || !window.requestIdleCallback) return
    let idle = 0
    // Not at once: while a page waits for its first answer the browser is idle too, and the code and words of the other areas made that page late
    const later = setTimeout(() => {
      if (isSlowLine()) return
      idle = window.requestIdleCallback(() => {
        if (area !== 'agents' && aiOn) warmProduct('agents')
        if (area !== 'specs' && specsOn) warmProduct('specs')
        if (area !== 'studio' && studioOn) warmProduct('studio')
        if (area !== 'map' && mapOn) warmProduct('map')
      })
    }, WARM_AFTER_MS)
    return () => {
      clearTimeout(later)
      window.cancelIdleCallback(idle)
    }
  }, [area, specsOn, studioOn, mapOn, aiOn])
  if (pending) return null
  // Read the existing cache at click time. A workspace may have connected since the header rendered.
  async function inPersonalChat() {
    const id = matchPattern('/o/:orgSlug/agents/w/:workspaceId', currentPath())?.workspaceId
    if (!id) return false
    const [{ workspacesStoreFor }, { isPersonalWorkspace }] = await Promise.all([
      import('../cloud/agents/workspaces-store'), import('../cloud/agents/personal-workspace'),
    ])
    const workspace = workspacesStoreFor(org.orgId).find(id)
    return !!workspace && workspace.state === 'running' && isPersonalWorkspace(workspace, userId)
  }
  return <ProductLinks slug={org.slug} current={area} specsOn={specsOn} studioOn={studioOn} mapOn={mapOn} aiOn={aiOn} screens={screens.current} inPersonalChat={direct ? undefined : inPersonalChat} direct={direct} />
}

const PRODUCT_ICONS = { home: House, agents: MessagesSquare, specs: FileText, studio: Bot, map: Waypoints }

/** The links themselves, for an organisation slug, the current product and the answers of the flags. */
export function ProductLinks({ slug, current, specsOn, studioOn = false, mapOn = false, aiOn = true, screens, inPersonalChat, direct }: { slug: string; current: ProductArea | null; specsOn: boolean; studioOn?: boolean; mapOn?: boolean; aiOn?: boolean; screens?: Partial<Record<ProductArea, string>>; inPersonalChat?: () => Promise<boolean>; direct?: boolean }) {
  const { t } = useTranslation()
  const products: { area: ProductArea; label: string }[] = [{ area: 'home', label: t('web.shell.products.home') }]
  // Without AI there is no Cowork (Settings > AI). Whoever is there all the same, for the files of a workspace, sees where they are
  if (aiOn || current === 'agents') products.push({ area: 'agents', label: t('web.shell.products.agents') })
  if (specsOn) products.push({ area: 'specs', label: t('web.shell.products.specs') })
  if (studioOn) products.push({ area: 'studio', label: t('web.shell.products.studio') })
  if (mapOn) products.push({ area: 'map', label: t('web.shell.products.map') })
  return (
    <nav aria-label={t('web.shell.products.label')} className="product-nav" data-product-nav="">
      <ul className="flex items-center gap-0.5">
        {products.map(({ area, label }) => {
          const href = area === 'agents' ? coworkPath(slug) : `/o/${encodeURIComponent(slug)}/${area}`
          const isCurrent = area === current
          const Icon = PRODUCT_ICONS[area]
          return (
            <li key={area}>
              <a
                href={href}
                aria-current={isCurrent ? 'page' : undefined}
                data-product-link={area}
                onPointerEnter={() => warmProduct(area)}
                onFocus={() => warmProduct(area)}
                onClick={async (event: MouseEvent<HTMLAnchorElement>) => {
                  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                  event.preventDefault()
                  if (isCurrent) {
                    const here = currentPath()
                    if (here === href) return
                    // Inside a product its own link leads to the first page of the product, not to the page that was kept: that is this one
                    if (area !== 'agents') return navigateShell(href, { byLink: true })
                    // Repository workspaces share the Cowork tab. Only the personal chat is already home.
                    if (inPersonalChat && (await inPersonalChat() || currentPath() !== here)) return
                  }
                  const previous = area === 'agents' ? (direct ? undefined : workspaceReturnUrl()) : screens?.[area]
                  navigateShell(previous ?? href, { byLink: true })
                }}
              >
                <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
                <span>{label}</span>
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
