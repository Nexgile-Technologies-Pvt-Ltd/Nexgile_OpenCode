/** Which people of the chat programs somebody wants to see. It stands in the address, so that "back" and a link come to the same list. */
import { startOf } from '@nexgile/agent-spec/cut'
import type { CallInput } from '../api/client.ts'

export interface AskedLinks {
  /** A part of the name there, or of the name or the address here, or empty. */
  who: string
  /** `linked`, `not_linked`, or empty for everybody. */
  state: string
  /** The name of a channel, or empty. */
  channel: string
  /** `next` of the page before, or empty. */
  after: string
}

export const EVERYBODY: AskedLinks = { who: '', state: '', channel: '', after: '' }
export const STATES = ['linked', 'not_linked'] as const

/** So many stand on the page at once. */
const PAGE = 50
const isState = (state: string): state is (typeof STATES)[number] => (STATES as readonly string[]).includes(state)

/** What somebody writes into the address and nobody knows counts as nothing. */
export function askedOf(address: URLSearchParams): AskedLinks {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  return { who: read('who'), state: isState(read('state')) ? read('state') : '', channel: startOf(read('channel'), 40), after: read('after') }
}

/** In the address: the channel whose settings are open. */
export const OPEN = 'open'

/** `?who=mia&state=linked&open=teams`, or nothing. */
export function searchFor(asked: AskedLinks, open = ''): string {
  const text = new URLSearchParams(Object.entries({ ...asked, [OPEN]: open }).filter(([, value]) => value !== '')).toString()
  return text && `?${text}`
}

export const linksQuery = ({ who, state, channel, after }: AskedLinks): NonNullable<CallInput<'channel_links.list'>['query']> => ({
  ...(who && { search: who }), ...(isState(state) && { state }), ...(channel && { channel }), ...(after && { after }), limit: PAGE,
})
