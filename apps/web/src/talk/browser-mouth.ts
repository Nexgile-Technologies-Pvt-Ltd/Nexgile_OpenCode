/** Reads with a voice of the phone or computer (EVR-4), for organisations without a speech service. Nothing is sent by us. */
import { NoSound, type Mouth, type Prepared } from './voice'

export type Synthesis = Pick<SpeechSynthesis, 'speak' | 'cancel' | 'getVoices' | 'resume'>

/** A browser that says nothing about a sentence for so long does not read it. */
const START_MS = 3_000
/** The slowest voice: a sentence that takes longer got lost. */
const MS_A_SIGN = 160
/** A browser gets its list of voices only once it is asked for, a moment later. */
const VOICES_MS = 1_000

/** The best voice for a language: one of this computer before one that a browser gets from its maker, and the usual one first. */
export function voiceFor(voices: readonly SpeechSynthesisVoice[], language: string): SpeechSynthesisVoice | null {
  const fits = voices.filter(({ lang }) => lang.toLowerCase().split(/[-_]/)[0] === language.toLowerCase())
  const rank = (voice: SpeechSynthesisVoice) => (voice.localService ? 2 : 0) + (voice.default ? 1 : 0)
  return [...fits].sort((a, b) => rank(b) - rank(a))[0] ?? null
}

export class BrowserMouth implements Mouth {
  private isReading = false

  constructor(private readonly synthesis: Synthesis | null, private readonly utter: (text: string) => SpeechSynthesisUtterance = (text) => new SpeechSynthesisUtterance(text)) {}

  /** A phone lets a page speak only after it did so while somebody pressed a button. */
  wake(): void {
    if (!this.synthesis) return
    const nothing = this.utter(' ')
    nothing.volume = 0
    this.synthesis.speak(nothing)
  }

  // A sentence that was begun keeps its loudness
  soften(): void {}

  loudness(): number {
    return this.isReading ? 0.35 : 0
  }

  prepare(text: string, language: string, signal: AbortSignal): Prepared {
    return {
      play: async (onStart) => {
        for (let waited = 0; waited < VOICES_MS && !signal.aborted && this.synthesis?.getVoices().length === 0; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100))
        return this.read(text, language, signal, onStart)
      },
    }
  }

  private read(text: string, language: string, signal: AbortSignal, onStart: () => void): Promise<void> {
    const { synthesis } = this
    const voice = synthesis && voiceFor(synthesis.getVoices(), language)
    if (!synthesis || !voice) return Promise.reject(new NoSound({ code: 'browser' }))
    return new Promise((resolve, reject) => {
      const words = this.utter(text)
      words.voice = voice
      words.lang = voice.lang
      let timer = setTimeout(() => end(new NoSound({ code: 'browser' })), START_MS)
      const end = (error?: Error) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        this.isReading = false
        words.onstart = words.onend = words.onerror = null
        if (error) {
          synthesis.cancel()
          reject(error)
        } else resolve()
      }
      const stop = () => {
        synthesis.cancel()
        end()
      }
      words.onstart = () => {
        this.isReading = true
        clearTimeout(timer)
        timer = setTimeout(stop, 3_000 + text.length * MS_A_SIGN)
        onStart()
      }
      words.onend = () => end()
      words.onerror = () => end(new NoSound({ code: 'browser' }))
      if (signal.aborted) return end()
      signal.addEventListener('abort', stop, { once: true })
      // Some browsers stand still after a call came in
      synthesis.resume()
      synthesis.speak(words)
    })
  }
}
