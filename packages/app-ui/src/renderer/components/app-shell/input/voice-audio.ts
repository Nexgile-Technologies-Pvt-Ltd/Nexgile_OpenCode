/**
 * The recording, made ready for whoever transcribes it.
 *
 * The microphone records WebM/Opus. Some speech services take only WAV (DeepSeek, z.ai, MiniMax,
 * Mistral, OpenRouter's Whisper) and some cap a request's length (DeepSeek 120 s, z.ai 30 s), and
 * Whisper on this computer wants 16 kHz mono samples. So the recording is decoded once to 16 kHz
 * mono, cut into pieces at the quietest moment before each limit (so no word is split), and each
 * piece is written as 16-bit WAV.
 *
 * `splitAtQuietPoints` and `encodeWav` are pure; `decodeToPcm` needs the window's Web Audio.
 */

/** The sample rate every speech model here reads (and downsamples to anyway). */
export const SPEECH_SAMPLE_RATE = 16_000

/** How far back from a limit to look for a pause. */
const SEARCH_SECONDS = 3
/** Each piece ends this far short of the limit, so a rounded duration never goes over it. */
const MARGIN_SECONDS = 0.25
/** The loudness window a pause is measured in. */
const WINDOW_SECONDS = 0.02

/** Decodes a recording to mono samples at 16 kHz (the context resamples while decoding). */
export async function decodeToPcm(blob: Blob): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, 1, SPEECH_SAMPLE_RATE)
  const decoded = await context.decodeAudioData(await blob.arrayBuffer())
  if (decoded.numberOfChannels === 1) return decoded.getChannelData(0).slice()
  const mono = new Float32Array(decoded.length)
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const data = decoded.getChannelData(channel)
    for (let i = 0; i < data.length; i++) mono[i]! += data[i]! / decoded.numberOfChannels
  }
  return mono
}

/**
 * Pieces of at most `maxSeconds` (less a small margin), each cut where the audio is quietest in
 * the last few seconds before its limit. Without a limit, or when it fits, the whole clip.
 */
export function splitAtQuietPoints(samples: Float32Array, sampleRate: number, maxSeconds?: number): Float32Array[] {
  if (!maxSeconds || samples.length <= maxSeconds * sampleRate) return [samples]
  const limit = Math.floor((maxSeconds - MARGIN_SECONDS) * sampleRate)
  const search = Math.min(Math.floor(SEARCH_SECONDS * sampleRate), Math.floor(limit / 2))
  const window = Math.max(1, Math.floor(WINDOW_SECONDS * sampleRate))

  const pieces: Float32Array[] = []
  let start = 0
  while (samples.length - start > limit) {
    const end = start + limit
    let cut = end
    let quietest = Infinity
    for (let from = end - search; from + window <= end; from += window) {
      let energy = 0
      for (let i = from; i < from + window; i++) energy += samples[i]! * samples[i]!
      // Later pauses win ties, so pieces stay as long as they may
      if (energy <= quietest) {
        quietest = energy
        cut = from + Math.floor(window / 2)
      }
    }
    pieces.push(samples.subarray(start, cut))
    start = cut
  }
  pieces.push(samples.subarray(start))
  return pieces
}

/** 16-bit PCM mono WAV of the samples. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // bytes per second
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return bytes
}

/** Base64 of bytes, in slices (a spread of a whole recording overflows the call stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** Pieces' transcripts as one text. */
export function joinTranscripts(texts: string[]): string {
  return texts.map(text => text.trim()).filter(Boolean).join(' ')
}

/** What is in the message box with dictated words after it. */
export function withDictation(typed: string, spoken: string): string {
  const words = spoken.trim()
  if (!words) return typed
  return typed && !/\s$/.test(typed) ? `${typed} ${words}` : `${typed}${words}`
}
