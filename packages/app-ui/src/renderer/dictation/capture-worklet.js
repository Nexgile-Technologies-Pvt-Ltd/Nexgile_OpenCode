/**
 * Hands on what the microphone hears, ten times a second, as one channel (EVR-3). It runs beside the page on the audio thread, so nothing that the
 * page does makes a gap in the words. A file of its own: the policy of the page lets no script be written into it.
 */
class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.held = new Float32Array(Math.round(sampleRate / 10))
    this.count = 0
  }

  process([channels]) {
    // Firefox hands over no channel while the microphone is muted or gives nothing. That is silence too: without it a sentence would never end
    const length = channels.length === 0 ? 128 : channels[0].length
    for (let i = 0; i < length; i++) {
      let sum = 0
      for (const channel of channels) sum += channel[i]
      this.held[this.count++] = channels.length === 0 ? 0 : sum / channels.length
      if (this.count === this.held.length) {
        this.port.postMessage(this.held, [this.held.buffer])
        this.held = new Float32Array(this.count)
        this.count = 0
      }
    }
    return true
  }
}

registerProcessor('nexgile-capture', Capture)
