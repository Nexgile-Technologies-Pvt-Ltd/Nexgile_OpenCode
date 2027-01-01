/**
 * CLI-10: an empty organisation is brought to the state of another one with a token and nothing else, by the program that the guide shows
 * (`scripts/settings-file.ts`). What it cannot bring over stands here, line by line, with the reason that the platform gives.
 */
import { afterAll, expect, test } from 'bun:test'
import { SETTINGS_KIND_NAMES, type SettingsKind } from '@nexgile/platform-client'
import { checkSettings, readSettings, sender, writeSettings, type Entry, type Line, type Send, type SettingsFile } from '../../../../../../scripts/settings-file.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { assignPlan } from '../../usage/plans.ts'
import { closeOutside, KEYS, OUTSIDE, outsideDeps } from './outside.ts'
import { project, SAMPLES, type Sample } from './samples.ts'
import { A, app, ask, B, ctx, events, everything, EVERYTHING, openSettingsWorld, read, token, type Token, change, create, w } from './settings-world.ts'

openSettingsWorld({ deps: outsideDeps })
afterAll(closeOutside)

/** The program sends to this platform; when it is told to wait, the clock of the test goes on. */
const program = (who: Token): Send =>
  sender({ url: 'https://platform.test', org: who.orgId, token: who.token, wait: async (ms) => void (w.clock.now += ms) }, (async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url)
    const { status, text, headers } = await app.call(null, init.method!, pathname + search, init.body ? JSON.parse(String(init.body)) : undefined, Object.fromEntries(new Headers(init.headers).entries()))
    return new Response(status === 204 ? null : text, { status, headers })
  }) as unknown as typeof fetch)
/** These close others: nobody would see what the token cannot read then. */
const CLOSES: Record<string, Record<string, unknown>> = { 'ai-use': {}, git: {} }
/** What a person does besides: whoever was invited comes, and GitHub is connected, which shows the same repositories. */
async function comes(file: SettingsFile): Promise<void> {
  for (const { is, value } of file.settings.filter((s) => s.kind === 'members' && s.value!.role !== 'owner')) {
    await w.t.admin`insert into memberships (org_id, user_id, role) select ${B()}, id, ${value!.role as string} from users where primary_email = ${is!}`
  }
  await w.t.admin`delete from invitations where org_id = ${B()} and email in (select u.primary_email from users u join memberships m on m.user_id = u.id where m.org_id = ${B()})`
  const ids = await w.t.admin<{ id: string }[]>`select id from git_installations where org_id = ${A()} and provider = 'github'`
  for (const { id } of ids) {
    const next = Bun.randomUUIDv7()
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      select ${next}, ${B()}, provider, external_id || '9', account_login, account_type, repository_selection, created_at, updated_at from git_installations where id = ${id}`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      select gen_random_uuid(), ${B()}, ${next}, provider, external_id || '9', full_name, default_branch, private, html_url, clone_url, synced_at from repositories where installation_id = ${id}`
  }
}
const ENV = { GITLAB: KEYS.next, PEOPLE: KEYS.people, APPLICATION: KEYS.otherApplication, FIGMA: KEYS.figma, WIKI: KEYS.wiki, SONAR: KEYS.sonar, SECRET: guardedValue() }
/** What nobody can read back, as a person adds it to the file. */
function withKeys(file: SettingsFile): SettingsFile {
  const keys = ({ kind, value = {} }: Entry): Entry['value'] => {
    if (kind === 'git-connections') return { access: { token: value.label === 'GitLab for people' ? 'env:PEOPLE' : 'env:GITLAB' } }
    if (kind === 'git-sign-ins') return { clientSecret: 'env:APPLICATION' }
    if (kind === 'secrets') return { value: 'env:SECRET' }
    if (kind === 'ai-connections') return { apiKey: 'env:SECRET' }
    if (kind === 'knowledge-connections') return { credential: { token: 'env:FIGMA' } }
    if (kind === 'publish-targets') return { credential: { token: 'env:WIKI' } }
    if (kind === 'data-connections') return { secret: { password: 'env:SECRET' } }
    if (kind === 'security-sources') return { key: 'env:SONAR' }
    return {}
  }
  return { ...file, settings: file.settings.map((s) => ({ ...s, value: { ...s.value, ...keys(s) } })) }
}
const plain = (lines: Line[]) => lines.filter((l) => l.what !== 'nothing' || l.problem)

/** What a check can know: nobody outside is asked, so it does not say which repositories a Git server will show, nor whether a key is right. */
const inOne = (lines: Line[]): string[][] => lines.filter(({ kind }) => kind in SAMPLES && !['members', 'comment-commands', 'reviews', 'repository-wikis'].includes(kind)).map(({ kind, name, what, problem }) => [kind, name, problem ? 'left' : String(what)])
const byKind = (lines: Line[]) => Object.fromEntries([...Map.groupBy(lines, (l) => l.kind)].map(([kind, all]) => [kind, [...new Set(all.map((l) => l.problem!))].sort()]))

