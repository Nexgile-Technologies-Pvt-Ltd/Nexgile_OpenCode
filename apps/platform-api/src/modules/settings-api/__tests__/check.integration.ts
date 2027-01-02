/** `POST …/config/check` says what a whole set of settings would change, and changes nothing (CLI-10): against PostgreSQL, with every kind there is. */
import { afterAll, describe, expect, test } from 'bun:test'
import { DEFAULT_APPROVAL_POLICY, SETTINGS_KIND_NAMES, type CheckedAnswer, type CheckSettingsAnswer, type SettingsKind } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { closeOutside, KEYS, OUTSIDE, outsideDeps } from './outside.ts'
import { SAMPLES } from './samples.ts'
import { areaToken, ask, change, create, ctx, events, every, everything, openSettingsWorld, read, token, turn, w, type Token } from './settings-world.ts'

/** How often each question was asked of the database, by name. */
const asked = new Map<string, number>()
openSettingsWorld({ deps: outsideDeps, observer: { onQuery: (name) => void asked.set(name, (asked.get(name) ?? 0) + 1) } })
afterAll(closeOutside)

/** What every table holds, but for what a request leaves behind: when the token was used last, and its job. */
async function allTables(): Promise<Record<string, string>> {
  const tables = await w.t.admin<{ name: string }[]>`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`
  const out: Record<string, string> = {}
  for (const { name } of tables) {
    if (name === 'api_tokens' || name === 'rate_limits') continue
    const [row] = await w.t.admin.unsafe<{ all: string }[]>(`select count(*) || ':' || coalesce(sum(hashtextextended(t::text, 0)), 0) as all from "${name}" t`)
    out[name] = row!.all
  }
  return out
}
const check = async (settings: unknown[], whole: SettingsKind[] = [], who?: Token): Promise<CheckSettingsAnswer> => {
  const answer = await ask(who ?? (await everything()), 'POST', '/check', { settings, whole })
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, answer.text.slice(0, 500)])
  return answer.body
}

/** Their pages ask another system, or write in a transaction of their own: what is asked for is compared with what is there, and not tried. */
const COMPARED: SettingsKind[] = [
  'approval-rules',
  'chat-programs',
  'comment-commands',
  'data-connections',
  'git',
  'git-connections',
  'git-sign-ins',
  'incident-agents',
  'knowledge-connections',
  'outside-actions',
  'person-sources',
  'public-code',
  'publish-targets',
  'repository-templates',
  'repository-wikis',
  'reviews',
  'security',
  'security-projects',
  'security-searches',
  'security-sources',
  'signing-keys',
  'ticket-starts',
]

