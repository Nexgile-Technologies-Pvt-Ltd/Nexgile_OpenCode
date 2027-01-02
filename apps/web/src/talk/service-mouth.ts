/** Reads with the voice of a speech service (EVR-4): `talk.speech` gives 16-bit values, which are played as they arrive. */
import { TALK_SPEECH_RATE, TALK_SPEECH_TYPE, TalkSpeechFailure } from '@nexgile/platform-client'
import { loudnessOf } from '@/dictation/pieces'
import { NoSound, type Mouth, type Prepared } from './voice'

/** Before the first piece, so that the second one comes in time. */
const AHEAD_S = 0.03
const SOFT = 0.25
const FADE_S = 0.02
/** A browser that wants a press first keeps the sound standing. It gets so long, then the other voice has its turn. */
const WAKE_MS = 1_000
/** The clock of the sound stands for so long: this sentence is over. */
const STANDS_MS = 4_000

export type AskSpeech = (text: string, language: string, signal: AbortSignal) => Promise<Response>

const values = (bytes: Uint8Array): Float32Array<ArrayBuffer> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(Math.floor(bytes.byteLength / 2))
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32_768
  return out
}

export class ServiceMouth implements Mouth {
  private readonly gain: GainNode
  private readonly meter: AnalyserNode
  private readonly heard: Float32Array<ArrayBuffer>

  /** `context`: made while somebody pressed a button, else the browser keeps it silent. */
  constructor(private readonly context: AudioContext, private readonly ask: AskSpeech) {
    this.gain = context.createGain()
    this.meter = context.createAnalyser()
    this.meter.fftSize = 512
    this.heard = new Float32Array(this.meter.fftSize)
    this.gain.connect(this.meter)
    this.meter.connect(context.destination)
  }

  soften(isSoft: boolean): void {
    this.gain.gain.setTargetAtTime(isSoft ? SOFT : 1, this.context.currentTime, FADE_S)
  }

  loudness(): number {
    this.meter.getFloatTimeDomainData(this.heard)
    return Math.min(1, Math.sqrt(loudnessOf(this.heard)) * 2)
  }

  prepare(text: string, language: string, signal: AbortSignal): Prepared {
    const answer = this.ask(text, language, signal)
    // Whoever stops it before its turn hears nothing of a failure
    answer.catch(() => {})
    return { play: (onStart) => this.play(answer, signal, onStart) }
  }

  private async play(answer: Promise<Response>, signal: AbortSignal, onStart: () => void): Promise<void> {
    const response = await answer
    if (!response.headers.get('content-type')?.startsWith(TALK_SPEECH_TYPE)) {
      const why = TalkSpeechFailure.safeParse(await response.json().catch(() => null))
      throw new NoSound(why.success ? why.data : { code: 'failed', end: null })
    }
    await this.wake(signal)
    const reader = response.body!.getReader()
    const playing = new Set<AudioBufferSourceNode>()
    const stop = () => {
      void reader.cancel().catch(() => {})
      for (const source of playing) source.stop()
    }
    signal.addEventListener('abort', stop, { once: true })
    let until = 0
    let rest = new Uint8Array(0)
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done || signal.aborted) break
        const bytes = new Uint8Array(rest.length + value.length)
        bytes.set(rest)
        bytes.set(value, rest.length)
        const whole = bytes.length - (bytes.length % 2)
        rest = bytes.slice(whole)
        if (whole === 0) continue
        const sound = values(bytes.subarray(0, whole))
        const buffer = this.context.createBuffer(1, sound.length, TALK_SPEECH_RATE)
        buffer.copyToChannel(sound, 0)
        const source = this.context.createBufferSource()
        source.buffer = buffer
        source.connect(this.gain)
        playing.add(source)
        source.onended = () => playing.delete(source)
        const at = Math.max(until, this.context.currentTime + AHEAD_S)
        source.start(at)
        if (until === 0) onStart()
        until = at + buffer.duration
      }
      if (until === 0 && !signal.aborted) throw new NoSound({ code: 'failed', end: null })
      await this.quietAt(until, signal)
    } finally {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) stop()
    }
  }

  private async wake(signal: AbortSignal): Promise<void> {
    if (this.context.state === 'running' || signal.aborted) return
    await Promise.race([this.context.resume().catch(() => {}), new Promise((resolve) => setTimeout(resolve, WAKE_MS))])
    if ((this.context.state as AudioContextState) !== 'running' && !signal.aborted) throw new NoSound({ code: 'failed', end: null })
  }

  /** When the last value was played. */
  private async quietAt(until: number, signal: AbortSignal): Promise<void> {
    let moved = { at: this.context.currentTime, since: performance.now() }
    while (!signal.aborted && this.context.state !== 'closed' && this.context.currentTime < until) {
      if (this.context.currentTime > moved.at) moved = { at: this.context.currentTime, since: performance.now() }
      else if (performance.now() - moved.since > STANDS_MS) return
      const ms = Math.min(250, Math.max(10, (until - this.context.currentTime) * 1000))
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, ms)
        function done() {
          clearTimeout(timer)
          signal.removeEventListener('abort', done)
          resolve()
        }
        signal.addEventListener('abort', done, { once: true })
      })
    }
  }
}
