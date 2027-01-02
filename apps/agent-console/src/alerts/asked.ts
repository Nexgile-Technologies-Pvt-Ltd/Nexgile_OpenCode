/** What the address of the page Alerts asks for, so that "back" and a link come to the same: `?open=runs-fail`, `?new`, and what somebody looks for in the list of what was told. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CallInput } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

/** The box beside the list. */
export type Open = { kind: 'nothing' } | { kind: 'new' } | { kind: 'alert'; alert: string }
export function openOf(address: URLSearchParams): Open {
  const alert = address.get('open')?.trim() ?? ''
  return alert !== '' ? { kind: 'alert', alert } : address.has('new') ? { kind: 'new' } : { kind: 'nothing' }
}
export const pathTo = (area: string, open: Open): string => areaPath(area, 'alerts') + (open.kind === 'nothing' ? '' : open.kind === 'new' ? '?new=yes' : `?${new URLSearchParams({ open: open.alert }).toString()}`)

/** Of everything that was told. */
export interface AskedTold {
  search: string
  alert: string
  /** `now`, `over`, or empty. */
  state: string
  /** `next` of the page before, or empty. */
  after: string
}
export const EVERYTHING: AskedTold = { search: '', alert: '', state: '', after: '' }
export const STATES = ['now', 'over'] as const
const isState = (state: string): state is (typeof STATES)[number] => (STATES as readonly string[]).includes(state)

/** What somebody writes into the address and nobody knows counts as nothing. */
export function toldAsked(address: URLSearchParams): AskedTold {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  const alert = read('alert')
  return { search: startOf(read('search'), 200), alert: /^[a-z0-9][a-z0-9-]{0,63}$/.test(alert) ? alert : '', state: isState(read('state')) ? read('state') : '', after: read('after') }
}
export function pathToTold(area: string, asked: Partial<AskedTold> = {}): string {
  const text = new URLSearchParams(Object.entries({ ...EVERYTHING, ...asked }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'alerts', 'told') + (text && `?${text}`)
}
/** So many stand on the page at once. */
const PAGE = 50
export const toldQuery = ({ search, alert, state, after }: AskedTold): NonNullable<CallInput<'alerts.told'>['query']> => ({ ...(search && { search }), ...(alert && { alert }), ...(isState(state) && { state }), ...(after && { after }), limit: PAGE })