test('an empty organisation becomes like another one, and a second run finds nothing to do', async () => {
  const from = await everything()
  for (const [kind, sample] of Object.entries({ ...SAMPLES, ...OUTSIDE }) as [SettingsKind, () => Promise<Sample>][]) {
    const one = await sample()
    const id = one.create ? (await create(from, kind, one.create)).id : one.id!
    const to = CLOSES[kind] ?? (typeof one.change === 'function' ? one.change((await read(from, kind, id)).value) : one.change)
    if (to) await change(from, kind, id, to)
    w.clock.now += 2_000
  }
  const file = await readSettings(program(from))
  expect(file.left).toBeUndefined()
  expect([...new Set(file.settings.map((s) => s.kind))].sort()).toEqual([...SETTINGS_KIND_NAMES].sort())
  // no id of the first organisation is left, except of what is no setting; and no key
  const text = JSON.stringify(file)
  for (const key of Object.values(KEYS)) expect(text).not.toContain(key)
  // read and written back: nothing changes, and the audit log gets no row
  const before = await events()
  expect(plain(await writeSettings(program(from), file))).toEqual([])
  expect(plain(await checkSettings(program(from), file))).toEqual([])
  expect(await events()).toEqual(before)

  // the address of an organisation is its own
  delete file.settings.find((s) => s.kind === 'organization')!.value!.slug
  // projects and workspaces are no settings: whoever makes them there puts their ids into the file, and an agent for incidents gets a workspace of its own
  for (const { kind, value = {} } of file.settings) {
    if (kind === 'automations') value.projectId = await project('AUTB', B(), ctx.members.B.owner)
    if (kind !== 'incident-agents') continue
    value.projectIds = [await project('INCB', B(), ctx.members.B.owner)]
    delete value.workspaceId
  }
  await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: B(), planId: 'sso-test', overrides: {}, operator: 'test' })
  const to = await token(ctx.members.B.owner, EVERYTHING, { orgId: B() })
  const [none, options] = [await events(B()), { env: ENV, invite: true }]
  const asked = await checkSettings(program(to), withKeys(file), options)
  expect(await events(B())).toEqual(none)
  const first = await writeSettings(program(to), withKeys(file), options)
  expect(inOne(asked)).toEqual(inOne(first))
  expect(asked.filter((l) => l.kind === 'members').map((l) => l.problem ? 'left' : String(l.what))).toEqual(['left', ...Array.from({ length: 10 }, () => 'invite')])
  expect(asked.find((l) => l.kind === 'git-connections')).toMatchObject({ problem: expect.stringContaining('a person installs the app there') })
  await comes(file)
  const second = await writeSettings(program(to), withKeys(file), options)
  // everything that is left has its reason, and stands with it in the list of what a token can set
  const start = 'is not there, and a token cannot make it: '
  const left = second.filter((l) => l.problem)
  expect(byKind(left)).toEqual({
    members: [`${start}nobody becomes a member without wanting to: invite them`],
    'network-systems': [`${start}the systems are written in the file of the relay`],
    'chat-programs': [`${start}a chat program asks the person who connects it, in the browser`],
    'chat-rooms': [`${start}a channel stands here as soon as somebody writes to the agent there`],
    'knowledge-sources': [`${start}a library is added on the page, which counts first what would be copied; and a person says when files go for good, or with their library`],
    'person-sources': [`${start}such a system stands here as soon as a workspace has it`],
    'security-projects': [`${start}the projects are what the scanner shows`],
    'ticket-starts': [`${start}every connected tracker of a project has these settings from the start`],
    // the one server that cannot be asked, made up without a name to sign in with
    'git-connections': ['The connection could not be validated. (username a generic connection needs the user name of its token) [400 validation_failed] Never read back, and not in the file: cloneUrls.'],
    repositories: [`${start}they are what the Git server shows: change it there. Only one of a server that cannot be asked can be taken away here`],
    'security-searches': [`${start}every repository has these settings from the start`],
    // systems that were made up for other tests, and that nobody answers for
    'knowledge-connections': expect.any(Array),
    'security-sources': [expect.stringContaining('address cannot be called from here')],
  })
  expect(left.find((l) => l.kind === 'members')?.name).toBe(ctx.members.A.owner.email)
  // and everything else is the same there as here
  const there = await readSettings(program(to))
  const { owner, admin, editor, viewer } = ctx.members.B
  there.settings = there.settings.filter((s) => s.kind !== 'members' || ![owner, admin, editor, viewer].some((p) => p.email === s.is))
  for (const { kind, value = {} } of there.settings) {
    if (kind === 'incident-agents') delete value.workspaceId
    if (kind === 'organization') delete value.slug
  }
  const values = (of: SettingsFile, kind: string) => of.settings.filter((s) => s.kind === kind && !left.some((l) => l.kind === kind && l.name === (s.is ?? s.value!.name ?? s.value!.label ?? s.value!.fullName ?? s.as))).map((s) => JSON.stringify(s.value)).sort()
  const all = (of: SettingsFile) => Object.fromEntries(SETTINGS_KIND_NAMES.map((kind) => [kind, values(of, kind)]))
  expect(all(there)).toEqual(all(file))
  const third = await writeSettings(program(to), withKeys(file), options)
  expect(plain(third).filter((l) => !l.problem)).toEqual([])
  expect(plain(third)).toEqual(second.filter((l) => l.problem))
}, 300_000)

