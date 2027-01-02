/**
 * The made-up microphone of a page (EVR-3): `getUserMedia` answers a stream that is silent until the test says something. What is said are samples of the
 * test, such as the words as tones of `infra/dev/made-up-speech.ts`, or a recording of a person. No device and no permission question, in every browser.
 */
import type { Page } from '@playwright/test'

interface MadeUpMicrophone {
  /** The name of the error that the browser throws; empty: it works. */
  refusal: string
  asked: number
  say(base64: string, sampleRate: number): Promise<void>
  /** Plays a file with sound, of any kind that the browser knows. */
  play(base64: string): Promise<void>
  unplug(): void
  /** Whether the page still has it. */
  isOpen(): boolean
  /** The browser does not begin with the sound of the page and answers nothing, as Firefox on a computer without a loudspeaker; `false`: it does again. */
  sleeps(isAsleep: boolean): void
  /** What a loudspeaker plays, a moment later and softer. */
  hears(stream: MediaStream): void
}
type WithMicrophone = typeof window & { madeUpMicrophone: MadeUpMicrophone }

export async function madeUpMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) return // a frame that is no secure context
    let context: AudioContext | null = null
    let out: MediaStreamAudioDestinationNode | null = null
    const nearby: MediaStream[] = []
    const { resume } = AudioContext.prototype
    const hear = (stream: MediaStream) => {
      const [softer, later] = [context!.createGain(), context!.createDelay()]
      softer.gain.value = 0.5
      later.delayTime.value = 0.08
      context!.createMediaStreamSource(stream).connect(softer).connect(later).connect(out!)
    }
    const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (sign) => sign.charCodeAt(0))
    const heard = async (buffer: AudioBuffer) => {
      const source = context!.createBufferSource()
      source.buffer = buffer
      source.connect(out!)
      const done = new Promise<void>((resolve) => { source.onended = () => resolve() })
      source.start()
      await done
    }
    const microphone: MadeUpMicrophone = {
      refusal: '',
      asked: 0,
      async say(base64, sampleRate) {
        const values = new Int16Array(bytesOf(base64).buffer)
        const buffer = context!.createBuffer(1, values.length, sampleRate)
        const channel = buffer.getChannelData(0)
        for (let i = 0; i < values.length; i++) channel[i] = values[i]! / 32_768
        await heard(buffer)
      },
      async play(base64) {
        await heard(await context!.decodeAudioData(bytesOf(base64).buffer))
      },
      hears(stream) {
        nearby.push(stream)
        if (out) hear(stream)
      },
      unplug() {
        for (const track of out!.stream.getTracks()) {
          track.stop()
          track.dispatchEvent(new Event('ended'))
        }
      },
      isOpen: () => out?.stream.getTracks().some(({ readyState }) => readyState === 'live') ?? false,
      sleeps(isAsleep) {
        const its = AudioContext.prototype
        if (isAsleep) {
          its.resume = () => new Promise(() => {})
          Object.defineProperty(its, 'state', { configurable: true, get: () => 'suspended' })
        } else {
          its.resume = resume
          Reflect.deleteProperty(its, 'state')
        }
      },
    }
    ;(window as WithMicrophone).madeUpMicrophone = microphone
    // Not on the object itself: WebKit makes a new one for `navigator.mediaDevices` once nobody holds the one of before
    MediaDevices.prototype.getUserMedia = async () => {
      microphone.asked += 1
      if (microphone.refusal) throw new DOMException('made up', microphone.refusal)
      await context?.close()
      context = new AudioContext()
      out = context.createMediaStreamDestination()
      for (const stream of nearby) hear(stream)
      // Firefox (155) does not bring an event that a script sends to a track to its listeners, as it does with one of its own: a target beside it does
      for (const track of out.stream.getTracks()) {
        const beside = new EventTarget()
        track.addEventListener = beside.addEventListener.bind(beside)
        track.removeEventListener = beside.removeEventListener.bind(beside)
        track.dispatchEvent = beside.dispatchEvent.bind(beside)
      }
      return out.stream
    }
  })
}

/** Somebody says this into the open microphone; resolves when they are done. */
export async function say(page: Page, samples: Float32Array, sampleRate = 48_000): Promise<void> {
  const values = Int16Array.from(samples, (value) => Math.max(-32_768, Math.min(32_767, Math.round(value * 32_767))))
  await page.evaluate(([base64, rate]) => (window as WithMicrophone).madeUpMicrophone.say(base64, rate), [Buffer.from(values.buffer).toString('base64'), sampleRate] as const)
}

/** Somebody says what is in this file; resolves with the page's time (`performance.now()`) at its end. */
export const sayFile = (page: Page, file: Buffer): Promise<number> => page.evaluate(async (base64) => {
  await (window as WithMicrophone).madeUpMicrophone.play(base64)
  return performance.now()
}, file.toString('base64'))

/** The next question for the microphone is answered with this error; `''`: it works again. */
export const refuse = (page: Page, refusal: string): Promise<void> => page.evaluate((name) => { (window as WithMicrophone).madeUpMicrophone.refusal = name }, refusal)

export const unplug = (page: Page): Promise<void> => page.evaluate(() => (window as WithMicrophone).madeUpMicrophone.unplug())

export const isMicrophoneOpen = (page: Page): Promise<boolean> => page.evaluate(() => (window as WithMicrophone).madeUpMicrophone.isOpen())

/** The browser does not begin with the sound of the page, or does again (`false`). */
export const sleeps = (page: Page, isAsleep: boolean): Promise<void> => page.evaluate((is) => { (window as WithMicrophone).madeUpMicrophone.sleeps(is) }, isAsleep)

export const timesAsked = (page: Page): Promise<number> => page.evaluate(() => (window as WithMicrophone).madeUpMicrophone.asked)

/** A loudspeaker beside the microphone, in a browser that does not take it out: what the page plays is heard. To be called after `madeUpMicrophone`. */
export async function besideALoudspeaker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: []) {
      if (to instanceof AudioDestinationNode) {
        const room = (this.context as AudioContext).createMediaStreamDestination()
        connect.call(this, room)
        ;(window as WithMicrophone).madeUpMicrophone.hears(room.stream)
      }
      return connect.call(this, to, ...rest)
    } as typeof AudioNode.prototype.connect
  })
}
