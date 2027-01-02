/**
 * PRQ-6 on PostgreSQL and the fake GitHub, part one: whose name an organisation puts on commits, the account that a person links for
 * it, and how their access is kept, renewed and ended (src/modules/git/person/, docs/security/person-git-tokens.md).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { registerPersonGitHooks, registerPersonGitJobs } from '../src/modules/git/person/jobs.ts'
import { HostAway } from '../src/modules/git/person/hosts.ts'
import { PersonGit, PERSON_COMMITS_FLAG } from '../src/modules/git/person/service.ts'
import { HOME, OFFICE, onlyFromOffice } from './helpers/address-list.ts'
import { githubWorld, type GitHubWorld } from './helpers/github-world.ts'
import { addMember, BASE, type OrgRef, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)
const HOUR = 3_600_000
const ACCOUNTS = '/api/v1/me/git-identities/accounts'

let g: GitHubWorld
let people: PersonGit
let removeHooks: () => void

const flag = async (enabled: boolean, key: string = PERSON_COMMITS_FLAG) => {
  await g.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await g.w.deps.flags.refresh()
}
const choose = async (identity: string, required?: boolean, orgId = g.org.id, who = g.members.admin) =>
  g.w.call(who, 'PUT', `/api/v1/orgs/${orgId}/git/settings`, { commits: { identity, ...(required === undefined ? {} : { required }) } })
const settings = async (who: Person, orgId = g.org.id) => (await g.w.call(who, 'GET', `/api/v1/orgs/${orgId}/git/settings`)).body

/** Links as `who`, through GitHub's page as `login`; `query` changes what the way back brings, `as` who comes back. */
async function link(who: Person, login = 'octo-owner', o: { orgId?: string; query?: Record<string, string>; as?: Person } = {}): Promise<{ location: string; url: URL }> {
  const res = await g.w.call(who, 'POST', ACCOUNTS, { orgId: o.orgId ?? g.org.id, baseUrl: g.fake.webUrl })
  if (res.status !== 200) throw new Error(`link answered ${res.status} ${res.text}`)
  const url = new URL(res.body.url as string)
  const page = new URL(url)
  page.searchParams.set('login', login)
  const back = new URL((await fetch(page, { redirect: 'manual' })).headers.get('location')!)
  for (const [k, v] of Object.entries(o.query ?? {})) v === '' ? back.searchParams.delete(k) : back.searchParams.set(k, v)
  const end = await g.w.fetch(back.toString(), { headers: { cookie: (o.as ?? who).cookie }, redirect: 'manual' })
  return { location: end.headers.get('location') ?? '', url }
}

type Row = { id: string; state: string; login: string; display_name: string; commit_email: string; sealed: number | null; renews_until: Date | null; renewing_until: Date | null }
const rowOf = async (who: Person, orgId = g.org.id): Promise<Row | undefined> =>
  ((await g.w.t.admin`select id, state, login, display_name, commit_email, length(tokens_encrypted) as sealed, renews_until, renewing_until from person_git_accounts where org_id = ${orgId} and user_id = ${who.userId}`) as Row[])[0]
const organisations = async (who: Person) => (await g.w.call(who, 'GET', '/api/v1/me/git-identities')).body.organisations as Array<Record<string, any>> | undefined
const access = (who: Person, refused: string | null = null, orgId = g.org.id) => people.accessOf({ orgId, userId: who.userId }, g.fake.webUrl, AbortSignal.timeout(10_000), refused)
const tokenOf = async (who: Person) => {
  const got = await access(who)
  if (!('token' in got)) throw new Error(`no access: ${got.needs}`)
  return got.token
}
/** Who was asked to link an account, and why. */
const asked = async () =>
  (await g.w.t.admin`select user_id as "userId", payload from notifications where type = 'git.account_needed' order by created_at, user_id`) as Array<{ userId: string; payload: { why: string; host: string } }>
