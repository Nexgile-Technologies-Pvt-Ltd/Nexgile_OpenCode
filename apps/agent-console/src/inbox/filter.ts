/** What of the inbox somebody wants to see. It stands in the address, so that "back", a link and "the next one" keep to it. */
import type { CallInput } from '../api/client.ts'

export interface Filter {
  /** A part of a case, or empty. */
  search: string
  /** Empty for everything; `me` for what names the person; `role` for what waits for any role; `role:finance-lead` for that one. */
  who: string
  /** Empty, `approval` or `question`. */
  kind: string
  /** Empty, or so many days until it ends. */
  within: string
  /** What people have said yes to for a later time, in place of what waits for somebody. */
  isLater: boolean
}

export const WITHIN = ['1', '7'] as const
const DAY_MS = 86_400_000
const ROLE = /^role:[a-z0-9-]+$/

/** What somebody writes into the address and nobody knows counts as nothing. */
export function filterOf(asked: URLSearchParams): Filter {
  const [who, kind, within] = ['who', 'kind', 'within'].map((name) => asked.get(name) ?? '') as [string, string, string]
  return {
    search: asked.get('search')?.trim() ?? '',
    who: who === 'me' || who === 'role' || ROLE.test(who) ? who : '',
    kind: kind === 'approval' || kind === 'question' ? kind : '',
    within: (WITHIN as readonly string[]).includes(within) ? within : '',
    isLater: asked.get('later') === 'yes',
  }
}

/** All of what waits for the person. */
export const EVERYTHING: Filter = { search: '', who: '', kind: '', within: '', isLater: false }

/** `?who=me&within=1`, or nothing. */
export function searchOf({ search, who, kind, within, isLater }: Filter, after: string | null = null): string {
  const text = new URLSearchParams(Object.entries({ later: isLater ? 'yes' : '', search, who, kind, within, after: after ?? '' }).filter(([, value]) => value !== '')).toString()
  return text && `?${text}`
}

export function queryOf({ search, who, kind, within, isLater }: Filter, after: string | null, now: number): NonNullable<CallInput<'inbox.list'>['query']> {
  return {
    ...(isLater && { later: 'yes' as const }),
    ...(search === '' ? {} : { search }),
    ...(who.startsWith('role:') ? { role: who.slice(5) } : who === '' ? {} : { for: who as 'me' | 'role' }),
    ...(kind === '' ? {} : { kind: kind as 'approval' | 'question' }),
    ...(within === '' ? {} : { until: new Date(now + Number(within) * DAY_MS).toISOString() }),
    ...(after === null ? {} : { after }),
  }
}
