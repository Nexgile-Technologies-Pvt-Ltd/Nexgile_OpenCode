/**
 * What the tests of the organisation's sign-ins (SHW-9) share: a made-up application that people sign in to in several ways, and a made-up
 * platform that keeps the sign-ins by the same rules as `apps/platform-api/src/modules/browser-sign-ins/service.ts`.
 */
import { totpCode } from '@nexgile/shared/config/browser-test-accounts'
import type { HeldSignIn, SharedAccountAt, SharedAnswer, SharedPlace, SharedSignInsPlatform } from '../shared-sign-ins'

export const PASSWORD = 'Correct-Horse-7421' // gitleaks:allow: a test value, not a secret (OPS-05)
export const AUTHENTICATOR = 'JBSWY3DPEHPK3PXP'
export const ADMIN: SharedAccountAt = { name: 'admin', user: 'admin@shop.test', password: PASSWORD, sites: ['127.0.0.1'] }

/** `one`: both fields on a page. `two`: the user name first. `code`: a code after it. `riddle`: a box to press after it. `question`: a field for an answer after it. `spa`: a page that signs in by script and keeps its key in the storage. `frame`: the form is in a frame. */
export type FormKind = 'one' | 'two' | 'code' | 'riddle' | 'question' | 'spa' | 'frame' | 'none' | 'landing'

