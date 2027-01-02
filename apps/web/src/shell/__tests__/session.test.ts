/**
 * WEB-03 step 1: the tab's session. One `me.get` for every page that asks, a refresh on
 * `visibilitychange` only when the last answer is older than 5 minutes (a fake clock), the CSRF
 * token handed to the client, a 401 that signs the tab out and tells the other tabs, a
 * `reauth_required` that waits on its notice, a sign-out that clears the tab even when the
 * call fails, and OPS-14's state `legal` (a 403 `legal_not_accepted`: the acceptance screen).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { owedSignOutIn } from '../owed-sign-out'
import { ERROR_RETRY_MAX_MS, ERROR_RETRY_MS, homePathFor, orgHomePath, REAUTH_NOTICE_MS, REFRESH_AFTER_MS, SESSION_ENDED_MESSAGE, SessionStore, SIGN_OUT_RETRY_MS, SIGNED_IN, signedInMessage, SIGNED_OUT_MESSAGE, type ShellSession } from '../session'

const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'owner@acme.test', emailVerified: true, displayName: 'Owner' }
const ACME = { orgId: '00000000-0000-4000-8000-0000000000a1', slug: 'acme-dev', name: 'Acme Dev', role: 'owner' as const }
const BETA = { orgId: '00000000-0000-4000-8000-0000000000b2', slug: 'beta', name: 'Beta', role: 'editor' as const }

function me(overrides: Record<string, unknown> = {}) {
  return {
    user: USER,
    csrfToken: 'csrf-1',
    session: { id: '00000000-0000-4000-8000-00000000000f', createdAt: '2026-11-30T00:00:00.000Z', expiresAt: '2026-12-07T00:00:00.000Z' },
    memberships: [ACME, BETA],
    currentOrgId: ACME.orgId,
    ...overrides,
  }
}

function unauthenticated() {
  return new PlatformApiError({ status: 401, code: 'unauthenticated', message: 'me.get: no session', routeId: 'me.get' })
}

/** A client whose answers the test queues, a channel, a clock and recorded navigations. */
function harness(pagePath?: () => string, owed = { session: null as string | null }) {
  const calls: Array<{ id: string; input: unknown }> = []
  const answers: Array<() => Promise<unknown>> = []
  const csrf: Array<string | null> = []
  /** What the other tabs were told: that a session is over, and apart from it that one is there. */
  const posted: unknown[] = []
  const saidSignedIn: unknown[] = []
  /** Whose unsent words were kept and given back, with the state of the tab at that moment. */
  const unsent: string[] = []
  const keptFor: string[] = []
  const assigned: string[] = []
  const remembered: string[] = []
  const timers: Array<{ fn: () => void; ms: number }> = []
  /** Each clearing of browser data, with the order of events around it. */
  const events: string[] = []
  let clearings = 0
  /** For each clearing, whether the person signed out. */
  const signedOut: boolean[] = []
  let finishClearing: () => void = () => {}
  let listener: ((event: { data: unknown }) => void) | null = null
  let clock = 1_000_000
  let hidden = false
  let store: SessionStore
  const client = {
    async call(id: string, input: unknown) {
      calls.push({ id, input })
      const next = answers.shift()
      if (!next) throw new Error(`no answer queued for ${id}`)
      return next()
    },
    setCsrfToken(token: string | null) {
      csrf.push(token)
    },
  }
  store = new SessionStore({
    ...(pagePath ? { pagePath } : {}),
    owed: { read: () => owed.session, write: (session) => void (owed.session = session) },
    client: client as never,
    channel: { postMessage: m => void ((m as { type?: unknown }).type === SIGNED_IN ? saidSignedIn : posted).push(m), addEventListener: (_type, fn) => void (listener = fn) },
    now: () => clock,
    assign: url => {
      events.push(`assign ${url}`)
      assigned.push(url)
    },
    setTimeout: (fn, ms) => void timers.push({ fn, ms }),
    random: () => 0,
    rememberReauth: page => void remembered.push(page),
    hidden: () => hidden,
    unsent: { keep: who => void unsent.push(`keep ${who} ${store.snapshot().state}`), giveBack: who => void unsent.push(`back ${who}`) },
    keepOnlyFor: who => void keptFor.push(`${who} ${store.snapshot().state}`),
    forgetChats: async who => void events.push(`chats of ${who} go`),
    clearBrowserData: (signsOut) => {
      clearings++
      signedOut.push(signsOut)
      events.push('clear started')
      return new Promise<void>(resolve => {
        finishClearing = () => {
          events.push('clear done')
          resolve()
        }
        // Settles on its own unless a test holds it
        queueMicrotask(() => finishClearing())
      })
    },
  })
  return {
    store,
    calls,
    csrf,
    posted,
    saidSignedIn,
    unsent,
    keptFor,
    assigned,
    remembered,
    timers,
    owed,
    /** Runs what waits for a while, until `done`. */
    async passes(done: Promise<unknown>) {
      let isDone = false
      void done.finally(() => { isDone = true })
      for (let turn = 0; turn < 50 && !isDone; turn++) {
        await new Promise((resolve) => setImmediate(resolve))
        if (!isDone) timers.shift()?.fn()
      }
      await done
    },
    answer(value: unknown) {
      answers.push(async () => value)
    },
    fail(error: unknown, onCall?: () => void) {
      answers.push(async () => {
        onCall?.()
        throw error
      })
    },
    hide(value: boolean) {
      hidden = value
    },
    tick(ms: number) {
      clock += ms
    },
    deliver(data: unknown) {
      listener?.({ data })
    },
    meCalls: () => calls.filter(c => c.id === 'me.get').length,
    clearings: () => clearings,
    signedOut,
    events,
  }
}

