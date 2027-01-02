/**
 * What did not become of something that a person sent before they went on to another page. The place that would say it is gone with the page, so they would go on in the belief that it
 * was done: a yes to an approval, for which a run still waits. It stands over every page until they close it or go back there (`shell/LeftBehind.tsx`).
 */
import { ApiError, Unreachable } from '../api/client.ts'
import { API_ROUTES, type RouteId } from '../api/routes.ts'
import type { Address } from './address.ts'

export interface Left {
  id: number
  /** The page from which it was sent: its heading and its address. */
  title: string
  to: string
  /** Why it was not done. Null: no answer came, and nobody knows. */
  error: ApiError | null
}

/** So many are kept. Whoever has more has lost the connection, which every page says. */
const MOST = 3

/** What a page sends by itself, what only looks or tries, and what has a place of its own in the frame: nobody waits for that on another page. */
const QUIET = new RegExp(
  [
    String.raw`^(?:sign_in|my_tours|outside_page)\.|^approvals\.take_back$`,
    String.raw`^(?:files\.(?:begin|go_on|drop|read_page|link)|(?:knowledge_facts|guard)\.ask|changes\.check_seal|connections\.check\.account|case_sets\.open|rule_measures\.go|rechecks\.next|start_lists\.(?:read|check)|runs\.(?:use_\w+|program_again))$`,
    String.raw`\.(?:look\w*|see|unsee|search|find|draft|try(?!_now)\w*|test\w*|list_indexes|service_tools|compare|keep|for_package|begin_file|go_on_with_file|drop_file)$`,
  ].join('|'),
)

export class LeftBehind {
  all: readonly Left[] = []
  private readonly listeners = new Set<() => void>()
  private count = 0

  constructor(
    private readonly address: Pick<Address, 'pages' | 'here'>,
    private readonly headingNow: () => string = () => globalThis.document?.querySelector('h1')?.textContent ?? '',
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly drop = (id: number): void => this.set(this.all.filter((one) => one.id !== id))

  /** Call it when something is sent. The function that comes back takes what went wrong. */
  sends(route: RouteId): (error: unknown) => void {
    if (QUIET.test(route)) return () => undefined
    const { pages } = this.address
    const to = this.address.here().slice(1)
    const title = this.headingNow()
    return (error) => {
      const isNo = error instanceof ApiError
      // what somebody deletes that is not there any more is deleted
      if (isNo && error.code === 'not_found' && (API_ROUTES[route].method === 'DELETE' || /\.(?:delete|remove)/.test(route))) return
      if (this.address.pages === pages || title === '' || !(isNo ? error.status !== 401 : error instanceof Unreachable)) return
      this.set([...this.all, { id: ++this.count, title, to, error: isNo ? error : null }].slice(-MOST))
    }
  }

  private set(all: readonly Left[]): void {
    this.all = all
    for (const listener of this.listeners) listener()
  }
}
