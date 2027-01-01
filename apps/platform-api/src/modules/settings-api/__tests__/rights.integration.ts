/** Who may set what with a token (CLI-10): never more than on the page, for every kind there is, against PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SETTINGS_KIND_NAMES, settingsScopes, type SettingsArea, type SettingsItem, type SettingsKind } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { guardedValues } from '../../../../test/helpers/secret-guard.ts'
import { closeOutside, OUTSIDE, outsideDeps } from './outside.ts'
import { SAMPLES } from './samples.ts'
import { A, ask, B, change, create, ctx, EVERYTHING, events, everything, openSettingsWorld, read, SETTINGS_AREAS, token, w, type Token } from './settings-world.ts'

openSettingsWorld({ deps: outsideDeps })
afterAll(closeOutside)

interface There {
  is: SettingsItem
  first: Record<string, unknown>
  create?: Record<string, unknown>
  to?: Record<string, unknown>
}
/** One setting of every kind, and what somebody would like to make of it; what a test took away is made again. */
const there = {} as Record<SettingsKind, There>
async function setUp(): Promise<void> {
  // the owner writes more here than a person may in a minute, and what is refused for that stays as the test before left it
  w.clock.now += 10 * 60_000
  const who = await everything()
  for (const kind of SETTINGS_KIND_NAMES) {
    if (there[kind]) {
      const { is, first } = there[kind]
      // what the organisation has once stands again as it was: whether it uses AI, and who says who reads the code
      const now = settingsKind(kind).one ? await ask(who, 'PATCH', `/${kind}/org`, { value: first }, { 'if-match': '*' }) : await ask(who, 'GET', `/${kind}/${is.id}`)
      if (now.status === 429) throw new Error(`${kind}: ${now.text}`)
      if (now.status === 200) {
        there[kind].is = now.body
        continue
      }
    }
    const one = await (SAMPLES[kind] ?? OUTSIDE[kind])!()
    const is = one.create ? await create(who, kind, one.create) : await read(who, kind, one.id)
    const to = typeof one.change === 'function' ? one.change(is.value) : one.change
    there[kind] = { is, first: is.value, ...(one.create && { create: one.create }), ...(to && { to }) }
  }
}
beforeAll(setUp, 60_000)

/** In this order each one can be done: what was deleted is made again. */
const DOING = ['read', 'change', 'delete', 'create'] as const
type Doing = (typeof DOING)[number]
const may = (kind: SettingsKind, what: Doing) => what === 'read' || settingsKind(kind).may.includes(what)
/** These are only written back: an organisation without AI has most of the others switched off. */
const ONLY_BACK = new Set<SettingsKind>(['ai-use'])
function doing(who: Token, kind: SettingsKind, what: Doing) {
  const { is, create: made, to } = there[kind]
  if (what === 'read') return ask(who, 'GET', `/${kind}/${is.id}`)
  if (what === 'create') return ask(who, 'POST', `/${kind}`, { value: kind === 'automations' ? { ...made, name: `Made by ${who.name}` } : kind === 'incident-agents' ? { ...made, workspaceId: is.value.workspaceId } : made })
  if (what === 'change') return ask(who, 'PATCH', `/${kind}/${is.id}`, { value: to && !ONLY_BACK.has(kind) ? to : is.value }, { 'if-match': '*' })
  return ask(who, 'DELETE', `/${kind}/${is.id}`, undefined, { 'if-match': '*' })
}
/** Counted over all calls: the minute of the one before goes on in the next. */
let writes = 0
async function answers(who: Token, kinds: readonly SettingsKind[] = SETTINGS_KIND_NAMES, whats: readonly Doing[] = DOING): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const kind of kinds)
    for (const what of whats) {
      if (!may(kind, what)) continue
      // all kinds together are more writes than somebody may make in a minute (120)
      if (what !== 'read' && ++writes % 100 === 0) w.clock.now += 60_000
      const { status, body } = await doing(who, kind, what)
      if (status < 300 && body?.id) there[kind].is = body
      out[`${what} ${kind}`] = status < 300 ? 'done' : `${status} ${body.error.code}${body.error.details?.right ? ` ${body.error.details.right}` : ''}`
    }
  return out
}
const except = (all: Record<string, string>, usual: string) => Object.fromEntries(Object.entries(all).filter(([, answer]) => answer !== usual))
const NOT_THERE = '404 not_found'

