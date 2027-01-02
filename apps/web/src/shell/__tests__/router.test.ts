/**
 * The shell's router (WEB-01, shell/router.ts): every reserved route matches with its params,
 * anything else is the not-found page, and a change of the query alone is not a change of route.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { isTold, pressedHere } from '../../notifications/left-behind'
import { canonicalChatUrl, currentPath, guardLeaving, keepPlaces, leaving, matchPattern, matchShellRoute, navigateShell, normalisePath, onLeavingPage, onLinkWithin, sharesWorkspaceDocument, trackWorkspaceEntry, wayFromHere, whenWorkspaceActive, workspaceReturnUrl, workspaceVisibility, visitNow } from '../router'
import { DEV_ROUTES, SHELL_ROUTES, type ShellRouteDefinition } from '../routes'

/** What a built app has. From Bun 1.5 on, `bun test` says `import.meta.env.DEV`, so the table has the pages of a development build too. */
const BUILT = SHELL_ROUTES.filter(route => !DEV_ROUTES.includes(route))

test('old Cowork bookmarks resolve to the same chat without an intermediate page', () => {
  expect(canonicalChatUrl('/o/acme/agents/start?route=allSessions')).toBe('/o/acme/agents/open?route=allSessions')
  expect(canonicalChatUrl('/o/acme/agents/starting')).toBe('/o/acme/agents/starting')
})

test('only the first page and the sibling products of the mounted workspace share its document', () => {
  for (const host of ['/o/acme/agents/open', '/o/acme/agents/w/123']) {
    for (const target of ['/o/acme/specs', '/o/acme/studio/', '/o/acme/specs/SEC/issues', '/o/acme/studio/abc/edit', '/o/acme/home']) {
      expect(sharesWorkspaceDocument(host, target)).toBe(true)
    }
    for (const target of ['/o/beta/specs', '/o/acme2/studio', '/o/acme/specsheet', '/o/beta/home', '/o/acme/homes', '/o/acme/agents', '/o/acme/agents/new', '/o/acme/agents/security', '/o/acme/agents/searches', '/o/acme/agents/wiki', '/o/acme/agents/w/456', '/sign-in', '/account', '/o/acme/settings']) {
      expect(sharesWorkspaceDocument(host, target)).toBe(false)
    }
  }
  expect(sharesWorkspaceDocument('/o/acme/agents/w/123/creation', '/o/acme/studio')).toBe(false)
})