describe('loading the session', () => {
  test('pages that ask together share one me.get; the CSRF token goes to the client', async () => {
    const h = harness()
    h.answer(me())
    expect(h.store.snapshot().state).toBe('idle')
    await Promise.all([h.store.ensureLoaded(), h.store.ensureLoaded(), h.store.ensureLoaded()])
    expect(h.meCalls()).toBe(1)
    expect(h.csrf).toEqual(['csrf-1'])
    expect(h.store.snapshot()).toMatchObject({ state: 'signed-in', session: { user: USER, memberships: [ACME, BETA], currentOrgId: ACME.orgId } })
    // The token is the client's alone: the state pages read does not carry it
    expect(JSON.stringify(h.store.snapshot())).not.toContain('csrf-1')
  })

  test('a 401 at load: signed out, nothing posted to the other tabs (this tab was never signed in)', async () => {
    const h = harness()
    h.fail(unauthenticated(), () => h.store.unauthorized(null))
    await h.store.ensureLoaded()
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.posted).toEqual([])
    expect(h.csrf).toEqual([null])
  })

  test('the tab asks again by itself while the error screen shows, less and less often, and opens the page when the platform answers (#1111)', async () => {
    const h = harness()
    const shown: string[] = []
    h.store.subscribe(() => shown.push(h.store.snapshot().state))
    for (let i = 0; i < 6; i++) h.fail(new TypeError('Failed to fetch'))
    await h.store.ensureLoaded()
    const first = h.store.snapshot().error
    for (let i = 0; i < 5; i++) {
      h.timers[i]!.fn()
      await Bun.sleep(0)
    }
    expect(h.timers.map(timer => timer.ms)).toEqual([ERROR_RETRY_MS, 10_000, 20_000, 40_000, ERROR_RETRY_MAX_MS, ERROR_RETRY_MAX_MS])
    expect(h.meCalls()).toBe(6)
    // The screen stayed as it was
    expect(shown).toEqual(['loading', 'error'])
    expect(h.store.snapshot().error).toBe(first)

    h.answer(me())
    h.timers[5]!.fn()
    await Bun.sleep(0)
    expect(h.store.snapshot().state).toBe('signed-in')
    expect(shown).toEqual(['loading', 'error', 'signed-in'])
    // Nothing is left that asks again
    for (const timer of h.timers) timer.fn()
    expect(h.meCalls()).toBe(7)
  })

  test('a hidden tab does not ask again until it is looked at; a session that ended meanwhile goes to sign in', async () => {
    const h = harness()
    h.fail(new TypeError('Failed to fetch'))
    await h.store.ensureLoaded()
    h.hide(true)
    h.timers[0]!.fn()
    expect(h.meCalls()).toBe(1)
    h.hide(false)
    h.fail(unauthenticated(), () => h.store.unauthorized(null))
    h.store.onVisible()
    await Bun.sleep(0)
    expect(h.meCalls()).toBe(2)
    expect(h.store.snapshot().state).toBe('signed-out')
  })

  test('a 503 or a network failure at load is state error, never signed-out; Retry signs in without a new sign-in', async () => {
    const h = harness()
    const unavailable = new PlatformApiError({ status: 503, code: 'unavailable', message: 'me.get: down', requestId: 'req-1', routeId: 'me.get' })
    h.fail(unavailable)
    await h.store.ensureLoaded()
    expect(h.store.snapshot()).toMatchObject({ state: 'error', error: unavailable })
    h.fail(new PlatformApiError({ status: 0, code: 'network', message: 'me.get: failed', routeId: 'me.get' }))
    await h.store.refresh()
    expect(h.store.snapshot().state).toBe('error')
    h.answer(me())
    await h.store.refresh()
    expect(h.store.snapshot().state).toBe('signed-in')
  })
})