export function madeUpShop(form: FormKind = 'one') {
  const sessions = new Set<string>()
  const it = {
    form,
    /** Passwords that were sent, in order. */
    tries: [] as string[],
    signedInTimes: 0,
    codes: [] as string[],
    /** Sessions hold only for a browser that came with this word. */
    tied: false,
    /** It takes this long to answer a sign-in. */
    slowMs: 0,
    password: PASSWORD,
    saved: [] as string[],
    origin: '',
    endAll: () => sessions.clear(),
    isIn: (cookie: string | null) => sessions.has(/(?:^|; )sid=([^;]+)/.exec(cookie ?? '')?.[1] ?? ''),
    newSession: () => {
      const id = `sid-${crypto.randomUUID()}`
      sessions.add(id)
      it.signedInTimes++
      return id
    },
    stop: () => server.stop(true),
  }
  const html = (body: string, init: ResponseInit = {}) => new Response(`<!doctype html><html lang="en">${body}</html>`, { ...init, headers: { 'content-type': 'text/html; charset=utf-8', ...(init.headers as Record<string, string>) } })
  const goes = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } })
  const next = (url: URL) => encodeURIComponent(url.searchParams.get('next') ?? '/')
  const page = (title: string, body: string) => html(`<head><title>${title}</title></head><body><h1>${title}</h1>${body}</body>`)
  const formOf = (url: URL, error = '') => {
    const at = `/login?next=${next(url)}`
    if (it.form === 'two') return `<form method="post" action="/login/user?next=${next(url)}">${error}<label>Email <input name="email" type="email" autocomplete="username"></label><button>Next</button></form>`
    return `<form method="post" action="${at}">${error}<label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password"></label><button type="submit">Sign in</button></form>`
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const isIn = it.isIn(request.headers.get('cookie')) || sessions.has(request.headers.get('authorization') ?? '')
      const fields = new URLSearchParams(request.method === 'POST' && url.pathname !== '/api/login' ? await request.text() : '')
      if (request.method === 'POST' && it.slowMs) await Bun.sleep(it.slowMs)
      const enters = (body: URLSearchParams) => {
        const password = String(body.get('password') ?? '')
        it.tries.push(password)
        return password === it.password
      }
      const inside = () => goes(url.searchParams.get('next') ?? '/', { 'set-cookie': `sid=${it.newSession()}; Path=/; HttpOnly` })
      switch (url.pathname) {
        case '/login':
          if (request.method === 'GET') {
            if (it.form === 'frame') return page('Sign in', `<iframe src="/login/frame?next=${next(url)}" width="500" height="300"></iframe>`)
            if (it.form === 'none') return page('Sign in', '<p>Ask your administrator for a link.</p>')
            return page('Sign in', formOf(url))
          }
          if (!enters(fields)) return page('Sign in', formOf(url, '<p>Wrong email or password.</p>'))
          if (it.form === 'code') return goes(`/login/code?next=${next(url)}`)
          if (it.form === 'question') return page('Are you a person?', '<form method="post" action="/login/answer"><label>In the picture is <input name="answer"></label><button>Continue</button></form>')
          if (it.form === 'riddle') return goes(`/login/riddle?next=${next(url)}`)
          return inside()
        case '/login/user':
          return page('Sign in', `<form method="post" action="/login?next=${next(url)}"><input type="hidden" name="email" value="${fields.get('email')}"><label>Password <input name="password" type="password"></label><button>Sign in</button></form>`)
        case '/login/frame':
          return html(`<title>Frame</title><form method="post" target="_top" action="/login?next=${next(url)}"><input aria-label="Email" name="email" type="email"><input aria-label="Password" name="password" type="password"><button>Sign in</button></form>`)
        case '/login/code': {
          if (request.method === 'GET') return page('One more step', `<form method="post"><label>Code of your authenticator app <input name="otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label><button>Verify</button></form>`)
          const code = String(fields.get('otp') ?? '')
          const isNew = !it.codes.includes(code)
          it.codes.push(code)
          return isNew && code === totpCode(AUTHENTICATOR) ? inside() : page('One more step', `<form method="post"><p>That code does not work.</p><label>Code <input name="otp" inputmode="numeric" maxlength="6"></label><button>Verify</button></form>`)
        }
        case '/login/riddle':
          return page('Are you a person?', '<iframe title="captcha" src="/riddle" width="300" height="80"></iframe>')
        case '/riddle': return html('<p>Press the box</p>')
        case '/logout':
          for (const id of [...sessions]) if ((request.headers.get('cookie') ?? '').includes(id)) sessions.delete(id)
          return goes('/login', { 'set-cookie': 'sid=; Path=/; Max-Age=0' })
        // -- the one that signs in by script --------------------------------------------------------------------------------------------------
        case '/api/login': {
          const body = (await request.json()) as { password: string }
          it.tries.push(body.password)
          return body.password === it.password ? Response.json({ token: it.newSession() }) : Response.json({ error: 'no' }, { status: 401 })
        }
        case '/api/me': return isIn ? Response.json({ name: 'Admin' }) : new Response(null, { status: 401 })
        case '/app':
          return html(`<head><title>Shop</title></head><body><div id="root"></div><script>
            const root = document.getElementById('root')
            const signIn = () => { history.pushState({}, '', '/app/login'); root.innerHTML = '<h1>Sign in</h1><form id="f"><input aria-label="Email" name="email"><input aria-label="Password" name="password" type="password"><button>Sign in</button><p id="e"></p></form>'
              document.getElementById('f').onsubmit = async e => { e.preventDefault(); const r = await fetch('/api/login', { method: 'POST', body: JSON.stringify({ password: e.target.password.value }) }); if (!r.ok) { document.getElementById('e').textContent = 'Wrong'; return } localStorage.setItem('session', JSON.stringify({ token: (await r.json()).token, theme: 'light' })); show() } }
            const show = async () => { const kept = JSON.parse(localStorage.getItem('session') || '{}'); const r = await fetch('/api/me', { headers: { authorization: kept.token || '' } }); if (!r.ok) return signIn(); root.innerHTML = '<h1>Hello Admin</h1>' }
            setTimeout(show, 100)
          </script></body>`)
      }
      if (url.pathname === '/' && it.form === 'landing' && !isIn) return page('The shop', '<p>Welcome.</p><a href="/login">Sign in</a><form><input name="newsletter" type="email" aria-label="Email for news"></form>')
      if (!isIn) return goes(`/login?next=${encodeURIComponent(url.pathname)}`)
      switch (url.pathname) {
        // works on something for a while, a moment after it came
        case '/busy': return page('Busy', '<script>setTimeout(() => { const from = Date.now(); while (Date.now() - from < 1500); }, 600)</script>')
        case '/save':
          it.saved.push(String(fields.get('note')))
          return goes('/saved')
        case '/form': return page('Order', '<form method="post" action="/save"><label>Note <textarea name="note" id="note"></textarea></label><button id="send">Save</button></form>')
        // another program on the same address, with people of its own
        case '/vault': return page('The vault', '<form method="post"><label>Email <input name="email" type="email"></label><label>Password <input name="password" type="password"></label><button>Sign in</button></form>')
        case '/password': return page('Your password', '<form method="post"><label>Your password, to be sure <input type="password" name="password"></label><button>Go on</button></form><form method="post" action="/logout"><button id="out">Sign out</button></form>')
        default: return page('Hello Admin', `<p>At ${url.pathname}</p><a id="orders" href="/orders">Orders</a><form method="post" action="/logout"><button id="out">Sign out</button></form>`)
      }
    },
  })
  it.origin = `http://127.0.0.1:${server.port}`
  return it
}
export type MadeUpShop = ReturnType<typeof madeUpShop>

