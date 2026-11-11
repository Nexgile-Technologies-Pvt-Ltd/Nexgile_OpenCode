import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_FEEDBACK_LENGTH,
  createFeedbackRecord,
  resolveFeedbackUrl,
  submitFeedback,
  validateFeedbackInput,
  type FeedbackRecord,
} from '../index.ts'

const DIAGNOSTICS = { appVersion: '0.15.8', platform: 'linux', arch: 'x64' }

describe('validateFeedbackInput', () => {
  it('trims the message and keeps a known category', () => {
    expect(validateFeedbackInput({ category: 'idea', message: '  Dark mode please  ', includeDiagnostics: true, sessionId: 's1' }))
      .toEqual({ category: 'idea', message: 'Dark mode please', includeDiagnostics: true, sessionId: 's1', workspaceId: undefined })
  })

  it('rejects an empty or oversized message and unknown categories', () => {
    expect(() => validateFeedbackInput({ category: 'bug', message: '   ' })).toThrow('cannot be empty')
    expect(() => validateFeedbackInput({ category: 'bug', message: 'x'.repeat(MAX_FEEDBACK_LENGTH + 1) })).toThrow('longer than')
    expect(() => validateFeedbackInput({ category: 'rant', message: 'hi' })).toThrow('Unknown feedback type')
    expect(() => validateFeedbackInput(null)).toThrow('missing')
  })
})

describe('createFeedbackRecord', () => {
  it('adds diagnostics, with the open chat, only when the user agreed', () => {
    const now = new Date(Date.UTC(2026, 10, 9, 12))
    const withDiag = createFeedbackRecord({ category: 'bug', message: 'Crash', includeDiagnostics: true, sessionId: 's1', workspaceId: 'w1' }, DIAGNOSTICS, now)
    expect(withDiag).toMatchObject({ source: 'user', category: 'bug', message: 'Crash', createdAt: now.toISOString() })
    expect(withDiag.id).toMatch(/^fb_user_\d+_[0-9a-f]{6}$/)
    expect(withDiag.diagnostics).toEqual({ ...DIAGNOSTICS, sessionId: 's1', workspaceId: 'w1' })

    const without = createFeedbackRecord({ category: 'bug', message: 'Crash', includeDiagnostics: false, sessionId: 's1' }, DIAGNOSTICS, now)
    expect(without.diagnostics).toBeUndefined()
  })
})

describe('resolveFeedbackUrl', () => {
  it('prefers the environment, falls back to config, and ignores non-http values', () => {
    expect(resolveFeedbackUrl({ NEXGILE_FEEDBACK_URL: 'https://env.example/fb' }, 'https://config.example/fb')).toBe('https://env.example/fb')
    expect(resolveFeedbackUrl({}, 'https://config.example/fb')).toBe('https://config.example/fb')
    expect(resolveFeedbackUrl({ NEXGILE_FEEDBACK_URL: 'not a url' }, 'file:///etc/passwd')).toBeUndefined()
    expect(resolveFeedbackUrl({}, undefined)).toBeUndefined()
  })
})

describe('submitFeedback', () => {
  const dirs: string[] = []
  let server: Server | undefined
  afterEach(async () => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
    await new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
  })

  function record(): FeedbackRecord {
    return createFeedbackRecord({ category: 'idea', message: 'Add export', includeDiagnostics: true }, DIAGNOSTICS)
  }

  async function startServer(status: number): Promise<{ url: string; bodies: unknown[] }> {
    const bodies: unknown[] = []
    server = createServer((req, res) => {
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', () => {
        bodies.push({ method: req.method, contentType: req.headers['content-type'], body: JSON.parse(raw) })
        res.writeHead(status).end()
      })
    })
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/feedback`, bodies }
  }

  it('saves a copy and posts the record to the endpoint', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-feedback-')); dirs.push(dir)
    const { url, bodies } = await startServer(204)
    const fb = record()
    const result = await submitFeedback(fb, { directory: join(dir, 'user'), endpointUrl: url })
    expect(result).toEqual({ id: fb.id, filePath: join(dir, 'user', `${fb.id}.json`), delivered: true })
    expect(JSON.parse(readFileSync(result.filePath, 'utf-8'))).toEqual(fb)
    expect(bodies).toEqual([{ method: 'POST', contentType: 'application/json', body: fb }])
  })

  it('keeps the saved copy and explains when the endpoint refuses or is unreachable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-feedback-')); dirs.push(dir)
    const { url } = await startServer(500)
    const refused = await submitFeedback(record(), { directory: dir, endpointUrl: url })
    expect(refused.delivered).toBe(false)
    expect(refused.deliveryError).toBe('The feedback server answered 500')

    const unreachable = await submitFeedback(record(), { directory: dir, endpointUrl: 'http://127.0.0.1:9/feedback', timeoutMs: 2000 })
    expect(unreachable.delivered).toBe(false)
    expect(unreachable.deliveryError).toStartWith('Could not reach the feedback server')
    expect(readFileSync(unreachable.filePath, 'utf-8')).toContain('Add export')
  })

  it('only saves when no endpoint is set', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-feedback-')); dirs.push(dir)
    const result = await submitFeedback(record(), { directory: dir })
    expect(result.delivered).toBe(false)
    expect(result.deliveryError).toBeUndefined()
  })
})
