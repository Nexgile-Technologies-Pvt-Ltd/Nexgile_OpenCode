/** WEB-03 step 9: the invitation token from the fragment, out of the address bar, kept across sign-in for an hour. */
import { describe, expect, test } from 'bun:test'
import {
  clearPendingInvitation,
  isInvitationToken,
  pendingLink,
  PENDING_GUEST_INVITATION_KEY,
  PENDING_INVITATION_KEY,
  PENDING_INVITATION_MAX_AGE_MS,
  PENDING_SETUP_STEP_KEY,
  readInvitationToken,
  savePendingInvitation,
  takePendingInvitation,
  tokenFromHash,
} from '../invite-token'

const TOKEN = 'A'.repeat(20) + 'b_c-' + '9'.repeat(19)

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  }
}

function fakeWindow(href: string) {
  const url = new URL(href)
  const calls: string[] = []
  const win = {
    location: { get hash() { return url.hash }, get pathname() { return url.pathname }, get search() { return url.search } },
    history: {
      state: null,
      replaceState(_state: unknown, _title: string, path: string) {
        calls.push(path)
        const next = new URL(path, url)
        url.hash = next.hash
        url.pathname = next.pathname
        url.search = next.search
      },
    },
  }
  return { win: win as unknown as Window, calls, url }
}

describe('tokenFromHash', () => {
  test('reads #token=…, alone or with other fields', () => {
    expect(TOKEN).toHaveLength(43)
    expect(tokenFromHash(`#token=${TOKEN}`)).toBe(TOKEN)
    expect(tokenFromHash(`#x=1&token=${TOKEN}`)).toBe(TOKEN)
    expect(tokenFromHash(`token=${TOKEN}`)).toBe(TOKEN)
  })
  test('no fragment, no token, an empty one: null', () => {
    expect(tokenFromHash('')).toBeNull()
    expect(tokenFromHash('#')).toBeNull()
    expect(tokenFromHash('#other=1')).toBeNull()
    expect(tokenFromHash('#token=')).toBeNull()
  })
  test('isInvitationToken: 43 base64url characters', () => {
    expect(isInvitationToken(TOKEN)).toBe(true)
    expect(isInvitationToken(TOKEN.slice(1))).toBe(false)
    expect(isInvitationToken(`${TOKEN.slice(1)}=`)).toBe(false)
    expect(isInvitationToken(`${TOKEN.slice(1)}+`)).toBe(false)
  })
})