/** The organisation's sign-ins as the platform keeps them, for as many workspaces as ask. */
export function madeUpPlatform(o: { account?: SharedAccountAt | null } = {}) {
  let row: { id: string; version: number; state: string | null; at: number; ended: boolean; turn: string | null; turnUntil: number; fails: number } | null = null
  const it = {
    on: true,
    away: false,
    now: () => Date.now(),
    account: o.account === undefined ? ADMIN : o.account,
    place: null as SharedPlace | null,
    opened: [] as Array<{ from: string; is: string; refused: unknown }>,
    renewals: [] as Array<{ from: string; result: { is: string; why?: string } }>,
    offers: [] as Array<Parameters<SharedSignInsPlatform['offer']>[0]>,
    /** One that was made less than ten minutes ago and is refused elsewhere holds only where it was made. */
    fresh: false,
    row: () => row,
    share(place: SharedPlace, state: string) {
      it.place = place
      row = { id: crypto.randomUUID(), version: (row?.version ?? 0) + 1, state, at: it.now(), ended: false, turn: null, turnUntil: 0, fails: 0 }
      return row
    },
    end() {
      row!.ended = true
      row!.state = null
      return row!.id
    },
    /** The connection of one workspace. */
    of(from: string): SharedSignInsPlatform & { kept: HeldSignIn[] } {
      const answer = (asked: Parameters<SharedSignInsPlatform['open']>[0]): SharedAnswer => {
        if (!row || asked.environment !== it.place?.environment || asked.address !== it.place.address) return { is: 'none' }
        const held = { id: row.id, version: row.version }
        const isRefused = asked.refused?.id === row.id && asked.refused.version === row.version
        if (row.ended) return asked.refused?.id === row.id ? { is: 'over', ...held, why: 'ended', account: null } : { is: 'none' }
        if (row.state && !isRefused) return { is: 'there', ...held, state: row.state, savedAt: new Date(row.at).toISOString(), endsAt: new Date(row.at + 86_400_000).toISOString(), account: it.account?.name ?? null }
        if (isRefused && row.state && it.fresh) return { is: 'over', ...held, why: 'alone', account: it.account }
        if (!it.account) {
          row.ended = true
          return { is: 'over', ...held, why: 'ended', account: null }
        }
        if (row.state) {
          row.state = null
          row.version++
          row.turn = null
        }
        const now = { id: row.id, version: row.version }
        if (row.fails > 0) return { is: 'over', ...now, why: 'failed', account: null }
        if (row.turn && row.turnUntil > it.now()) return { is: 'wait', ...now, seconds: 1 }
        if (!asked.renews) return { is: 'over', ...now, why: 'failed', account: null }
        row.turn = crypto.randomUUID()
        row.turnUntil = it.now() + 90_000
        return { is: 'turn', ...now, turn: row.turn, account: it.account }
      }
      const kept: HeldSignIn[] = []
      return {
        kept,
        isOn: () => it.on,
        addressOf: (url) => (url ? url.replace(/\/+$/, '') : null),
        async open(asked) {
          if (it.away) return null
          const said = answer(asked)
          it.opened.push({ from, is: said.is, refused: asked.refused })
          return said
        },
        async renewed({ id, turn, result }) {
          if (it.away) return null
          it.renewals.push({ from, result: { is: result.is, ...(result.is === 'failed' ? { why: result.why } : {}) } })
          if (!row || row.ended || row.id !== id || row.turn !== turn) return { version: null, endsAt: null }
          row.version++
          row.turn = null
          if (result.is === 'done') {
            row.state = result.state
            row.at = it.now()
            row.fails = 0
          } else row.fails++
          return { version: row.version, endsAt: result.is === 'done' ? new Date(it.now() + 86_400_000).toISOString() : null }
        },
        account: async (asked) => (row && !row.ended && it.account?.name === asked.account && asked.address === it.place?.address ? it.account : null),
        async offer(asked) {
          if (it.away) return { refused: 'The platform does not answer now. Try again in a moment.' }
          it.offers.push(asked)
          return { id: crypto.randomUUID(), until: new Date(it.now() + 900_000).toISOString() }
        },
        held: {
          list: () => kept,
          put: (held) => {
            const at = kept.findIndex((k) => k.profile === held.profile && k.environment === held.environment)
            if (at >= 0) kept.splice(at, 1)
            kept.push(held)
          },
          drop: (profile, id) => {
            const at = kept.findIndex((k) => k.profile === profile && k.id === id)
            if (at >= 0) kept.splice(at, 1)
          },
        },
      }
    },
  }
  return it
}
