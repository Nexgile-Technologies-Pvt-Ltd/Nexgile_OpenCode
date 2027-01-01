import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { DictationModelFile } from '@nexgile/shared/dictation'
import { modelFile, removeModels } from '../model-store'

const BYTES = new TextEncoder().encode('a made-up speech model')
const FILE: DictationModelFile = { path: 'onnx/made-up.onnx', bytes: BYTES.length, sha256: '' }

/** A cache that takes what Chromium's takes: names under http and https only, which the desktop app's own address is not. */
function cacheOf(kept: Map<string, Blob>) {
  const named = (name: string): string => {
    if (!/^https?:/.test(new URL(name, 'file:///app/index.html').protocol)) throw new TypeError("Request scheme 'file' is unsupported")
    return name
  }
  return {
    match: async (name: string) => { const blob = kept.get(named(name)); return blob && new Response(blob) },
    put: async (name: string, answer: Response) => { kept.set(named(name), await answer.blob()) },
    delete: async (name: string) => kept.delete(named(name)),
  }
}

describe('the files of a speech model on this computer', () => {
  const before = { caches: globalThis.caches, fetch: globalThis.fetch }
  let kept: Map<string, Blob>
  let asked: string[]
  let answers: (address: string) => Response

  beforeEach(async () => {
    FILE.sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', BYTES))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    kept = new Map()
    asked = []
    answers = () => new Response(BYTES)
    globalThis.caches = { open: async () => cacheOf(kept), delete: async () => { kept.clear(); return true } } as unknown as CacheStorage
    globalThis.fetch = (async (address: string) => { asked.push(address); return answers(address) }) as unknown as typeof fetch
  })
  afterEach(() => Object.assign(globalThis, before))

  it('fetches a file once, also in the desktop app, whose own address is not one that the cache takes', async () => {
    let bytes = 0
    expect(await (await modelFile(FILE, ['https://one.test/file'], (count) => { bytes += count })).text()).toBe('a made-up speech model')
    expect(bytes).toBe(BYTES.length)
    expect(await (await modelFile(FILE, ['https://one.test/file'], () => {})).text()).toBe('a made-up speech model')
    expect(asked).toEqual(['https://one.test/file'])
    await removeModels()
    await modelFile(FILE, ['https://one.test/file'], () => {})
    expect(asked).toHaveLength(2)
  })

  it('goes on with the part that is missing after an interrupted download', async () => {
    const parts = { 'https://one.test/1': BYTES.slice(0, 9), 'https://one.test/2': BYTES.slice(9) } as const
    let isBroken = true
    answers = (address) => address.endsWith('/2') && isBroken ? new Response('', { status: 503 }) : new Response(parts[address as keyof typeof parts])
    await expect(modelFile(FILE, Object.keys(parts), () => {})).rejects.toThrow('503')
    isBroken = false
    expect(await (await modelFile(FILE, Object.keys(parts), () => {})).text()).toBe('a made-up speech model')
    expect(asked).toEqual(['https://one.test/1', 'https://one.test/2', 'https://one.test/2'])
    expect(kept.size).toBe(1)
  })

  it('never keeps a file that is not the one that was asked for', async () => {
    answers = () => new Response('something else, just as long'.slice(0, BYTES.length))
    await expect(modelFile(FILE, ['https://one.test/file'], () => {})).rejects.toThrow('did not arrive whole')
    expect(kept.size).toBe(0)
  })
})