const RESERVED: Array<[path: string, name: string, params: Record<string, string>]> = [
  ['/', 'root', {}],
  ['/sign-in', 'signIn', {}],
  ['/sign-up', 'signUp', {}],
  ['/welcome', 'welcome', {}],
  ['/orgs/new', 'orgNew', {}],
  ['/oauth/done', 'oauthDone', {}],
  ['/oauth/device', 'oauthDevice', {}],
  ['/invite', 'invite', {}],
  ['/guest-invite', 'guestInvite', {}],
  ['/setup-step', 'setupStep', {}],
  ['/way-back', 'wayBack', {}],
  ['/previews/brave-otter-41', 'preview', { name: 'brave-otter-41' }],
  ['/p/brave-otter-41', 'publishedCreation', { name: 'brave-otter-41' }],
  ['/shared/acme', 'guestHome', { orgSlug: 'acme' }],
  ['/shared/acme/00000000-0000-4000-8000-000000000001', 'guestDocument', { orgSlug: 'acme', documentId: '00000000-0000-4000-8000-000000000001' }],
  ['/shared/acme/changes/00000000-0000-4000-8000-000000000001', 'guestChangeRequest', { orgSlug: 'acme', requestId: '00000000-0000-4000-8000-000000000001' }],
  ['/shared/acme/questions/00000000-0000-4000-8000-000000000001', 'guestQuestions', { orgSlug: 'acme', setId: '00000000-0000-4000-8000-000000000001' }],
  ['/answer/acme/00000000-0000-4000-8000-000000000001', 'answerQuestions', { orgSlug: 'acme', setId: '00000000-0000-4000-8000-000000000001' }],
  ['/run/00000000-0000-4000-8000-000000000001', 'runLink', { runId: '00000000-0000-4000-8000-000000000001' }],
  ['/try-models', 'tryLink', {}],
  ['/ready-projects/prepare-visit', 'readyProject', { readyId: 'prepare-visit' }],
  ['/improve-agent', 'improveLink', {}],
  ['/given-projects', 'givenProjects', {}],
  ['/operate/connections', 'connectionTries', {}],
  ['/operate/connections/zoom_meetings', 'connectionTry', { place: 'zoom_meetings' }],
  ['/hosted-runtimes', 'hostedRuntimes', {}],
  ['/account', 'account', {}],
  ['/account/security', 'accountTab', { tab: 'security' }],
  ['/inbox', 'inbox', {}],
  ['/unsubscribe', 'unsubscribe', {}],
  ['/o/acme/agents', 'agents', { orgSlug: 'acme' }],
  ['/o/acme/agents/new', 'agentsNew', { orgSlug: 'acme' }],
  ['/o/acme/agents/open', 'cowork', { orgSlug: 'acme' }],
  ['/o/acme/agents/security', 'security', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/searches', 'searches', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/searches/00000000-0000-4000-8000-000000000001', 'searches', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/agents/attack-tests', 'attackTests', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/attack-tests/00000000-0000-4000-8000-000000000001', 'attackTests', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/agents/incidents', 'incidents', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/incidents/set-up/00000000-0000-4000-8000-000000000001', 'incidents', { orgSlug: 'acme', '*': 'set-up/00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/agents/data', 'dataAnswers', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/data/00000000-0000-4000-8000-000000000001', 'dataAnswers', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/agents/wiki', 'wiki', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/wiki/00000000-0000-4000-8000-000000000001/start-here', 'wiki', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001/start-here' }],
  ['/o/acme/agents/pull-requests', 'pullRequests', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/pull-requests/00000000-0000-4000-8000-000000000001/214', 'pullRequests', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001/214' }],
  ['/o/acme/agents/work', 'allWork', { orgSlug: 'acme' }],
  ['/o/acme/agents/talk', 'talk', { orgSlug: 'acme' }],
  ['/o/acme/agents/published', 'published', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/published/00000000-0000-4000-8000-000000000001', 'published', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/agents/computers', 'ownComputers', { orgSlug: 'acme' }],
  ['/o/acme/agents/shared', 'sharedChats', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/agents/shared/00000000-0000-4000-8000-000000000001', 'sharedChats', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/connect-chat', 'connectChat', { orgSlug: 'acme' }],
  ['/o/acme/agents/security/00000000-0000-4000-8000-000000000001', 'security', { orgSlug: 'acme', '*': '00000000-0000-4000-8000-000000000001' }],
  ['/o/acme/agents/w/123', 'workspace', { orgSlug: 'acme', workspaceId: '123' }],
  ['/o/acme/agents/w/123/creation', 'workspaceCreation', { orgSlug: 'acme', workspaceId: '123' }],
  ['/o/acme', 'orgHome', { orgSlug: 'acme' }],
  ['/o/acme/home', 'home', { orgSlug: 'acme' }],
  ['/o/acme/settings', 'orgSettingsHome', { orgSlug: 'acme' }],
  ['/o/acme/settings/git', 'orgSettings', { orgSlug: 'acme', page: 'git' }],
  ['/o/acme/settings/billing', 'orgSettings', { orgSlug: 'acme', page: 'billing' }],
  ['/o/acme/specs', 'specs', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/specs/items/42/edit', 'specs', { orgSlug: 'acme', '*': 'items/42/edit' }],
  ['/o/acme/studio', 'studio', { orgSlug: 'acme', '*': '' }],
  ['/o/studio/studio/', 'studio', { orgSlug: 'studio', '*': '' }],
  ['/o/studio', 'orgHome', { orgSlug: 'studio' }],
  ['/o/acme/map', 'companyMap', { orgSlug: 'acme', '*': '' }],
  ['/o/acme/map/graph', 'companyMap', { orgSlug: 'acme', '*': 'graph' }],
  ['/o/map/map', 'companyMap', { orgSlug: 'map', '*': '' }],
  ['/oauth/consent', 'oauthConsent', {}],
  ['/oauth/device', 'oauthDevice', {}],
  ['/oauth/error', 'oauthError', {}],
  ['/f/org-1/tok-2', 'feedbackForm', { orgId: 'org-1', token: 'tok-2' }],
  ['/legal/terms', 'legal', { document: 'terms' }],
  ['/legal/subprocessors/confirm', 'subprocessorList', { action: 'confirm' }],
  ['/legal/subprocessors/unsubscribe', 'subprocessorList', { action: 'unsubscribe' }],
  ['/guides/connect-sharepoint', 'guide', { guide: 'connect-sharepoint' }],
]

