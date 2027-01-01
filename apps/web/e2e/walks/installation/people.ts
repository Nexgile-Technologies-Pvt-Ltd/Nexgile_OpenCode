/**
 * Who may do what in an installation for one customer (docs/cloud/single-customer.md#the-walk): people with every role come in through the company's own sign-in, and each of them asks the platform
 * from their own browser, past the pages. The rights themselves are tested with the platform; this shows that they hold in this mode too, through its front door and at both of its copies.
 */
import { type Browser, expect, type Page } from '@playwright/test'
import { createPlatformClient, type InvitableRole, isPlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import { en } from '../../support/session-checks.ts'
import { runnerCall } from '../../support/workspace.ts'
import { APP, comeIn, personAt, signInThere } from './steps.ts'

/** What a browser sends comes from the page that is open in it: only the browser knows the names of the company's network. `credentials`: 'omit' leaves the cookies of the page out. */
const sentBy = (page: Page, credentials?: 'omit') => (async (input: string | URL | Request, init: RequestInit = {}) => {
  const answer = await ask(page, String(input), { method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers)), ...(credentials && { credentials }), ...(typeof init.body === 'string' ? { body: init.body } : {}) })
  return new Response(answer.status === 204 ? null : answer.text, { status: answer.status, headers: { 'content-type': answer.type } })
}) as typeof fetch

/** The person who is signed in on this page. */
export const client = (page: Page): PlatformClient => createPlatformClient({ baseUrl: APP, auth: { type: 'cookie' }, fetch: sentBy(page) })
/** A program of the company, which has a token and no sign-in. */
export const withToken = (page: Page, token: string): PlatformClient => createPlatformClient({ baseUrl: APP, auth: { type: 'token', token }, fetch: sentBy(page, 'omit') })

/** A page of the same browser that shows the app: this one, or another one while this one is somewhere else. */
async function inTheApp(page: Page): Promise<Page> {
  const open = [page, ...page.context().pages()].find((one) => one.url().startsWith(APP))
  if (open) return open
  const more = await page.context().newPage()
  await more.goto('/account')
  return more
}

interface Answer { status: number; type: string; text: string }
/** One request from the page, as it is. */
const ask = async (page: Page, url: string, init: { method: string; headers?: Record<string, string>; body?: string; credentials?: 'omit' }): Promise<Answer> =>
  (await inTheApp(page)).evaluate(async ([to, how]) => {
    const response = await fetch(to, how)
    return { status: response.status, type: response.headers.get('content-type') ?? '', text: await response.text() }
  }, [url, init] as const)

/** The refusal of a call, as `status code`, and its details. */
async function refusal(call: Promise<unknown>): Promise<{ said: string; details: unknown }> {
  const error = await call.then(() => null, (reason: unknown) => reason)
  if (!isPlatformApiError(error)) throw new Error(`The platform did not refuse it: ${String(error)}`)
  return { said: `${error.status} ${error.code}`, details: error.details }
}
const said = async (call: Promise<unknown>) => (await refusal(call)).said

const PEOPLE = { admin: 'Adam Admin', editor: 'Eddie Editor', member: 'Mia Member', viewer: 'Victor Viewer' } as const
const ROLE_OF: Record<keyof typeof PEOPLE, InvitableRole> = { admin: 'admin', editor: 'editor', member: 'editor', viewer: 'viewer' }

export const workspaceIdOf = (address: string): string => /\/w\/([0-9a-f-]{36})/.exec(address)![1]!