describe('the role of the person', () => {
  /** What the pages keep from an editor and a viewer: the money, the secrets, the invitations, the roles, the sources. */
  const HIDDEN = {
    ...{ invitations: 'member.invite', groups: 'studio.people.manage', roles: 'role.manage', 'role-holders': 'role.manage', guests: 'guest.manage', 'company-domain': 'org.sso.manage', 'single-sign-on': 'org.sso.manage' },
    ...{ 'git-sign-ins': 'git.installation.manage', reviews: null, 'approval-rules': null, secrets: 'secret.org.read', 'cloud-sign-ins': 'secret.org.read', 'personal-secrets': 'secret.org.read', 'network-systems': 'org.update', previews: 'org.update', 'published-pages': 'org.update', 'shared-chats': 'org.update', 'own-computers': 'org.update', addresses: 'org.addresses.manage' },
    ...{ 'skills-library': 'skills.review', 'knowledge-connections': 'knowledge.connect', 'knowledge-sources': 'knowledge.connect', 'person-sources': 'org.update', 'publish-targets': 'knowledge.connect' },
    ...{ budgets: 'usage.read', 'group-budgets': 'usage.read', 'budget-raises': 'usage.read', 'group-choices': 'usage.read', 'agent-limits': 'org.update' },
    ...{ 'rule-sets': 'rules.manage', 'rule-places': 'rules.manage', 'message-rules': 'rules.manage', 'message-rules-for-all': 'rules.manage', 'plugin-rules': 'rules.manage', plugins: 'rules.manage', 'plugin-marketplaces': 'rules.manage', 'machine-pools': 'machine.read' },
  }
  for (const role of ['viewer', 'editor'] as const) {
    test(`a token of a person who is ${role} reads what its page shows them, and writes nothing`, async () => {
      const who = await everything(ctx.members.A[role])
      const [before, rows] = [there.organization.is, await events()]
      // a draft of the map is for whoever writes there
      const hidden = { ...HIDDEN, 'data-connections': role === 'viewer' ? 'data.ask' : 'data.manage', ...(role === 'viewer' && { 'company-map-entries': null }) }
      // without a right for it: 403 with its name; a repository that is not open to them: nothing is there
      expect(except(await answers(who, undefined, ['read']), 'done')).toEqual(Object.fromEntries(Object.entries(hidden).map(([kind, right]) => [`read ${kind}`, right ? `403 forbidden ${right}` : NOT_THERE])))
      const writes = await answers(who, SETTINGS_KIND_NAMES.filter((kind) => role === 'viewer' || kind !== 'company-map-entries'), ['change', 'delete', 'create'])
      expect(Object.entries(writes).filter(([, answer]) => !answer.startsWith('403 forbidden'))).toEqual([])
      // each refusal stands in the audit log with the name of the token, and nothing else does
      const refused = (await events()).slice(rows.length)
      expect(new Set(refused.map((r) => [r.action, r.actor_id, r.outcome].join()))).toEqual(new Set([['authz.denied', who.id, 'denied'].join()]))
      expect(await read(await everything(), 'organization')).toEqual(before)
    }, 60_000)
  }

  test('a token of an editor writes drafts of the company map, as its page lets them, and nothing counts because of it', async () => {
    const who = await everything(ctx.members.A.editor)
    expect(except(await answers(who, ['company-map-entries']), 'done')).toEqual({})
    expect((await ask(who, 'GET', `/company-map-entries/${there['company-map-entries'].is.id}`)).body.about).toMatchObject({ state: 'waits' })
    expect(await w.t.admin`select 1 from company_map_entries where org_id = ${A()} and counts`).toEqual([] as never)
    await setUp()
  }, 60_000)

  test('a token of an admin does everything but what is for owners, or about a repository that they cannot open', async () => {
    const all = await answers(await everything(ctx.members.A.admin))
    expect(except(all, 'done')).toEqual({
      'read company-domain': '403 forbidden org.sso.manage',
      'change company-domain': '403 forbidden org.sso.manage',
      'read single-sign-on': '403 forbidden org.sso.manage',
      'read repository-wikis': NOT_THERE,
      'change repository-wikis': NOT_THERE,
      'change ai-hosted-model': '403 forbidden billing.manage',
      'change skills-library': '403 forbidden',
      'change real-test-data': '403 forbidden test_data.real',
      'read security-projects': NOT_THERE,
      'change security-projects': NOT_THERE,
      'read security-searches': NOT_THERE,
      'change security-searches': NOT_THERE,
      'change incident-agents': '400 validation_failed',
      'create incident-agents': '400 validation_failed',
    })
    await setUp()
  }, 60_000)

  test('a token of the organisation is an admin at most, also when an owner made it', async () => {
    const service = await token(ctx.members.A.owner, EVERYTHING, { role: 'admin' })
    expect(except(await answers(service), 'done')).toEqual({
      'read company-domain': '403 forbidden org.sso.manage',
      'change company-domain': '403 forbidden org.sso.manage',
      'read single-sign-on': '403 forbidden org.sso.manage',
      // where the Git host says who reads the code, there is nobody whom it could ask about
      'read repository-wikis': NOT_THERE,
      'change repository-wikis': NOT_THERE,
      'change ai-hosted-model': '403 forbidden billing.manage',
      'change skills-library': '403 forbidden',
      'change real-test-data': '403 forbidden test_data.real',
      // its runs have the rights of a person
      'change incident-agents': '403 forbidden',
      'delete incident-agents': '403 forbidden',
      'create incident-agents': '409 conflict',
    })
    await setUp()
  }, 60_000)
})

