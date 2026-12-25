/**
 * The Studio area (STU-1) without a browser: its addresses, the start page for each role, a personal space and an
 * organisation with one approver, what a failed call says, and that the pages call the API only through the platform client.
 * In the browser: apps/web/e2e/studio/home.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { ROLE_ACTIONS, STUDIO_ACTIONS, type OrgRole, type StudioHome } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { SpaceWording } from '../../shell/space-wording'
import { StudioHomeStore } from '../home-store'
import { matchStudioRoute, studioPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { StudioHomeView, type StudioHomeViewProps } from '../StudioHomePage'

setupI18n()

const ACTIONS = (role: OrgRole) => STUDIO_ACTIONS.filter(action => ROLE_ACTIONS[role].includes(action))
const homeOf = (role: OrgRole, over: Partial<StudioHome> = {}): StudioHome => ({ actions: ACTIONS(role), releaseApproval: 'possible', ...over })
const ready = (home: StudioHome | null, over: Partial<StudioHomeViewProps['snapshot']> = {}) => ({ home, error: null, reading: false, ...over })

function render(props: Partial<StudioHomeViewProps>, personal = false): string {
  const view = <StudioHomeView snapshot={ready(homeOf('owner'))} orgSlug="acme-dev" mayInvite onRetry={() => {}} {...props} />
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{personal ? <SpaceWording personal>{view}</SpaceWording> : view}</I18nextProvider>)
}

/** The rights the page lists, and whether it says the person has each. */
const rightsIn = (html: string) => Object.fromEntries([...html.matchAll(/data-studio-right="([^"]+)" data-has="(true|false)"/g)].map(([, action, has]) => [action!, has === 'true']))
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

describe('the addresses', () => {
  test('the start page with or without a slash; every other address is not found, without a request', () => {
    for (const rest of ['', '/', '//']) expect(matchStudioRoute(rest), JSON.stringify(rest)).toEqual({ page: 'home' })
    for (const rest of ['x', 'x/', '../agents', 'home', '%2F', 'مشروع', '项目']) expect(matchStudioRoute(rest), rest).toEqual({ page: 'notFound' })
  })
  test('the short name is encoded', () => {
    expect([studioPath('studio'), studioPath('a b')]).toEqual(['/o/studio/studio', '/o/a%20b/studio'])
  })
})

describe('the start page', () => {
  test('says for each role what it may do, in words too', () => {
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
      const html = render({ snapshot: ready(homeOf(role)) })
      expect([role, rightsIn(html)]).toEqual([role, Object.fromEntries(STUDIO_ACTIONS.map(action => [action, ROLE_ACTIONS[role].includes(action)]))])
      expect(textOf(html).match(/You can:/g)?.length ?? 0).toBe(ACTIONS(role).length)
      expect(textOf(html).match(/You can't:/g)?.length ?? 0).toBe(6 - ACTIONS(role).length)
      expect(html).not.toContain('data-studio-approval')
    }
  })
  test('an empty Studio: who may make a project reads where theirs will be, a viewer who can make one', () => {
    expect(textOf(render({ snapshot: ready(homeOf('editor')) }))).toContain('The projects that you and your team make will be listed here.')
    expect(textOf(render({ snapshot: ready(homeOf('viewer')) }))).toContain('Owners, admins and editors can make them.')
  })
  test('one owner or admin only: says that nobody could approve, with the way to invite one for who may', () => {
    const one = homeOf('owner', { releaseApproval: 'one_approver' })
    const owner = render({ snapshot: ready(one), orgSlug: 'a b' })
    expect(owner).toContain('data-studio-approval="one_approver"')
    expect(owner).toContain('href="/o/a%20b/settings/members"')
    const editor = render({ snapshot: ready(homeOf('editor', { releaseApproval: 'one_approver' })), mayInvite: false })
    expect(textOf(editor)).toContain('This organisation has only one owner or admin')
    expect(editor).not.toContain('settings/members')
  })
  test('a personal space: no second person, no invitation, and no word of a team or an organisation of its own', () => {
    const home = homeOf('owner', { releaseApproval: 'personal_space', actions: STUDIO_ACTIONS.filter(a => a !== 'studio.release.approve') })
    const html = render({ snapshot: ready(home), mayInvite: false }, true)
    expect(html).toContain('data-studio-approval="personal_space"')
    expect(textOf(html)).toContain('You are alone in your personal space, so you can build and test business agents here, but not release them.')
    expect(rightsIn(html)['studio.release.approve']).toBe(false)
    expect(textOf(html)).toContain('The projects that you make will be listed here.')
    expect(textOf(html)).not.toMatch(/your team|this organisation/i)
    expect(html).not.toContain('settings/members')
  })
  test('loading says so; a failed first read shows the problem with Retry, a failed later one keeps the page', () => {
    const loading = render({ snapshot: ready(null, { reading: true }) })
    expect(loading).toMatch(/role="status"[^>]*>Loading Studio…/)
    expect(loading).not.toContain('data-studio-rights')
    const failed = render({ snapshot: ready(null, { error: { status: 500, code: 'internal', requestId: 'req_1' } }) })
    expect(failed).toContain('data-studio-problem="web.common.unexpectedWithId"')
    expect(failed).toContain('>Retry</button>')
    expect(failed).not.toContain('Loading Studio')
    expect(render({ snapshot: ready(null, { error: { status: 500, code: 'internal' }, reading: true }) })).toMatch(/<button[^>]*disabled=""[^>]*>Retry/)
    const later = render({ snapshot: ready(homeOf('owner'), { error: { code: 'network' } }) })
    expect(later).toContain('data-studio-problem="cloud.common.offline"')
    expect(later).toContain('data-studio-rights')
  })
})

describe('studioProblem', () => {
  test('a sentence for each refusal, and nothing for what the session shows itself', () => {
    const key = (status: number, code: string, more: object = {}) => studioProblem({ status, code, ...more })
    expect(key(403, 'feature_disabled')).toEqual({ key: 'web.flags.disabled', switchedOff: true })
    expect(key(403, 'forbidden')).toEqual({ key: 'studio.errors.notAllowed' })
    expect(key(404, 'not_found')).toEqual({ key: 'studio.errors.gone' })
    expect(key(429, 'rate_limited', { retryAfterSeconds: 12 })).toEqual({ key: 'web.common.rateLimited', values: { seconds: 12 } })
    expect(studioProblem({ code: 'timeout' })).toEqual({ key: 'cloud.common.offline' })
    expect(key(500, 'internal')).toEqual({ key: 'web.common.unexpected' })
    expect(key(401, 'unauthenticated').silent).toBe(true)
    expect(studioProblem(new Error('x'))).toEqual({ key: 'web.common.unexpected' })
  })
})

describe('the calls', () => {
  function setUp(handler: () => Answer | Promise<Answer>) {
    const { fetch, requests } = fakeFetch(handler)
    return { store: new StudioHomeStore(createWebPlatformClient({ onUnauthorized: () => {}, fetch }), IDS.acme), requests }
  }

  test('the start page reads GET /studio of the open organisation once, also when it is asked twice', async () => {
    const { store, requests } = setUp(() => ({ status: 200, body: homeOf('viewer') }))
    expect(store.getSnapshot()).toEqual({ home: null, error: null, reading: true })
    await Promise.all([store.read(), store.read()])
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET /api/v1/orgs/${IDS.acme}/studio`])
    expect(store.getSnapshot()).toEqual({ home: homeOf('viewer'), error: null, reading: false })
  })
  test('a failure keeps the last answer, and Retry takes the error away', async () => {
    let answer: Answer = { status: 200, body: homeOf('editor') }
    const { store } = setUp(() => answer)
    await store.read()
    answer = errorAnswer(403, 'feature_disabled', { flag: 'studio.enabled' })
    await store.read()
    expect(store.getSnapshot()).toMatchObject({ home: homeOf('editor'), reading: false })
    expect(studioProblem(store.getSnapshot().error).switchedOff).toBe(true)
    answer = { status: 200, body: homeOf('admin') }
    await store.read()
    expect(store.getSnapshot()).toEqual({ home: homeOf('admin'), error: null, reading: false })
  })
  test('an answer that is not the one of the route is a problem, not a page of nothing', async () => {
    const { store } = setUp(() => ({ status: 200, body: { actions: ['studio.everything'], releaseApproval: 'possible' } }))
    await store.read()
    expect(store.getSnapshot().home).toBeNull()
    expect(studioProblem(store.getSnapshot().error).key).toStartWith('web.common.unexpected')
  })

  test('no file of Studio reaches the API past the platform client', () => {
    const src = join(import.meta.dir, '..')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__') walk(path)
        } else if (/\.tsx?$/.test(name)) files.push(path)
      }
    }
    walk(src)
    expect(files.length).toBeGreaterThanOrEqual(5)
    const around = files.filter(path => /\bfetch\s*\(|XMLHttpRequest|\bEventSource\s*\(|\bWebSocket\s*\(|['"`]\/api\/v1/.test(readFileSync(path, 'utf-8')))
    expect(around.map(path => relative(src, path))).toEqual([])
  })
})
