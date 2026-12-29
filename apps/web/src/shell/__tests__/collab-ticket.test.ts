/**
 * SPC-03 AC16: the ticket of a document's live connection does not wait. The page asks for it as soon as it knows the
 * document, with the CSRF token that the tab has; each ticket opens one connection.
 */
import { describe, expect, test } from 'bun:test'
import type { CollabTicket } from '@nexgile/spec-editor'
import { createWebPlatformClient, platform, tabCsrfToken, type FetchLike } from '../platform'
import { CollabTickets, EARLY_TICKET_MS, earlyTicket } from '../collab-ticket'

describe('the first ticket', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))

  test('asked for at once; the provider\'s first ask gets it, later asks get new ones', async () => {
    let asks = 0
    const ask = async () => `ticket-${++asks}`
    const getTicket = earlyTicket(ask, () => 0)
    expect(asks).toBe(1)
    expect(await getTicket()).toBe('ticket-1')
    expect(asks).toBe(1)
    expect(await getTicket()).toBe('ticket-2')
    expect(await getTicket()).toBe('ticket-3')
  })

  test('one that waited longer than 10 s, or an early ask that failed, is asked for again', async () => {
    let now = 0
    let asks = 0
    const stale = earlyTicket(async () => `t${++asks}`, () => now)
    await flush()
    now = EARLY_TICKET_MS + 1
    expect(await stale()).toBe('t2')
    expect(asks).toBe(2)

    let tries = 0
    const failingFirst = earlyTicket(async () => {
      if (++tries === 1) throw Object.assign(new Error('offline'), { status: 0 })
      return 'after'
    }, () => 0)
    await flush()
    expect(await failingFirst()).toBe('after')
    expect(tries).toBe(2)

    // a failure on the provider's own ask reaches the provider
    const failing = earlyTicket(async () => {
      throw Object.assign(new Error('signed out'), { status: 401 })
    }, () => 0)
    await expect(failing()).rejects.toMatchObject({ status: 401 })
  })
})

describe('the tickets of a tab', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))
  const ORG = '01a2273d-97a2-7000-9e62-00000000000a'
  const [ONE, TWO] = ['01a2273d-97a2-7000-9e62-000000000001', '01a2273d-97a2-7000-9e62-000000000002'] as const

  /** Tickets of a client whose answers the test gives; `asked` lists its requests in order. */
  function world(token: string | null = 'tab-1') {
    const asked: string[] = []
    const state = { token, now: 0, fails: [] as object[], meFails: false }
    let count = 0
    const client = {
      setCsrfToken: (value: string | null) => void asked.push(`token ${value}`),
      call: async (id: string, input: { params?: { documentId: string } }) => {
        asked.push(id === 'me.get' ? 'me' : `ticket ${input.params!.documentId.slice(-1)}`)
        if (id === 'me.get') {
          if (state.meFails) throw Object.assign(new Error('offline'), { status: 0 })
          return { csrfToken: 'own' }
        }
        const failure = state.fails.shift()
        if (failure) throw Object.assign(new Error('refused'), failure)
        return { ticket: `t${++count}`, url: 'ws://x', access: 'write' } as CollabTicket
      },
    }
    let made = 0
    const tickets = new CollabTickets({ client: () => (made++, client as never), tabToken: () => state.token, now: () => state.now })
    return { tickets, asked, state, made: () => made }
  }

  test('the client begins with the token of the tab, asks nobody for one, and is given it once', async () => {
    const { tickets, asked, made, state } = world()
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t1')
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t2')
    // the client may have got a newer one by itself since: the old one is not put in its place
    expect(asked).toEqual(['token tab-1', 'ticket 1', 'ticket 1'])
    state.token = 'tab-2'
    await tickets.ticket(ORG, TWO)
    expect(asked.slice(3)).toEqual(['token tab-2', 'ticket 2'])
    expect(made()).toBe(1)
  })

  test('without a token of the tab it asks for its own, once, and again after a failure', async () => {
    const { tickets, asked, state } = world(null)
    state.meFails = true
    await expect(tickets.ticket(ORG, ONE)).rejects.toMatchObject({ status: 0 })
    state.meFails = false
    await tickets.ticket(ORG, ONE)
    await tickets.ticket(ORG, ONE)
    expect(asked).toEqual(['me', 'me', 'token own', 'ticket 1', 'ticket 1'])
  })

  test('a ticket asked for early is given once, for its own document only', async () => {
    const { tickets, asked } = world()
    tickets.askSoon(ORG, ONE)
    // the page draws again: nothing is asked for twice
    tickets.askSoon(ORG, ONE)
    expect(asked).toEqual(['token tab-1', 'ticket 1'])
    expect((await tickets.ticket(ORG, TWO)).ticket).toBe('t2')
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t1')
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t3')
  })

  test('going on to another document forgets the early ticket of the first', async () => {
    const { tickets } = world()
    tickets.askSoon(ORG, ONE)
    tickets.askSoon(ORG, TWO)
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t3')
    expect((await tickets.ticket(ORG, TWO)).ticket).toBe('t2')
  })

  test('one that is too old, and one that was refused, is asked for again; the second refusal reaches the document', async () => {
    const { tickets, state } = world()
    tickets.askSoon(ORG, ONE)
    await flush()
    state.now = EARLY_TICKET_MS + 1
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t2')

    state.fails = [{ status: 0 }]
    tickets.askSoon(ORG, ONE)
    await flush()
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t3')

    state.fails = [{ status: 404 }, { status: 404 }]
    tickets.askSoon(ORG, ONE)
    await expect(tickets.ticket(ORG, ONE)).rejects.toMatchObject({ status: 404 })
  })

  test('signing out forgets the early ticket', async () => {
    const { tickets } = world()
    tickets.askSoon(ORG, ONE)
    tickets.forget()
    expect((await tickets.ticket(ORG, ONE)).ticket).toBe('t2')
  })

  test('a token from before the person signed in again is refused once; the client gets the new one and keeps it', async () => {
    const sent: string[] = []
    const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const fetch: FetchLike = async (url, init) => {
      const token = new Headers(init.headers).get('x-csrf-token')
      sent.push(`${url.split('/').pop()} ${token}`)
      if (url.endsWith('/me')) return answer(200, { csrfToken: 'new' })
      if (token !== 'new') return answer(403, { error: { code: 'csrf_invalid', message: 'x', requestId: 'r' } })
      return answer(200, { ticket: 't'.repeat(43), url: 'ws://localhost:5180/collab', expiresAt: '2026-12-29T00:00:00.000Z', access: 'write', offlineMaxDays: 14 })
    }
    const tickets = new CollabTickets({ client: () => createWebPlatformClient({ onUnauthorized: () => undefined, fetch }), tabToken: () => 'old' })
    expect((await tickets.ticket(ORG, ONE)).access).toBe('write')
    await tickets.ticket(ORG, ONE)
    expect(sent).toEqual(['collab-ticket old', 'me null', 'collab-ticket new', 'collab-ticket new'])
  })

  test('the tab\'s client says which token the session gave it, and forgets it at sign-out', () => {
    platform.setCsrfToken('from-the-session')
    expect(tabCsrfToken()).toBe('from-the-session')
    platform.setCsrfToken(null)
    expect(tabCsrfToken()).toBeNull()
  })
})