describe('another organisation', () => {
  test('its owner is told that nothing is there, for every kind and with every id', async () => {
    const grace = await token(ctx.members.B.owner, EVERYTHING, { orgId: B() })
    // the address of the first organisation, with a token of the second
    expect(except(await answers({ ...grace, orgId: A() }), NOT_THERE)).toEqual({})
    expect((await ask({ ...grace, orgId: A() }, 'GET', '')).status).toBe(404)
    expect((await ask({ ...grace, orgId: A() }, 'POST', '/check', { settings: [] })).status).toBe(404)
    // the own address, with the ids of the first
    const several = SETTINGS_KIND_NAMES.filter((kind) => there[kind].is.id !== 'org' && !settingsKind(kind).named)
    expect(several.length).toBeGreaterThan(35)
    expect(except(await answers(grace, several, ['read', 'change', 'delete']), NOT_THERE)).toEqual({})
    // and what would point at something of the first
    const pointing = several.filter((kind) => there[kind].create && Object.keys(settingsKind(kind).refs ?? {}).some((ref) => /^[0-9a-f-]{36}$/.test(String(there[kind].create![ref]))))
    expect(pointing.length).toBeGreaterThan(5)
    expect(Object.values(await answers(grace, pointing, ['create'])).filter((answer) => answer !== NOT_THERE && answer !== '400 validation_failed')).toEqual([])
  }, 60_000)
})

/** What a token may make stricter with the scope of the area alone. */
const TIGHTENS: Partial<Record<SettingsKind, { to: Record<string, unknown>; back: Record<string, unknown> }>> = {
  'plugin-rules': { to: { allowed: 'list' }, back: { allowed: 'all' } },
  'plugin-marketplaces': { to: { standing: 'forbidden' }, back: { standing: 'allowed' } },
}

