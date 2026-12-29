/** The words and icons of the app store (#1775): its areas, what a project holds and needs, and why something was refused. */
import type { TFunction } from 'i18next'
import { Building2, Factory, Handshake, Headset, HeartPulse, Landmark, MonitorCog, PiggyBank, Scale, ShoppingBag, Truck, Umbrella, Users, type LucideIcon } from 'lucide-react'
import type { Industry } from '@nexgile/agent-spec/app-store'
import { StudioStoreRefusal, type StudioPerson, type StudioStoreArea, type StudioStoreSummary } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

export const AREAS: Readonly<Record<StudioStoreArea, { label: string; icon: LucideIcon }>> = {
  'customer-service': { label: 'studio.store.area.customerService', icon: Headset },
  sales: { label: 'studio.store.area.sales', icon: Handshake },
  people: { label: 'studio.store.area.people', icon: Users },
  finance: { label: 'studio.store.area.finance', icon: Landmark },
  it: { label: 'studio.store.area.it', icon: MonitorCog },
  operations: { label: 'studio.store.area.operations', icon: Truck },
  legal: { label: 'studio.store.area.legal', icon: Scale },
}

export const INDUSTRY_WORDS: Readonly<Record<Industry, { label: string; icon: LucideIcon }>> = {
  bank: { label: 'studio.store.industry.bank', icon: PiggyBank },
  insurance: { label: 'studio.store.industry.insurance', icon: Umbrella },
  health: { label: 'studio.store.industry.health', icon: HeartPulse },
  factory: { label: 'studio.store.industry.factory', icon: Factory },
  shop: { label: 'studio.store.industry.shop', icon: ShoppingBag },
  'public-office': { label: 'studio.store.industry.publicOffice', icon: Building2 },
}

const HOLDS: Readonly<Record<keyof StudioStoreSummary['holds'], string>> = {
  agents: 'studio.store.holds.agents', workflows: 'studio.store.holds.workflows', rules: 'studio.store.holds.rules', actions: 'studio.store.holds.actions',
  documents: 'studio.store.holds.documents', tests: 'studio.store.holds.tests',
}
/** "2 agents", "1 rule", "10 tests": what is there, and nothing of which there is none. */
export const holdsWords = (t: TFunction, holds: StudioStoreSummary['holds']): string[] =>
  (Object.keys(HOLDS) as (keyof StudioStoreSummary['holds'])[]).filter((part) => holds[part] > 0).map((part) => t(HOLDS[part], { count: holds[part], number: formatNumber(holds[part]) }))

/** "42 tests". */
export const testsWords = (t: TFunction, count: number): string => t('studio.store.holds.tests', { count, number: formatNumber(count) })

export const personWords = (t: TFunction, person: StudioPerson | null): string => person?.name ?? t('studio.changes.maker.nobody')

/** Why the service refused: by the reason, never by its English sentence. */
const REASONS: Readonly<Record<string, string>> = {
  withdrawn: 'studio.store.refused.withdrawn', waiting: 'studio.store.refused.waiting', nothing_new: 'studio.store.refused.nothingNew', decided: 'studio.store.refused.decided',
  in_store: 'studio.store.refused.inStore', no_origin: 'studio.store.refused.noOrigin', has_it: 'studio.store.refused.hasIt', not_kept: 'studio.store.refused.notKept',
  newer_version: 'studio.store.refused.newerVersion', same_place_changed: 'studio.store.refused.samePlace',
  private_project: 'studio.store.refused.privateProject',
}
const LIMITS: Readonly<Record<string, string>> = {
  studio_store_entries: 'studio.store.refused.entries', studio_store_bytes: 'studio.store.refused.bytes', studio_store_check: 'studio.store.refused.check',
}

export interface StoreProblem extends StudioProblem {
  /** The store said no, and its sentence says why. Otherwise it is something that can happen everywhere. */
  isRefusal?: true
}

export function storeProblem(_t: TFunction | null, error: unknown): StoreProblem {
  const code = codeOf(error)
  const refused = (key: string, values?: StudioProblem['values']): StoreProblem => ({ key, ...(values && { values }), isRefusal: true })
  const reason = REASONS[reasonOf(error) ?? '']
  if (code === 'conflict' && reason) return refused(reason, { number: detailNumber(error, 'number') ?? '' })
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return refused(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) })
  const refusal = refusalOf(error)
  if (refusal) return refused(refusal.reason === 'mistakes' ? 'studio.store.refused.mistakes' : 'studio.store.refused.private', { count: refusal.total, number: formatNumber(refusal.total) })
  if (code === 'not_found' || statusOf(error) === 404) return refused('studio.store.refused.gone')
  return studioProblem(error)
}

/** The places in the files for which a project was kept out. Null: it was something else. */
export function refusalOf(error: unknown): StudioStoreRefusal | null {
  if (codeOf(error) !== 'validation_failed') return null
  return StudioStoreRefusal.safeParse(detailsOf(error)).data ?? null
}
