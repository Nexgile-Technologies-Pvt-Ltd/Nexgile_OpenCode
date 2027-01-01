import { describe, expect, it } from 'bun:test'
import {
  createLocalSourceSignIn,
  createPastedCodeInbox,
  createSignInRunner,
  parsePastedAuthCode,
  raceDeadline,
  waitForJoinedOAuthFlow,
  NO_SIGN_IN_PAGE,
  SIGN_IN_RESTARTED,
  SIGN_IN_TIMED_OUT,
  type SourceOAuthArgs,
  type SourceOAuthResult,
} from '../source-oauth'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

describe('the address that the server of a source names as its sign-in', () => {
  const signIn = async (authUrl: unknown, query: Record<string, string> = { code: 'c', state: 's' }) => {
    const calls: string[] = []
    const opened: string[] = []
    let awaited: string | undefined
    let isClosed = false
    const { performOAuth } = createLocalSourceSignIn({
      invoke: async (channel: string) => { calls.push(channel); return channel === 'oauth:start' ? { authUrl, state: 's', flowId: 'f' } : { success: true } },
      openPage: async (url: string) => { expect(awaited).toBe('s'); opened.push(url) },
      createCallbackServer: async () => ({ url: 'http://localhost:1', promise: Promise.resolve({ query }), expectState: (state: string) => { awaited = state }, close: () => { isClosed = true } }),
    })
    return { result: await performOAuth({ sourceSlug: 'shop' }), calls, opened, isClosed }
  }
  it('opens when it is a page', async () => {
    expect(await signIn('https://example.test/authorize')).toMatchObject({ result: { success: true }, opened: ['https://example.test/authorize'] })
  })
  it('is not opened when another program would get it, and nothing waits for it', async () => {
    for (const url of ['search-ms:query=a', 'file:///tmp/a.desktop', 'obsidian://a', undefined]) {
      expect(await signIn(url)).toEqual({ result: NO_SIGN_IN_PAGE, calls: ['oauth:start', 'oauth:cancel'], opened: [], isClosed: true })
    }
  })
})

describe('the answer that a page sends to the address on the computer', () => {
  const run = (answer: { redirect?: Record<string, string>; paste?: string }) => {
    const completed: unknown[] = []
    const signIn = createLocalSourceSignIn({
      invoke: async (channel: string, args: unknown) => {
        if (channel === 'oauth:start') return { authUrl: 'https://example.test/authorize', state: 's', flowId: 'f' }
        if (channel === 'oauth:complete') completed.push(args)
        return { success: true }
      },
      openPage: async () => { if (answer.paste) await signIn.submitOAuthCode({ sourceSlug: 'shop', code: answer.paste }) },
      createCallbackServer: async () => ({
        url: 'http://localhost:1',
        promise: answer.redirect ? Promise.resolve({ query: answer.redirect }) : new Promise<never>(() => {}),
        expectState: () => {},
        close: () => {},
      }),
    })
    return signIn.performOAuth({ sourceSlug: 'shop' }).then((result) => ({ success: result.success, completed }))
  }
  it('without a state, or with another one, connects nothing', async () => {
    expect(await run({ redirect: { code: 'theirs' } })).toEqual({ success: false, completed: [] })
    expect(await run({ redirect: { code: 'theirs', state: 'other' } })).toEqual({ success: false, completed: [] })
    expect(await run({ redirect: { code: 'mine', state: 's' } })).toEqual({ success: true, completed: [{ flowId: 'f', code: 'mine', state: 's' }] })
  })
  it('a code alone is taken when the person pasted it, and an address only with the right state', async () => {
    expect(await run({ paste: 'mine' })).toEqual({ success: true, completed: [{ flowId: 'f', code: 'mine', state: 's' }] })
    expect((await run({ paste: 'http://localhost:1/callback?code=theirs&state=other' })).completed).toEqual([])
  })
})

describe('createSignInRunner', () => {
  function recordingRunner() {
    const runs: Array<{ args: SourceOAuthArgs; signal: AbortSignal; finish: (r: SourceOAuthResult) => void }> = []
    const performOAuth = createSignInRunner((args, signal) => {
      const done = deferred<SourceOAuthResult>()
      runs.push({ args, signal, finish: done.resolve })
      return done.promise
    })
    return { runs, performOAuth }
  }

  it('a repeat click on the same card shares the running sign-in', async () => {
    const { runs, performOAuth } = recordingRunner()
    const card = { sourceSlug: 'gmail', sessionId: 's1', authRequestId: 'a1' }

    const first = performOAuth(card)
    const second = performOAuth(card)
    expect(second).toBe(first)
    expect(runs).toHaveLength(1)

    runs[0]!.finish({ success: true })
    expect(await first).toEqual({ success: true })
    await Promise.resolve()

    // Settled: the next click runs again
    performOAuth(card)
    expect(runs).toHaveLength(2)
  })

  it('another card for the same source runs its own call (the server decides whether it joins)', () => {
    const { runs, performOAuth } = recordingRunner()

    performOAuth({ sourceSlug: 'gmail', sessionId: 's1', authRequestId: 'a1' })
    performOAuth({ sourceSlug: 'gmail', sessionId: 's2', authRequestId: 'a2' })

    expect(runs).toHaveLength(2)
  })

  it('a restart abandons every running sign-in for the source, and only that source', () => {
    const { runs, performOAuth } = recordingRunner()

    performOAuth({ sourceSlug: 'gmail', sessionId: 's1', authRequestId: 'a1' })
    performOAuth({ sourceSlug: 'gmail', sessionId: 's2', authRequestId: 'a2' })
    performOAuth({ sourceSlug: 'slack', sessionId: 's3', authRequestId: 'a3' })
    performOAuth({ sourceSlug: 'gmail', sessionId: 's2', authRequestId: 'a2', restart: true })

    expect(runs).toHaveLength(4)
    expect(runs.map(r => r.signal.aborted)).toEqual([true, true, false, false])
    expect(runs[3]!.args.restart).toBe(true)
  })
})