const audits = async (action: string, userId: string) =>
  (await g.w.t.admin`select details, actor_type, org_id from audit_events where action = ${action} and target_id = ${userId} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; actor_type: string; org_id: string }>

beforeAll(async () => {
  g = await githubWorld({ jobs: (registry, w) => registerPersonGitJobs(registry, w.deps) })
  people = g.w.deps.personGit
  removeHooks = registerPersonGitHooks(people)
  expect((await g.install(g.members.admin, g.org.id)).location).toContain('installed=1')
}, 120_000)
afterAll(async () => {
  removeHooks?.()
  await people?.settled()
  await g?.close()
})
beforeEach(async () => {
  await flag(true)
  await people.settled()
  await g.w.t.admin`delete from person_git_accounts`
  await g.w.t.admin`delete from user_git_identities`
  await g.w.t.admin`delete from org_git_settings`
  await g.w.t.admin`delete from notifications where type = 'git.account_needed'`
  await g.w.t.admin`delete from email_outbox where template = 'git.account_needed'`
  g.fake.state.people.all.clear()
  // ten links in ten minutes for each person
  g.w.clock.now += 11 * 60_000
})

describe('whose name stands on commits', () => {
  test('is our bot by default, and an Admin chooses another one; others see the choice and no numbers', async () => {
    expect((await settings(g.members.admin)).commits).toEqual({ identity: 'bot', required: false, people: { linked: 0, total: 3 } })
    const res = await choose('person', true)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ agentReadsPersonAccess: false, commits: { identity: 'person', required: true, people: { linked: 0, total: 3 } } })
    expect((await settings(g.members.viewer)).commits).toEqual({ identity: 'person', required: true, people: null })
    expect((await audits('git.settings_changed', g.org.id)).at(-1)!.details).toEqual({ agent_reads_person_access: false, commit_identity: 'person', commit_identity_required: true })
    // saving the same once more changes nothing and is no event
    const before = (await audits('git.settings_changed', g.org.id)).length
    await choose('person', true)
    expect((await audits('git.settings_changed', g.org.id)).length).toBe(before)
    // one setting leaves the other as it is
    await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, { agentReadsPersonAccess: true })
    expect(await settings(g.members.admin)).toMatchObject({ agentReadsPersonAccess: true, commits: { identity: 'person', required: true } })
  })

  test('is not for an editor or a viewer to change, not for another organisation to see, and a wrong body changes nothing', async () => {
    for (const who of [g.members.editor, g.members.viewer]) expect((await choose('person', false, g.org.id, who)).status).toBe(403)
    const other = await g.newOrg('elsewhere')
    expect((await choose('person', false, g.org.id, other.owner)).status).toBe(404)
    for (const body of [{}, { commits: { identity: 'nobody' } }, { commits: { identity: 'bot', required: true } }, { commits: { identity: 'person', more: 1 } }, { commits: null }]) {
      expect((await g.w.call(g.members.admin, 'PUT', `/api/v1/orgs/${g.org.id}/git/settings`, body)).status).toBe(400)
    }
    expect((await settings(g.members.admin)).commits.identity).toBe('bot')
  })

  test('from an address that the organisation did not list, its Git accounts are neither shown nor changed (CTL-4)', async () => {
    await choose('person')
    const { editor } = g.members
    expect((await link(editor)).location).toContain('linked')
    const { id } = (await rowOf(editor))!
    const other = await g.newOrg('elsewhere-too')
    const from = (ip: string, who: Person, method: string, path: string, body?: unknown) => g.w.call(who, method, path, body, { 'x-test-ip': ip })
    const listed = async (ip: string) => ((await from(ip, editor, 'GET', '/api/v1/me/git-identities')).body.organisations as Array<{ id: string }> | undefined)?.map((org) => org.id) ?? []
    expect(await listed(HOME)).toEqual([g.org.id])
    await onlyFromOffice(g.w, g.org.id, 'on', [g.w])
    try {
      expect([await listed(HOME), await listed(OFFICE)]).toEqual([[], [g.org.id]])
      const begin = { orgId: g.org.id, baseUrl: g.fake.webUrl }
      expect([(await from(HOME, editor, 'POST', ACCOUNTS, begin)).body.error.code, (await from(OFFICE, editor, 'POST', ACCOUNTS, begin)).status]).toEqual(['address_refused', 200])
      expect((await from(HOME, editor, 'DELETE', `${ACCOUNTS}/${g.org.id}/${id}`)).body.error.code).toBe('address_refused')
      for (const [method, path, body] of [['POST', ACCOUNTS, begin], ['DELETE', `${ACCOUNTS}/${g.org.id}/${id}`, undefined]] as const) {
        const { status, text } = await from(HOME, other.owner, method, path, body)
        expect([status, text.includes('address')]).toEqual([404, false])
      }
      expect(await rowOf(editor)).toMatchObject({ id })
    } finally {
      await onlyFromOffice(g.w, g.org.id, null, [g.w])
    }
  })

  test('with the switch off no answer has any of it, and nothing of it can be asked for', async () => {
    await choose('person')
    await link(g.members.editor)
    await flag(false)
    const names = async () => Object.keys(await settings(g.members.admin)).sort()
    expect(await names()).toEqual(['agentReadsPersonAccess', 'repositories', 'updatedAt'])
    await flag(false, 'cloud.repository_rights')
    expect(await names()).toEqual(['agentReadsPersonAccess', 'updatedAt'])
    await flag(true, 'cloud.repository_rights')
    expect(await organisations(g.members.editor)).toBeUndefined()
    const refused = await choose('bot')
    expect([refused.status, refused.body.error?.code ?? refused.body.code]).toEqual([403, 'feature_disabled'])
    expect((await g.w.call(g.members.editor, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: g.fake.webUrl })).status).toBe(404)
    expect(await access(g.members.editor)).toEqual({ needs: 'not_linked' })
    // what was linked is there again when it is on again
    await flag(true)
    expect(await access(g.members.editor)).toHaveProperty('token')
  })
})

describe('asking people to link an account', () => {
  const REMIND = () => `/api/v1/orgs/${g.org.id}/git/settings/remind`
  const host = () => new URL(g.fake.webUrl).host

  test('happens when the organisation chooses their name, also to those who linked GitHub for what agents read, and never to a viewer', async () => {
    await choose('bot_with_person')
    expect(await asked()).toEqual([])
    await choose('person')
    expect((await asked()).map((a) => a.userId).sort()).toEqual([g.members.owner.userId, g.members.admin.userId, g.members.editor.userId].sort())
    expect((await asked())[0]!.payload).toEqual({ why: 'asked', host: host() })
    const mails = (await g.w.t.admin`select user_id from email_outbox where template = 'git.account_needed'`) as unknown[]
    expect(mails).toHaveLength(3)
  })

  test('an Owner or Admin reminds the others, nobody twice a day, and not who has linked an account', async () => {
    await choose('person')
    await link(g.members.editor)
    expect((await g.w.call(g.members.admin, 'POST', REMIND())).body).toEqual({ people: 0 })
    g.w.clock.now += 24 * HOUR
    expect((await g.w.call(g.members.owner, 'POST', REMIND())).body).toEqual({ people: 2 })
    expect((await asked()).slice(-2).map((a) => a.userId).sort()).toEqual([g.members.owner.userId, g.members.admin.userId].sort())
    expect((await g.w.call(g.members.owner, 'POST', REMIND())).body).toEqual({ people: 0 })
    // "twice" is for each organisation: a key is kept once for a person over all of theirs, so it names this one
    const keys = (await g.w.t.admin`select dedupe_key as key from notifications where type = 'git.account_needed'`) as Array<{ key: string }>
    expect(keys.every(({ key }) => key.startsWith(`git.account_needed:${g.org.id}:`))).toBe(true)
    for (const who of [g.members.editor, g.members.viewer]) expect((await g.w.call(who, 'POST', REMIND())).status).toBe(403)
    await choose('bot')
    expect((await g.w.call(g.members.admin, 'POST', REMIND())).status).toBe(409)
  })

  test('happens once when GitHub takes their access no more', async () => {
    await choose('person')
    const who = g.members.editor
    await link(who)
    await g.w.t.admin`delete from notifications where type = 'git.account_needed'`
    g.fake.state.people.endAll('octo-owner')
    g.w.clock.now += 8 * HOUR
    expect(await access(who)).toEqual({ needs: 'ended' })
    expect(await access(who)).toEqual({ needs: 'ended' })
    expect(await asked()).toEqual([{ userId: who.userId, payload: { why: 'ended', host: host() } }])
  })
})

describe('linking an account', () => {
  test('keeps the access encrypted, with the name and the address that GitHub shows, and shows the person what is kept', async () => {
    await choose('person')
    const who = g.members.editor
    expect(await organisations(who)).toEqual([
      { id: g.org.id, slug: g.org.slug, name: expect.any(String), personal: false, identity: 'person', required: false, places: [{ provider: 'github', baseUrl: g.fake.webUrl, host: new URL(g.fake.webUrl).host, canSignIn: true, person: null, accountId: null, state: null, linkedAt: null }] },
    ])
    const { location, url } = await link(who)
    expect(location).toBe('/account/git-accounts?linked=github&for=commits')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: g.fake.clientId, scope: 'offline_access', code_challenge_method: 'S256', allow_signup: 'false' })
    const row = (await rowOf(who))!
    expect(row).toMatchObject({ state: 'valid', login: 'octo-owner', display_name: 'Octo Owner', commit_email: 'owner@octo.test' })
    expect(row.sealed).toBeGreaterThan(80)
    expect((await organisations(who))![0]!.places[0]).toMatchObject({ person: { login: 'octo-owner', name: 'Octo Owner', email: 'owner@octo.test' }, accountId: row.id, state: 'valid' })
    // what agents read (BRN-4) knows the account too
    expect((await g.w.call(who, 'GET', '/api/v1/me/git-identities')).body.identities).toMatchObject([{ provider: 'github', login: 'octo-owner' }])
    expect((await settings(g.members.admin)).commits.people).toEqual({ linked: 1, total: 3 })
    expect((await audits('user.git_account_linked', who.userId)).at(-1)).toMatchObject({ details: { provider: 'github', keeps_access: true }, actor_type: 'user', org_id: g.org.id })
    expect(await tokenOf(who)).toMatch(/^ghu_/)
  })

  test('with "our bot, the person beside it" keeps the name only, and gives the access back at once', async () => {
    await choose('bot_with_person')
    const who = g.members.editor
    expect((await link(who)).location).toBe('/account/git-accounts?linked=github&for=commits')
    expect(await rowOf(who)).toMatchObject({ state: 'identity', sealed: null, renews_until: null, commit_email: 'owner@octo.test' })
    await people.settled()
    expect(g.fake.state.people.tokensOf('octo-owner')).toBe(0)
    expect(await access(who)).toEqual({ needs: 'not_linked' })
    expect((await settings(g.members.admin)).commits.people).toEqual({ linked: 1, total: 3 })
  })

  test('with our bot nothing can be linked and nothing is kept', async () => {
    expect((await g.w.call(g.members.editor, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: g.fake.webUrl })).status).toBe(404)
    expect(await organisations(g.members.editor)).toBeUndefined()
    // the choice changed while the person was at GitHub
    await choose('person')
    const res = await g.w.call(g.members.editor, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: g.fake.webUrl })
    const page = new URL(res.body.url)
    page.searchParams.set('login', 'octo-owner')
    const back = (await fetch(page, { redirect: 'manual' })).headers.get('location')!
    await choose('bot')
    // the sign-in that was begun went with the choice
    expect((await g.w.fetch(back, { headers: { cookie: g.members.editor.cookie }, redirect: 'manual' })).headers.get('location')).toBe('/account/git-accounts?error=state_invalid&for=commits')
    expect(await rowOf(g.members.editor)).toBeUndefined()
  })

  test('works once, for who began it, for 15 minutes, and only with a code of GitHub', async () => {
    await choose('person')
    const who = g.members.editor
    const refused = (code: string) => `/account/git-accounts?error=${code}&for=commits`
    expect((await link(who, 'octo-owner', { as: g.members.owner })).location).toBe(refused('state_invalid'))
    expect((await link(who, 'octo-owner', { query: { code: 'made-up' } })).location).toBe(refused('state_invalid'))
    expect((await link(who, 'octo-owner', { query: { code: '' } })).location).toBe(refused('state_invalid'))
    expect((await link(who, 'octo-owner', { query: { code: '', error: 'access_denied' } })).location).toBe(refused('cancelled'))
    expect((await link(who, 'octo-owner', { query: { state: `${Bun.randomUUIDv7()}.${'x'.repeat(43)}` } })).location).toBe(refused('state_invalid'))
    const url = new URL((await g.w.call(who, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: g.fake.webUrl })).body.url)
    const back = async () => (await g.w.fetch((await fetch(url, { redirect: 'manual' })).headers.get('location')!, { headers: { cookie: who.cookie }, redirect: 'manual' })).headers.get('location')
    g.w.clock.now += 16 * 60_000
    expect(await back()).toBe(refused('state_invalid'))
    expect(await rowOf(who)).toBeUndefined()
    expect((await link(who)).location).toBe('/account/git-accounts?linked=github&for=commits')
    expect(await back()).toBe(refused('state_invalid'))
  })

  test('GitHub that is away, or that does not know the App, links nothing and says so', async () => {
    await choose('person')
    for (const fault of [{ status: 502 }, { status: 200, body: { error: 'incorrect_client_credentials' } }]) {
      const end = g.fake.fault({ path: '/login/oauth/access_token', times: 1, ...fault })
      expect((await link(g.members.editor)).location).toBe('/account/git-accounts?error=host_unavailable&for=commits')
      end()
    }
    expect(await rowOf(g.members.editor)).toBeUndefined()
  })

  test('one GitHub account belongs to one person', async () => {
    await choose('person')
    await link(g.members.editor)
    expect((await link(g.members.admin)).location).toBe('/account/git-accounts?error=already_linked&for=commits')
    expect(await rowOf(g.members.admin)).toBeUndefined()
    await people.settled()
    // and the access that nobody keeps was given back
    expect(g.fake.state.people.tokensOf('octo-owner')).toBe(1)
  })

  test('somebody who keeps their address private commits with the one that GitHub makes for them; a name of any letters stays', async () => {
    await choose('person')
    const user = g.fake.state.user('octo-owner')!
    const was = user.name
    g.fake.state.people.hidesEmail.add('octo-owner')
    user.name = 'Zoë <Müller>\n'
    try {
      await link(g.members.editor)
      expect(await rowOf(g.members.editor)).toMatchObject({ display_name: 'Zoë Müller', commit_email: `5001+octo-owner@users.noreply.${new URL(g.fake.webUrl).hostname}` })
    } finally {
      user.name = was
      g.fake.state.people.hidesEmail.clear()
    }
  })

  test('nobody links for an organisation that they are not in, or at a server that it does not have', async () => {
    await choose('person')
    const other = await g.newOrg('stranger')
    expect((await g.w.call(other.owner, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: g.fake.webUrl })).status).toBe(404)
    expect((await g.w.call(g.members.editor, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: 'https://git.example.test' })).status).toBe(404)
    expect((await g.w.call(g.members.editor, 'POST', ACCOUNTS, { orgId: g.org.id })).status).toBe(400)
    expect((await g.w.call(g.members.editor, 'DELETE', `${ACCOUNTS}/${g.org.id}/${Bun.randomUUIDv7()}`)).status).toBe(404)
  })
})

describe('using the access', () => {
  test('renews it before it ends, once for everybody who asks at that moment', async () => {
    await choose('person')
    const who = g.members.editor
    await link(who)
    const first = await tokenOf(who)
    expect(await tokenOf(who)).toBe(first)
    g.w.clock.now += 8 * HOUR - 4 * 60_000
    const asked = () => g.fake.requests.filter((r) => r.path === '/login/oauth/access_token').length
    const before = asked()
    const got = await Promise.all(Array.from({ length: 12 }, () => tokenOf(who)))
    expect(new Set(got).size).toBe(1)
    expect(got[0]).not.toBe(first)
    expect(asked() - before).toBe(1)
    expect(g.fake.state.people.find(first)).toBeNull()
    expect(await rowOf(who)).toMatchObject({ state: 'valid', renewing_until: null })
  })

  test('one that GitHub refused before its time is renewed once; a renewal takes a new login and name along', async () => {
    await choose('person')
    const who = g.members.editor
    await link(who)
    const first = await tokenOf(who)
    const user = g.fake.state.user('octo-owner')!
    try {
      user.name = 'Octavia Owner'
      const second = await access(who, first)
      expect(second).toMatchObject({ account: { name: 'Octavia Owner', id: '5001' } })
      expect('token' in second && second.token).not.toBe(first)
      expect(await rowOf(who)).toMatchObject({ display_name: 'Octavia Owner' })
    } finally {
      user.name = 'Octo Owner'
    }
  })

  test('a renewal that GitHub refuses ends the account: the person links it again', async () => {
    await choose('person')
    const who = g.members.editor
    await link(who)
    g.fake.state.people.endAll('octo-owner')
    g.w.clock.now += 9 * HOUR
    expect(await Promise.all([access(who), access(who)])).toEqual([{ needs: 'ended' }, { needs: 'ended' }])
    expect(await rowOf(who)).toMatchObject({ state: 'ended', sealed: null })
    expect((await audits('user.git_account_ended', who.userId)).at(-1)).toMatchObject({ details: { provider: 'github', reason: 'ended' }, actor_type: 'system' })
    expect((await organisations(who))![0]!.places[0]).toMatchObject({ state: 'ended', person: { login: 'octo-owner' } })
    expect((await settings(g.members.admin)).commits.people.linked).toBe(0)
    await link(who)
    expect(await access(who)).toHaveProperty('token')
  })

  test('while GitHub is away the access stays, and the next one who asks renews it', async () => {
    await choose('person')
    const who = g.members.editor
    await link(who)
    g.w.clock.now += 9 * HOUR
    const end = g.fake.fault({ path: '/login/oauth/access_token', status: 503 })
    await expect(access(who)).rejects.toBeInstanceOf(HostAway)
    end()
    expect(await access(who)).toHaveProperty('token')
  })

  test('an organisation at GitHub that wants its own sign-in first is no end of the account', async () => {
    await choose('person')
    const who = g.members.editor
    await link(who)
    const token = await tokenOf(who)
    await people.noteRefused({ orgId: g.org.id, userId: who.userId }, g.fake.webUrl, 'an older one', 'sso')
    expect(await access(who)).toHaveProperty('token')
    await people.noteRefused({ orgId: g.org.id, userId: who.userId }, g.fake.webUrl, token, 'sso')
    expect(await access(who)).toEqual({ needs: 'sso' })
    await link(who)
    expect(await access(who)).toHaveProperty('token')
  })
})

describe('ending it', () => {
  const gone = async (who: Person, orgId = g.org.id) => {
    expect(await rowOf(who, orgId)).toBeUndefined()
    expect(await access(who, null, orgId)).toEqual({ needs: 'not_linked' })
    await people.settled()
    expect(g.fake.state.people.tokensOf('octo-owner')).toBe(0)
  }
  const linked = async (who: Person) => {
    await choose('person')
    expect((await link(who)).location).toContain('linked=github')
    return (await rowOf(who))!.id
  }

  test('the person unlinks it, here or everywhere, and GitHub is told', async () => {
    const who = g.members.editor
    const id = await linked(who)
    // nobody else can, and not under another organisation
    expect((await g.w.call(g.members.owner, 'DELETE', `${ACCOUNTS}/${g.org.id}/${id}`)).status).toBe(404)
    expect((await g.w.call(who, 'DELETE', `${ACCOUNTS}/${g.org.id}/${id}`)).status).toBe(204)
    await gone(who)
    expect((await audits('user.git_account_unlinked', who.userId)).at(-1)!.details).toEqual({ provider: 'github', reason: 'person' })
    await linked(who)
    expect((await g.w.call(who, 'DELETE', '/api/v1/me/git-identities/github')).status).toBe(204)
    await gone(who)
    expect((await g.w.call(who, 'GET', '/api/v1/me/git-identities')).body.identities).toEqual([])
  })

  test('it is gone here also when GitHub does not answer', async () => {
    const who = g.members.editor
    const id = await linked(who)
    const end = g.fake.fault({ path: /^\/applications\//, status: 503 })
    expect((await g.w.call(who, 'DELETE', `${ACCOUNTS}/${g.org.id}/${id}`)).status).toBe(204)
    await people.settled()
    end()
    expect(await rowOf(who)).toBeUndefined()
  })

  test('an account that is unlinked while its access is renewed stays unlinked', async () => {
    const who = g.members.editor
    const id = await linked(who)
    g.w.clock.now += 9 * HOUR
    const end = g.fake.fault({ path: '/login/oauth/access_token', status: 0, delayMs: 600 })
    const asked = access(who)
    await Bun.sleep(200)
    expect((await g.w.call(who, 'DELETE', `${ACCOUNTS}/${g.org.id}/${id}`)).status).toBe(204)
    expect(await asked).toEqual({ needs: 'not_linked' })
    end()
    await gone(who)
  })

  test('another choice of the organisation: with names only the access goes, with our bot everything', async () => {
    const who = g.members.editor
    await linked(who)
    await choose('bot_with_person')
    expect(await rowOf(who)).toMatchObject({ state: 'identity', sealed: null, login: 'octo-owner' })
    await people.settled()
    expect(g.fake.state.people.tokensOf('octo-owner')).toBe(0)
    // back again: nobody's access came back by itself, and the page asks for it
    await choose('person')
    expect(await access(who)).toEqual({ needs: 'not_linked' })
    expect((await organisations(who))![0]!.places[0]).toMatchObject({ state: 'identity' })
    await linked(who)
    await choose('bot')
    await gone(who)
    expect((await audits('user.git_account_unlinked', who.userId)).at(-1)!.details).toEqual({ provider: 'github', reason: 'setting' })
    // the account for what agents read is the person's own matter
    expect((await g.w.call(who, 'GET', '/api/v1/me/git-identities')).body.identities).toMatchObject([{ login: 'octo-owner' }])
  })

  test('the person leaves the organisation, or it is deleted', async () => {
    await choose('person')
    const guest = await g.w.signIn(`leaver-${Date.now()}@octo.test`)
    await addMember(g.w, g.org.id, guest, 'editor')
    await link(guest)
    expect((await g.w.call(g.members.owner, 'DELETE', `/api/v1/orgs/${g.org.id}/members/${guest.userId}`)).status).toBeLessThan(300)
    await gone(guest)
    expect((await audits('user.git_account_unlinked', guest.userId)).at(-1)).toMatchObject({ details: { provider: 'github', reason: 'left' }, actor_type: 'user' })
  })

  test('the daily job: sign-ins that nobody came back from, accounts that no choice needs, and renewals that end soon', async () => {
    const who = g.members.editor
    await linked(who)
    await g.w.call(g.members.owner, 'POST', ACCOUNTS, { orgId: g.org.id, baseUrl: g.fake.webUrl })
    await g.w.t.admin`update person_git_sign_ins set expires_at = now() - interval '1 minute'`
    await g.w.t.admin`update person_git_accounts set renews_until = now() + interval '3 days'`
    const before = await tokenOf(who)
    const run = async () => {
      const n = () => g.workerLines.filter((l) => l.includes('git.person_accounts_looked_after')).length
      const had = n()
      await g.w.t.db.system('jobs.claim', async (tx) => {
        // an organisation has one such job in a day
        await tx.named('test.sweep_of')`delete from jobs where kind = 'git.person_accounts.look_after'`
        await tx.named('test.sweep')`update jobs set status = 'queued', run_at = now(), finished_at = null, attempts = 0 where kind = 'git.person_accounts.sweep'`
      }, { name: 'test.sweep' })
      await g.until(15_000, async () => n() > had, 'the daily job')
    }
    await run()
    expect(((await g.w.t.admin`select count(*)::int as n from person_git_sign_ins`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect(await tokenOf(who)).not.toBe(before)
    expect((await rowOf(who))!.renews_until!.getTime()).toBeGreaterThan(Date.now() + 100 * 24 * HOUR)
    await g.w.t.admin`update org_git_settings set commit_identity = 'bot'`
    await run()
    await gone(who)
  })
})

test('no table, answer or log line has a token of anybody', async () => {
  await choose('person')
  await link(g.members.editor)
  g.w.clock.now += 9 * HOUR
  await access(g.members.editor)
  const { found, searched } = await g.scan()
  expect(found).toEqual([])
  expect(searched['table person_git_accounts']).toBe(1)
  expect(g.fake.state.people.issued.length).toBeGreaterThan(20)
})
