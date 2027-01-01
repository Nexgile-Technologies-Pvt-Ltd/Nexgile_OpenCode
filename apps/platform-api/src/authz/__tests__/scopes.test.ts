/** The API token scopes (PLT-14 step 4): registry rules, the export of packages/platform-client, the intersection. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { API_TOKEN_SCOPES, API_TOKEN_SCOPE_NAMES, EVERYDAY_TOKEN_SCOPES, DEFAULT_OAUTH_SCOPES, FIRST_PARTY_ONLY_OAUTH_SCOPES, OAUTH_SCOPES, ORG_ROLES, type OrgRole, rightOf, ROUTES, scopeFits } from '@nexgile/platform-client'
import { type Action, isAction } from '../actions.ts'
import { POLICY, roleAllows } from '../policy.ts'
import { actionsOfScopes, isOAuthScope, isScope, OAUTH_SCOPE_ACTIONS, SCOPE_NAME, SCOPES, scopeRegistryProblems, scopesCover } from '../scopes.ts'

describe('scope registry', () => {
  test('names match ^[a-z_]+:[a-z_]+$, every scope maps to at least one known action, and API_TOKEN_SCOPES lists the same scopes', () => {
    expect(scopeRegistryProblems()).toEqual([])
    for (const [name, actions] of Object.entries(SCOPES)) {
      expect(name).toMatch(SCOPE_NAME)
      expect(actions.length).toBeGreaterThan(0)
      for (const a of actions) expect([name, a, isAction(a)]).toEqual([name, a, true])
    }
    expect([...API_TOKEN_SCOPE_NAMES].sort() as string[]).toEqual(Object.keys(SCOPES).sort())
    expect(API_TOKEN_SCOPES.map((s) => s.scope as string).sort()).toEqual(Object.keys(SCOPES).sort())
  })

  test('the OAuth scopes (HND-06): specs:read and specs:write, also API token scopes (HND-04) with the same spec actions; SAG-03 skills:read and skills:write; DOR-3 cowork:read and cowork:write; CLI-2 cowork:approve; USE-8 company_map:read, company_map:write and data:read', () => {
    expect(Object.keys(OAUTH_SCOPE_ACTIONS)).toEqual([...OAUTH_SCOPES])
    expect(OAUTH_SCOPES).toEqual(['specs:read', 'specs:write', 'workspaces:connect', 'skills:read', 'skills:write', 'cowork:read', 'cowork:write', 'cowork:approve', 'company_map:read', 'company_map:write', 'data:read'])
    for (const [name, actions] of Object.entries(OAUTH_SCOPE_ACTIONS)) {
      expect(name).toMatch(SCOPE_NAME)
      if (name === 'workspaces:connect' || name.startsWith('cowork:')) continue
      expect(isScope(name)).toBe(true)
      expect([...actions] as string[]).toEqual([...SCOPES[name as keyof typeof SCOPES]])
      // TST-1: the specs scopes also reach the Tests module's own actions (tests.read, tests.write, tests.comment); SCP-4: releases.read
      const areas = name.startsWith('skills:') ? ['skills.'] : name.startsWith('company_map:') ? ['company_map.', 'org.read'] : name.startsWith('data:') ? ['data.'] : ['specs.', 'tests.', 'releases.']
      for (const a of actions) expect([name, a, isAction(a), areas.some((area) => a.startsWith(area))]).toEqual([name, a, true, true])
    }
    // SAG-03: review and the library's settings are part of neither skills scope (sessions only). CLI-10: only the scopes of the settings reach how the library
    // is reviewed, and changing that takes `settings_protected:write` too, for a day at most; to review a skill stays a person's (modules/settings-api/kinds/words.ts)
    expect(OAUTH_SCOPE_ACTIONS['skills:read']).toEqual(['skills.read'])
    expect(OAUTH_SCOPE_ACTIONS['skills:write']).toEqual(['skills.publish', 'skills.install'])
    const reviews = Object.entries(SCOPES).filter(([, actions]) => (actions as readonly string[]).includes('skills.review')).map(([scope]) => scope)
    expect(reviews).toEqual(['settings_tools:read', 'settings_tools:write'])
    for (const id of ['skills.library.approve', 'skills.library.reject', 'skills.library.settings.update'] as const) expect(ROUTES[id].auth).toBe('session')
    expect(OAUTH_SCOPE_ACTIONS['specs:read']).not.toContain('specs.workItem.write')
    // TST-1: reading and writing test cases; deleting them (tests.manage) has no scope
    expect(OAUTH_SCOPE_ACTIONS['specs:read']).toContain('tests.read')
    expect(OAUTH_SCOPE_ACTIONS['specs:read']).not.toContain('tests.write')
    expect([...OAUTH_SCOPE_ACTIONS['specs:write']]).toEqual(expect.arrayContaining(['tests.write', 'tests.comment']))
    expect(Object.values(SCOPES).flat()).not.toContain('tests.manage')
  })

  test('cowork:read and cowork:write (DOR-3) open what threads:read and threads:write of an API token do, and any client may ask for them, but gets them only then', () => {
    expect(OAUTH_SCOPE_ACTIONS['cowork:read']).toEqual(SCOPES['threads:read'])
    expect(OAUTH_SCOPE_ACTIONS['cowork:write']).toEqual(SCOPES['threads:write'])
    for (const scope of ['cowork:read', 'cowork:write'] as const) {
      expect(isScope(scope)).toBe(false)
      expect(isOAuthScope(scope)).toBe(true)
      expect(FIRST_PARTY_ONLY_OAUTH_SCOPES as readonly string[]).not.toContain(scope)
      expect(DEFAULT_OAUTH_SCOPES as readonly string[]).not.toContain(scope)
    }
    expect(scopesCover(['cowork:read'], 'cowork.threads.start')).toBe(false)
    expect(scopesCover(['cowork:write'], 'cowork.threads.start')).toBe(true)
    expect(scopesCover(['specs:read', 'specs:write', 'workspaces:connect'], 'cowork.threads.start')).toBe(false)
    // None of them approves, merges or touches limits, members, secrets or specs
    for (const action of actionsOfScopes(['cowork:read', 'cowork:write'])) expect(['workspace.list', 'cowork.threads.start']).toContain(action)
  })

  test('cowork:approve (CLI-2) says yes or no to what a thread asks, for our own programs alone: no API token has it, and it starts and merges nothing', () => {
    expect([...actionsOfScopes(['cowork:approve'])]).toEqual(['workspace.list', 'cowork.approve'])
    expect([isOAuthScope('cowork:approve'), isScope('cowork:approve')]).toEqual([true, false])
    expect(DEFAULT_OAUTH_SCOPES as readonly string[]).not.toContain('cowork:approve')
    expect(ROUTES['threads.answer'].scopes).toEqual(['cowork:approve'])
    // nothing else that a token or another program may have answers for a person
    const others = [...API_TOKEN_SCOPE_NAMES, ...OAUTH_SCOPES].filter((scope) => scope !== 'cowork:approve')
    for (const scope of others) expect([scope, scopesCover([scope], 'cowork.approve')]).toEqual([scope, false])
  })

  test('workspaces:connect (HND-05) is an OAuth-only, first-party-only scope that lists and connects workspaces and nothing else', () => {
    expect(isOAuthScope('workspaces:connect')).toBe(true)
    expect(isScope('workspaces:connect')).toBe(false)
    // SAG-03: the Skills Library's scopes are the first-party desktop's only, as workspaces:connect is
    expect(FIRST_PARTY_ONLY_OAUTH_SCOPES).toEqual(['workspaces:connect', 'skills:read', 'skills:write', 'cowork:approve'])
    expect(DEFAULT_OAUTH_SCOPES).toEqual(['specs:read', 'specs:write'])
    expect([...actionsOfScopes(['workspaces:connect'])]).toEqual(['workspace.list', 'workspace.connect'])
    expect(scopesCover(['workspaces:connect'], 'workspace.create')).toBe(false)
    expect(scopesCover(['workspaces:connect'], 'workspace.manage')).toBe(false)
    expect(scopesCover(['specs:read', 'specs:write'], 'workspace.connect')).toBe(false)
    expect((API_TOKEN_SCOPE_NAMES as readonly string[]).includes('workspaces:connect')).toBe(false)
  })

  test("each scope's minRole is the lowest role allowed any of its actions that not every role has (else viewer)", () => {
    const order: OrgRole[] = ['viewer', 'editor', 'admin', 'owner']
    // CLI-10: every member reads most settings of these areas, as on their pages. Which kinds take a right to read is asked for each of them, with the exact
    // answers for a viewer and an editor (modules/settings-api/__tests__/rights.integration.ts)
    const PARTLY: string[] = ['settings_git:read', 'settings_tools:read', 'settings_rules:read', 'settings_workspaces:read']
    for (const info of API_TOKEN_SCOPES) {
      // an action decided inside a resource (a spec project's roles) depends on no organisation role
      // `settings_protected:write` opens nothing by itself: it stands for the fresh sign-in, and is for whoever has one of the rights that ask for one
      const actions: readonly Action[] = info.scope === 'settings_protected:write' ? ['org.addresses.manage', 'org.sso.manage', 'git.installation.manage', 'skills.review'] : SCOPES[info.scope]
      // whoever may only ask a database a question changes nothing of the tools: `data.ask` is there because the page of the databases asks for it first
      const restricted = actions.filter((a) => !(info.scope === 'settings_tools:write' && a === 'data.ask') && POLICY[a] !== 'resource' && !ORG_ROLES.every((r) => roleAllows(r, a)))
      const lowest = restricted.length === 0 || PARTLY.includes(info.scope) ? 'viewer' : order.find((role) => restricted.some((a) => roleAllows(role, a)))
      expect([info.scope, info.minRole]).toEqual([info.scope, lowest as OrgRole])
      expect(info.descriptionKey).toMatch(/^web\.apiTokens\.scopes\.[a-zA-Z]+$/)
      // CTL-3: what somebody needs one of to choose it, whichever role gives it to them
      const open = restricted.length === 0 || PARTLY.includes(info.scope)
      expect([info.scope, info.opens]).toEqual([info.scope, open ? undefined : restricted])
      expect([info.scope, scopeFits(info, { role: lowest as OrgRole })]).toEqual([info.scope, true])
      for (const action of restricted) {
        const right = rightOf(action)
        if (right !== null) expect([info.scope, scopeFits(info, { role: 'viewer', rights: [right] })]).toEqual([info.scope, true])
      }
      if (!open) expect([info.scope, scopeFits(info, { role: 'viewer', rights: [] })]).toEqual([info.scope, false])
      // an auditor has the audit log's with any role
      expect([info.scope, scopeFits(info, { role: 'viewer', auditor: true })]).toEqual([info.scope, open || info.scope === 'audit:read'])
    }
  })

  test('settings_protected:write (CLI-10) gives nothing by itself, and is no scope that a token has for long', () => {
    expect(SCOPES['settings_protected:write']).toEqual(['org.read'])
    expect(API_TOKEN_SCOPES.filter((s) => s.mostDays !== undefined).map((s) => [s.scope, s.mostDays])).toEqual([['settings_protected:write', 1]])
    expect(EVERYDAY_TOKEN_SCOPES).not.toContain('settings_protected:write')
    expect(EVERYDAY_TOKEN_SCOPES.length).toBe(API_TOKEN_SCOPES.length - 1)
  })

  test('docs/cloud/api-tokens.md has a row for each scope, which names every place its routes reach', () => {
    const doc = readFileSync(new URL('../../../../../docs/cloud/api-tokens.md', import.meta.url), 'utf8')
    const rows = new Map([...doc.matchAll(/^\| `([a-z_]+:[a-z_]+)` \|(.+)\|$/gm)].map((m) => [m[1]!, m[2]!]))
    expect([...rows.keys()].sort()).toEqual([...API_TOKEN_SCOPE_NAMES].sort())
    const unnamed = Object.values(ROUTES).flatMap((route) =>
      (('scopes' in route ? route.scopes : undefined) ?? [])
        .filter((scope) => rows.has(scope))
        // the first word after the organisation, or after its spec project: `test-runs`, `knowledge-folders`
        .map((scope) => ({ scope, place: route.path.replace('/api/v1/orgs/:orgId', '').replace('/spec-projects/:projectId', '').replace(/^\/me\//, '/').split('/')[1] ?? '' }))
        .filter(({ scope, place }) => !rows.get(scope)!.includes(place))
        .map(({ scope, place }) => `${scope}: ${place}`),
    )
    expect([...new Set(unnamed)]).toEqual([])
  })

  test('the intersection: a scope covers only its actions; unknown names cover nothing', () => {
    expect(scopesCover(['org:read'], 'org.read')).toBe(true)
    expect(scopesCover(['org:read'], 'member.invite')).toBe(false)
    expect(scopesCover(['members:write'], 'member.invite')).toBe(true)
    expect(scopesCover(['workspaces:write'], 'workspace.list')).toBe(true)
    expect(scopesCover(['org.read', 'admin', '*'], 'org.read')).toBe(false)
    expect([...actionsOfScopes(['audit:read', 'nope:nope'])]).toEqual(['audit.read'])
    expect(isScope('org:read')).toBe(true)
    expect(isScope('__proto__')).toBe(false)
    expect(isScope('toString')).toBe(false)
  })

  test('every session_or_token route names known scopes, every oauth route OAuth scopes (HND-01: /mcp); no other route names any', () => {
    let tokenRoutes = 0
    for (const route of Object.values(ROUTES) as Array<{ id: string; auth: string; scopes?: readonly string[] }>) {
      if (route.auth === 'session_or_token') {
        tokenRoutes += 1
        expect([route.id, (route.scopes ?? []).length > 0]).toEqual([route.id, true])
        // an API token scope, or an OAuth scope an /api token carries (HND-05: workspaces:connect lists workspaces)
        for (const s of route.scopes ?? []) expect([route.id, s, isScope(s) || isOAuthScope(s)]).toEqual([route.id, s, true])
      } else if (route.auth === 'oauth') {
        expect([route.id, (route.scopes ?? []).length > 0]).toEqual([route.id, true])
        for (const s of route.scopes ?? []) expect([route.id, s, isOAuthScope(s)]).toEqual([route.id, s, true])
      } else {
        expect([route.id, route.scopes ?? []]).toEqual([route.id, []])
      }
    }
    expect(tokenRoutes).toBeGreaterThanOrEqual(19)
  })
})