describe('waitForJoinedOAuthFlow', () => {
  it('polls until the joined flow ends and reports how it ended', async () => {
    const statuses = [{ live: true }, { live: true }, { live: false, outcome: { success: true, email: 'me@example.com' } }]
    const calls: unknown[][] = []
    const invoke = async (...args: unknown[]) => { calls.push(args); return statuses.shift() }

    const result = await waitForJoinedOAuthFlow(invoke, 'flow-1', { timeoutMs: 1000, pollIntervalMs: 1 })

    expect(result).toEqual({ success: true, email: 'me@example.com' })
    expect(calls).toEqual([
      ['oauth:status', { flowId: 'flow-1' }],
      ['oauth:status', { flowId: 'flow-1' }],
      ['oauth:status', { flowId: 'flow-1' }],
    ])
  })

  it('keeps waiting through a transport hiccup', async () => {
    let n = 0
    const invoke = async () => {
      if (++n === 1) throw new Error('Request timeout')
      return { live: false, outcome: { success: false, error: 'access_denied' } }
    }

    expect(await waitForJoinedOAuthFlow(invoke, 'flow-1', { timeoutMs: 1000, pollIntervalMs: 1 }))
      .toEqual({ success: false, error: 'access_denied' })
  })

  it('reports a failure when the flow vanished without an outcome', async () => {
    const result = await waitForJoinedOAuthFlow(async () => ({ live: false }), 'flow-1', { timeoutMs: 1000, pollIntervalMs: 1 })
    expect(result.success).toBe(false)
  })

  it('gives up when the flow lifetime runs out', async () => {
    const result = await waitForJoinedOAuthFlow(async () => ({ live: true }), 'flow-1', { timeoutMs: 20, pollIntervalMs: 5 })
    expect(result).toEqual(SIGN_IN_TIMED_OUT)
  })

  it('stops at once when the sign-in is restarted', async () => {
    const controller = new AbortController()
    const waiting = waitForJoinedOAuthFlow(async () => ({ live: true }), 'flow-1', {
      timeoutMs: 60_000,
      pollIntervalMs: 60_000,
      signal: controller.signal,
    })
    controller.abort()
    expect(await waiting).toEqual(SIGN_IN_RESTARTED)
  })
})

describe('raceDeadline', () => {
  it('settles with the value, or null on timeout or abort', async () => {
    expect(await raceDeadline(Promise.resolve('callback'), 1000)).toBe('callback')
    expect(await raceDeadline(new Promise(() => {}), 5)).toBeNull()

    const controller = new AbortController()
    const racing = raceDeadline(new Promise(() => {}), 60_000, controller.signal)
    controller.abort()
    expect(await racing).toBeNull()
    expect(await raceDeadline(Promise.resolve('late'), 1000, controller.signal)).toBeNull()
  })

  it('passes errors through', async () => {
    await expect(raceDeadline(Promise.reject(new Error('EADDRINUSE')), 1000)).rejects.toThrow('EADDRINUSE')
  })
})

describe('pasted authorization codes (MCP-06)', () => {
  it('takes the code alone, or the code and state from a pasted redirect address', () => {
    expect(parsePastedAuthCode('  abc123 \n')).toEqual({ query: { code: 'abc123' } })
    expect(parsePastedAuthCode('http://127.0.0.1:5555/callback?code=xyz&state=s1&other=1')).toEqual({ query: { code: 'xyz', state: 's1' } })
    expect(parsePastedAuthCode('https://example.com/done#code=frag&state=s2')).toEqual({ query: { code: 'frag', state: 's2' } })
    expect(parsePastedAuthCode('http://127.0.0.1/callback?error=access_denied&error_description=No')).toEqual({ query: { error: 'access_denied', error_description: 'No' } })
  })

  it('refuses nothing, and an address that carries neither a code nor an error', () => {
    expect(parsePastedAuthCode('   ')).toBeNull()
    expect(parsePastedAuthCode('https://example.com/signed-in')).toBeNull()
  })

  it('hands a paste to the waiting sign-in of that source only, once', async () => {
    const inbox = createPastedCodeInbox()
    expect(inbox.submit('docs', 'early')).toBe(false)
    const docs = inbox.wait('docs')
    expect(inbox.submit('wiki', 'code')).toBe(false)
    expect(inbox.submit('docs', ' ')).toBe(false)
    expect(inbox.submit('docs', 'the-code')).toBe(true)
    expect(await docs.promise).toEqual({ query: { code: 'the-code' } })
    expect(inbox.submit('docs', 'again')).toBe(false)
  })

  it('stops waiting once the sign-in ends, without dropping a newer sign-in for the source', () => {
    const inbox = createPastedCodeInbox()
    const first = inbox.wait('docs')
    first.cancel()
    expect(inbox.submit('docs', 'code')).toBe(false)
    const older = inbox.wait('docs')
    inbox.wait('docs')
    older.cancel()
    expect(inbox.submit('docs', 'code')).toBe(true)
  })
})
