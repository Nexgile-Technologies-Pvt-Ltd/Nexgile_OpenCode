/** RPL-3: the transition of a made-up shop in three steps, for the page's tests. */
import type { Transition, TransitionStep } from '@nexgile/platform-client'
import { uid } from '../../__tests__/fixtures'

export const S = [uid(31), uid(32), uid(33)] as const
export const F = { checkout: uid(41), payment: uid(42), stock: uid(43) } as const
export const R = { address: uid(51), order: uid(52) } as const

export const step = (n: number, over: Partial<TransitionStep> = {}): TransitionStep => ({
  id: S[n]!,
  version: 1,
  name: ['Catalogue', 'Orders', 'The end'][n]!,
  plannedOn: `2027-0${n + 1}-01`,
  doneOn: null,
  entry: null,
  exit: null,
  wayBack: 'Point the proxy back.',
  features: [],
  records: [],
  spec: null,
  places: [],
  placesAnswer: null,
  ...over,
})
export const transition = (over: Partial<Transition> = {}): Transition => ({
  planId: uid(1),
  enabled: true,
  mayEdit: true,
  mayMakeSpec: true,
  steps: [
    step(0, { doneOn: '2027-01-03', entry: 'The catalogue is copied.\nNobody waits.' }),
    step(1, { features: [{ itemId: F.payment, use: 'both', groups: 'the pilot shops: new' }], records: [{ recordId: R.address, owner: 'old', share: 'reads', delay: null, conflict: null }] }),
    step(2, { wayBack: null, features: [{ itemId: F.checkout, use: 'new', groups: null }], records: [{ recordId: R.address, owner: 'new', share: 'copies_back', delay: 'one minute', conflict: null }] }),
  ],
  records: [
    { id: R.address, version: 1, name: 'Address', features: [F.payment, F.checkout] },
    { id: R.order, version: 1, name: 'Order', features: [] },
  ],
  features: [
    { itemId: F.checkout, name: 'Checkout', depth: 1, state: 'kept', gone: false },
    { itemId: F.payment, name: 'Payment', depth: 2, state: 'open', gone: false },
    { itemId: F.stock, name: 'Stock', depth: 1, state: 'dropped', gone: true },
  ],
  featuresLeftOut: 0,
  places: { enabled: true, named: true, word: null, list: [] },
  ...over,
})
