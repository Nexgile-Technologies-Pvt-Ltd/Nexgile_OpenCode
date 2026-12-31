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
}
type WithMicrophone = typeof window & { madeUpMicrophone: MadeUpMicrophone }

export async function madeUpMicrophone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) return // a frame that is no secure context
    let context: AudioContext | null = null
    let out: MediaStreamAudioDestinationNode | null = null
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
      unplug() {
        for (const track of out!.stream.getTracks()) {
          track.stop()
          track.dispatchEvent(new Event('ended'))
        }
      },
    }
    ;(window as WithMicrophone).madeUpMicrophone = microphone
    navigator.mediaDevices.getUserMedia = async () => {
      microphone.asked += 1
      if (microphone.refusal) throw new DOMException('made up', microphone.refusal)
      await context?.close()
      context = new AudioContext()
      out = context.createMediaStreamDestination()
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

export const timesAsked = (page: Page): Promise<number> => page.evaluate(() => (window as WithMicrophone).madeUpMicrophone.asked)
