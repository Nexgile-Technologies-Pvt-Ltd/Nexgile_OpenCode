/** The sound of a microphone as speech models read it: one channel, 16,000 values a second (EVR-3). */

export const SPEECH_RATE = 16_000

/** Zero crossings of the filter on each side: enough that nothing above 8,000 Hz folds back into the words. */
const CROSSINGS = 16

/**
 * Turns a stream of samples at any rate into 16,000 a second, piece by piece as they arrive: what comes out is the same whatever the size of the
 * pieces. A low pass (a sinc in a Hann window) takes out what the lower rate cannot hold.
 */
export class Resampler {
  private readonly step: number
  private readonly cutoff: number
  private readonly half: number
  /** What the next values still need of the input. */
  private rest = new Float32Array(0)
  /** Where the next value lies, in input samples from the start of `rest`. */
  private at = 0

  constructor(inputRate: number) {
    if (!(inputRate > 0)) throw new RangeError(`no sample rate: ${inputRate}`)
    this.step = inputRate / SPEECH_RATE
    this.cutoff = Math.min(1, SPEECH_RATE / inputRate)
    this.half = Math.ceil(CROSSINGS / this.cutoff)
  }

  push(input: Float32Array): Float32Array {
    if (this.step === 1) return input.slice()
    const samples = new Float32Array(this.rest.length + input.length)
    samples.set(this.rest)
    samples.set(input, this.rest.length)
    const out: number[] = []
    while (this.at + this.half < samples.length) {
      const middle = Math.floor(this.at)
      let sum = 0
      let weights = 0
      for (let i = Math.max(0, middle - this.half + 1); i <= middle + this.half; i++) {
        const away = i - this.at
        const x = away * this.cutoff
        const window = 0.5 + 0.5 * Math.cos((Math.PI * away) / (this.half + 1))
        const weight = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * window
        sum += samples[i]! * weight
        weights += weight
      }
      out.push(sum / weights)
      this.at += this.step
    }
    const done = Math.max(0, Math.floor(this.at) - this.half)
    this.rest = samples.slice(done)
    this.at -= done
    return Float32Array.from(out)
  }
}
