/**
 * The product switch in the shell's header (ACC-1): **Agents** and **Specs**, after the product name, on every page of
 * an organisation or personal space (`/o/<slug>/…`) the person belongs to. The link of the page's own product has
 * `aria-current="page"`; on a page of neither (the organisation's settings) neither is current. Specs shows only while
 * `specs.enabled` is on for the organisation (a flag not read yet counts as on, `flags.ts`); Agents always shows.
 *
 * It reads the organisation from the page's address and the session the tab already has (as `OrgSwitcher` does), so
 * it asks for nothing but the organisation's flags, which the page's own `FlagGate` and badge read too. It also keeps
 * the product shown as the person's last one in that organisation (`product-area.ts`), which `/` returns to.
 *
 * A plain click moves without a reload; Ctrl, Cmd, Shift or a middle click open a tab. On a narrow phone both links
 * stay: the organisation switcher's name gives way first (WEB-12).
 */
import { useEffect, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useFlag } from './flags'
import { orgSlugOfPath, productAreaOf, rememberArea, type ProductArea } from './product-area'
import { navigateShell, useShellPath } from './router'
import { useKnownSession, type Membership, type SessionSnapshot } from './session'

export function ProductNav() {
  const target = productNavTarget(useShellPath(), useKnownSession())
  return target ? <ProductNavFor {...target} /> : null
}

/**
 * What the switch shows for the page at `path`: the page's organisation when the person is signed in and belongs to
 * it, and the page's product; null on every other page (signed out, outside `/o/…`, an organisation not theirs).
 */
export function productNavTarget(path: string, snap: SessionSnapshot): { org: Membership; userId: string; area: ProductArea | null } | null {
  const slug = orgSlugOfPath(path)
  if (slug === null || snap.state !== 'signed-in' || !snap.session) return null
  const org = snap.session.memberships.find(m => m.slug === slug)
  return org ? { org, userId: snap.session.user.id, area: productAreaOf(path) } : null
}

function ProductNavFor({ org, userId, area }: { org: Membership; userId: string; area: ProductArea | null }) {
  const specsOn = useFlag('specs.enabled', org.orgId)
  useEffect(() => {
    if (area) rememberArea(userId, org.orgId, area)
  }, [userId, org.orgId, area])
  return <ProductLinks slug={org.slug} current={area} specsOn={specsOn} />
}

const LINK_CLASS = 'block h-7 max-w-18 truncate rounded-md px-2 text-label-sm font-medium leading-7 no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:h-8 sm:max-w-40 sm:px-3 sm:leading-8'

/** The links themselves, for an organisation slug, the current product and the Specs flag's answer. */
export function ProductLinks({ slug, current, specsOn }: { slug: string; current: ProductArea | null; specsOn: boolean }) {
  const { t } = useTranslation()
  const products: { area: ProductArea; label: string }[] = [{ area: 'agents', label: t('web.shell.products.agents') }]
  if (specsOn) products.push({ area: 'specs', label: t('web.shell.products.specs') })
  return (
    <nav aria-label={t('web.shell.products.label')} className="product-nav shrink-0 rounded-lg border border-border bg-sunken p-0.5" data-product-nav="">
      <ul className="flex items-center gap-0.5">
        {products.map(({ area, label }) => {
          const href = `/o/${encodeURIComponent(slug)}/${area}`
          const isCurrent = area === current
          return (
            <li key={area}>
              <a
                href={href}
                aria-current={isCurrent ? 'page' : undefined}
                data-product-link={area}
                className={`${LINK_CLASS} ${isCurrent ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                  event.preventDefault()
                  navigateShell(href)
                }}
              >
                {label}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