describe('matchShellRoute', () => {
  test.each(RESERVED)('%s is %s', (path, name, params) => {
    const route = matchShellRoute(path)
    expect(route.name).toBe(name as never)
    expect(route.params).toEqual(params)
  })

  test('every route of the table is in the list above (a new route gets a row here)', () => {
    const tested = new Set(RESERVED.map(([, name]) => name))
    expect(BUILT.map(route => route.name).filter(name => !tested.has(name))).toEqual([])
  })

  test('a trailing slash, a query and a fragment do not change the route', () => {
    expect(matchShellRoute('/o/acme/agents/').name).toBe('agents')
    expect(matchShellRoute('/o/acme/agents?ws=x#y').name).toBe('agents')
    expect(matchShellRoute('/invite#token=abc').name).toBe('invite')
  })

  test.each([
    '/does-not-exist',
    '/o',
    '/o/acme/nothing',
    '/o/acme/agents/w',
    '/o/acme/agents/w/123/creation/more',
    '/sign-in/extra',
    '/o//agents',
    '/o/%E0%A4%A/agents',
    '/__dev/runner',
  ])('%s is the not-found page', path => {
    const route = matchShellRoute(path, BUILT)
    expect(route.name).toBe('notFound')
    expect(route.pattern).toBeNull()
  })

  test('a percent-encoded value is decoded', () => {
    expect(matchShellRoute('/o/acme%20dev/agents').params).toEqual({ orgSlug: 'acme dev' })
  })

  test('the development runner matches only in a table that has it (development builds)', () => {
    const withDev: ShellRouteDefinition[] = [...BUILT, { name: 'devRunner', pattern: '/__dev/runner', page: () => null, signIn: false, area: 'workspace', fullScreen: true }]
    expect(matchShellRoute('/__dev/runner', withDev).name).toBe('devRunner')
    expect(BUILT.some(route => route.name === 'devRunner')).toBe(false)
    expect(SHELL_ROUTES.some(route => route.name === 'devRunner')).toBe(Boolean(import.meta.env.DEV))
  })

  test('every route has an area and a placeholder names its issue', () => {
    for (const route of SHELL_ROUTES) {
      expect(route.area.length).toBeGreaterThan(0)
      const placeholder = typeof route.page === 'function' && (route.page as { displayName?: string }).displayName?.startsWith('Placeholder(')
      if (placeholder) expect(route.owner).toMatch(/^[A-Z]{3}-\d{2}$/)
      else expect(route.owner).toBeUndefined()
    }
  })

  test("WEB-03's pages are built, and say who may see them", () => {
    const row = (name: string) => SHELL_ROUTES.find(route => route.name === name)!
    for (const name of ['signIn', 'signUp', 'welcome', 'orgNew', 'invite', 'account']) expect(row(name).owner).toBeUndefined()
    // The sign-in pages and the invitation page show to a signed-out visitor; the others need a session
    expect(['signIn', 'signUp', 'invite'].map(name => row(name).signIn)).toEqual([false, false, false])
    expect(['welcome', 'orgNew', 'account'].map(name => row(name).signIn)).toEqual([true, true, true])
    // Every organisation page needs a session (and gets OrgRoute, ShellApp.tsx)
    for (const route of SHELL_ROUTES.filter(r => r.pattern.startsWith('/o/:orgSlug'))) expect(route.signIn).toBe(true)
  })

  test("WEB-15's account tabs, inbox and unsubscribe page are built; only the unsubscribe page shows signed out", () => {
    const row = (name: string) => SHELL_ROUTES.find(route => route.name === name)!
    for (const name of ['account', 'accountTab', 'inbox', 'unsubscribe']) {
      expect(row(name).owner).toBeUndefined()
      expect(row(name).area).toBe('account')
    }
    expect(['account', 'accountTab', 'inbox', 'unsubscribe'].map(name => row(name).signIn)).toEqual([true, true, true, false])
    // /account and /account/:tab are the same page (the tab list)
    expect(row('account').page).toBe(row('accountTab').page)
  })

  test('Cowork keeps product navigation and standalone creations take the full screen', () => {
    const row = (name: string) => SHELL_ROUTES.find(route => route.name === name)!
    for (const name of ['cowork', 'workspace', 'workspaceCreation']) {
      expect(row(name).owner).toBeUndefined()
      expect(Boolean(row(name).fullScreen)).toBe(name === 'workspaceCreation')
      expect(row(name).signIn).toBe(true)
    }
    expect(row('workspaceCreation').area).toBe('frames')
  })
})

