/**
 * What a dictation costs, and the budget that it counts in (CTL-1, docs/cloud/budgets.md, "In a workspace").
 *
 * A dictation is no request of an agent: this process sends it to the provider itself, with the key, so the runner's key proxy never sees it. The runner is
 * asked here instead, before a recording leaves and when its words are there. The desktop app sets no meter, and nothing is asked.
 *
 * Providers charge speech by its length, except a Gemini model, which counts tokens. The length is read from the recording; what the answer says goes first.
 */
import type { LlmConnection } from '@nexgile/shared/config'
import type { BudgetEndNotice } from '@nexgile/shared/budgets'

export interface VoiceCall {
  /** Who speaks (the `sub`); null: nobody that the platform knows. */
  person: string | null
  connection: LlmConnection
  model: string
  seconds: number
}

/** What the provider's answer says of its price, where it says something. */
export interface VoiceUse {
  seconds: number
  costUsd?: number
  tokens?: { input: number; output: number }
}

export type VoiceAnswer =
  | {
      state: 'go'
      /** The answer is there. Null: the recording was never taken, and costs nothing. */
      done(used: VoiceUse | null): void
    }
  | { state: 'ended'; end: BudgetEndNotice }
  | { state: 'unreachable' }

export interface VoiceMeter {
  /** The budget that is at its end for this person and this model; asked before anybody speaks. */
  endFor(call: Omit<VoiceCall, 'seconds'>): Promise<BudgetEndNotice | null>
  begin(call: VoiceCall): Promise<VoiceAnswer>
}

let meter: VoiceMeter | null = null

/** One meter per process (the cloud runner); null takes it away. */
export function setVoiceMeter(next: VoiceMeter | null): void {
  meter = next
}
export const voiceMeter = (): VoiceMeter | null => meter

/**
 * US dollars for a minute, on 2026-12-30: https://costuse.com/apis/openai/gpt-transcribe, https://console.groq.com/docs/speech-to-text,
 * https://api-docs.deepseek.com/guides/asr (without its discount), https://docs.mistral.ai/inference/pricing, https://openrouter.ai/openai/whisper-large-v3 (its
 * dearest provider; the answer names the cost), https://openrouter.ai/x-ai/grok-stt-1.0, https://docs.z.ai/guides/overview/pricing,
 * https://platform.minimax.io/docs/guides/pricing-paygo.
 */
const PRICES: Record<string, { perMinute: number; leastSeconds?: number }> = {
  openai: { perMinute: 0.0045 },
  groq: { perMinute: 0.04 / 60, leastSeconds: 10 },
  deepseek: { perMinute: 0.116 / 60, leastSeconds: 1 },
  openrouter: { perMinute: 0.000031 * 60 },
  mistral: { perMinute: 0.0035 },
  xai: { perMinute: 0.1 / 60 },
  zai: { perMinute: 0.0024 },
  minimax: { perMinute: 0.38 / 60 },
}

/** What so much speech costs at the provider of this connection, in dollars; undefined: it is not charged by its length, or nobody knows. */
export function speechCostUsd(connection: Pick<LlmConnection, 'providerType' | 'piAuthProvider' | 'customEndpoint'>, seconds: number): number | undefined {
  if (connection.providerType !== 'pi' || connection.customEndpoint) return undefined
  // openai-eu, minimax-cn: the same list
  const price = PRICES[(connection.piAuthProvider ?? '').replace(/-(?:eu|us|cn|global)$/, '')]
  return price && (Math.max(seconds, price.leastSeconds ?? 0) / 60) * price.perMinute
}

/** What the answer of a speech service, or of a Gemini model, says of its length and its price. */
export function speechUse(answer: unknown, measured: number): VoiceUse {
  const of = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})
  const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
  const body = of(answer)
  const usage = of(body.usage)
  const gemini = of(body.usageMetadata)
  const milliseconds = number(body.duration_ms)
  const costUsd = number(usage.cost)
  const input = number(gemini.promptTokenCount) ?? number(usage.input_tokens)
  const output = number(gemini.promptTokenCount) === undefined ? number(usage.output_tokens) : (number(gemini.candidatesTokenCount) ?? 0) + (number(gemini.thoughtsTokenCount) ?? 0)
  return {
    seconds: number(usage.seconds) ?? (milliseconds === undefined ? undefined : milliseconds / 1000) ?? number(body.duration) ?? measured,
    ...(costUsd === undefined ? {} : { costUsd }),
    ...(input === undefined ? {} : { tokens: { input, output: output ?? 0 } }),
  }
}

