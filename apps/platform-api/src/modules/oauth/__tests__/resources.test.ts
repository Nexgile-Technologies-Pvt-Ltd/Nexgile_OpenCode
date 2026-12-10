/** HND-06 step 1: resource identifiers (RFC 8707) and scopes. */
import { describe, expect, test } from 'bun:test'
import { defaultAllowedResources, normalizeResource, resolveResources, resolveScopes, resourcePathOf, resourceUrl, scopeString } from '../resources.ts'

const URL_ = 'http://localhost:5180'

describe('resources', () => {
  test('identifiers: <public URL>/mcp and /api; a trailing slash is removed; a fragment, user info or another server is refused', () => {
    expect(resourceUrl(URL_, '/mcp')).toBe('http://localhost:5180/mcp')
    expect(resourceUrl(`${URL_}/`, '/api')).toBe('http://localhost:5180/api')
    expect(normalizeResource('http://localhost:5180/mcp/')).toBe('http://localhost:5180/mcp')
    expect(normalizeResource('http://LOCALHOST:5180/mcp//')).toBe('http://localhost:5180/mcp')
    expect(normalizeResource('http://localhost:5180/mcp#x')).toBeNull()
    expect(normalizeResource('http://u:p@localhost:5180/mcp')).toBeNull()
    expect(normalizeResource('mcp')).toBeNull()
    expect(resourcePathOf(URL_, 'http://localhost:5180/mcp/')).toBe('/mcp')
    expect(resourcePathOf(URL_, 'http://localhost:5180/api')).toBe('/api')
    expect(resourcePathOf(URL_, 'http://localhost:5181/mcp')).toBeNull()
    expect(resourcePathOf(URL_, 'http://localhost:5180/mcp/tools')).toBeNull()
    expect(resourcePathOf(URL_, 'http://localhost:5180/mcp?x=1')).toBeNull()
    expect(resourcePathOf(URL_, 'https://evil.example/mcp')).toBeNull()
  })

  test('first-party clients may get /mcp and /api, the others /mcp only', () => {
    expect(defaultAllowedResources('first_party')).toEqual(['/mcp', '/api'])
    expect(defaultAllowedResources('registered')).toEqual(['/mcp'])
    expect(defaultAllowedResources('metadata_document')).toEqual(['/mcp'])
  })

  test('resolveResources: allowed ones (several for a first-party client), invalid_target otherwise; none defaults to /mcp', () => {
    expect(resolveResources(URL_, [`${URL_}/mcp`, `${URL_}/api/`, `${URL_}/mcp`], ['/mcp', '/api'])).toEqual({ ok: true, resources: ['/mcp', '/api'], defaulted: false })
    expect(resolveResources(URL_, [], ['/mcp'])).toEqual({ ok: true, resources: ['/mcp'], defaulted: true })
    const refused = resolveResources(URL_, [`${URL_}/api`], ['/mcp'])
    expect(refused.ok ? null : refused.error).toBe('invalid_target')
    expect(resolveResources(URL_, [`${URL_}/mcp#f`], ['/mcp']).ok).toBe(false)
    expect(resolveResources(URL_, ['https://other.example/mcp'], ['/mcp']).ok).toBe(false)
    expect(resolveResources(URL_, Array.from({ length: 11 }, () => `${URL_}/mcp`), ['/mcp']).ok).toBe(false)
  })
})

describe('scopes', () => {
  test('absent or empty gives both; known ones once in registry order; an unknown one is invalid_scope', () => {
    expect(resolveScopes(undefined)).toEqual({ ok: true, scopes: ['specs:read', 'specs:write'] })
    expect(resolveScopes('')).toEqual({ ok: true, scopes: ['specs:read', 'specs:write'] })
    expect(resolveScopes('specs:write specs:read specs:write')).toEqual({ ok: true, scopes: ['specs:read', 'specs:write'] })
    expect(resolveScopes('specs:read')).toEqual({ ok: true, scopes: ['specs:read'] })
    const refused = resolveScopes('specs:read openid')
    expect(refused.ok ? null : refused.error).toBe('invalid_scope')
    expect(scopeString(['specs:write', 'specs:read'])).toBe('specs:read specs:write')
  })

  test('HND-05: workspaces:connect only for first-party clients, never by default, and the /gateway resource', () => {
    expect(resolveScopes('', 'first_party')).toEqual({ ok: true, scopes: ['specs:read', 'specs:write'] })
    expect(resolveScopes('specs:read workspaces:connect', 'first_party')).toEqual({ ok: true, scopes: ['specs:read', 'workspaces:connect'] })
    const refused = resolveScopes('specs:read workspaces:connect', 'registered')
    expect(refused).toEqual({ ok: false, error: 'invalid_scope', description: 'Only Nexgile\'s own apps may ask for "workspaces:connect".' })
    expect(resolveScopes('workspaces:connect', 'metadata_document').ok).toBe(false)
    // a refresh narrows its grant's scopes: no client kind, every known scope is read
    expect(resolveScopes('workspaces:connect')).toEqual({ ok: true, scopes: ['workspaces:connect'] })
    expect(resourceUrl(URL_, '/gateway')).toBe('http://localhost:5180/gateway')
    expect(resourcePathOf(URL_, 'http://localhost:5180/gateway')).toBe('/gateway')
  })
})
