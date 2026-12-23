/**
 * The sound of a recording as the speech model reads it: one channel at 16,000 samples a second, a stretch at a time
 * (DRD-14, docs/adr/0029-recorded-meetings.md). A video's pictures are never opened. The container is read with
 * mediabunny and the packets are decoded with @ts-audio, both in JavaScript: a crafted file meets no native code here.
 */
import { createAudioDecoder, resampleAudio, type AudioPacketDecoder, type DecodedAudioChunk } from '@ts-audio/core'
import {
  ADTS,
  AudioSample,
  AudioSampleSink,
  CustomAudioDecoder,
  FilePathSource,
  Input,
  MP3,
  MP4,
  QTFF,
  registerDecoder,
  WAVE,
  type AudioCodec,
  type EncodedPacket,
  type InputAudioTrack,
} from 'mediabunny'

export const SAMPLE_RATE = 16_000

/** A stretch is decoded from this long before it (s): a packet of AAC or MP3 needs the ones before it to sound right. */
const RUN_UP_SECONDS = 0.5

/** Packets are laid one after the other; only a jump of the clock larger than this (s) leaves silence between them. */
const JUMP_SECONDS = 0.02

/** `no_sound`: the file has no sound track. `cannot_read`: it is damaged, or holds a kind of sound that is not read. */
export class SoundProblem extends Error {
  constructor(readonly reason: 'no_sound' | 'cannot_read', message: string) {
    super(message)
  }
}

export interface Sound {
  seconds: number
  /** The samples from second `from` to second `to`, silence where the file has none. */
  read(from: number, to: number): Promise<Float32Array>
  close(): void
}

/** What @ts-audio calls the one track it is given. */
const ONLY_TRACK = { type: 'audio', id: 1, index: 0 } as const

/** mediabunny opens MP3 and AAC only through the browser's decoders: this puts @ts-audio's in their place. */
class PacketDecoder extends CustomAudioDecoder {
  private decoder: AudioPacketDecoder | null = null

  static override supports(codec: AudioCodec): boolean {
    return codec === 'aac' || codec === 'mp3'
  }

  async init(): Promise<void> {
    const { sampleRate, numberOfChannels, description } = this.config
    this.decoder = await createAudioDecoder({
      ...ONLY_TRACK,
      codec: this.codec as 'aac' | 'mp3',
      sampleRate,
      channels: numberOfChannels,
      ...(description ? { codecDescription: bytesOf(description) } : {}),
    })
  }

  async decode(packet: EncodedPacket): Promise<void> {
    let sound: DecodedAudioChunk | null
    try {
      sound = await this.decoder!.decode({ data: packet.data, timestamp: packet.timestamp, duration: packet.duration, isKeyframe: true, trackId: ONLY_TRACK.id })
    } catch {
      return // one damaged packet is a moment of silence; a file with nothing but these ends as `cannot_read`
    }
    const frames = sound?.channels[0]?.length ?? 0
    if (!sound || frames === 0) return
    const data = new Float32Array(frames * sound.channels.length)
    sound.channels.forEach((channel, i) => data.set(channel, i * frames))
    this.onSample(new AudioSample({ data, format: 'f32-planar', numberOfChannels: sound.channels.length, sampleRate: sound.sampleRate, timestamp: packet.timestamp }))
  }

  flush(): void {}

  close(): void {
    this.decoder = null
  }
}

registerDecoder(PacketDecoder)

function bytesOf(data: ArrayBufferView | ArrayBufferLike): Uint8Array {
  return ArrayBuffer.isView(data) ? new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) : new Uint8Array(data as ArrayBuffer)
}

/** Opens the recording at `path`. Throws `SoundProblem` where there is nothing to hear or the file cannot be read. */
export async function openSound(path: string): Promise<Sound> {
  const input = new Input({ formats: [MP4, QTFF, MP3, WAVE, ADTS], source: new FilePathSource(path) })
  try {
    const track = await soundTrack(input)
    const seconds = await track.computeDuration()
    if (!Number.isFinite(seconds) || seconds <= 0) throw new SoundProblem('no_sound', 'the sound track is empty')
    if (!(await track.canDecode())) throw new SoundProblem('cannot_read', `sound of the kind ${track.codec ?? 'unknown'} is not read`)
    const sink = new AudioSampleSink(track)
    return { seconds, read: (from, to) => readStretch(sink, from, Math.min(to, seconds)), close: () => input.dispose() }
  } catch (err) {
    input.dispose()
    throw err instanceof SoundProblem ? err : new SoundProblem('cannot_read', err instanceof Error ? err.message : String(err))
  }
}

async function soundTrack(input: Input): Promise<InputAudioTrack> {
  if (!(await input.canRead())) throw new SoundProblem('cannot_read', 'not a recording')
  const track = await input.getPrimaryAudioTrack()
  if (!track) throw new SoundProblem('no_sound', 'the file has no sound track')
  return track
}

async function readStretch(sink: AudioSampleSink, from: number, to: number): Promise<Float32Array> {
  const start = Math.max(0, from - RUN_UP_SECONDS)
  let rate = 0
  let mono = new Float32Array(0)
  let at = 0
  for await (const sample of sink.samples(start, to)) {
    if (rate === 0) {
      rate = sample.sampleRate
      mono = new Float32Array(Math.ceil((to - start) * rate))
      at = Math.round((sample.timestamp - start) * rate)
    }
    const there = Math.round((sample.timestamp - start) * rate)
    if (Math.abs(there - at) > JUMP_SECONDS * rate) at = there
    if (sample.sampleRate === rate) mix(sample, mono, at)
    at += sample.numberOfFrames
    sample.close()
  }
  const out = new Float32Array(Math.max(0, Math.round((to - from) * SAMPLE_RATE)))
  if (rate === 0) return out
  const heard = rate === SAMPLE_RATE ? mono : resampleAudio([mono], rate, SAMPLE_RATE)[0]!
  out.set(heard.subarray(Math.round((from - start) * SAMPLE_RATE)).subarray(0, out.length))
  return out
}

/** Adds the mean of the sample's channels to `mono` from `at` on; what lies outside `mono` is left out. */
function mix(sample: AudioSample, mono: Float32Array, at: number): void {
  const channel = new Float32Array(sample.numberOfFrames)
  for (let c = 0; c < sample.numberOfChannels; c++) {
    sample.copyTo(channel, { planeIndex: c, format: 'f32-planar' })
    for (let i = Math.max(0, -at); i < channel.length && at + i < mono.length; i++) mono[at + i]! += channel[i]! / sample.numberOfChannels
  }
}