describe('refreshing', () => {
  test('visibilitychange: no request within 5 minutes of the last answer, one after', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.tick(REFRESH_AFTER_MS - 1)
    h.store.onVisible()
    expect(h.meCalls()).toBe(1)
    h.tick(2)
    h.answer(me({ currentOrgId: BETA.orgId }))
    h.store.onVisible()
    await Promise.resolve()
    await Promise.resolve()
    expect(h.meCalls()).toBe(2)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(h.store.snapshot().session?.currentOrgId).toBe(BETA.orgId)
    // The refresh restarted the 5 minutes
    h.tick(60_000)
    h.store.onVisible()
    expect(h.meCalls()).toBe(2)
  })

  test('a failed refresh of a signed-in tab keeps the session (no error screen over the page)', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.fail(new PlatformApiError({ status: 502, code: 'internal', message: 'me.get: bad gateway', routeId: 'me.get' }))
    await h.store.refresh()
    expect(h.store.snapshot().state).toBe('signed-in')
  })

  test('an organisation change: me.currentOrg.set, then me.get again', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer({ currentOrgId: BETA.orgId })
    h.answer(me({ currentOrgId: BETA.orgId }))
    await h.store.setCurrentOrg(BETA.orgId)
    expect(h.calls.map(c => c.id)).toEqual(['me.get', 'me.currentOrg.set', 'me.get'])
    expect(h.calls[1]!.input).toEqual({ body: { orgId: BETA.orgId } })
    expect(h.store.snapshot().session?.currentOrgId).toBe(BETA.orgId)
    expect(h.store.orgBySlug('beta')).toEqual(BETA)
    expect(h.store.orgBySlug('nope')).toBeUndefined()
  })

  test('the service can only be read, or cannot write down where the person is: this tab goes to the organisation all the same', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    const failed = (status: number, over: { requestId?: string } = { requestId: 'req-1' }) =>
      new PlatformApiError({ status, code: status === 0 ? 'network' : 'unavailable', message: 'me.currentOrg.set', routeId: 'me.currentOrg.set', ...over })
    h.fail(failed(503))
    await h.store.setCurrentOrg(BETA.orgId)
    expect(h.store.snapshot().session?.currentOrgId).toBe(BETA.orgId)
    expect(h.calls.map(c => c.id)).toEqual(['me.get', 'me.currentOrg.set'])
    // nobody answered, something on the way did, or it is a no: the page says so
    for (const error of [failed(0, {}), failed(502, {}), failed(404)]) {
      h.fail(error)
      await expect(h.store.setCurrentOrg(ACME.orgId)).rejects.toBe(error)
      expect(h.store.snapshot().session?.currentOrgId).toBe(BETA.orgId)
    }
  })

  test('another tab opened another organisation: this tab goes on with the one whose page it shows', async () => {
    let page = '/o/acme-dev/specs/SHOP/items?view=board#talk'
    const h = harness(() => page)
    const currentAfter = async (answer: Parameters<typeof me>[0]) => {
      h.answer(me(answer))
      await h.store.refresh()
      return h.store.snapshot().session?.currentOrgId
    }
    // The first answer decides: OrgRoute tells the server when it is another one than the page's
    expect(await currentAfter({ currentOrgId: ACME.orgId })).toBe(ACME.orgId)
    expect(await currentAfter({ currentOrgId: BETA.orgId })).toBe(ACME.orgId)
    // Not a member any more
    expect(await currentAfter({ currentOrgId: BETA.orgId, memberships: [BETA] })).toBe(BETA.orgId)
    // Back in it, but the tab is at the other one now: nothing is kept of a page that it was not switched to
    expect(await currentAfter({ currentOrgId: BETA.orgId })).toBe(BETA.orgId)
    // A page without an organisation has none of its own
    page = '/inbox'
    expect(await currentAfter({ currentOrgId: ACME.orgId })).toBe(ACME.orgId)
  })

  test('only the latest me.get counts: an older answer that comes back later is dropped', async () => {
    const h = harness()
    let releaseOld: (value: unknown) => void = () => {}
    h.calls.length = 0
    const client = h.store as unknown as { deps: { client: { call: (id: string) => Promise<unknown> } } }
    const calls: Array<(value: unknown) => void> = []
    client.deps.client.call = () => new Promise(resolve => calls.push(resolve))
    const first = h.store.refresh()
    const second = h.store.refresh()
    releaseOld = calls[0]!
    calls[1]!(me({ currentOrgId: BETA.orgId }))
    await second
    releaseOld(me({ currentOrgId: ACME.orgId }))
    await first
    expect(h.store.snapshot().session?.currentOrgId).toBe(BETA.orgId)
  })

  test('whoever waits for an answer that a newer one overtook goes on with the newer session, and not with the one of before', async () => {
    const h = harness()
    h.answer(me({ currentOrgId: ACME.orgId }))
    await h.store.ensureLoaded()
    const calls: Array<(value: unknown) => void> = []
    ;(h.store as unknown as { deps: { client: { call: () => Promise<unknown> } } }).deps.client.call = () => new Promise((resolve) => calls.push(resolve))
    // the person left Acme: the dialog asks, and so does the page that hears of it
    const left = me({ currentOrgId: BETA.orgId, memberships: [BETA] })
    const seen: unknown[] = []
    const gone = h.store.refresh().then(() => seen.push(h.store.snapshot().session?.memberships.map((m) => m.orgId)))
    void h.store.refresh()
    void h.store.refresh()
    calls[0]!(left)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(seen).toEqual([])
    calls[1]!(left)
    calls[2]!(left)
    await gone
    expect(seen).toEqual([[BETA.orgId]])
  })
})

