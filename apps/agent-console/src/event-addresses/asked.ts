/** What the address of `starts/systems` asks for, so that "back" and a link come to the same: `?open=refunds.refund.shop`, `?event=…` with one of what arrived there, `?new=yes`, and what somebody looks for in the list. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CallInput } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

/** What stands below the list. `event`: the line of an event whose message is shown, or empty. */
export type Open = { kind: 'nothing' } | { kind: 'new' } | { kind: 'address'; address: string; event: string }
export const STATES = ['on', 'no_secret', 'gone'] as const
type State = (typeof STATES)[number]
export interface Asked {
  open: Open
  search: string
  /** One of `STATES`, or empty. */
  state: string
  /** `next` of the page before, or empty. */
  after: string
}
export const NOTHING: Asked = { open: { kind: 'nothing' }, search: '', state: '', after: '' }

const isState = (state: string): state is State => (STATES as readonly string[]).includes(state)

/** What somebody writes into the address and nobody knows counts as nothing. */
export function askedOf(address: URLSearchParams): Asked {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  const open = read('open')
  return {
    open: open !== '' ? { kind: 'address', address: open, event: read('event') } : address.has('new') ? { kind: 'new' } : { kind: 'nothing' },
    search: startOf(read('search'), 200), state: isState(read('state')) ? read('state') : '', after: read('after'),
  }
}

export function pathTo(area: string, asked: Partial<Asked> = {}): string {
  const { open, search, state, after } = { ...NOTHING, ...asked }
  const all = { search, state, after, open: open.kind === 'address' ? open.address : '', event: open.kind === 'address' ? open.event : '', new: open.kind === 'new' ? 'yes' : '' }
  const text = new URLSearchParams(Object.entries(all).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'starts', 'systems') + (text && `?${text}`)
}

/** So many stand on the page at once. */
const PAGE = 50
export const listQuery = ({ search, state, after }: Asked): NonNullable<CallInput<'event_addresses.list'>['query']> => ({ ...(search && { search }), ...(isState(state) && { state }), ...(after && { after }), limit: PAGE })
