/** What the address of `starts/clock` asks for, so that "back" and a link come to the same: `?open=refunds.refund.nightly`, `?new=yes`, `?new=call`, and what somebody looks for in the list. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CallInput } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

/** What stands below the list. */
export type Open = { kind: 'nothing' } | { kind: 'new'; /** One that calls a web address, in place of starting a workflow. */ isCall?: boolean } | { kind: 'schedule'; schedule: string }
export const STATES = ['on', 'paused', 'stopped', 'gone', 'no_connection'] as const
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
  const schedule = read('open')
  return { open: schedule !== '' ? { kind: 'schedule', schedule } : address.has('new') ? { kind: 'new', ...(read('new') === 'call' && { isCall: true }) } : { kind: 'nothing' }, search: startOf(read('search'), 200), state: isState(read('state')) ? read('state') : '', after: read('after') }
}

export function pathTo(area: string, asked: Partial<Asked> = {}): string {
  const { open, search, state, after } = { ...NOTHING, ...asked }
  const text = new URLSearchParams(Object.entries({ search, state, after, open: open.kind === 'schedule' ? open.schedule : '', new: open.kind === 'new' ? (open.isCall ? 'call' : 'yes') : '' }).filter(([, value]) => value !== '')).toString()
  return areaPath(area, 'starts', 'clock') + (text && `?${text}`)
}

/** So many stand on the page at once. */
const PAGE = 50
export const listQuery = ({ search, state, after }: Asked): NonNullable<CallInput<'schedules.list'>['query']> => ({ ...(search && { search }), ...(isState(state) && { state }), ...(after && { after }), limit: PAGE })