describe('the scopes of the token', () => {
  beforeAll(async () => {
    // with it the Git host would say who sees a repository
    ONLY_BACK.add('git')
    await setUp()
  })
  const ofArea = (area: SettingsArea) => SETTINGS_KIND_NAMES.filter((kind) => settingsKind(kind).area === area)
  for (const area of SETTINGS_AREAS) {
    const { read: reads, write: writes } = settingsScopes(area)
    test(`${area}: a token reads with ${reads}, writes with ${writes}, and needs nothing besides`, async () => {
      // a person makes a few tokens an hour, and has twenty at most
      w.clock.now += 3_600_000
      await w.t.admin`delete from api_tokens where user_id = ${ctx.members.A.owner.userId} and id <> ${(await everything()).id}`
      const refusedFor = async (who: Token, kind: SettingsKind, what: Doing) => {
        const { status, body } = await doing(who, kind, what)
        return [kind, what, status, body?.error?.code, body?.error?.details]
      }
      const reader = await token(ctx.members.A.owner, [reads])
      expect(except(await answers(reader, ofArea(area), ['read']), 'done')).toEqual({})
      for (const kind of ofArea(area))
        for (const what of settingsKind(kind).may) expect(await refusedFor(reader, kind, what)).toEqual([kind, what, 403, 'forbidden', { requiredScopes: [writes] }])
      const isProtected = ofArea(area).filter((kind) => settingsKind(kind).isProtected)
      const writer = await token(ctx.members.A.owner, [writes])
      for (const other of SETTINGS_AREAS.filter((a) => a !== area)) {
        const [kind] = ofArea(other)
        expect(await refusedFor(writer, kind!, 'read')).toEqual([kind, 'read', 403, 'forbidden', { requiredScopes: [settingsScopes(other).read] }])
        expect(await refusedFor(writer, kind!, 'change')).toEqual([kind, 'change', 403, 'forbidden', { requiredScopes: [settingsScopes(other).write] }])
      }
      for (const kind of isProtected) {
        const tighter = TIGHTENS[kind]
        // these may be made stricter without it, and the way back needs it
        const { status, body } = tighter ? await ask(writer, 'PATCH', `/${kind}/${there[kind].is.id}`, { value: tighter.back }, { 'if-match': (await change(writer, kind, there[kind].is.id, tighter.to)).etag }) : await doing(writer, kind, 'change')
        expect([kind, 'change', status, body?.error?.code, body?.error?.details]).toEqual([kind, 'change', 403, 'forbidden', { requiredScopes: ['settings_protected:write'] }])
      }
      const all = isProtected.length > 0 ? await token(ctx.members.A.owner, [writes, 'settings_protected:write']) : writer
      expect(except(await answers(all, ofArea(area)), 'done')).toEqual({})
    }, 60_000)
  }
})

test('what can only be written stands in no table as it was sent, and says nothing when it is read', async () => {
  const secrets = guardedValues()
  expect(secrets.length).toBeGreaterThan(10)
  const tables = await w.t.admin<{ name: string }[]>`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`
  const found: string[] = []
  for (const { name } of tables) {
    const rows = await w.t.admin.unsafe<{ all: string }[]>(`select t::text as all from "${name}" t where t::text ~ $1`, [secrets.join('|')])
    if (rows.length > 0) found.push(name)
  }
  expect(found).toEqual([])
  // each field that can only be written is missing in what is read, and is named in the list of kinds
  const { kinds } = (await ask(await everything(), 'GET', '')).body as { kinds: { kind: SettingsKind; writeOnly: string[] }[] }
  for (const { kind, writeOnly } of kinds) for (const field of writeOnly) expect([kind, field, Object.hasOwn(there[kind].is.value, field)]).toEqual([kind, field, false])
  expect(kinds.filter((k) => k.writeOnly.length > 0).length).toBeGreaterThan(10)
})