describe('signed out', () => {
  test('a 401 while signed in: cleared, the token forgotten, and the other tabs told once', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.store.unauthorized(null)
    expect(h.store.snapshot()).toEqual({ state: 'signed-out', ended: true })
    expect(h.csrf).toEqual(['csrf-1', null])
    // the platform ended it (not the person): `ended`, still a sign-out for every tab
    expect(h.posted).toEqual([SESSION_ENDED_MESSAGE])
    expect(SESSION_ENDED_MESSAGE.type).toBe(SIGNED_OUT_MESSAGE.type)
    // A second 401 (another call in flight) posts nothing more
    h.store.unauthorized(null)
    expect(h.posted).toHaveLength(1)
    // A page that asks again gets signed-out without a request (no loop)
    await h.store.ensureLoaded()
    expect(h.meCalls()).toBe(1)
  })

  test('EVR-5: a change that every tab shows is read in each tab of the same person; one in the background reads it when it is looked at', async () => {
    const here = harness()
    here.answer(me())
    await here.store.ensureLoaded()
    here.answer(me())
    await here.store.refreshEverywhere()
    expect(here.posted).toEqual([{ type: 'changed', person: me().user.id }])
    expect(here.meCalls()).toBe(2)
    // another tab, that shows, reads it at once and says nothing itself
    here.answer(me())
    here.deliver(here.posted[0])
    expect(here.meCalls()).toBe(3)
    expect(here.posted).toHaveLength(1)
    // one in the background waits until somebody looks
    here.hide(true)
    here.deliver(here.posted[0])
    expect(here.meCalls()).toBe(3)
    here.hide(false)
    here.answer(me())
    here.store.onVisible()
    expect(here.meCalls()).toBe(4)
    // another person's change is nothing of this tab, and a tab without a person has nothing to read
    here.deliver({ type: 'changed', person: 'somebody-else' })
    expect(here.meCalls()).toBe(4)
    const out = harness()
    out.deliver(here.posted[0])
    expect(out.meCalls()).toBe(0)
  })

  test('the message from another tab signs this one out without posting it again', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.deliver({ type: 'signed-out' })
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.posted).toEqual([])
    // a session another tab saw end signs this one out too
    const ended = harness()
    ended.answer(me())
    await ended.store.ensureLoaded()
    ended.deliver(SESSION_ENDED_MESSAGE)
    expect(ended.store.snapshot().state).toBe('signed-out')
    expect(ended.posted).toEqual([])
    h.deliver('something else')
    h.deliver(null)
    expect(h.store.snapshot().state).toBe('signed-out')
  })

  test('WEB-10: a 401 or another tab\'s sign-out clears the browser\'s workspace data once; a tab never signed in keeps it', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.store.unauthorized(null)
    h.store.unauthorized(null)
    expect(h.clearings()).toBe(1)

    const other = harness()
    other.answer(me())
    await other.store.ensureLoaded()
    other.deliver({ type: 'signed-out' })
    expect(other.clearings()).toBe(1)

    // A page that never signed in (a 401 at load, or the message from another tab)
    const never = harness()
    never.fail(unauthenticated(), () => never.store.unauthorized(null))
    await never.store.ensureLoaded()
    never.deliver({ type: 'signed-out' })
    expect(never.clearings()).toBe(0)
  })

  test('what is not saved in Studio goes with a sign-out, here or in another tab, and stays when the session ended by itself', async () => {
    const signedIn = async () => {
      const h = harness()
      h.answer(me())
      await h.store.ensureLoaded()
      return h
    }
    const here = await signedIn()
    here.answer({ endSessionUrl: null })
    await here.store.signOut()
    const there = await signedIn()
    there.deliver(SIGNED_OUT_MESSAGE)
    const deleted = await signedIn()
    await deleted.store.ended('/goodbye')
    expect([here.signedOut, there.signedOut, deleted.signedOut]).toEqual([[true], [true], [true]])

    const expired = await signedIn()
    expired.store.unauthorized(null)
    const expiredThere = await signedIn()
    expiredThere.deliver(SESSION_ENDED_MESSAGE)
    expect([expired.signedOut, expiredThere.signedOut]).toEqual([[false], [false]])
  })

  test('what stands unsent is kept before the session is forgotten, only when it ended by itself, and given back at the next sign-in', async () => {
    const ended = harness()
    ended.answer(me())
    await ended.store.ensureLoaded()
    ended.store.unauthorized(null)
    ended.store.unauthorized(null)
    expect(ended.unsent).toEqual([`back ${USER.id}`, `keep ${USER.id} signed-in`])
    // kept before the browser's data is cleared, not after it
    expect(ended.events[0]).toBe('clear started')
    ended.answer(me())
    await ended.store.refresh()
    expect(ended.unsent.at(-1)).toBe(`back ${USER.id}`)
    expect(ended.store.snapshot().ended).toBeUndefined()
    // a refresh of a tab that is signed in gives nothing back
    ended.answer(me())
    await ended.store.refresh()
    expect(ended.unsent).toHaveLength(3)

    const signedOut = harness()
    signedOut.answer(me())
    await signedOut.store.ensureLoaded()
    signedOut.answer({ endSessionUrl: null })
    await signedOut.store.signOut()
    expect(signedOut.unsent).toEqual([`back ${USER.id}`])
    expect(signedOut.store.snapshot().ended).toBeUndefined()

    const again = harness(() => '/o/acme-dev/specs/NEX')
    again.answer(me())
    await again.store.ensureLoaded()
    again.store.unauthorized('/api/v1/auth/sign-in?prompt=login')
    expect(again.unsent.at(-1)).toBe(`keep ${USER.id} signed-in`)
  })

  test('a tab that signs in says so once; one that was signed out reads the session, and no other does', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer(me())
    await h.store.refresh()
    expect(h.saidSignedIn).toEqual([signedInMessage(USER.id)])
    // signed in already, or not yet asked: nothing to do
    h.deliver(signedInMessage(USER.id))
    const idle = harness()
    idle.deliver(signedInMessage(USER.id))
    expect([h.meCalls(), idle.meCalls()]).toEqual([2, 0])
    h.store.unauthorized(null)
    h.answer(me())
    h.deliver(signedInMessage(USER.id))
    await Promise.resolve()
    await Bun.sleep(0)
    expect(h.meCalls()).toBe(3)
    expect(h.store.snapshot().state).toBe('signed-in')
    expect(h.assigned).toEqual([])
  })

  test('somebody else signs in after a session that ended: the page is loaded anew, so nothing of the person before is left in it', async () => {
    const h = harness(() => '/sign-in?returnTo=%2Fo%2Facme-dev%2Fspecs')
    h.answer(me())
    await h.store.ensureLoaded()
    h.store.unauthorized(null)
    h.answer(me({ user: { ...USER, id: '00000000-0000-4000-8000-000000000002' } }))
    await h.store.refresh()
    expect(h.assigned).toEqual(['/sign-in?returnTo=%2Fo%2Facme-dev%2Fspecs'])
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.unsent.filter(one => one.startsWith('back'))).toHaveLength(1)
  })

  test('somebody else signs in in another tab while this one shows the pages of the person before: it is loaded anew at once, and what they wrote is kept for them', async () => {
    const other = '00000000-0000-4000-8000-000000000002'
    const h = harness(() => '/o/acme-dev/studio?tab=agents')
    h.answer(me())
    await h.store.ensureLoaded()
    // a tab of an older version of the app says no name
    h.deliver({ type: SIGNED_IN })
    h.deliver(signedInMessage(USER.id))
    expect(h.assigned).toEqual([])
    h.deliver(signedInMessage(other))
    h.deliver(signedInMessage(other))
    await Bun.sleep(0)
    expect(h.assigned).toEqual(['/o/acme-dev/studio?tab=agents'])
    expect(h.unsent).toEqual([`back ${USER.id}`, `keep ${USER.id} signed-in`])
    expect(h.signedOut).toEqual([false])
    expect(h.events.at(-1)).toBe('assign /o/acme-dev/studio?tab=agents')
  })

  test('a fresh token of somebody else is not theirs who pressed: it is refused, and the page is loaded anew', async () => {
    const h = harness(() => '/account')
    expect(h.store.isSamePerson(me())).toBe(true)
    h.answer(me())
    await h.store.ensureLoaded()
    expect(h.store.isSamePerson(me())).toBe(true)
    expect(h.store.isSamePerson(me({ user: { ...USER, id: '00000000-0000-4000-8000-000000000002' } }))).toBe(false)
    await Bun.sleep(0)
    expect(h.assigned).toEqual(['/account'])
  })

  test('a me.get in flight when the tab is signed out does not sign it back in', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    let release: (value: unknown) => void = () => {}
    ;(h.store as unknown as { deps: { client: { call: () => Promise<unknown> } } }).deps.client.call = () => new Promise(resolve => (release = resolve))
    const late = h.store.refresh()
    h.store.unauthorized(null)
    release(me())
    await late
    expect(h.store.snapshot().state).toBe('signed-out')
  })
})

