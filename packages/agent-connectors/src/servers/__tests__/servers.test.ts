import { describe, expect, test } from 'bun:test'
import { SERVER_GROUPS, WELL_KNOWN_SERVERS, wellKnownAt } from '../index.ts'

describe('the list of well-known MCP servers', () => {
  test('has 24, each with a name, an encrypted address without a login, and words in both languages', () => {
    expect(WELL_KNOWN_SERVERS).toHaveLength(24)
    for (const { id, name, address, docs, about, signIn } of WELL_KNOWN_SERVERS) {
      expect(id).toMatch(/^[a-z][a-z0-9-]{1,30}$/)
      expect(name.length).toBeLessThanOrEqual(20)
      for (const one of [address, docs]) {
        const { protocol, username, password, search, hash } = new URL(one)
        expect([protocol, username, password, search, hash]).toEqual(['https:', '', '', '', ''])
      }
      for (const words of [about.en, about.de]) expect(words.length > 5 && words.length <= 60 && !words.endsWith('.')).toBe(true)
      expect(new Set(signIn).size).toBe(signIn.length)
    }
  })

  test('has no id and no address twice, and its groups stand together in their order', () => {
    expect(new Set(WELL_KNOWN_SERVERS.map(({ id }) => id)).size).toBe(24)
    expect(new Set(WELL_KNOWN_SERVERS.map(({ address }) => address)).size).toBe(24)
    const groups = WELL_KNOWN_SERVERS.map(({ group }) => group)
    expect(groups.filter((group, at) => group !== groups[at - 1])).toEqual([...SERVER_GROUPS])
  })

  test('one that is open needs nothing else', () => {
    for (const { signIn, clientByHand } of WELL_KNOWN_SERVERS) {
      if (signIn[0] === 'none') expect([signIn.length, clientByHand]).toEqual([1, undefined])
      if (clientByHand) expect(signIn).toContain('person')
    }
  })

  test('is found by its address, also with a slash or a question behind it, and not by another one', () => {
    expect(wellKnownAt('https://MCP.linear.app/mcp/')?.id).toBe('linear')
    expect(wellKnownAt('https://mcp.supabase.com/mcp?project_ref=abc&read_only=true')?.id).toBe('supabase')
    expect(wellKnownAt('https://api.githubcopilot.com/mcp')?.id).toBe('github')
    for (const other of ['http://mcp.linear.app/mcp', 'https://mcp.linear.app/other', 'https://mcp.linear.app.example.com/mcp', 'https://mcp.linear.app:8443/mcp', 'no address', '']) expect(wellKnownAt(other)).toBeNull()
  })
})