describe('normalisePath and matchPattern', () => {
  test('normalisePath', () => {
    expect(normalisePath('')).toBe('/')
    expect(normalisePath('/')).toBe('/')
    expect(normalisePath('/a/b/')).toBe('/a/b')
    expect(normalisePath('a/b')).toBe('/a/b')
    expect(normalisePath('/a?x=1#y')).toBe('/a')
  })

  test('matchPattern', () => {
    expect(matchPattern('/', '/')).toEqual({})
    expect(matchPattern('/a/:b', '/a/1')).toEqual({ b: '1' })
    expect(matchPattern('/a/:b', '/a')).toBeNull()
    expect(matchPattern('/a/*', '/a/x/y')).toEqual({ '*': 'x/y' })
    expect(matchPattern('/a', '/b')).toBeNull()
  })
})

// --- navigateShell and the current path, on a stand-in window -----------------------------

class FakeWindow extends EventTarget {
  location = { pathname: '/', search: '', hash: '' }
  entries: string[] = ['/']
  private states: unknown[] = [null]
  /** Which of them is shown. */
  private at = 0
  history = {
    state: null as unknown,
    pushState: (state: unknown, _title: string, url: string) => {
      this.history.state = state
      this.at += 1
      this.entries.splice(this.at, Infinity, url)
      this.states.splice(this.at, Infinity, state)
      this.go(url)
    },
    replaceState: (state: unknown, _title: string, url: string) => {
      this.history.state = state
      this.entries[this.at] = url
      this.states[this.at] = state
      this.go(url)
    },
    back: () => {
      this.at -= 1
      this.history.state = this.states[this.at]
      this.go(this.entries[this.at]!)
      this.dispatchEvent(new Event('popstate'))
    },
  }
  private go(url: string) {
    const parsed = new URL(url, 'http://localhost')
    this.location = { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash }
  }
}