describe('reauth_required', () => {
  test('shows the notice, keeps the session, and goes to the sign-in address after the notice', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    const url = '/api/v1/auth/sign-in?prompt=login&returnTo=%2Faccount'
    h.store.unauthorized(url)
    expect(h.store.snapshot()).toMatchObject({ state: 'signed-in', reauth: { signInUrl: url } })
    expect(h.posted).toEqual([])
    expect(h.timers).toHaveLength(1)
    expect(h.timers[0]!.ms).toBe(REAUTH_NOTICE_MS)
    expect(h.assigned).toEqual([])
    h.timers[0]!.fn()
    expect(h.assigned).toEqual([url])
    // A second reauth answer meanwhile does not queue a second trip
    h.store.unauthorized(url)
    expect(h.timers).toHaveLength(1)
  })

  test('WEB-15: an answer whose returnTo is / (no Referer reaches the server) comes back to the page that asked', async () => {
    const h = harness(() => '/account/api-tokens')
    h.answer(me())
    await h.store.ensureLoaded()
    h.store.unauthorized('/api/v1/auth/sign-in?prompt=login&returnTo=%2F')
    const back = '/api/v1/auth/sign-in?prompt=login&returnTo=%2Faccount%2Fapi-tokens'
    expect(h.store.snapshot().reauth).toEqual({ signInUrl: back })
    h.timers[0]!.fn()
    expect(h.assigned).toEqual([back])
    // back there, the page says that the action is still to do
    expect(h.remembered).toEqual(['/account/api-tokens'])
  })
})

describe('sso_required (PLT-18)', () => {
  test("shows the single sign-on notice, keeps the session, then goes to the organisation's sign-in back to this page", async () => {
    const h = harness(() => '/o/acme-dev/specs/42')
    h.answer(me())
    await h.store.ensureLoaded()
    h.store.ssoRequired('/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev%2Fagents')
    const back = '/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev%2Fspecs%2F42'
    expect(h.store.snapshot()).toMatchObject({ state: 'signed-in', reauth: { signInUrl: back, sso: true } })
    expect(h.posted).toEqual([])
    expect(h.timers).toHaveLength(1)
    expect(h.timers[0]!.ms).toBe(REAUTH_NOTICE_MS)
    expect(h.assigned).toEqual([])
    h.timers[0]!.fn()
    expect(h.assigned).toEqual([back])
    // The other calls of the page that were refused meanwhile queue no second trip
    h.store.ssoRequired('/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev%2Fagents')
    h.store.unauthorized('/api/v1/auth/sign-in?prompt=login')
    expect(h.timers).toHaveLength(1)
  })
})

