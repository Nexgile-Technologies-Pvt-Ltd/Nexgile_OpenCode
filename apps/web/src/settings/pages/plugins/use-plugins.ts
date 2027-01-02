/** What the organisation says about plugins (CTL-14) as a page holds it: read again each half minute, and at once what the person changed here. */
import { useCallback, useEffect, useRef } from 'react'
import { ORG_PLUGIN_LIMITS, type OrgPlugin, type OrgPluginMarketplace, type OrgPluginRules, type OrgPluginStanding } from '@nexgile/platform-client'
import { platform } from '../../../shell/platform'
import { useLoaded } from '../../components/use-loaded'
import { usePagedList } from '../../components/use-paged-list'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'

const REFRESH_MS = 30_000
/** While a marketplace is being read its plugins come one after the other. */
const READING_MS = 3_000

export const SHOWN = ['all', 'news', 'waiting', 'everybody', 'recommended', 'allowed', 'forbidden'] as const
export type Shown = (typeof SHOWN)[number]
export interface Filters { q: string; show: Shown; marketplaceId: string | null }

/** Without `isOn` nothing is asked for, and there is none. */
export function usePluginRules(orgId: string, isOn = true) {
  const { state, reload, refresh, set } = useLoaded<OrgPluginRules | null>(`plugin-rules:${orgId}:${isOn}`, () => (isOn ? platform.call('orgPlugins.rules', { params: { orgId } }) : Promise.resolve(null)))
  const rules = state.status === 'ready' ? state.data : null
  const isReading = rules?.marketplaces.some((one) => one.state === 'reading') ?? false
  usePeriodicRefresh(refresh, isReading ? READING_MS : REFRESH_MS)
  const latest = useRef(rules)
  latest.current = rules
  const change = useCallback((next: (rules: OrgPluginRules) => OrgPluginRules) => { if (latest.current) set(next(latest.current)) }, [set])
  return {
    state, rules, reload, refresh, set,
    /** Another one whenever the list of plugins may be another. */
    listIs: rules ? [rules.revision, ...Object.values(rules.counts), ...rules.marketplaces.map(({ id, revision, plugins, news }) => `${id}:${revision}:${plugins}:${news}`)].join() : '',
    onMarketplace: (one: OrgPluginMarketplace) => change((rules) => ({ ...rules, marketplaces: rules.marketplaces.some(({ id }) => id === one.id) ? rules.marketplaces.map((was) => (was.id === one.id ? one : was)) : [...rules.marketplaces, one] })),
    onMarketplaceGone: (id: string) => change((rules) => ({ ...rules, marketplaces: rules.marketplaces.filter((one) => one.id !== id) })),
  }
}
export type PluginRulesHere = ReturnType<typeof usePluginRules>

/** The list page by page; `listIs` of the rules reads it again behind what is shown. */
export function usePluginList(orgId: string, { q, show, marketplaceId }: Filters, listIs: string) {
  const [snapshot, list] = usePagedList<OrgPlugin, { items: readonly OrgPlugin[]; nextCursor: string | null; total: number }>(
    `plugins:${orgId}:${show}:${marketplaceId ?? ''}:${q}`,
    async (cursor) => {
      const offset = Number(cursor ?? 0)
      const page = await platform.call('orgPlugins.list', { params: { orgId }, query: { q, offset: String(offset), ...(show !== 'all' && { show }), ...(marketplaceId && { marketplaceId }) } as never })
      const next = offset + ORG_PLUGIN_LIMITS.page
      return { items: page.plugins, nextCursor: next < page.total ? String(next) : null, total: page.total }
    },
    { keyOf: ({ id }) => id, quiet: true, counts: true },
  )
  const was = useRef(listIs)
  useEffect(() => {
    if (was.current === listIs || listIs === '') return
    was.current = listIs
    void list.refresh()
  }, [listIs, list])
  return { snapshot, list }
}

export const STANDINGS: readonly OrgPluginStanding[] = ['everybody', 'recommended', 'allowed', 'forbidden']