describe('the pending token in sessionStorage', () => {
  test("a guest's invitation waits apart (SGN-2): neither page takes, or forgets, the other's; a new link replaces only its own", () => {
    const store = memoryStorage()
    const other = `B${TOKEN.slice(1)}`
    savePendingInvitation(TOKEN, store, 1_000)
    savePendingInvitation(other, store, 1_000, PENDING_GUEST_INVITATION_KEY)
    expect([...store.map.keys()].sort()).toEqual(['nexgile.web.pendingGuestInvitation', 'nexgile.web.pendingInvitation'])
    clearPendingInvitation(store)
    expect(takePendingInvitation(store, 2_000)).toBeNull()
    expect(takePendingInvitation(store, 2_000, PENDING_GUEST_INVITATION_KEY)).toBe(other)
    expect(store.map.size).toBe(0)
    savePendingInvitation(TOKEN, store, 1_000)
    savePendingInvitation(other, store, 1_000, PENDING_GUEST_INVITATION_KEY)
    const { win, url } = fakeWindow(`https://app.test/guest-invite#token=${TOKEN}`)
    expect(readInvitationToken(win, store, 2_000, PENDING_GUEST_INVITATION_KEY)).toBe(TOKEN)
    expect(url.hash).toBe('')
    expect([...store.map.keys()]).toEqual(['nexgile.web.pendingInvitation'])
  })

  test('saved as { token, savedAt } under nexgile.web.pendingInvitation; read back once, then gone', () => {
    const store = memoryStorage()
    savePendingInvitation(TOKEN, store, 1_000)
    expect(JSON.parse(store.map.get(PENDING_INVITATION_KEY)!)).toEqual({ token: TOKEN, savedAt: 1_000 })
    expect(takePendingInvitation(store, 2_000)).toBe(TOKEN)
    expect(store.map.has(PENDING_INVITATION_KEY)).toBe(false)
    expect(takePendingInvitation(store, 2_000)).toBeNull()
  })

  test('older than an hour (or from the future, or broken): ignored and removed', () => {
    const store = memoryStorage()
    savePendingInvitation(TOKEN, store, 0)
    expect(takePendingInvitation(store, PENDING_INVITATION_MAX_AGE_MS + 1)).toBeNull()
    expect(store.map.has(PENDING_INVITATION_KEY)).toBe(false)
    savePendingInvitation(TOKEN, store, 0)
    expect(takePendingInvitation(store, PENDING_INVITATION_MAX_AGE_MS)).toBe(TOKEN)
    savePendingInvitation(TOKEN, store, 10 * 60_000)
    expect(takePendingInvitation(store, 0)).toBeNull()
    store.map.set(PENDING_INVITATION_KEY, '{not json')
    expect(takePendingInvitation(store, 0)).toBeNull()
    store.map.set(PENDING_INVITATION_KEY, JSON.stringify({ token: 42, savedAt: 0 }))
    expect(takePendingInvitation(store, 0)).toBeNull()
    expect(store.map.size).toBe(0)
  })

  test('storage that throws (blocked or full) loses the token quietly', () => {
    const throwing = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('quota') }, removeItem: () => { throw new Error('blocked') } }
    expect(() => savePendingInvitation(TOKEN, throwing)).not.toThrow()
    expect(takePendingInvitation(throwing)).toBeNull()
    expect(() => clearPendingInvitation(throwing)).not.toThrow()
  })
})

describe('readInvitationToken', () => {
  test('a fragment token: returned, the address bar becomes /invite, an older pending token is dropped', () => {
    const store = memoryStorage()
    savePendingInvitation('B'.repeat(43), store, 0)
    const { win, calls, url } = fakeWindow(`http://localhost:5180/invite#token=${TOKEN}`)
    expect(readInvitationToken(win, store, 1)).toBe(TOKEN)
    expect(calls).toEqual(['/invite'])
    expect(url.hash).toBe('')
    expect(store.map.size).toBe(0)
  })

  test('no fragment: the pending token, taken out of storage', () => {
    const store = memoryStorage()
    savePendingInvitation(TOKEN, store, 0)
    const { win, calls } = fakeWindow('http://localhost:5180/invite')
    expect(readInvitationToken(win, store, 1)).toBe(TOKEN)
    expect(calls).toEqual([])
    expect(store.map.size).toBe(0)
  })

  test('a fragment without a token is cleared from the address bar all the same', () => {
    const { win, calls } = fakeWindow('http://localhost:5180/invite#junk')
    expect(readInvitationToken(win, memoryStorage(), 1)).toBeNull()
    expect(calls).toEqual(['/invite'])
  })
})

describe('the link that a sign-in was begun for', () => {
  test('the newest waiting one of any kind, left where it is; none that ran out or is broken', () => {
    const store = memoryStorage()
    expect([pendingLink(store, 0), pendingLink(null, 0)]).toEqual([null, null])
    savePendingInvitation(TOKEN, store, 0)
    savePendingInvitation('B'.repeat(43), store, 5, PENDING_SETUP_STEP_KEY)
    store.map.set(PENDING_GUEST_INVITATION_KEY, '{"token":7}')
    expect(pendingLink(store, 10)).toBe('B'.repeat(43))
    expect(store.map.size).toBe(3)
    expect(pendingLink(store, PENDING_INVITATION_MAX_AGE_MS + 6)).toBeNull()
    savePendingInvitation('not a token', store, 20)
    expect(pendingLink(store, 21)).toBe('B'.repeat(43))
  })
})