describe('navigateShell', () => {
  let fake: FakeWindow
  const original = (globalThis as { window?: unknown }).window

  beforeEach(() => {
    fake = new FakeWindow()
    ;(globalThis as { window?: unknown }).window = fake
  })
  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = original
  })

  test('an opening workspace retains its query and waits for the user to return', async () => {
    const chat = '/o/acme/agents/w/123?route=allSessions/session/42'
    navigateShell(chat)
    const stop = trackWorkspaceEntry(currentPath())
    try {
      navigateShell('/o/acme/specs')
      const controller = new AbortController()
      let resumed = false
      const ready = whenWorkspaceActive(controller.signal).then(() => { resumed = true })
      navigateShell('/o/acme/studio?tab=projects')
      await Promise.resolve()
      expect(resumed).toBe(false)
      expect(workspaceVisibility.isActive()).toBe(false)
      expect(workspaceReturnUrl()).toBe(chat)
      navigateShell(chat)
      await ready
      expect(resumed).toBe(true)
      expect(workspaceVisibility.isActive()).toBe(true)
      navigateShell('/o/elsewhere/studio')
      expect(workspaceReturnUrl()).toBeUndefined()
    } finally {
      stop()
    }
    navigateShell('/o/acme/specs')
    expect(workspaceReturnUrl()).toBeUndefined()
  })

  test('pushes a new entry and tells the router', () => {
    let told = 0
    fake.addEventListener('nexgile:shell-path', () => { told += 1 })
    navigateShell('/o/acme/agents')
    expect(fake.entries).toEqual(['/', '/o/acme/agents'])
    expect(currentPath()).toBe('/o/acme/agents')
    expect(told).toBe(1)
  })

  test('an answer that comes late leads on only on the page of the press', () => {
    navigateShell('/o/acme/studio/groups/7')
    const go = wayFromHere()
    // another choice on the same page
    navigateShell('/o/acme/studio/groups/7?find=mia')
    navigateShell('/o/acme/specs')
    go('/o/acme/studio/access')
    go('/o/acme/studio/access', { replace: true })
    go('/o/acme/studio/access', { isGone: true })
    expect(fake.entries).toEqual(['/', '/o/acme/studio/groups/7', '/o/acme/studio/groups/7?find=mia', '/o/acme/specs'])
    // who is back where they pressed has begun anew there: what was made does not take it away …
    fake.history.back()
    go('/o/acme/studio/access')
    expect(currentPath()).toBe('/o/acme/studio/groups/7')
    // … but what is deleted still leads to its list
    go('/o/acme/studio/access', { isGone: true })
    expect(currentPath()).toBe('/o/acme/studio/access')
  })

  test('back at what was deleted meanwhile, the list above it is shown, and it counts as a visit only to come to another page', () => {
    navigateShell('/o/acme/specs/SHOP/tests/cases/1')
    const [go, visit] = [wayFromHere(), visitNow()]
    navigateShell('/o/acme/specs/SHOP/tests/cases/1?tab=runs')
    expect(visitNow()).toBe(visit)
    navigateShell('/o/acme/specs/SHOP/feedback')
    expect(visitNow()).toBe(visit + 1)
    navigateShell('/o/acme/specs/SHOP/tests/cases/1')
    go('/o/acme/specs/SHOP/items/SHOP-1')
    expect(currentPath()).toBe('/o/acme/specs/SHOP/tests/cases/1')
    go('/o/acme/specs/SHOP/tests?view=list')
    expect(currentPath()).toBe('/o/acme/specs/SHOP/tests')
  })

  test('a refusal is missed by whoever left the page, also when they are back on it', () => {
    const here = globalThis as { document?: unknown }
    const document = here.document
    here.document = { querySelector: () => ({ textContent: 'Work' }) }
    try {
      navigateShell('/o/acme/specs/SHOP/items?view=list')
      const pressed = pressedHere()
      expect([pressed.to, pressed.page]).toEqual(['/o/acme/specs/SHOP/items?view=list', 'Work'])
      const [refused, said] = [new Error('No.'), new Error('No.')]
      // the form is still there and says it
      navigateShell('/o/acme/specs/SHOP/items?view=board')
      expect(pressed.isMissed(refused)).toBe(false)
      navigateShell('/o/acme/specs/SHOP/feedback')
      expect(pressed.isMissed(refused)).toBe(true)
      // the page is drawn anew, without the form
      fake.history.back()
      navigateShell('/o/acme/specs/SHOP/items')
      expect(pressed.isMissed(refused)).toBe(true)
      isTold(said)
      expect(pressed.isMissed(said)).toBe(false)
    } finally {
      if (document === undefined) delete here.document
      else here.document = document
    }
  })

  test('moving to the address already shown adds no entry, so Back leaves the page after a double click', () => {
    navigateShell('/o/acme/studio')
    navigateShell('/o/acme/studio')
    expect(fake.entries).toEqual(['/', '/o/acme/studio'])
    navigateShell('/o/acme/studio?tab=tests')
    navigateShell('/o/acme/studio?tab=tests')
    navigateShell('/o/acme/studio')
    expect(fake.entries).toEqual(['/', '/o/acme/studio', '/o/acme/studio?tab=tests', '/o/acme/studio'])
  })

  test('a link to the page that the person is on is told of, also the same one again; no other move is', () => {
    const told: string[] = []
    const DOC = '/o/acme/specs/SHOP/s/sign-in/requirements'
    const stop = onLinkWithin(() => told.push(fake.location.search))
    navigateShell(DOC, { byLink: true })
    expect(told).toEqual([])
    navigateShell(`${DOC}?thread=1`, { byLink: true })
    navigateShell(`${DOC}?thread=1`, { byLink: true })
    // the page keeps its own choices in the address
    navigateShell(`${DOC}?thread=1&view=list`)
    navigateShell('/o/acme/specs/SHOP/s/sign-in/design?thread=2', { byLink: true })
    expect(told).toEqual(['?thread=1', '?thread=1'])
    stop()
    navigateShell('/o/acme/specs/SHOP/s/sign-in/design?thread=3', { byLink: true })
    expect(told).toHaveLength(2)
  })

  test('an entry can keep something of its own, which a change of its address leaves alone (UIK-2)', () => {
    navigateShell('/o/acme/specs/SHOP/items?sheet=item:SHOP-2', { state: { sheetSteps: 1 } })
    expect(fake.history.state).toEqual({ sheetSteps: 1, cameFrom: '/' })
    navigateShell('/o/acme/specs/SHOP/items?sheet=item:SHOP-3', { replace: true })
    expect(fake.history.state).toEqual({ sheetSteps: 1, cameFrom: '/' })
    navigateShell('/o/acme/specs')
    expect(fake.history.state).toEqual({ cameFrom: '/o/acme/specs/SHOP/items?sheet=item:SHOP-3' })
  })

  describe('what the page showed was deleted', () => {
    const LIST = '/o/acme/specs/SHOP/tests'
    const CASE = `${LIST}/cases/1`

    test('from its list: back to the list as it was, and Forward finds no page of what is gone', async () => {
      navigateShell(LIST)
      // the list keeps its choices in its address
      fake.history.replaceState(fake.history.state, '', `${LIST}?state=failed`)
      navigateShell(CASE)
      navigateShell(LIST, { isGone: true })
      expect(fake.location).toMatchObject({ pathname: LIST, search: '?state=failed' })
      expect(fake.entries).toEqual(['/', `${LIST}?state=failed`, LIST])
    })
    test('from elsewhere: the list takes its place, and Back leads to where they came from', () => {
      navigateShell('/o/acme/specs/SHOP/search?q=basket')
      navigateShell(CASE)
      navigateShell(LIST, { isGone: true })
      expect(fake.entries).toEqual(['/', '/o/acme/specs/SHOP/search?q=basket', LIST])
      expect(fake.location.pathname).toBe(LIST)
    })
    test('from the sheet of its list: not back to it, because the sheet shows what is gone', () => {
      navigateShell(`${LIST}?sheet=case:1`)
      navigateShell(CASE)
      navigateShell(LIST, { isGone: true })
      expect(fake.location).toMatchObject({ pathname: LIST, search: '' })
    })
    test('a choice in the query of the same page: back to the page without one, but not to another choice', () => {
      navigateShell('/o/acme/specs/SHOP/parity')
      navigateShell('/o/acme/specs/SHOP/parity?plan=a')
      navigateShell('/o/acme/specs/SHOP/parity?plan=b')
      navigateShell('/o/acme/specs/SHOP/parity', { isGone: true })
      expect(fake.entries).toEqual(['/', '/o/acme/specs/SHOP/parity', '/o/acme/specs/SHOP/parity?plan=a', '/o/acme/specs/SHOP/parity'])
      expect(fake.location).toMatchObject({ pathname: '/o/acme/specs/SHOP/parity', search: '' })
    })
    test('where a query can name another page: back to the one with a choice, and not to the other', async () => {
      const START = '/o/acme/specs/SHOP/knowledge'
      const isSearch = (before: string) => before.includes('?q=')
      navigateShell(`${START}?folder=other`)
      navigateShell(`${START}/files/1`)
      navigateShell(START, { isGone: isSearch })
      expect(fake.entries).toEqual(['/', `${START}?folder=other`, START])
      expect(fake.location).toMatchObject({ pathname: START, search: '' })
      navigateShell(`${START}?q=basket`)
      navigateShell(`${START}/files/2`)
      navigateShell(START, { isGone: isSearch })
      expect(fake.location).toMatchObject({ pathname: START, search: '?q=basket' })
    })
    test('a browser that has forgotten the entry before shows the list all the same', async () => {
      navigateShell(LIST)
      navigateShell(CASE)
      fake.history.back = () => undefined
      let told = 0
      fake.addEventListener('nexgile:shell-path', () => { told += 1 })
      navigateShell(LIST, { isGone: true })
      expect(currentPath()).toBe(LIST)
      await Bun.sleep(1_100)
      expect(told).toBe(1)
    })
  })

  test('with replace, changes the current entry instead', () => {
    navigateShell('/sign-in?next=%2F', { replace: true })
    expect(fake.entries).toEqual(['/sign-in?next=%2F'])
    expect(currentPath()).toBe('/sign-in')
  })

  test('a change of the query alone (the shared app pushing state) leaves the path, so the route stays', () => {
    navigateShell('/o/acme/agents/w/1')
    const before = currentPath()
    // What NavigationContext does: pushState with only the query changed
    fake.history.pushState(null, '', '/o/acme/agents/w/1?ws=demo&route=allSessions')
    fake.history.pushState(null, '', '/o/acme/agents/w/1?ws=demo&route=settings')
    // useShellPath's snapshot: the same value, so React does not re-render the shell
    expect(Object.is(currentPath(), before)).toBe(true)
    expect(matchShellRoute(currentPath()).name).toBe('workspace')
  })
})

