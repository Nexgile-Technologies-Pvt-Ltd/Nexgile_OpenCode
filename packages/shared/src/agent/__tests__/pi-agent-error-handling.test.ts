import { describe, expect, it } from 'bun:test'
import { PiAgent } from '../pi-agent.ts'
import type { BackendConfig } from '../backend/types.ts'
import { AbortReason } from '../core/session-lifecycle.ts'
import { KeyBrokerRefusal } from '../key-broker.ts'

function createConfig(): BackendConfig {
  return {
    provider: 'pi',
    workspace: {
      id: 'ws-test',
      name: 'Test Workspace',
      rootPath: '/tmp/craft-agent-test',
    } as any,
    session: {
      id: 'session-test',
      workspaceRootPath: '/tmp/craft-agent-test',
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    } as any,
    isHeadless: true,
  }
}

describe('PiAgent subprocess error handling', () => {
  it('maps raw HTML subprocess errors to typed proxy_error events', () => {
    const agent = new PiAgent(createConfig())

    const enqueued: any[] = []
    ;(agent as any).eventQueue.enqueue = (event: any) => {
      enqueued.push(event)
    }

    ;(agent as any).handleLine(JSON.stringify({
      type: 'error',
      message: '<html><head><title>400 Bad Request</title></head><body><center><h1>400 Bad Request</h1></center><hr><center>cloudflare</center></body></html>',
    }))

    expect(enqueued).toHaveLength(1)
    expect(enqueued[0].type).toBe('typed_error')
    expect(enqueued[0].error.code).toBe('proxy_error')
    expect(enqueued[0].error.message.toLowerCase()).not.toContain('<html')

    agent.destroy()
  })

  it('does not enqueue chat errors for mini_completion_error messages', () => {
    const agent = new PiAgent(createConfig())

    const enqueued: any[] = []
    ;(agent as any).eventQueue.enqueue = (event: any) => {
      enqueued.push(event)
    }

    let rejectedMessage = ''
    ;(agent as any).pendingMiniCompletions.set('mini-1', {
      resolve: () => {},
      reject: (error: Error) => {
        rejectedMessage = error.message
      },
    })

    ;(agent as any).handleLine(JSON.stringify({
      type: 'error',
      code: 'mini_completion_error',
      message: '<html><head><title>400 Bad Request</title></head><body><center><h1>400 Bad Request</h1></center><hr><center>cloudflare</center></body></html>',
    }))

    expect(enqueued).toHaveLength(0)
    expect((agent as any).pendingMiniCompletions.size).toBe(0)
    expect(rejectedMessage).toContain('400 Bad Request')

    agent.destroy()
  })

  it('suppresses only identical consecutive subprocess errors', () => {
    const agent = new PiAgent(createConfig())

    const enqueued: any[] = []
    ;(agent as any).eventQueue.enqueue = (event: any) => {
      enqueued.push(event)
    }

    for (let i = 0; i < 4; i++) {
      ;(agent as any).handleLine(JSON.stringify({
        type: 'error',
        message: 'EFAULT: broken pipe',
      }))
    }

    expect(enqueued).toHaveLength(3)
    // a person reads this line in the chat: no word of the app's insides
    expect(enqueued[0]).toEqual({ type: 'error', message: 'The agent stopped with an error: EFAULT: broken pipe' })
    expect(enqueued.every((event) => event.type === 'error' || event.type === 'typed_error')).toBe(true)

    agent.destroy()
  })

  it('resets repeated subprocess error suppression after non-error traffic', () => {
    const agent = new PiAgent(createConfig())

    const enqueued: any[] = []
    ;(agent as any).eventQueue.enqueue = (event: any) => {
      enqueued.push(event)
    }

    for (let i = 0; i < 3; i++) {
      ;(agent as any).handleLine(JSON.stringify({
        type: 'error',
        message: 'EFAULT: broken pipe',
      }))
    }

    ;(agent as any).handleLine(JSON.stringify({
      type: 'event',
      event: { type: 'agent_message_delta', delta: 'ok' },
    }))

    ;(agent as any).handleLine(JSON.stringify({
      type: 'error',
      message: 'EFAULT: broken pipe',
    }))

    expect(enqueued.filter((event) => event.type === 'error' || event.type === 'typed_error')).toHaveLength(4)

    agent.destroy()
  })
})

