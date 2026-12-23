/** RPL-7: a made-up shop of four features in five places, for the page's tests. */
import type { FeaturePlaces, Place, PlaceChange, Places } from '@nexgile/platform-client'
import { uid } from '../../parity/__tests__/fixtures'

export const F = { checkout: uid(41), invoice: uid(42), returns: uid(43), stock: uid(44) } as const
export const P = { france: uid(61), germany: uid(62), belgium: uid(63), peru: uid(64), site: uid(65) } as const
const place = (id: string, name: string, group: string | null): Place => ({ id, name, group })
export const PLACES: Place[] = [place(P.france, 'France', 'Wave 1'), place(P.germany, 'Germany', 'Wave 1'), place(P.belgium, 'Belgium', 'Wave 2'), place(P.peru, 'Perú', null), place(P.site, 'Site 9', null)]

export const places = (over: Partial<Places> = {}): Places => ({
  enabled: true,
  mayEdit: true,
  named: true,
  word: 'countries',
  places: PLACES,
  features: [
    { id: F.checkout, name: 'checkout', title: 'Checkout', level: 1, states: [{ state: 'live', since: '2026-12-01', places: [1, 3] }, { state: 'pilot', since: null, places: [2] }] },
    { id: F.invoice, name: 'invoice', title: 'Pay by invoice', level: 2, states: [{ state: 'live', since: '2026-12-02', places: [1] }] },
    { id: F.returns, name: 'returns', title: 'Returns', level: 1, states: [{ state: 'off', since: '2026-12-03', places: [0] }, { state: 'not_planned', since: null, places: [3] }] },
    { id: F.stock, name: 'stock', title: 'Stock', level: 1, states: [] },
  ],
  steps: [],
  changes: [],
  ...over,
})
export const change = (n: number, over: Partial<PlaceChange> = {}): PlaceChange => ({ id: uid(70 + n), at: '2026-12-20T10:00:00.000Z', by: { id: uid(9), name: 'Eddie Editor' }, state: 'live', since: '2026-12-01', step: null, features: 2, places: 3, cells: 5, undone: null, ...over })
export const ofFeature = (over: Partial<FeaturePlaces> = {}): FeaturePlaces => ({
  enabled: true,
  mayEdit: true,
  named: true,
  word: 'countries',
  places: PLACES.map((p, n) => ({ ...p, ...([{ state: 'not_yet', since: null }, { state: 'live', since: '2026-12-01' }, { state: 'pilot', since: null }, { state: 'off', since: '2026-12-03' }, { state: 'not_planned', since: null }] as const)[n]! })),
  old: [
    { planId: uid(1), itemId: uid(2), name: 'Till', system: 'Kassa 3', state: 'kept', link: { projectKey: 'OLD', name: 'till' } },
    { planId: uid(1), itemId: uid(3), name: 'Invoice', system: 'Kassa 3', state: 'kept', link: null },
  ],
  ...over,
})