/** A program of the company starts a thread with a token, and asks until its pull request is open. Answers the address of the thread. `repo`: where it works. */
export async function startedByAProgram(owner: Page, slug: string, workspace: string, repo: string, work: { title: string; task: string }): Promise<string> {
  const byOwner = client(owner)
  const params = { orgId: (await byOwner.call('orgs.list', {})).items.find((one) => one.slug === slug)!.id }
  const { token } = await byOwner.call('me.apiTokens.create', { params, body: { name: 'The nightly build', scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })
  const program = withToken(owner, token)
  const start = () => program.call('threads.start', { params, body: { workspaceId: workspaceIdOf(workspace), repository: repo, ...work, openPullRequest: true } }, { idempotencyKey: work.title.replace(/\W+/g, '-') })
  const [first, again] = await Promise.all([start(), start()])
  // sent twice with the same key, as a program does that waits for nobody: one thread
  expect(again.id).toBe(first.id)
  let now: Pick<typeof first, 'state' | 'link' | 'pullRequest'> = first
  await expect.poll(async () => {
    now = await program.call('threads.read', { params: { ...params, threadId: first.id } })
    return `${now.state} ${now.pullRequest?.state ?? 'no pull request'}`
  }, { timeout: 240_000, intervals: [2_000] }).toBe('finished open')
  return now.link!
}

/** Somebody of the company comes in with a link that the owner makes, through the company's sign-in, in a browser of their own. */
export async function letIn(browser: Browser, owner: Page, asked: Set<string>, orgId: string, person: { email: string; name: string; role: InvitableRole }): Promise<{ page: Page; can: PlatformClient; id: string }> {
  const { acceptUrl } = await client(owner).call('orgs.invitations.create', { params: { orgId }, body: { email: person.email, role: person.role } })
  const { page } = await personAt(browser, asked)
  await comeIn(page, acceptUrl, person.name, 'web.invite.accept')
  const can = client(page)
  return { page, can, id: (await can.call('me.get', {})).user.id }
}

export interface Place {
  browser: Browser
  /** The first owner, signed in. */
  owner: Page
  slug: string
  /** The address of the workspace that the owner made. */
  workspace: string
  asked: Set<string>
  /** How many requests of this route each copy of the platform has answered so far. */
  answered(route: string): number[]
}

export async function whoMayWhat({ browser, owner, slug, workspace, asked, answered }: Place): Promise<void> {
  const byOwner = client(owner)
  const ownerId = (await byOwner.call('me.get', {})).user.id
  const organisation = (await byOwner.call('orgs.list', {})).items.find((one) => one.slug === slug)!
  const params = { orgId: organisation.id }
  const workspaceId = workspaceIdOf(workspace)
  const at = { params: { ...params, workspaceId } }
  const repositoryIds = (await byOwner.call('workspaces.get', at)).workspace.repositories.map(({ id }) => id)

  // Four people come in with a link, through the company's sign-in
  const people = {} as Record<keyof typeof PEOPLE, { page: Page; can: PlatformClient; id: string }>
  for (const [who, name] of Object.entries(PEOPLE) as Array<[keyof typeof PEOPLE, string]>) people[who] = await letIn(browser, owner, asked, organisation.id, { email: `${who}@acme.test`, name, role: ROLE_OF[who] })
  const { admin, editor, member, viewer } = people

  // Each one may do what the role allows, whatever page they have open
  const invite = (can: PlatformClient, email = 'new@acme.test') => can.call('orgs.invitations.create', { params, body: { email, role: 'viewer' } })
  const { invitation } = await invite(admin.can)
  await admin.can.call('orgs.invitations.revoke', { params: { ...params, invitationId: invitation.id } })
  for (const who of [editor, member, viewer]) expect(await said(invite(who.can))).toBe('403 forbidden')
  for (const who of [editor, member, viewer]) expect(await said(who.can.call('orgs.update', { params, body: { name: 'Another name' } }))).toBe('403 forbidden')
  expect(await said(admin.can.call('orgs.members.update', { params: { ...params, userId: ownerId }, body: { role: 'viewer' } }))).toMatch(/^(?:403|409) /)
  expect(await said(viewer.can.call('workspaces.create', { params, body: { name: 'A try', repositoryIds } }))).toBe('403 forbidden')

  // The workspace of the owner is nobody else's, until they let somebody in, and then only as far as that
  for (const who of [editor, member, viewer]) expect(await said(who.can.call('workspaces.get', at))).toBe('403 forbidden')
  await byOwner.call('workspaces.access.set', { params: { ...at.params, userId: viewer.id }, body: { role: 'viewer' } })
  expect((await viewer.can.call('workspaces.get', at)).workspace.id).toBe(workspaceId)
  expect(await said(viewer.can.call('workspaces.stop', at))).toBe('403 forbidden')
  expect(await said(viewer.can.call('workspaces.update', { ...at, body: { name: 'Another name' } }))).toBe('403 forbidden')
  const engine = await owner.evaluate(async () => (await (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)
  expect((await runnerCall(viewer.page, at.params, 'sessions:get', [engine])).kind).toBe('result')
  expect(await runnerCall(viewer.page, at.params, 'sessions:create', [engine, {}])).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
  expect(await said(member.can.call('workspaces.get', at))).toBe('403 forbidden')
  expect((await runnerCall(member.page, at.params, 'sessions:get', [engine])).kind).toBe('closed')

  // Somebody of the company whom nobody invited gets no account. There is no second organisation, and nobody makes one
  const stranger = await personAt(browser, asked)
  await stranger.page.goto('/')
  await stranger.page.getByRole('button', { name: en('web.oneOrg.continue'), exact: true }).click()
  await signInThere(stranger.page, 'Grace Globex Owner')
  await expect(stranger.page.getByText(en('web.oneOrg.notInvited'))).toBeVisible()
  expect((await ask(stranger.page, '/api/v1/orgs', { method: 'GET' })).status).toBe(401)
  for (const who of [byOwner, editor.can]) expect(await said(who.call('orgs.create', { body: { name: 'Second', slug: 'second' } }))).toBe('403 single_org')

  // The token of a person, one of the organisation, and both without the scope, which the answer names
  const body = { name: 'The walk', scopes: ['workspaces:read' as const], expiresInDays: 1 }
  const personal = withToken(stranger.page, (await editor.can.call('me.apiTokens.create', { params, body })).token)
  const service = withToken(stranger.page, (await byOwner.call('orgs.apiTokens.create', { params, body: { ...body, role: 'viewer' } })).token)
  // Eddie was not let into the workspace, and the token of the organisation sees what whoever made it sees: the owner
  for (const [token, sees] of [[personal, false], [service, true]] as const) {
    expect((await token.call('workspaces.list', { params })).items.some((one) => one.id === workspaceId)).toBe(sees)
    expect(await refusal(token.call('workspaces.stop', at))).toEqual({ said: '403 forbidden', details: { requiredScopes: ['workspaces:write'] } })
    expect(await refusal(token.call('orgs.members.list', { params }))).toEqual({ said: '403 forbidden', details: { requiredScopes: ['org:read'] } })
  }

  // The same request eight times at the same moment, at both copies: one result
  const route = 'workspaces.create'
  const before = answered(route)
  const reserved = await Promise.all(Array.from({ length: 8 }, () => editor.can.call(route, { params, body: { name: 'The workspace of Eddie', personal: true, repositoryIds: [] } })))
  expect(new Set(reserved.map(({ workspace }) => workspace.id)).size).toBe(1)
  // … which is Eddie's alone: whoever may look into the one of the owner sees nothing of it
  expect(await said(viewer.can.call('workspaces.get', { params: { ...params, workspaceId: reserved[0]!.workspace.id } }))).toBe('403 forbidden')
  expect(answered(route).map((now, copy) => now - before[copy]!).every((more) => more > 0)).toBe(true)
  const invited = await Promise.allSettled(Array.from({ length: 8 }, () => invite(admin.can, 'twice@acme.test')))
  expect(invited.filter(({ status }) => status === 'fulfilled').length).toBeGreaterThan(0)
  expect((await byOwner.call('orgs.invitations.list', { params })).items.filter(({ email }) => email === 'twice@acme.test')).toHaveLength(1)

  // A body that is not right is refused with the name of the field, and changes nothing
  const csrf = (await admin.can.call('me.get', {})).csrfToken
  const send = (text: string, type = 'application/json') => ask(admin.page, `/api/v1/orgs/${organisation.id}/invitations`, { method: 'POST', headers: { 'content-type': type, 'x-csrf-token': csrf }, body: text })
  for (const [text, ...fields] of [['{}', 'body.email', 'body.role'], ['{"email":"a@acme.test"}', 'body.role'], ['{"email":7,"role":"viewer"}', 'body.email'], ['{"email":"a@acme.test","role":"viewer","isBoss":true}', 'body.isBoss']] as const) {
    const answer = await send(text)
    expect([answer.status, (JSON.parse(answer.text).error.details as Array<{ path: string }>).map(({ path }) => path)]).toEqual([400, fields])
  }
  for (const [text, type, status] of [['', undefined, 400], ['{"email"', undefined, 400], ['email=a', 'application/x-www-form-urlencoded', 415], [JSON.stringify({ email: 'a@acme.test', role: 'viewer', more: 'x'.repeat(5_000_000) }), undefined, 413]] as const) expect([type, (await send(text, type)).status]).toEqual([type, status])
  expect((await byOwner.call('orgs.invitations.list', { params })).items.map(({ email }) => email)).toEqual(['twice@acme.test'])

  // Somebody leaves, somebody loses a right and somebody signs out, each in the middle: nothing more from the next step on, and no hint
  const ofMia = withToken(stranger.page, (await member.can.call('me.apiTokens.create', { params, body: { ...body, scopes: ['org:read', 'workspaces:read'] } })).token)
  expect((await ofMia.call('orgs.get', { params })).org.slug).toBe(slug)
  await byOwner.call('orgs.members.remove', { params: { ...params, userId: member.id } })
  const madeUp = '01980000-0000-7000-8000-000000000000'
  for (const path of ['', '/members', `/workspaces/${workspaceId}`, '/invitations', '/workspaces']) {
    const [theirs, nobodys] = await Promise.all([organisation.id, madeUp].map((id) => ask(member.page, `/api/v1/orgs/${id}${path}`, { method: 'GET' })))
    expect(theirs!.text.replace(/"requestId":"[^"]*"/, '')).toBe(nobodys!.text.replace(/"requestId":"[^"]*"/, ''))
    expect(theirs!.status, path).toBe(404)
  }
  expect((await member.can.call('orgs.list', {})).items).toEqual([])
  expect(await said(ofMia.call('orgs.get', { params }))).toMatch(/^40[14] /)
  await byOwner.call('orgs.members.update', { params: { ...params, userId: editor.id }, body: { role: 'viewer' } })
  expect(await said(editor.can.call('workspaces.create', { params, body: { name: 'Once more', repositoryIds } }))).toBe('403 forbidden')
  await byOwner.call('workspaces.access.remove', { params: { ...at.params, userId: viewer.id } })
  expect(await said(viewer.can.call('workspaces.get', at))).toBe('403 forbidden')
  expect((await runnerCall(viewer.page, at.params, 'sessions:get', [engine])).kind).toBe('closed')
  await admin.can.call('auth.signOut', {})
  expect((await ask(admin.page, `/api/v1/orgs/${organisation.id}/members`, { method: 'GET' })).status).toBe(401)

  for (const { page } of [admin, editor, member, viewer, stranger]) await page.context().close()
}