test('what the file leaves out goes where it holds all of a kind, the pages say that it is kept in code, and a key is written again only when that is asked for', async () => {
  const who = await everything()
  const send = program(who)
  const [platform, old] = [await create(who, 'groups', { name: 'Platform in a file', description: '', people: [] }), await create(who, 'groups', { name: 'An old one', description: '', people: [] })]
  const secret = await create(who, 'secrets', { name: 'IN_A_FILE', kind: 'env', value: guardedValue() })
  const file = await readSettings(send, { only: ['groups', 'group-budgets', 'secrets'] })
  expect(file.settings.filter((s) => s.value && !['groups', 'group-budgets', 'secrets'].includes(s.kind))).toEqual([])
  const inFile = (name: string) => file.settings.find((s) => s.value?.name === name)!
  file.settings.splice(file.settings.indexOf(inFile('An old one')), 1)
  inFile('Platform in a file').value!.description = 'Runs the machines'
  file.settings.push({ kind: 'group-budgets', value: { groupId: `@${inFile('Platform in a file').as}`, share: 'shared', work: 'all', period: 'month', amountUsd: 600, warnPercent: 80, ownerId: null } })
  inFile('IN_A_FILE').value!.value = 'env:SECRET'
  const options = { whole: ['groups'], managed: true, env: ENV }

  // one that is left makes it unsure which one was meant, so nothing goes
  const unsure = { settings: [...file.settings, { kind: 'groups', as: 'other', value: { name: 'With a stranger', description: '', people: ['@nobody'] } }] }
  for (const lines of [await checkSettings(send, unsure, { whole: ['groups'], env: ENV }), await writeSettings(send, { settings: unsure.settings.slice(-1) }, { whole: ['groups'] })]) {
    expect(lines.find((l) => l.name === 'With a stranger')?.problem).toContain('@nobody')
    expect(lines.find((l) => l.name === 'An old one')).toMatchObject({ what: 'delete', problem: 'stays, because another one of its kind was left' })
  }

  const asked = await checkSettings(send, file, options)
  const [gone, changed, made] = [{ kind: 'groups', name: 'An old one', what: 'delete' }, { kind: 'groups', name: 'Platform in a file', what: 'change', changes: ['description:  → Runs the machines'] }, { kind: 'group-budgets', what: 'create' }] as const
  const of = (lines: Line[]): string[][] => plain(lines).map(({ kind, name, what }) => [what, kind, what === 'create' ? '' : name]).sort()
  expect(of(asked)).toEqual([gone, changed, { ...made, name: '' }].map(({ kind, name, what }) => [what, kind, name]).sort())
  expect(asked.find((l) => l.what === 'change')).toMatchObject(changed)
  expect((await read(who, 'groups', old.id)).value).toEqual(old.value)

  const written = await writeSettings(send, file, options)
  expect(of(written)).toEqual(of(asked))
  expect(written.find((l) => l.name === 'IN_A_FILE')).toMatchObject({ what: 'nothing', notAgain: ['value'] })
  expect((await ask(who, 'GET', `/groups/${old.id}`)).status).toBe(404)
  expect(await read(who, 'groups', platform.id)).toMatchObject({ value: { description: 'Runs the machines' }, managedByCode: { token: { id: who.id } } })
  expect((await read(who, 'secrets', secret.id)).managedByCode).toMatchObject({ token: { id: who.id } })

  const again = await writeSettings(send, file, { ...options, secrets: true })
  expect(plain(again)).toEqual([expect.objectContaining({ kind: 'secrets', name: 'IN_A_FILE', what: 'change', changes: ['value: written'] })])
  // without the value nothing is guessed
  const without = await writeSettings(send, file, { ...options, secrets: true, env: {} })
  expect(plain(without)).toEqual([expect.objectContaining({ kind: 'secrets', name: 'IN_A_FILE', problem: 'SECRET is not set in the environment' })])
}, 120_000)