describe('legal_not_accepted (OPS-14)', () => {
  const legal = () => new PlatformApiError({ status: 403, code: 'legal_not_accepted', message: 'me.get: accept the legal documents', routeId: 'me.get' })

  test('at load: state legal, signed in but not signed-in; nothing posted; once accepted, me.get signs the tab in', async () => {
    const h = harness()
    h.fail(legal())
    await h.store.ensureLoaded()
    expect(h.store.snapshot()).toEqual({ state: 'legal' })
    expect(h.posted).toEqual([])
    h.answer(me())
    await h.store.refresh()
    expect(h.store.snapshot().state).toBe('signed-in')
    expect(h.csrf).toEqual(['csrf-1'])
  })

  test('a 403 on another call while signed in (a new version): state legal; repeated, nothing changes', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.store.legalNotAccepted()
    h.store.legalNotAccepted()
    expect(h.store.snapshot()).toEqual({ state: 'legal' })
    // A refresh that is still refused keeps it
    h.fail(legal(), () => h.store.legalNotAccepted())
    await h.store.refresh()
    expect(h.store.snapshot().state).toBe('legal')
  })

  test('a signed-out tab stays signed out', async () => {
    const h = harness()
    h.fail(unauthenticated())
    await h.store.ensureLoaded()
    h.store.legalNotAccepted()
    expect(h.store.snapshot().state).toBe('signed-out')
  })

  test('signing out from the acceptance screen tells the other tabs and clears the browser data, as from a signed-in tab', async () => {
    const h = harness()
    h.fail(legal())
    await h.store.ensureLoaded()
    h.answer({ endSessionUrl: null })
    await h.store.signOut()
    expect(h.posted).toEqual([SIGNED_OUT_MESSAGE])
    expect(h.clearings()).toBe(1)
    expect(h.assigned).toEqual(['/sign-in'])
    expect(h.store.snapshot().state).toBe('signed-out')
  })

  test('signing out from the acceptance screen before its documents came, or when they did not load: they bring the CSRF token, and the session ends', async () => {
    const refused = () => new PlatformApiError({ status: 403, code: 'csrf_invalid', message: 'auth.signOut: no token', routeId: 'auth.signOut' })
    const h = harness()
    h.fail(legal())
    await h.store.ensureLoaded()
    h.fail(refused())
    h.answer({ required: [], csrfToken: 'csrf-legal' })
    h.answer({ endSessionUrl: 'https://accounts.example/logout' })
    await h.store.signOut()
    expect(h.calls.map(c => c.id)).toEqual(['me.get', 'auth.signOut', 'legal.required', 'auth.signOut'])
    expect(h.csrf[0]).toBe('csrf-legal')
    expect(h.assigned).toEqual(['https://accounts.example/logout'])
    // it is asked once more and not for ever, and a tab that is signed in leaves it to the client
    for (const state of ['legal', 'signed-in'] as const) {
      const k = harness()
      if (state === 'legal') k.fail(legal())
      else k.answer(me())
      await k.store.ensureLoaded()
      k.fail(refused())
      if (state === 'legal') {
        k.answer({ required: [], csrfToken: 'csrf-legal' })
        k.fail(refused())
      }
      await k.store.signOut()
      expect(k.calls.filter(c => c.id === 'auth.signOut')).toHaveLength(state === 'legal' ? 2 : 1)
      expect(k.assigned).toEqual(['/sign-in'])
    }
  })

  test('a 401 on the acceptance screen (the session ended): signed out, and the other tabs told', async () => {
    const h = harness()
    h.fail(legal())
    await h.store.ensureLoaded()
    h.store.unauthorized(null)
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.posted).toEqual([SESSION_ENDED_MESSAGE])
  })
})

