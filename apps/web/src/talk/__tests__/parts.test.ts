import { describe, expect, test } from 'bun:test'
import { DICTATION_MODELS } from '@nexgile/shared/dictation'
import type { DictationSettings } from '@/dictation/settings'
import type { DictationWays } from '@/dictation/source'
import { readLines } from '../lines'
import { findListener, type ListenerDeps } from '../listener'
import { aboutOf, askToTalk, talkPath, wasAskedToTalk } from '../way-in'

const WORKSPACE = '0197a1c2-0000-7000-8000-000000000001'

describe('the way in', () => {
  test('the address says what the talk is about, and nothing else is taken from it', () => {
    expect(talkPath('acme dev')).toBe('/o/acme%20dev/agents/talk')
    const about = { workspaceId: WORKSPACE, kind: 'thread' as const, id: 't&1=ü' }
    expect(aboutOf(new URL(talkPath('acme', about), 'http://x').search)).toEqual(about)
    for (const search of ['', '?workspace=1&kind=chat&id=a', `?workspace=${WORKSPACE}&kind=else&id=a`, `?workspace=${WORKSPACE}&kind=chat`, `?workspace=${WORKSPACE}&kind=chat&id=${'a'.repeat(201)}`]) expect(aboutOf(search)).toBeNull()
  })

  test('a press counts once', () => {
    expect(wasAskedToTalk()).toBe(false)
    askToTalk()
    expect(wasAskedToTalk()).toBe(true)
    expect(wasAskedToTalk()).toBe(false)
  })
})

describe('the lines of an answer', () => {
  const answer = (...parts: Uint8Array[]) => new Response(new ReadableStream({ start(at) { for (const part of parts) at.enqueue(part); at.close() } }))
  const all = async (response: Response) => { const lines: unknown[] = []; for await (const line of readLines(response)) lines.push(line); return lines }
  const bytes = (text: string) => new TextEncoder().encode(text)

  test('cut anywhere, also inside of a sign, with the empty lines that keep it open', async () => {
    const whole = bytes('{"text":"größer 👍🏽"}\n\n{"step":"reads"}\n{"done":true}\n')
    for (let at = 1; at < whole.length; at++) expect(await all(answer(whole.slice(0, at), whole.slice(at)))).toEqual([{ text: 'größer 👍🏽' }, { step: 'reads' }, { done: true }])
  })

  test('a last line without its end is no line: half a proposal is none', async () => {
    expect(await all(answer(bytes('{"text":"a"}\n{"proposal":{"id":"1"}}')))).toEqual([{ text: 'a' }])
  })
})

describe('who turns speech into text', () => {
  const connection = (slug: string, end?: object) => ({ slug, name: `Service ${slug}`, model: 'whisper-1', ...(end && { end }) })
  const settings = (change: Partial<DictationSettings> = {}) => ({ isOn: true, language: 'auto', way: null, model: DICTATION_MODELS[0], deviceId: '', ...change }) as DictationSettings
  function setup(ways: { connections: unknown[]; without: string | null }, options: Partial<ListenerDeps> = {}) {
    const loaded: string[] = []
    const changed: unknown[] = []
    const deps = {
      host: {
        sourceFor: () => ({ ways: async () => ways as unknown as DictationWays, hear: async () => ({ ok: true, text: 'a', language: null }) }),
        speech: {
          engine: (choice: { model: string }) => ({ isMetered: false, atOnce: 1, hear: async () => ({ ok: true, text: choice.model, language: null }) }),
          load: async (choice: { model: string }, onProgress: (loaded: number, total: number) => void) => { loaded.push(choice.model); onProgress(0, 0); onProgress(5, 10) },
        },
      } as unknown as ListenerDeps['host'],
      settings: settings(), change: (change: unknown) => void changed.push(change), hasGpu: async () => false, isHere: async () => false, languages: ['de-DE'], ...options,
    } as ListenerDeps
    return { deps, loaded, changed }
  }

  test('the connection that the person dictates with, else the first one that still has money', async () => {
    const ways = { connections: [connection('a', { what: 'budget' }), connection('b'), connection('c')], without: null }
    expect(await findListener(setup(ways).deps)).toMatchObject({ kind: 'connection', name: 'Service b' })
    expect(await findListener(setup(ways, { settings: settings({ way: { kind: 'connection', slug: 'c' } }) }).deps)).toMatchObject({ kind: 'connection', name: 'Service c' })
    expect(await findListener(setup(ways, { settings: settings({ way: { kind: 'connection', slug: 'a' } }) }).deps)).toMatchObject({ kind: 'connection', name: 'Service b' })
  })

  test('whoever dictates in the browser talks that way too: with the model that is there', async () => {
    const ways = { connections: [connection('b')], without: null }
    const there = DICTATION_MODELS[1]!
    const own = settings({ way: { kind: 'browser' } })
    expect(await findListener(setup(ways, { settings: own, isHere: async ({ model }) => model === there }).deps)).toMatchObject({ kind: 'here' })
    // A store that cannot be read is an empty one
    expect(await findListener(setup(ways, { settings: own, isHere: async () => { throw new Error('away') } }).deps)).toMatchObject({ kind: 'fetch' })
  })

  test('without any of them the page offers to fetch a model, says why, and keeps the choice', async () => {
    const { deps, loaded, changed } = setup({ connections: [], without: 'gone' })
    const listener = await findListener(deps)
    if (listener.kind !== 'fetch') throw new Error(listener.kind)
    expect(listener.why).toBe('gone')
    expect(listener.bytes).toBeGreaterThan(10_000_000)
    const shares: number[] = []
    await listener.load((share) => void shares.push(share))
    expect(shares).toEqual([0, 0.5])
    expect(loaded).toEqual([listener.model])
    expect(changed).toEqual([{ way: { kind: 'browser' }, model: listener.model }])
  })
})
