/** EVR-3: a workspace asks its own connections, as far as the organisation lets it (`../workspace-source.ts`). */
import { afterEach, describe, expect, test } from 'bun:test'
import type { WithoutConnection } from '../source'
import { workspaceSource } from '../workspace-source'

const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
afterEach(() => { if (before) Object.defineProperty(globalThis, 'window', before); else delete (globalThis as { window?: unknown }).window })

function withApi(api: Record<string, (...given: never[]) => unknown>) {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: api } })
}
const ENGINE = { connectionSlug: 'inside', connectionName: 'Inside' }
const ways = (o: { engines?: unknown[]; maySend?: boolean; without?: () => Promise<WithoutConnection | undefined> } = {}) => {
  withApi({ getVoiceEngines: async () => o.engines ?? [ENGINE] })
  return workspaceSource(() => '/work', { maySend: () => o.maySend ?? true, without: o.without }).ways()
}

describe('who listens', () => {
  test('the connections of the workspace, also one whose budget is used up', async () => {
    const end = { by: 'made up' }
    expect(await ways({ engines: [ENGINE, { connectionSlug: 'b', connectionName: 'B', budgetEnd: end }] })).toEqual({ connections: [{ slug: 'inside', name: 'Inside' }, { slug: 'b', name: 'B', end }] } as never)
    expect(await ways({ engines: [] })).toEqual({ connections: [], without: 'none' })
  })
  test('the organisation said "only on the computer", or its connection is gone: at once, also while the workspace still names one', async () => {
    expect(await ways({ without: async () => 'browser' })).toEqual({ connections: [], without: 'browser' })
    expect(await ways({ without: async () => 'gone' })).toEqual({ connections: [], without: 'gone' })
    expect(await ways({ without: async () => undefined })).toEqual({ connections: [{ slug: 'inside', name: 'Inside' }] })
  })
  test('nobody can say what the organisation chose: the workspace decides, which knows it too', async () => {
    expect(await ways({ without: async () => { throw new Error('away') } })).toEqual({ connections: [{ slug: 'inside', name: 'Inside' }] })
  })
  test('a person who only reads', async () => {
    expect(await ways({ maySend: false })).toEqual({ connections: [], without: 'reads' })
  })
})

test('a piece goes with the names of the project, and with a language only when one is chosen', async () => {
  const asked: Record<string, unknown>[] = []
  withApi({ transcribeVoice: async (request: never) => { asked.push(request); return { ok: true, text: 'Hallo', language: 'de' } }, chatContextNames: async (request: never) => [JSON.stringify(request)] })
  const source = workspaceSource(() => '/work', { maySend: () => true })
  const request = { samples: new Float32Array(160), before: '', names: ['total.ts'], signal: new AbortController().signal }
  expect(await source.hear('inside', { ...request, language: 'auto' })).toEqual({ ok: true, text: 'Hallo', language: 'de' })
  await source.hear('inside', { ...request, language: 'fr' })
  expect(asked.map(({ audioBase64, ...rest }) => rest)).toEqual([{ mimeType: 'audio/wav', connectionSlug: 'inside', names: ['total.ts'] }, { mimeType: 'audio/wav', connectionSlug: 'inside', names: ['total.ts'], language: 'fr' }])
  expect(await source.names()).toEqual(['{"workingDirectory":"/work"}'])
  expect(await workspaceSource(() => null, { maySend: () => true }).names()).toEqual([])
})

test('a budget that ended is told as one', async () => {
  const end = { by: 'made up' }
  withApi({ transcribeVoice: async () => ({ ok: false, code: 'request_failed', message: 'x', budgetEnd: end }) })
  const heard = await workspaceSource(() => null, { maySend: () => true }).hear('inside', { samples: new Float32Array(160), before: '', names: [], language: 'auto', signal: new AbortController().signal })
  expect(heard).toEqual({ ok: false, code: 'budget', message: 'x', end } as never)
})
