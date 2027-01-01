/**
 * USE-8 on PostgreSQL: how another AI tool gets the rights for the company map: with the MCP SDK's own client and the consent of a person. A tool that is connected already gets none of them by itself,
 * and loses nothing when it gets them.
 */
import { auth } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthScope } from '@nexgile/platform-client'
import { MAP_MCP_TOOL_NAMES } from '@nexgile/platform-client/company-map-mcp-tools'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { askedOnPage, MCP_URL, otherTool } from '../../../../test/helpers/other-tool.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { openTurnover, TURNOVER_OF_OPEN } from '../../../company-map/across/__tests__/across-world.ts'
import { COMPANY_MAP_FLAG } from '../../../company-map/flag.ts'
import { DATA_FLAG } from '../../../data-connections/env.ts'
import { mapWorld, type MapWorld } from './map-world.ts'

setDefaultTimeout(60_000)
const SPECS: OAuthScope[] = ['specs:read', 'specs:write']
const MAP: OAuthScope[] = ['company_map:read', 'company_map:write', 'data:read']
const ALL: OAuthScope[] = [...SPECS, ...MAP]

let a: MapWorld
beforeAll(async () => { a = await mapWorld() }, 120_000)
afterAll(() => a?.close(), 60_000)

let people = 0
async function newcomer(orgId: string | null = a.x.A): Promise<Person> {
  const person = await a.x.w.signIn(`use8s-${++people}-${Date.now().toString(36)}@a.test`)
  if (orgId) await addMember(a.x.w, orgId, person, 'editor')
  return person
}
const appFetch = (url: string | URL, init?: RequestInit) => a.x.api.fetch(String(url), init)
const asked = (person: Person, scopes: OAuthScope[]) => askedOnPage(a.x.api, person, a.clientId, scopes.join(' '))
const scopesOf = (view: { scopes: Array<{ scope: OAuthScope }> }) => view.scopes.map(({ scope }) => scope)
const documented = async () => (await a.x.api.call(null, 'GET', '/.well-known/oauth-protected-resource/mcp')).body.scopes_supported as string[]
const grantsOf = async (person: Person) => ((await a.x.api.call(person, 'GET', '/api/v1/me/oauth-grants')).body.grants as Array<{ scopes: string[] }>).map(({ scopes }) => scopes)
const mapOf = (names: string[]) => names.filter((name) => (MAP_MCP_TOOL_NAMES as string[]).includes(name))

describe('another AI tool signs in', () => {
  test('it hears of the rights from the documents, a person says yes, and it asks at once', async () => {
    expect(await documented()).toEqual(ALL)
    const ida = await newcomer()
    const tool = otherTool(appFetch)
    await tool.signIn(ida)
    expect(tool.scopes()).toEqual(ALL)
    const client = await tool.open()
    expect(mapOf((await client.listTools()).tools.map(({ name }) => name))).toEqual([...MAP_MCP_TOOL_NAMES])
    expect(client.getInstructions()).toContain('company_map_search')
    const answer = (await client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_OF_OPEN } })) as { isError?: boolean; structuredContent?: { rows: string[][] } }
    expect([answer.isError, answer.structuredContent?.rows]).toEqual([undefined, [[openTurnover()]]])
    await client.close()
  })

  test('connected for Specs before: it has none of them until its person says yes on the page, and then what it had is still there', async () => {
    const jo = await newcomer()
    const tool = otherTool(appFetch)
    await tool.signIn(jo, SPECS.join(' '))
    const before = tool.kept.tokens!
    const client = await tool.open()
    const specsTools = (await client.listTools()).tools.map(({ name }) => name)
    expect(mapOf(specsTools)).toEqual([])
    // its client renews the token first, which gives no right that nobody allowed
    await expect(client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_OF_OPEN } })).rejects.toThrow('403')
    expect(tool.scopes()).toEqual(SPECS)
    tool.kept.tokens = undefined
    expect(await auth(tool.provider, { serverUrl: MCP_URL, fetchFn: appFetch })).toBe('REDIRECT')
    const { view } = await askedOnPage(a.x.api, jo, tool.kept.page!.searchParams.get('client_id')!, tool.kept.page!.searchParams.get('scope')!)
    expect(view!.scopes).toEqual(ALL.map((scope) => ({ scope, granted: SPECS.includes(scope) })))
    expect(view!.mapIn).toHaveLength(1)
    await tool.allow(jo, tool.kept.page!)
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(expect.arrayContaining([...specsTools, ...MAP_MCP_TOOL_NAMES]))
    await client.close()
    // another window of it with the token of then has the rights of then
    expect(mapOf(await a.tools({ token: before.access_token, key: '', id: '' }))).toEqual([])
    expect(await grantsOf(jo)).toEqual([ALL])
  })

  test('the map alone: what its person left out is refused, and the refusal names it', async () => {
    const kim = await newcomer()
    const tool = otherTool(appFetch)
    await tool.signIn(kim, undefined, ['company_map:read'])
    const client = await tool.open()
    expect(mapOf((await client.listTools()).tools.map(({ name }) => name))).toEqual(['company_map_search', 'company_map_read'])
    await expect(client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_OF_OPEN } })).rejects.toThrow()
    await client.close()
    expect(await grantsOf(kim)).toEqual([['company_map:read']])
  })

  test('a tool that names no scope gets what it always got, and nothing of the map', async () => {
    const lou = await newcomer()
    const query = new URLSearchParams({ response_type: 'code', client_id: a.clientId, redirect_uri: 'http://localhost:7777/callback', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', state: 'st' })
    const location = (await a.x.api.call(null, 'GET', `/api/v1/oauth/authorize?${query}`)).headers.get('location')!
    const { body } = await a.x.api.call(lou, 'GET', `/api/v1/oauth/requests/${new URLSearchParams(location.split('?')[1]).get('request')}`)
    expect(scopesOf(body).some((scope) => MAP.includes(scope))).toBe(false)
    expect('mapIn' in body).toBe(false)
  })
})