/** No recorder writes speech in fewer bytes: a recording that cannot be read is taken for longer than it is, never for shorter. */
const FEWEST_BYTES_PER_SECOND = 2_000

/** How long a recording is, in seconds, from its own bytes. */
export function audioSeconds(audio: Buffer): number {
  const seconds = wavSeconds(audio) ?? webmSeconds(audio) ?? oggSeconds(audio)
  return seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : audio.length / FEWEST_BYTES_PER_SECOND
}

function wavSeconds(audio: Buffer): number | null {
  if (audio.length < 44 || audio.toString('latin1', 0, 4) !== 'RIFF' || audio.toString('latin1', 8, 12) !== 'WAVE') return null
  let bytesPerSecond = 0
  for (let at = 12; at + 8 <= audio.length; ) {
    const name = audio.toString('latin1', at, at + 4)
    const size = audio.readUInt32LE(at + 4)
    if (name === 'fmt ' && at + 20 <= audio.length) bytesPerSecond = audio.readUInt32LE(at + 16)
    // What is there counts, not what the header says
    if (name === 'data') return bytesPerSecond > 0 ? Math.min(size, audio.length - at - 8) / bytesPerSecond : null
    at += 8 + size + (size % 2)
  }
  return null
}

const EBML = 0x1a45dfa3
/** Segment, cluster, block group, information: what is in them is read like what is beside them. */
const PARTS = new Set([0x18538067, 0x1f43b675, 0xa0, 0x1549a966])
const TIMESTAMP_SCALE = 0x2ad7b1
const CLUSTER_TIME = 0xe7
const BLOCKS = new Set([0xa3, 0xa1])
/** The last block holds sound too: an Opus frame of a recorder. */
const FRAME_SECONDS = 0.06

/** The time of the last block: a recorder that writes while somebody speaks does not know the length, and leaves it out. */
function webmSeconds(audio: Buffer): number | null {
  if (audio.length < 8 || audio.readUInt32BE(0) !== EBML) return null
  let at = 0
  /** A number of EBML: its length is in the first byte. */
  const read = (keepsMark: boolean): number | null => {
    const first = audio[at]
    if (!first) return null
    const length = Math.clz32(first) - 23
    if (at + length > audio.length) return null
    let value = keepsMark ? first : first & (0xff >> length)
    for (let i = 1; i < length; i++) value = value * 256 + audio[at + i]!
    at += length
    return value
  }
  let scale = 1_000_000
  let cluster = 0
  let last: number | null = null
  while (at < audio.length) {
    const id = read(true)
    const size = id === null ? null : read(false)
    if (id === null || size === null) break
    if (PARTS.has(id)) continue
    const end = Math.min(audio.length, at + size)
    const whole = (): number => audio.subarray(at, end).reduce((sum, byte) => sum * 256 + byte, 0)
    if (id === TIMESTAMP_SCALE && size <= 8) scale = whole() || scale
    else if (id === CLUSTER_TIME && size <= 8) cluster = whole()
    else if (BLOCKS.has(id)) {
      const block = at
      if (read(false) !== null && at + 2 <= audio.length) last = Math.max(last ?? 0, cluster + audio.readInt16BE(at))
      at = block
    }
    at += size
  }
  return last === null ? null : (last * scale) / 1e9 + FRAME_SECONDS
}

/** The position of the last page, in samples of 48 kHz (Opus). */
function oggSeconds(audio: Buffer): number | null {
  const at = audio.lastIndexOf('OggS')
  if (audio.toString('latin1', 0, 4) !== 'OggS' || at < 0 || at + 14 > audio.length) return null
  return Number(audio.readBigInt64LE(at + 6)) / 48_000
}
