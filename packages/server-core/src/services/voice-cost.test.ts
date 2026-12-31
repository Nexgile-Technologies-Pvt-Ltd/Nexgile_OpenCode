/** How long a recording is, and what it costs (CTL-1). */
import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import { audioSeconds, speechCostUsd, speechUse } from './voice-cost'

const wav = (seconds: number, rate = 16_000, more = Buffer.alloc(0)): Buffer => {
  const data = Buffer.alloc(seconds * rate * 2)
  const head = Buffer.alloc(36)
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8, 'latin1'); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
  const chunk = Buffer.alloc(8); chunk.write('data', 0, 'latin1'); chunk.writeUInt32LE(data.length, 4)
  return Buffer.concat([head, more, chunk, data])
}
/** One element of EBML; `size` null: unknown, as a recorder writes what is still growing. */
const element = (id: number[], body: Buffer, isOpen = false): Buffer => {
  const size = Buffer.alloc(8)
  size.writeBigUInt64BE(BigInt(body.length)); size[0] = 0x01
  return Buffer.concat([Buffer.from(id), isOpen ? Buffer.from([0x01, 255, 255, 255, 255, 255, 255, 255]) : size, body])
}
const number = (value: number, bytes: number): Buffer => { const out = Buffer.alloc(bytes); out.writeUIntBE(value, 0, bytes); return out }
const block = (time: number): Buffer => { const out = Buffer.alloc(40); out[0] = 0x81; out.writeInt16BE(time, 1); return element([0xa3], out) }
const webm = (clusters: Array<{ at: number; blocks: number[] }>, isOpen = true): Buffer =>
  Buffer.concat([
    element([0x1a, 0x45, 0xdf, 0xa3], Buffer.alloc(12)),
    element([0x18, 0x53, 0x80, 0x67], Buffer.concat([
      element([0x15, 0x49, 0xa9, 0x66], element([0x2a, 0xd7, 0xb1], number(1_000_000, 3))),
      element([0x16, 0x54, 0xae, 0x6b], Buffer.alloc(30)),
      ...clusters.map(({ at, blocks }) => element([0x1f, 0x43, 0xb6, 0x75], Buffer.concat([element([0xe7], number(at, 4)), ...blocks.map(block)]), isOpen)),
    ]), isOpen),
  ])

describe('the length of a recording', () => {
  it('of a WAV file goes by what is there, not by its header', () => {
    expect(audioSeconds(wav(3))).toBe(3)
    expect(audioSeconds(wav(2, 48_000))).toBe(2)
    const lies = wav(3)
    lies.writeUInt32LE(0xffffffff, 40)
    expect(audioSeconds(lies)).toBe(3)
    // Something between the format and the sound
    expect(audioSeconds(wav(3, 16_000, Buffer.from('LIST\u0004\u0000\u0000\u0000abcd', 'latin1')))).toBe(3)
  })

  it('of a recorder’s WebM is the time of its last block, whether the parts say their size or not', () => {
    for (const isOpen of [true, false]) expect(audioSeconds(webm([{ at: 0, blocks: [0, 60, 9_960] }, { at: 10_000, blocks: [0, 2_440] }], isOpen))).toBeCloseTo(12.5, 6)
  })

  it('of Ogg is the position of its last page', () => {
    const page = (samples: number) => { const out = Buffer.alloc(60); out.write('OggS', 0, 'latin1'); out.writeBigInt64LE(BigInt(samples), 6); return out }
    expect(audioSeconds(Buffer.concat([page(0), page(48_000), page(96_000 * 2)]))).toBe(4)
  })

  it('of anything else is guessed, and rather too long than too short', () => {
    for (const bytes of [Buffer.alloc(20_000), Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(19_996)]), Buffer.concat([Buffer.from('OggS'), Buffer.alloc(19_996)]), webm([]).subarray(0, 30)]) expect(audioSeconds(bytes)).toBe(bytes.length / 2_000)
    expect(audioSeconds(Buffer.from('RIFF....WAVEfmt '))).toBe(16 / 2_000)
  })

  it('of made-up bytes always is a number above nought, and quickly', () => {
    const since = Date.now()
    for (let i = 0; i < 300; i++) {
      const bytes = Buffer.from(crypto.getRandomValues(new Uint8Array(4_000)))
      Buffer.from([[0x1a, 0x45, 0xdf, 0xa3], [...Buffer.from('RIFF')], [...Buffer.from('OggS')]][i % 3]!).copy(bytes)
      const seconds = audioSeconds(bytes)
      expect(Number.isFinite(seconds) && seconds > 0).toBe(true)
    }
    expect(Date.now() - since).toBeLessThan(2_000)
  })
})

describe('the price of speech', () => {
  const at = (piAuthProvider: string, more: Partial<LlmConnection> = {}) => ({ providerType: 'pi', piAuthProvider, ...more }) as LlmConnection
  it.each([['openai', 0.0045], ['openai-eu', 0.0045], ['deepseek', 0.116 / 60], ['openrouter', 0.00186], ['mistral', 0.0035], ['xai', 0.1 / 60], ['zai', 0.0024], ['minimax-cn', 0.38 / 60], ['minimax-global', 0.38 / 60]])('of a minute at %s', (provider, usd) => {
    expect(speechCostUsd(at(provider), 60)).toBeCloseTo(usd, 9)
  })
  it('has a shortest length where the provider has one', () => {
    expect(speechCostUsd(at('groq'), 2)).toBeCloseTo((0.04 / 3_600) * 10, 9)
    expect(speechCostUsd(at('groq'), 20)).toBeCloseTo((0.04 / 3_600) * 20, 9)
  })
  it('is not known for a server of one’s own, nor for a model that counts tokens', () => {
    for (const connection of [at('google'), at('openai', { customEndpoint: { api: 'openai-completions' } as never }), { providerType: 'pi_compat' } as LlmConnection, { providerType: 'anthropic' } as LlmConnection]) expect(speechCostUsd(connection, 60)).toBeUndefined()
  })
  it('goes by what the answer says of itself', () => {
    expect(speechUse({ duration_ms: 3_200 }, 9)).toEqual({ seconds: 3.2 })
    expect(speechUse({ duration: 2 }, 9)).toEqual({ seconds: 2 })
    expect(speechUse({ usage: { seconds: 4, cost: 0.002 } }, 9)).toEqual({ seconds: 4, costUsd: 0.002 })
    expect(speechUse({ usage: { type: 'tokens', input_tokens: 30, output_tokens: 5 } }, 9)).toEqual({ seconds: 9, tokens: { input: 30, output: 5 } })
    expect(speechUse({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 5, thoughtsTokenCount: 2 } }, 9)).toEqual({ seconds: 9, tokens: { input: 100, output: 7 } })
    for (const nothing of [undefined, 'words', {}, { duration: -1 }, { usage: { cost: 'free' } }]) expect(speechUse(nothing, 9)).toEqual({ seconds: 9 })
  })
})
