import { describe, expect, it } from 'bun:test'
import { NAVIGATE_EVENT, listenForNavigate, type NavigateOptions } from '../navigate'
import type { Route } from '../../../shared/routes'

function send(target: EventTarget, detail: unknown): void {
  target.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail }))
}

describe('listenForNavigate', () => {
  it('stays attached while its handler is replaced, so no navigation is lost', () => {
    const target = new EventTarget()
    const seen: string[] = []
    const handler = { current: (route: Route): unknown => seen.push(`first ${route}`) }
    const stop = listenForNavigate(handler, target as unknown as Window)

    send(target, { route: 'allSessions' })
    handler.current = (route: Route) => seen.push(`second ${route}`)
    send(target, { route: 'settings/ai' })
    expect(seen).toEqual(['first allSessions', 'second settings/ai'])

    stop()
    send(target, { route: 'skills' })
    expect(seen).toHaveLength(2)
  })

  it('passes every option on, and leaves out an event without a route', () => {
    const target = new EventTarget()
    const seen: Array<[string, NavigateOptions | undefined]> = []
    listenForNavigate({ current: (route: Route, options?: NavigateOptions) => seen.push([route, options]) }, target as unknown as Window)

    send(target, { route: 'allSessions' })
    send(target, { route: 'skills', newPanel: true, targetLaneId: 'main' })
    send(target, { route: 'allSessions', replace: true })
    send(target, { route: 'allSessions', skipAutoSelect: true })
    send(target, undefined)
    send(target, {})
    expect(seen).toEqual([
      ['allSessions', undefined],
      ['skills', { newPanel: true, targetLaneId: 'main' }],
      ['allSessions', { replace: true }],
      ['allSessions', { skipAutoSelect: true }],
    ])
  })
})
