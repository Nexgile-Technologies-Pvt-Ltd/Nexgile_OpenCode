/**
 * HND-01: the name the item history and comments show a change of an MCP client under ("via Claude Code"): the
 * client's registered name or a personal API token's name, never what the client said in `initialize`.
 */
import { describe, expect, test } from 'bun:test'
import { HISTORY_CLIENT_NAME_MAX_CHARS, historyClientNameOf, mcpTokenPrincipal, specsActorOf } from '../actor.ts'
import { ORG, principal, USER } from './helpers.ts'

const token = (name: string) =>
  mcpTokenPrincipal({ kind: 'api_token', tokenId: 'tok-1', orgId: ORG, tokenKind: 'personal', userId: USER, scopes: ['specs:read', 'specs:write'], serviceRole: null }, name)

describe('historyClientNameOf', () => {
  test("an OAuth grant's registered client name; a personal token's name", () => {
    expect(historyClientNameOf({ ...principal(), clientName: 'Claude Code' })).toBe('Claude Code')
    expect(historyClientNameOf(token('Codex CLI'))).toBe('Codex CLI')
  })

  test('one line, trimmed, at most 200 characters; null when nothing is left, so the history says "MCP"', () => {
    expect(historyClientNameOf({ clientName: '  Claude\nCode\u0007 ' })).toBe('Claude Code')
    expect(historyClientNameOf({ clientName: 'x'.repeat(500) })).toHaveLength(HISTORY_CLIENT_NAME_MAX_CHARS)
    expect(historyClientNameOf({ clientName: '' })).toBeNull()
    expect(historyClientNameOf({ clientName: ' \n\t ' })).toBeNull()
  })
})

describe('specsActorOf', () => {
  test("the actor carries the registered name for the history and initialize's name and version for suggestions", () => {
    const actor = specsActorOf({ ...principal(), clientName: 'Claude Code' }, { name: 'claude-code', version: '2.1.341' })
    expect(actor).toMatchObject({ userId: USER, source: 'mcp', sourceRef: 'claude-code 2.1.341', clientName: 'Claude Code' })
  })

  test("a personal token: both are the token's name, whatever the client said", () => {
    const actor = specsActorOf(token('Claude Code'), { name: 'claude-code', version: '2.1.341' })
    expect(actor).toMatchObject({ source: 'mcp', sourceRef: 'Claude Code', clientName: 'Claude Code' })
  })

  test('no name: the actor has no clientName', () => {
    expect(specsActorOf({ ...principal(), clientName: ' ' }, null)).not.toHaveProperty('clientName')
  })
})