describe('who keeps the place in the lists of a page', () => {
  let fake: FakeWindow
  const original = (globalThis as { window?: unknown }).window
  beforeEach(() => {
    fake = new FakeWindow()
    ;(globalThis as { window?: unknown }).window = fake
  })
  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = original
  })

  test('hears of a new entry of the history before and after, and always before the page does', () => {
    const told: string[] = []
    const stop = keepPlaces({ leave: () => told.push(`leave ${currentPath()}`), arrive: (isBack) => told.push(`arrive ${currentPath()} ${isBack}`), stay: () => told.push('stay') })
    fake.addEventListener('nexgile:shell-path', () => told.push('the page'))
    navigateShell('/o/acme/studio')
    expect(told.splice(0)).toEqual(['leave /', 'arrive /o/acme/studio false', 'the page'])
    // The same entry of the history: the step that is open, a filter
    navigateShell('/o/acme/studio?step=a', { replace: true })
    navigateShell('/o/acme/studio?step=a')
    expect(told.splice(0)).toEqual(['the page', 'the page'])
    stop()
    navigateShell('/o/acme/agents')
    expect(told).toEqual(['the page'])
  })
})

describe('a page that asks before it is left', () => {
  let fake: FakeWindow
  const original = (globalThis as { window?: unknown }).window
  beforeEach(() => {
    fake = new FakeWindow()
    ;(globalThis as { window?: unknown }).window = fake
    navigateShell('/o/acme/studio/projects/1/code?file=a')
  })
  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = original
  })
  /** The questions, each with its way on. */
  const guard = (inQuery?: readonly string[]) => {
    const asked: { go(): void; signsOut: boolean }[] = []
    return { asked, stop: guardLeaving((go, signsOut) => asked.push({ go, signsOut }), inQuery) }
  }
  const closesTab = () => {
    const event = Object.assign(new Event('beforeunload', { cancelable: true }))
    fake.dispatchEvent(event)
    return event.defaultPrevented
  }

  test('a link waits for the answer; another query of the page does not', () => {
    const { asked, stop } = guard()
    navigateShell('/o/acme/studio/projects/1/code?file=b', { replace: true })
    expect(asked).toHaveLength(0)
    navigateShell('/o/acme/studio')
    navigateShell('/o/acme/specs')
    expect(asked.map(({ signsOut }) => signsOut)).toEqual([false, false])
    expect(currentPath()).toBe('/o/acme/studio/projects/1/code')
    // Nobody answered: it asks again. The answer to the last one goes there, and what comes after is not asked about.
    asked[1]!.go()
    expect(currentPath()).toBe('/o/acme/specs')
    navigateShell('/o/acme/agents')
    expect(currentPath()).toBe('/o/acme/agents')
    expect(asked).toHaveLength(2)
    stop()
  })

  test('a page can name the part of the query that says what is open in it (STU-9)', () => {
    navigateShell('/o/acme/studio/projects/1/tables?rule=a&row=1')
    const { asked, stop } = guard(['rule'])
    navigateShell('/o/acme/studio/projects/1/tables?rule=a&row=2')
    navigateShell('/o/acme/studio/projects/1/tables?row=3&rule=a#x')
    expect(asked).toHaveLength(0)
    for (const to of ['/tables', '/tables?rule=b&row=3', '/code?rule=a']) navigateShell(`/o/acme/studio/projects/1${to}`)
    expect(asked).toHaveLength(3)
    asked[1]!.go()
    navigateShell('/o/acme/studio/projects/1/tables?rule=c')
    expect(asked).toHaveLength(3)
    stop()
  })

  test('a page that is left by a link tells it while it is drawn; one that goes on by itself does not, nor one that was asked about', () => {
    const page = '/o/acme/studio/projects/1/code'
    const told: string[] = []
    const stopTelling = onLeavingPage((left) => told.push(`${left} at ${currentPath()}`))
    navigateShell(`${page}?file=b`, { byLink: true })
    navigateShell('/o/acme/specs')
    expect(told).toEqual([])
    navigateShell(page, { byLink: true })
    expect(told).toEqual([`/o/acme/specs at /o/acme/specs`])

    const { asked, stop } = guard()
    navigateShell('/o/acme/specs', { byLink: true })
    expect(told).toHaveLength(1)
    asked[0]!.go()
    expect([currentPath(), told.length]).toEqual(['/o/acme/specs', 1])
    stop()
    stopTelling()
    navigateShell(page, { byLink: true })
    expect(told).toHaveLength(1)
  })

  test('signing out says so, and a page that stopped asking is left at once', () => {
    const { asked, stop } = guard()
    let isOut = false
    leaving(() => { isOut = true }, { signsOut: true })
    expect([isOut, asked[0]!.signsOut]).toEqual([false, true])
    asked[0]!.go()
    expect(isOut).toBe(true)
    stop()

    const again = guard()
    again.stop()
    navigateShell('/o/acme/specs')
    expect(currentPath()).toBe('/o/acme/specs')
    expect(again.asked).toHaveLength(0)
  })

  test('the browser asks when the tab closes, as long as the page does, and the newest page is the one that asks', () => {
    const first = guard()
    expect(closesTab()).toBe(true)
    const second = guard()
    first.stop()
    expect(closesTab()).toBe(true)
    navigateShell('/o/acme/specs')
    expect([first.asked.length, second.asked.length]).toEqual([0, 1])
    second.stop()
    expect(closesTab()).toBe(false)
  })
})