describe('signOut (step 11)', () => {
  test('auth.signOut, then the other tabs, then /sign-in (no provider sign-out page)', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer({ endSessionUrl: null })
    await h.store.signOut()
    expect(h.calls.at(-1)!.id).toBe('auth.signOut')
    expect(h.posted).toEqual([SIGNED_OUT_MESSAGE])
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.assigned).toEqual(['/sign-in'])
  })

  test('the provider\'s sign-out page when there is one; `next` replaces both', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer({ endSessionUrl: 'https://accounts.example/logout?id=1' })
    await h.store.signOut()
    expect(h.assigned).toEqual(['https://accounts.example/logout?id=1'])
    const k = harness()
    k.answer(me())
    await k.store.ensureLoaded()
    k.answer({ endSessionUrl: 'https://accounts.example/logout' })
    await k.store.signOut({ next: '/api/v1/auth/sign-in?returnTo=%2Finvite&prompt=select_account' })
    expect(k.assigned).toEqual(['/api/v1/auth/sign-in?returnTo=%2Finvite&prompt=select_account'])
  })

  test('whose browser it is now is settled before the pages have a session, and once (#2215)', async () => {
    const h = harness()
    h.answer(me())
    h.answer(me())
    await h.store.ensureLoaded()
    await h.store.refresh()
    expect(h.keptFor).toEqual([`${me().user.id} loading`])
  })

  test('the chats that are in this browser only stay, and go before the page does when the person says so (#2215)', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer({ endSessionUrl: null })
    await h.store.signOut()
    expect(h.events.filter(event => event.startsWith('chats'))).toEqual([])
    const k = harness()
    k.answer(me())
    await k.store.ensureLoaded()
    k.answer({ endSessionUrl: null })
    await k.store.signOut({ forgetsChats: true })
    expect(k.events.slice(-3)).toEqual(['clear done', `chats of ${me().user.id} go`, 'assign /sign-in'])
  })

  test('pressed twice it happens once, and the tab goes to the provider: the second call would answer 401 and lead to /sign-in', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer({ endSessionUrl: 'https://accounts.example/logout' })
    h.fail(new PlatformApiError({ status: 401, code: 'unauthenticated', message: 'auth.signOut: no session', routeId: 'auth.signOut' }))
    await Promise.all([h.store.signOut(), h.store.signOut()])
    await h.store.signOut()
    expect(h.calls.filter((c) => c.id === 'auth.signOut')).toHaveLength(1)
    expect([h.assigned, h.posted]).toEqual([['https://accounts.example/logout'], [SIGNED_OUT_MESSAGE]])
  })

  const noAnswer = () => new PlatformApiError({ status: 0, code: 'network', message: 'auth.signOut: failed', routeId: 'auth.signOut' })
  const down = () => new PlatformApiError({ status: 503, code: 'unavailable', message: 'auth.signOut: only to be read', routeId: 'auth.signOut' })

  test('a failed call still clears the tab and goes to /sign-in; a javascript: address is never followed', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    for (let tryNo = 0; tryNo <= SIGN_OUT_RETRY_MS.length; tryNo++) h.fail(noAnswer())
    await h.passes(h.store.signOut())
    expect(h.calls.filter((c) => c.id === 'auth.signOut')).toHaveLength(SIGN_OUT_RETRY_MS.length + 1)
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.posted).toEqual([SIGNED_OUT_MESSAGE])
    expect(h.assigned).toEqual(['/sign-in'])
    const k = harness()
    k.answer(me())
    await k.store.ensureLoaded()
    k.answer({ endSessionUrl: 'javascript:alert(1)' })
    await k.store.signOut()
    expect(k.assigned).toEqual(['/sign-in'])
  })

  test('a platform that answers again after a moment: signed out as always, and nothing is owed', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.fail(down())
    h.answer({ endSessionUrl: 'https://accounts.example/logout' })
    const leaving = h.store.signOut()
    expect(h.owed.session).toBe(me().session.id)
    await h.passes(leaving)
    expect([h.assigned, h.owed.session]).toEqual([['https://accounts.example/logout'], null])
  })

  test('one that the platform could not do is not forgotten: the next page shows nothing of the person, and ends the session as soon as it can', async () => {
    const here = harness()
    here.answer(me())
    await here.store.ensureLoaded()
    for (let tryNo = 0; tryNo <= SIGN_OUT_RETRY_MS.length; tryNo++) here.fail(down())
    await here.passes(here.store.signOut())

    const next = harness(undefined, here.owed)
    const seen: string[] = []
    next.store.subscribe(() => void seen.push(next.store.snapshot().state))
    next.hide(true)
    next.answer(me())
    for (let tryNo = 0; tryNo <= SIGN_OUT_RETRY_MS.length; tryNo++) next.fail(down())
    await next.passes(next.store.ensureLoaded())
    expect(next.store.snapshot()).toMatchObject({ state: 'error', owesSignOut: true })
    // nobody looks at the page, and it asks again all the same
    next.answer(me())
    next.answer({ endSessionUrl: 'https://accounts.example/logout' })
    next.timers.shift()!.fn()
    await next.passes(new Promise((resolve) => setImmediate(resolve)))
    expect(next.store.snapshot()).toEqual({ state: 'signed-out', signedOutLate: true })
    expect([next.assigned, next.owed.session]).toEqual([['https://accounts.example/logout'], null])
    expect(seen).not.toContain('signed-in')
    expect(next.saidSignedIn).toEqual([])
  })

  test('whoever has signed in anew stays signed in, and a session that is over already owes nothing', async () => {
    const h = harness(undefined, { session: '00000000-0000-4000-8000-0000000000aa' })
    h.answer(me())
    await h.store.ensureLoaded()
    expect([h.store.snapshot().state, h.owed.session, h.meCalls()]).toEqual(['signed-in', null, 1])
    const k = harness(undefined, { session: me().session.id })
    k.fail(unauthenticated(), () => k.store.unauthorized(null))
    await k.store.ensureLoaded()
    expect([k.store.snapshot().state, k.owed.session]).toEqual(['signed-out', null])
  })

  test('a browser that keeps nothing: no page fails for it', () => {
    const refuses = owedSignOutIn(() => { throw new Error('refused') })
    refuses.write('one')
    expect(refuses.read()).toBeNull()
    const kept = new Map<string, string>()
    const keeps = owedSignOutIn(() => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) }))
    keeps.write('one')
    expect(keeps.read()).toBe('one')
    keeps.write(null)
    expect([keeps.read(), kept.size]).toEqual([null, 0])
  })
})

