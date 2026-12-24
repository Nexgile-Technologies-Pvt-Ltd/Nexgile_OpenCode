import { describe, expect, test } from 'bun:test'
import { parseCompoundRoute, parseRouteToNavigationState } from '../route-parser'

describe('routes of the settings', () => {
  test('a page of them, and the settings themselves for one that is not there', () => {
    expect(parseCompoundRoute('settings/mcp')).toEqual({ navigator: 'settings', details: { type: 'mcp', id: 'mcp' } })
    expect(parseCompoundRoute('settings/mcp-servers')).toEqual({ navigator: 'settings', details: null })
    expect(parseRouteToNavigationState('settings/mcp-servers')).toEqual({ navigator: 'settings', subpage: null })
  })
})