describe('PiAgent recovery state on abort', () => {
  it('forceAbort clears a held auto-retry so the next turn starts clean', () => {
    const agent = new PiAgent(createConfig())
    const adapter = (agent as any).adapter

    // Transient error + agent_end { willRetry: true } → adapter holds the turn open.
    ;[...adapter.adaptEvent({
      type: 'message_end',
      message: { role: 'assistant', stopReason: 'error', errorMessage: 'fetch failed' },
    })]
    ;[...adapter.adaptEvent({ type: 'agent_end', messages: [], willRetry: true })]
    expect(adapter.isHoldingTurn).toBe(true)
    expect(adapter.shouldCompleteQueue(true)).toBe(false)

    // The SDK cancels the backoff on abort and emits no further agent_end, so
    // the hold must be dropped here or the next turn's queue never completes.
    agent.forceAbort(AbortReason.UserStop)

    expect(adapter.isHoldingTurn).toBe(false)
    expect(adapter.shouldCompleteQueue(true)).toBe(true)

    agent.destroy()
  })
})

describe('PiAgent: a connection the cloud cannot use (RUN-20, RUN-23)', () => {
  it('shows the refusal\'s reason as invalid credentials, with no retry, whatever words it holds', () => {
    const agent = new PiAgent(createConfig())
    // "service account" once read as a service outage, "connection" as a network error
    for (const reason of [
      'Google refused the connection\'s service account key (invalid_grant: Invalid JWT Signature.). The key may have been deleted or its account disabled: paste a current key in the connection.',
      'Vertex (stand-in) uses a Google key file or the Google sign-in of the computer it runs on, which the cloud does not have',
    ]) {
      const parsed = agent.parsePiError(new KeyBrokerRefusal(reason))
      expect(parsed).toMatchObject({ code: 'invalid_credentials', title: 'Invalid Credentials', message: reason, canRetry: false, originalError: reason })
    }
    // Other errors are read as before
    expect(agent.parsePiError(new Error('503 service unavailable')).code).toBe('service_error')
    agent.destroy()
  })

  it('a failed turn while the key proxy refuses the credential names the grant\'s reason, whatever the client kept of it', () => {
    const reason = 'OpenAI refused the connection\'s ChatGPT sign-in: it may have been revoked or run out. Sign in to ChatGPT again.'
    const failedTurn = (errorMessage: string) => JSON.stringify({ type: 'event', event: { type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage, content: [] } } })
    const run = (refusal: string | null, errorMessage: string, heldBack: string | null = null) => {
      const agent = new PiAgent(createConfig())
      const enqueued: any[] = []
      ;(agent as any).eventQueue.enqueue = (event: any) => { enqueued.push(event) }
      agent.keyGrant = { token: 'nxkp_x', proxyUrl: 'http://127.0.0.1:1/k/x', hosts: ['chatgpt.com'], proxied: () => null, refusal: () => refusal, heldBack: () => heldBack, revoke: () => {} }
      ;(agent as any).handleLine(failedTurn(errorMessage))
      agent.destroy()
      return enqueued.filter(e => e.type === 'typed_error' || e.type === 'error')
    }
    // ChatGPT's client keeps only the answer's message: "connection" once read as a network error, with a retry
    expect(run(reason, reason)).toEqual([expect.objectContaining({ type: 'typed_error', error: expect.objectContaining({ code: 'invalid_credentials', title: 'Invalid Credentials', message: reason, canRetry: false }) })])
    expect(run(reason, 'Request failed')).toEqual([expect.objectContaining({ type: 'typed_error', error: expect.objectContaining({ code: 'invalid_credentials', message: reason, canRetry: false }) })])
    // No refusal kept (a request went through since): read as before
    expect(run(null, reason)[0].error.code).toBe('network_error')
    // CTL-13: what the organisation's rules for messages held back, which names memory, time and a connection too
    const words = 'The rules of the organisation look at every text before a model gets it, and that did not work just now.'
    expect(run(null, '403 status code (no body)', words)).toEqual([{ type: 'typed_error', error: expect.objectContaining({ code: 'message_rules', message: words, canRetry: true }) }])
    expect(run(null, `403 ${JSON.stringify({ type: 'error', error: { type: 'key_proxy', code: 'message_rules', message: words } })}`)[0].error).toMatchObject({ code: 'message_rules', message: words })
  })
})