describe('ended (OPS-07: the account was deleted)', () => {
  test('no call; the other tabs are told, the browser data is cleared before the tab leaves for `next`', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    const before = h.calls.length
    await h.store.ended('/sign-in?accountDeleted=2026-12-09T10%3A00%3A00.000Z')
    expect(h.calls.length).toBe(before)
    expect(h.posted).toEqual([SIGNED_OUT_MESSAGE])
    expect(h.store.snapshot().state).toBe('signed-out')
    expect(h.csrf.at(-1)).toBeNull()
    expect(h.events.slice(-3)).toEqual(['clear started', 'clear done', 'assign /sign-in?accountDeleted=2026-12-09T10%3A00%3A00.000Z'])
  })

  test('an address of another origin is never followed', async () => {
    for (const next of ['//evil.example/sign-in', 'https://evil.example/', 'javascript:alert(1)']) {
      const h = harness()
      h.answer(me())
      await h.store.ensureLoaded()
      await h.store.ended(next)
      expect(h.assigned).toEqual(['/sign-in'])
    }
  })
})

describe('signOut clears the browser\'s workspace data (WEB-10 step 11)', () => {
  test('before it leaves the page, also when the call failed or the tab was not signed in', async () => {
    const h = harness()
    h.answer(me())
    await h.store.ensureLoaded()
    h.answer({ endSessionUrl: null })
    await h.store.signOut()
    expect(h.events).toEqual(['clear started', 'clear done', 'assign /sign-in'])

    const failed = harness()
    failed.answer(me())
    await failed.store.ensureLoaded()
    for (let tryNo = 0; tryNo <= SIGN_OUT_RETRY_MS.length; tryNo++) failed.fail(new PlatformApiError({ status: 0, code: 'network', message: 'auth.signOut: failed', routeId: 'auth.signOut' }))
    await failed.passes(failed.store.signOut())
    expect(failed.events).toEqual(['clear started', 'clear done', 'assign /sign-in'])

    // The invitation's "Use another account" from a tab whose session had already ended
    const out = harness()
    out.answer({ endSessionUrl: null })
    await out.store.signOut({ next: '/api/v1/auth/sign-in?returnTo=%2Finvite&prompt=select_account' })
    expect(out.clearings()).toBe(1)
    expect(out.events.at(-1)).toBe('assign /api/v1/auth/sign-in?returnTo=%2Finvite&prompt=select_account')
  })

  test('a clearing that fails or throws never keeps the person on the page', async () => {
    for (const clearBrowserData of [() => Promise.reject(new Error('quota')), () => { throw new Error('no storage') }]) {
      const assigned: string[] = []
      const store = new SessionStore({
        client: { call: async () => ({ endSessionUrl: null }), setCsrfToken: () => {} } as never,
        channel: null,
        assign: url => void assigned.push(url),
        clearBrowserData: clearBrowserData as () => Promise<unknown>,
      })
      await store.signOut()
      expect(assigned).toEqual(['/sign-in'])
    }
  })
})

describe('homePathFor (the `/` redirect, step 3)', () => {
  const base: ShellSession = { user: USER, memberships: [], currentOrgId: null }
  test('no organisation: /welcome', () => {
    expect(homePathFor(base)).toBe('/welcome')
  })
  test('personal use needs no profile form, team onboarding still asks for a name', () => {
    expect(homePathFor({ user: { ...USER, displayName: null }, memberships: [{ ...ACME, personal: true }], currentOrgId: ACME.orgId })).toBe('/o/acme-dev/home')
    for (const displayName of [null, '', '  ']) expect(homePathFor({ user: { ...USER, displayName }, memberships: [ACME], currentOrgId: ACME.orgId })).toBe('/welcome')
  })
  test('the current organisation, else the first by name', () => {
    expect(homePathFor({ ...base, memberships: [BETA, ACME], currentOrgId: BETA.orgId })).toBe('/o/beta/home')
    expect(homePathFor({ ...base, memberships: [BETA, ACME], currentOrgId: null })).toBe('/o/acme-dev/home')
    expect(homePathFor({ ...base, memberships: [BETA, ACME], currentOrgId: '00000000-0000-4000-8000-0000000000ff' })).toBe('/o/acme-dev/home')
  })
  test('OPS-13: a suspended organisation is home only when all of them are', () => {
    const acmeSuspended = { ...ACME, suspended: true as const }
    expect(homePathFor({ ...base, memberships: [BETA, acmeSuspended], currentOrgId: ACME.orgId })).toBe('/o/beta/home')
    expect(homePathFor({ ...base, memberships: [BETA, acmeSuspended], currentOrgId: null })).toBe('/o/beta/home')
    expect(homePathFor({ ...base, memberships: [acmeSuspended], currentOrgId: ACME.orgId })).toBe('/o/acme-dev/home')
    expect(homePathFor({ ...base, memberships: [{ ...BETA, suspended: true as const }, acmeSuspended], currentOrgId: BETA.orgId })).toBe('/o/beta/home')
  })
  test('the short name is encoded', () => {
    expect(orgHomePath('a b')).toBe('/o/a%20b/home')
  })
})