describe('what a set of settings would change', () => {
  test('each kind: made, changed and deleted, and nothing of it stays in any table', async () => {
    const who = await everything()
    const settings: Record<string, unknown>[] = []
    const expected: Partial<CheckedAnswer>[] = []
    const ends: { kind: SettingsKind; id: string; gone: true }[] = []
    for (const kind of SETTINGS_KIND_NAMES) {
      const one = await (SAMPLES[kind] ?? OUTSIDE[kind])!()
      const { may } = settingsKind(kind)
      const is = one.create ? await create(who, kind, one.create) : await read(who, kind, one.id)
      if (may.includes('change') && one.change) {
        const to = typeof one.change === 'function' ? one.change(is.value) : one.change
        if (Object.keys(to).length > 0) {
          settings.push({ kind, id: is.id, value: to })
          expected.push({ kind, id: is.id, what: 'change', problem: null })
        }
      }
      if (may.includes('delete')) {
        ends.unshift({ kind, id: is.id, gone: true })
      }
    }
    // the other way round, because what belongs to something goes with it: a repository with its connection
    settings.push(...ends)
    expected.push(...ends.map(({ kind, id }) => ({ kind, id, what: 'delete' as const, problem: null })))
    const [before, rows] = [await allTables(), await events()]
    const { settings: answers, changes, problems } = await check(settings)
    const found = answers.map(({ kind, id, what, problem }) => ({ kind, id: id!, what, problem }))
    expect(found).toEqual(expected as typeof found)
    expect({ changes, problems }).toEqual({ changes: settings.length, problems: 0 })
    expect(await allTables()).toEqual(before)
    expect(await events()).toEqual(rows)
    // all the others were done and taken back
    expect([...new Set(answers.filter((a) => !a.isTried).map((a) => a.kind))].sort()).toEqual(COMPARED)
  }, 240_000)

  test('what cannot be tried is looked at as far as nobody outside is asked', async () => {
    const connection = { provider: 'gitlab', baseUrl: 'https://gitlab.test', label: 'Not made', access: { token: KEYS.gitlab } }
    const { settings } = await check([
      { kind: 'git-connections', value: { ...connection, provider: 'github' } },
      { kind: 'git-connections', value: { ...connection, access: undefined } },
      { kind: 'git-connections', value: connection },
    ])
    expect(settings.map((s) => [s.what, s.isTried, (s.problem?.details as { path: string }[] | undefined)?.[0]?.path])).toEqual([
      ['create', false, 'body.value.provider'],
      ['create', false, 'body.value.access'],
      ['create', false, undefined],
    ])
  })

  test('a name of the question counts inside a value and in a list too, and one that stands nowhere is refused with its place', async () => {
    const { userId } = ctx.members.A.editor
    const template = (approvers: string[], steps: string[]) => ({ kind: 'approval-templates' as const, value: { name: 'By name', policy: { ...DEFAULT_APPROVAL_POLICY, approvers, steps: [{ id: 'first', name: 'First', order: 1, approverRoles: [], approvers: steps, required: 1 }] } } })
    const eddie = { kind: 'members' as const, id: userId, as: 'eddie', value: {} }
    const { settings } = await check([eddie, template(['@eddie'], ['@eddie']), template(['@eddie'], ['@nobody'])])
    expect(settings.map((s) => [s.what, s.isTried, s.problem?.details ?? null])).toEqual([
      ['nothing', true, null],
      ['create', true, null],
      ['nothing', false, [{ path: 'body.value.policy.steps[].approvers', message: 'names @nobody, which stands nowhere before it' }]],
    ])
  })

  test('new settings that point at each other by a name of the question are tried one after the other, and none of them is there afterwards', async () => {
    const who = await everything()
    const before = await allTables()
    const { settings, changes, problems } = await check([
      { kind: 'groups', as: 'platform', value: { name: 'Platform team', description: '', people: [] } },
      { kind: 'roles', as: 'readers', value: { name: 'Readers of the log', description: '', madeFrom: 'viewer', rights: ['audit.read'] } },
      { kind: 'role-holders', value: { roleId: '@readers', holder: 'group', holderId: '@platform' } },
      { kind: 'group-budgets', value: { groupId: '@platform', share: 'shared', work: 'all', period: 'month', amountUsd: 600, warnPercent: 80, ownerId: null } },
    ])
    expect(settings.map((s) => [s.kind, s.as, s.what, s.problem, s.isTried])).toEqual([
      ['groups', 'platform', 'create', null, true],
      ['roles', 'readers', 'create', null, true],
      ['role-holders', null, 'create', null, true],
      ['group-budgets', null, 'create', null, true],
    ])
    expect({ changes, problems }).toEqual({ changes: 4, problems: 0 })
    // the name stays a name in the answer: the id that it had for a moment says nothing
    expect(settings[2]!.differences).toContainEqual({ field: 'roleId', from: null, to: '@readers', isSecret: false })
    expect(settings.every((s) => s.id === null)).toBe(true)
    expect(await allTables()).toEqual(before)
    expect((await every(who, 'groups')).some((g) => g.value.name === 'Platform team')).toBe(false)
  })

  test('a name that stands nowhere before it, an id that is not there, a missing value: each is said at its line, and the others are answered', async () => {
    const { settings, changes, problems } = await check([
      { kind: 'role-holders', value: { roleId: '@later', holder: 'group', holderId: '@later' } },
      { kind: 'groups', id: crypto.randomUUID(), value: { description: 'of nobody' } },
      { kind: 'groups', id: 'no-id', value: { description: 'of nobody' } },
      { kind: 'repository-wikis', id: 'no-id', value: { isOn: true } },
      { kind: 'groups', gone: true },
      { kind: 'groups', value: { name: '', description: '', people: [] } },
      { kind: 'groups', value: { name: 'Fine', description: '', people: [], colour: 'red' } },
      { kind: 'groups' },
      { kind: 'members', value: { role: 'viewer' } },
      { kind: 'time-zone', gone: true },
      { kind: 'groups', value: { name: 'Fine', description: '', people: [] } },
    ])
    expect(settings.map((s) => [s.what, s.problem?.code ?? null, (s.problem?.details as { path?: string }[] | null)?.[0]?.path ?? null])).toEqual([
      ['nothing', 'validation_failed', 'body.value.roleId'],
      ['nothing', 'not_found', null],
      ['nothing', 'not_found', null],
      ['nothing', 'not_found', null],
      ['delete', 'validation_failed', 'body.id'],
      ['create', 'validation_failed', 'body.value.name'],
      ['create', 'validation_failed', 'body.value.colour'],
      ['nothing', 'validation_failed', 'body.value'],
      ['create', 'method_not_allowed', null],
      ['delete', 'method_not_allowed', null],
      ['create', null, null],
    ])
    expect({ changes, problems }).toEqual({ changes: 1, problems: 10 })
  })

  test('what is there already is found by its name, and only the difference is said; a secret is never shown', async () => {
    const who = await everything()
    const people = [ctx.members.A.owner.userId, ctx.members.A.editor.userId].sort()
    const made = await create(who, 'groups', { name: 'Found by its name', description: 'as it was', people })
    await create(who, 'secrets', { kind: 'env', name: 'KNOWN_KEY', value: 'the-old-value-of-it' })
    const asked = [
      { kind: 'groups', value: { name: 'Found by its name', description: 'as it is now' } },
      { kind: 'groups', id: made.id, value: { description: 'as it is now' } },
      { kind: 'groups', id: made.id, value: { people: [...people].reverse() } },
      { kind: 'secrets', value: { kind: 'env', name: 'KNOWN_KEY', value: 'a-new-value-of-it' } },
    ]
    const answer = await check(asked)
    expect(answer.settings.map((s) => [s.what, s.id, s.differences])).toEqual([
      ['change', made.id, [{ field: 'description', from: 'as it was', to: 'as it is now', isSecret: false }]],
      ['nothing', made.id, []],
      // the order of people says nothing
      ['nothing', made.id, []],
      ['change', expect.any(String), [{ field: 'value', from: null, to: null, isSecret: true }]],
    ])
    expect(JSON.stringify(answer)).not.toContain('value-of-it')
    expect({ changes: answer.changes, problems: answer.problems }).toEqual({ changes: 2, problems: 0 })
  })

  test('whole kinds: what the set does not name would be deleted, and what may not be deleted is left alone', async () => {
    const who = await everything()
    const keep = await create(who, 'groups', { name: 'Kept', description: '', people: [] })
    const others = (await every(who, 'groups')).filter((g) => g.id !== keep.id).map((g) => g.id)
    const before = await allTables()
    const answer = await check([{ kind: 'groups', value: { name: 'Kept', description: '', people: [] } }], ['groups', 'time-zone'])
    expect(answer.settings[0]).toMatchObject({ kind: 'groups', id: keep.id, what: 'nothing' })
    expect(answer.settings.slice(1).map((s) => [s.kind, s.id, s.what]).sort()).toEqual(others.map((id) => ['groups', id, 'delete']).sort())
    expect(await allTables()).toEqual(before)
  })

  test('a group of the directory is none that a whole set could name: it stays, and is no problem', async () => {
    const who = await everything()
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into org_directory_groups (id, org_id, external_id, display_name) values (${id}, ${ctx.orgA.id}, ${id}, 'From the directory')`
    const mine = await create(who, 'groups', { name: 'From the DIRECTORY too', description: '', people: [] })
    const { settings, problems } = await check([], ['groups'])
    expect([settings.some((s) => s.id === id), settings.some((s) => s.id === mine.id && s.what === 'delete'), problems]).toEqual([false, true, 0])
    // one that is named is refused as on the page, and a group of its name may be made beside it
    const named = await check([{ kind: 'groups', id, gone: true }, { kind: 'groups', value: { name: 'From the directory', description: '', people: [] } }])
    expect(named.settings.map((s) => [s.what, s.problem?.details ?? null])).toEqual([['delete', { reason: 'from_directory' }], ['create', null]])
    await w.t.admin`delete from org_directory_groups where id = ${id}`
  })

  test('END-5: one of many is looked for by itself, and a list is read once while nothing is tried', async () => {
    const who = await everything()
    const groups = []
    for (let i = 0; i < 12; i++) groups.push(await create(who, 'groups', { name: `One of many ${i}`, description: '', people: [] }))
    const member = { kind: 'members', id: ctx.members.A.viewer.userId, value: { role: 'viewer' } }
    asked.clear()
    const { settings } = await check([...groups.map((g, i) => ({ kind: 'groups', id: g.id, value: { name: `One of many ${i}` } })), member])
    expect(settings.map((s) => [s.what, s.problem])).toEqual(Array(13).fill(['nothing', null]))
    expect([asked.get('studio.groups.list') ?? 0, asked.get('studio.groups.get'), asked.get('orgs.members_list')]).toEqual([0, 12, 1])

    const roles = []
    for (let i = 0; i < 4; i++) roles.push(await create(who, 'roles', { name: `Role of many ${i}`, description: '', madeFrom: 'viewer', rights: [] }))
    const [first, second, third, fourth] = roles.map((r, i) => ({ kind: 'roles', id: r.id, value: { name: `Role of many ${i}` } }))
    asked.clear()
    expect((await check([first, second, third, fourth])).settings.map((s) => s.what)).toEqual(Array(4).fill('nothing'))
    expect(asked.get('own_roles.list')).toBe(1)
    // what was tried before counts for what comes after it
    const taken = await check([first, { ...second, value: { name: 'Another name' } }, { ...third, value: { name: 'Another name' } }, fourth])
    expect(taken.settings.map((s) => [s.what, s.problem === null])).toEqual([['nothing', true], ['change', true], ['change', false], ['nothing', true]])
  })

  test('what a refused one did before it was refused is taken back too, so the next one finds everything as it is', async () => {
    const [group, other] = [await create(await everything(), 'groups', { name: 'Half done', description: '', people: [] }), 'Has the name for a moment']
    const { settings } = await check([
      // the name goes first, and then somebody who is no member
      { kind: 'groups', id: group.id, value: { name: other, people: [crypto.randomUUID()] } },
      { kind: 'groups', value: { name: other, description: '', people: [] } },
      { kind: 'groups', id: group.id, value: { description: '' } },
    ])
    expect(settings.map((s) => [s.what, s.problem === null, s.id])).toEqual([['change', false, group.id], ['create', true, null], ['nothing', true, group.id]])
  })

  test('of whole kinds that point at each other the one that points goes first', async () => {
    const who = await everything()
    const group = await create(who, 'groups', { name: 'Goes with its budget', description: '', people: [] })
    const budget = await create(who, 'group-budgets', { groupId: group.id, share: 'shared', work: 'all', period: 'month', amountUsd: 600, warnPercent: 80, ownerId: null })
    const { settings } = await check([], ['groups', 'group-budgets'])
    const at = (id: string) => settings.findIndex((s) => s.id === id)
    expect(settings.filter((s) => s.problem)).toEqual([])
    expect([at(budget.id) >= 0, at(budget.id) < at(group.id)]).toEqual([true, true])
  })

  test('a token that may not read a kind hears nothing of it; one that may only read it hears the difference, and nothing is tried', async () => {
    const group = await create(await everything(), 'groups', { name: 'Not for every token', description: 'as it is', people: [] })
    const asked = [{ kind: 'groups', id: group.id, value: { description: 'other' } }]
    const none = await check(asked, [], await areaToken(ctx.members.A.owner, 'budgets', 'write'))
    expect(none.settings).toMatchObject([{ what: 'nothing', differences: [], problem: { code: 'forbidden', details: { requiredScopes: ['settings_people:read'] } } }])
    const reads = await check(asked, [], await areaToken(ctx.members.A.owner, 'people', 'read'))
    expect(reads.settings).toMatchObject([{ what: 'change', differences: [{ field: 'description', from: 'as it is', to: 'other' }], problem: null, isTried: false }])
  })

  test('a person who may not set it is told so, and a switch that is off too, also where nothing is tried', async () => {
    const editor = await token(ctx.members.A.editor)
    const { settings } = await check([{ kind: 'git', value: { approveOwn: true } }, { kind: 'groups', value: { name: 'By an editor', description: '', people: [] } }], [], editor)
    expect(settings.map((s) => [s.kind, s.what, s.problem?.code])).toEqual([['git', 'change', 'forbidden'], ['groups', 'nothing', 'forbidden']])
    // the page goes on showing what is there, and takes nothing new
    const target = { ...(await OUTSIDE['publish-targets']!()).create, name: 'Another wiki' }
    expect(COMPARED).toContain('publish-targets')
    expect((await check([{ kind: 'publish-targets', value: target }])).settings).toMatchObject([{ what: 'create', problem: null }])
    try {
      await turn('specs.publishing', false)
      expect((await check([{ kind: 'publish-targets', value: target }])).settings).toMatchObject([{ what: 'create', problem: { code: 'feature_disabled', details: { flag: 'specs.publishing' } } }])
    } finally {
      await turn('specs.publishing', true)
    }
  })

  test('asking is not counted as changing: the limit of the page is there for the change itself', async () => {
    const who = await everything()
    const group = await create(who, 'groups', { name: 'Asked about often', description: '', people: [] })
    const settings = Array.from({ length: 200 }, (_, i) => ({ kind: 'groups', id: group.id, value: { description: `number ${i}` } }))
    expect((await check(settings)).problems).toBe(0)
    await change(who, 'groups', group.id, { description: 'and then changed' })
  })

  test('the same set written and then checked has nothing left to do', async () => {
    const who = await everything()
    const all: unknown[] = []
    for (const kind of SETTINGS_KIND_NAMES) for (const { id, value } of await every(who, kind)) all.push({ kind, id, value })
    expect(all.length).toBeGreaterThan(SETTINGS_KIND_NAMES.length)
    const rows = await events()
    let settings: CheckedAnswer[] = []
    for (let i = 0; i < all.length; i += 200) settings = [...settings, ...(await check(all.slice(i, i + 200))).settings]
    expect(settings.filter((s) => s.what !== 'nothing' || s.problem || s.differences.length > 0)).toEqual([])
    expect(await events()).toEqual(rows)
  }, 120_000)
})