describe('a person who has it nowhere', () => {
  test('is asked for the rest alone, gives the rest alone, whatever the page sends, and has nothing to allow when there is no rest', async () => {
    const lea = await newcomer(null)
    const { view, decide } = await asked(lea, ALL)
    expect([scopesOf(view!), 'mapIn' in view!]).toEqual([SPECS, false])
    expect((await decide!({ allow: true, scopes: ['specs:read', 'data:read'] })).body.error.code).toBe('scope_not_requested')
    expect((await decide!({ allow: true })).status).toBe(200)
    expect(await grantsOf(lea)).toEqual([SPECS])

    const only = await asked(lea, MAP)
    expect([scopesOf(only.view!), only.view!.mapIn]).toEqual([MAP, []])
    expect((await only.decide!({ allow: true })).body.error.code).toBe('scope_not_requested')
    expect(new URL((await only.decide!({ allow: false })).body.redirectTo).searchParams.get('error')).toBe('access_denied')
  })

  test('kept out by an administrator it is the same, and a right that was asked before that is not given after it', async () => {
    const mo = await newcomer()
    const open = await asked(mo, [...SPECS, ...MAP])
    expect(open.view!.mapIn).toHaveLength(1)
    await a.letIn(false)
    try {
      expect((await open.decide!({ allow: true, scopes: MAP })).body.error.code).toBe('scope_not_requested')
      expect((await asked(mo, MAP)).view!.mapIn).toEqual([])
    } finally {
      await a.letIn(true)
    }
  })

  test('with the map and without the systems, a tool that only wants to ask gets nothing to allow', async () => {
    const kim = await newcomer()
    await a.offFor(DATA_FLAG, a.x.A)
    try {
      const { view, decide } = await asked(kim, ['data:read'])
      expect([scopesOf(view!), view!.mapIn]).toEqual([['data:read'], []])
      expect((await decide!({ allow: true })).body.error.code).toBe('scope_not_requested')
      // beside the map it is left out, and the rest goes on
      const both = await asked(kim, MAP)
      expect([scopesOf(both.view!), both.view!.mapIn]).toEqual([['company_map:read', 'company_map:write'], [expect.any(String)]])
    } finally {
      await a.offFor(DATA_FLAG, null)
    }
    expect((await asked(kim, ['data:read'])).view!.mapIn).toHaveLength(1)
  })
})

test('the systems cannot be asked: nobody is asked for that right. The map is off for everybody: the documents and the sign-in are those of before', async () => {
  const noa = await newcomer()
  await a.flag(DATA_FLAG, false)
  try {
    expect(scopesOf((await asked(noa, ALL)).view!)).toEqual(['specs:read', 'specs:write', 'company_map:read', 'company_map:write'])
    await a.flag(COMPANY_MAP_FLAG, false)
    expect(await documented()).toEqual(SPECS)
    const { view } = await asked(noa, ALL)
    expect([scopesOf(view!), 'mapIn' in view!]).toEqual([SPECS, false])
    expect(await asked(noa, ['company_map:read'])).toEqual({ error: 'invalid_scope' })
    const tool = otherTool(appFetch)
    await tool.signIn(noa)
    expect(tool.scopes()).toEqual(SPECS)
    const client = await tool.open()
    expect(client.getInstructions()).not.toContain('company_map')
    await client.close()
  } finally {
    await a.flag(DATA_FLAG, true)
    await a.flag(COMPANY_MAP_FLAG, true)
  }
})
